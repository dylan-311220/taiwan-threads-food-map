/**
 * bun run scan：讀取 data/raw-posts.json（陣列），或設定 THREADS_ACCESS_TOKEN 搜尋 API。
 * [{"id":"p1","url":"https://www.threads.com/@food/post/example","author":"@food",
 *   "text":"台南市善化區推薦「阿春牛肉麵」","timestamp":"2026-12-11T09:00:00+08:00","likes":12,
 *   "comments":[{"id":"c1","text":"阿春牛肉麵！","timestamp":"2026-12-11T10:00:00+08:00"}]}]
 * 貼文及留言均可提供 shopNames（字串陣列）以指定店名。留言可沿用貼文地區。
 * 一篇貼文或一則留言對同店計一次。留言 ID 必須穩定，支援局部重掃。
 */
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { nameKey, parseShopData, threadUrl, timestamp, type Shop, type ShopData, type Source } from "../src/model";
import { townships } from "../src/townships";
import { initializeBaselines, setLikes } from "./baselines";
import { markerPosition, type Region } from "./geography";
import { parsePost, type RawPost } from "./posts";
import { recognize, foodTypes } from "./recognition";
import { ThreadsClient } from "./threads-api";
import { accountName, SPECIAL_ACCOUNTS } from "./special-accounts";
export type { RawPost, RawMention } from "./posts";

function newShop(name: string, region: Region, time: string): Shop {
  const hash = createHash("sha256").update(region.county + "|" + nameKey(name)).digest();
  return {
    county: region.county, township: region.township,
    id: "shop-" + hash.toString("hex", 0, 8), name,
    ...markerPosition(region, hash), locationPrecision: "township",
    categories: [foodTypes.find((c) => name.includes(c)) ?? "其他"],
    mentions: 0,
    postCount: 0,
    totalLikes: 0,
    lastMentionedAt: time,
    sources: [],
    note: "",
  };
}

function recordMention(shop: Shop, source: Source, id: string, time: string) {
  if (source.provisional || source.mentionIds!.includes(id)) return;
  source.mentionIds!.push(id);
  const historical = source.estimatedThrough && timestamp(time) <= timestamp(source.estimatedThrough);
  if (historical && source.unverified) source.unverified--;
  else if (historical && shop.unallocatedMentions) shop.unallocatedMentions--;
  else shop.mentions++;
  if (!source.lastMentionedAt || timestamp(time) > timestamp(source.lastMentionedAt)) source.lastMentionedAt = time;
  if (timestamp(time) > timestamp(shop.lastMentionedAt)) shop.lastMentionedAt = time;
}

export function mergePosts(data: ShopData, input: RawPost[]) {
  const posts = input.map(parsePost).sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp) || a.url.localeCompare(b.url) ||
    JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const authors = new Map<string, string>();
  const existing = new Map<string, Map<Shop, Source>>();
  for (const shop of data.shops) for (const source of shop.sources) {
    const { code, url, author } = threadUrl(source.url)!;
    authors.set(code, author);
    if (!existing.has(url)) existing.set(url, new Map());
    existing.get(url)!.set(shop, source);
  }
  const likes = new Map<string, number>();
  for (const post of posts) {
    const { code } = threadUrl(post.url)!;
    if (authors.has(code) && post.author !== authors.get(code)) throw new Error("同一貼文碼的作者不符。");
    authors.set(code, post.author);
    if (post.likes !== undefined) likes.set(post.url, Math.max(post.likes, likes.get(post.url) ?? 0));
  }

  initializeBaselines(data);
  let matched = 0;
  for (const { post, mentions } of recognize(posts, data.shops)) {
    const special = SPECIAL_ACCOUNTS.includes(accountName(post.author));
    const sources = existing.get(post.url) ?? new Map<Shop, Source>();
    existing.set(post.url, sources);
    for (const { item, matches } of mentions) for (const candidate of matches) {
      if (!candidate.shop) {
        candidate.shop = newShop(candidate.name, candidate.region, item.timestamp);
        data.shops.push(candidate.shop);
      }
      const shop = candidate.shop;
      let source = sources.get(shop);
      if (!source) {
        source = { url: post.url, author: post.author, summary: item.text.trim().slice(0, 140), mentionIds: [] };
        sources.set(shop, source);
        shop.sources.push(source);
        shop.postCount++;
      }
      recordMention(shop, source, item === post ? "post" : "reply:" + item.id, item.timestamp);
    }
    for (const [shop, source] of sources) {
      if (source.provisional) continue;
      if (special) source.kind = "special-account";
      setLikes(shop, source, likes.get(post.url));
      matched++;
    }
  }
  return matched;
}

function openState(dir: string) {
  const stateDir = resolve(dir, ".scan-state");
  mkdirSync(stateDir, { recursive: true });
  const db = new Database(resolve(stateDir, "scan.sqlite"));
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("CREATE TABLE IF NOT EXISTS backfill (account TEXT PRIMARY KEY, cursor TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS staged (account TEXT NOT NULL, posts TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS schedule (source TEXT PRIMARY KEY, until INTEGER NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS windows (source TEXT, since INTEGER, until INTEGER, PRIMARY KEY(source,since,until))");
  return db;
}

function savedCursor(db: Database, account: string) {
  return db.query<{ cursor: string }, [string]>("SELECT cursor FROM backfill WHERE account = ?")
    .get(account)?.cursor ?? null;
}

interface Checkpoint {
  account: string;
  current: string | null;
  complete: boolean;
}

function saveBatch(db: Database, dir: string, posts: RawPost[], checkpoint?: Checkpoint) {
  // 所有寫入者共用 SQLite 寫鎖。程序中斷時會自動解鎖並回滾游標。
  db.transaction(() => {
    if (checkpoint && savedCursor(db, checkpoint.account) !== checkpoint.current)
      throw new Error("另一個回補程序已更新此帳號的進度，請重新執行。");

    const output = resolve(dir, "shops.json");
    const raw = JSON.parse(readFileSync(output, "utf8"));
    const stored = JSON.stringify(raw);
    const data = parseShopData(raw);
    const before = JSON.stringify(data);
    const matched = mergePosts(data, posts);
    const changed = matched > 0 && JSON.stringify(data) !== before;
    if (changed) {
      const latest = posts.flatMap(p => [p, ...(p.comments ?? [])])
        .reduce((time, item) => Math.max(time, timestamp(item.timestamp)), timestamp(data.updatedAt));
      data.updatedAt = new Date(latest).toISOString();
    }
    // 單純移除舊欄位時保留原有的資料更新時間。
    if (changed || before !== stored) {
      parseShopData(data);
      const temp = output + "." + process.pid + ".tmp";
      try {
        writeFileSync(temp, JSON.stringify(data, null, 2) + "\n");
        renameSync(temp, output);
      } finally {
        rmSync(temp, { force: true });
      }
    }

    if (checkpoint?.complete) {
      db.run("DELETE FROM staged WHERE account = ?", [checkpoint.account]);
      db.run("DELETE FROM backfill WHERE account = ?", [checkpoint.account]);
    }
  }).immediate();
  console.log(`已合併掃描結果（${posts.length} 篇貼文）。`);
}

interface WindowRow { source: string; since: number; until: number }

// 先登記時段。中斷或失敗只留下待重試的區段，其他帳號及新時段仍能繼續。
function pendingWindows(db: Database, source: string, end: number) {
  return db.transaction(() => {
    const last = db.query<{ until: number }, [string]>("SELECT until FROM schedule WHERE source=?")
      .get(source)?.until;
    let since = last === undefined ? end - 3600 : Math.min(last - 60, end);
    while (since < end) {
      const until = Math.min(end, since + 3600);
      db.run("INSERT OR IGNORE INTO windows VALUES (?,?,?)", [source, since, until]);
      since = until;
    }
    if (last === undefined || last < end) db.run("INSERT OR REPLACE INTO schedule VALUES (?,?)", [source, end]);
    return db.query<WindowRow, [string]>("SELECT * FROM windows WHERE source=? ORDER BY since").all(source);
  }).immediate();
}

async function backfill(db: Database, dir: string, client: ThreadsClient, username: string) {
  let current = savedCursor(db, username);
  // 只暫存已經 parsePost 篩選的貼文，供續跑及跨頁店名辨識。分頁網址可能有權杖，只記游標。
  const posts = db.query<{ posts: string }, [string]>("SELECT posts FROM staged WHERE account=? ORDER BY rowid")
    .all(username).flatMap(row => JSON.parse(row.posts) as RawPost[]);
  try {
    for await (const page of client.postPages({ username }, { after: current ?? undefined })) {
      posts.push(...page.posts);
      if (page.failures.length) throw new Error("@" + username + " " + page.failures.join("\n"));
      if (!page.nextCursor) break;
      db.transaction(() => {
        if (savedCursor(db, username) !== current) throw new Error("回補進度已變更，請重試。");
        db.run("INSERT INTO staged VALUES (?,?)", [username, JSON.stringify(page.posts)]);
        db.run("INSERT OR REPLACE INTO backfill VALUES (?,?)", [username, page.nextCursor]);
      }).immediate();
      current = page.nextCursor;
    }
  } catch (error) {
    saveBatch(db, dir, posts, { account: username, current, complete: false });
    throw error;
  }
  saveBatch(db, dir, posts, { account: username, current, complete: true });
  console.log(`已完成 @${username} 歷史貼文與留言回補。`);
}

interface ScanOptions {
  dir: string;
  client?: ThreadsClient;
  queries: string[];
  now?: number;
  backfillAccount?: string;
}

export async function scan({ dir, client, queries, now = Date.now(), backfillAccount }: ScanOptions) {
  if (backfillAccount !== undefined) {
    const account = accountName(backfillAccount);
    if (!/^[a-z0-9._]{1,30}$/.test(account)) throw new Error("--backfill-account 需要有效的 Threads 帳號。");
    if (!client) throw new Error("帳號回補需要 THREADS_ACCESS_TOKEN。");
    using db = openState(dir);
    return await backfill(db, dir, client, account);
  }

  if (!client) {
    const file = Bun.file(resolve(dir, "raw-posts.json"));
    if (!(await file.exists()))
      throw new Error("請先建立 data/raw-posts.json，或設定 THREADS_ACCESS_TOKEN。格式請見 README.md。");
    const posts = await file.json();
    if (!Array.isArray(posts)) throw new Error("data/raw-posts.json 最外層必須為陣列。");
    using db = openState(dir);
    saveBatch(db, dir, posts);
    return;
  }

  const until = Math.floor(now / 1000);
  const seen = new Set<string>();
  const failures: string[] = [];
  const completed: WindowRow[] = [];
  const posts: RawPost[] = [];
  using db = openState(dir);
  const feeds = [
    ...SPECIAL_ACCOUNTS.map(username => ({ username })),
    ...[...new Set(queries)].map(q => ({ q })),
  ];
  for (const feed of feeds) {
    const key = "username" in feed ? "@" + feed.username : "搜尋 " + feed.q;
    for (const window of pendingWindows(db, key, until)) {
      const problems: string[] = [];
      try {
        for await (const page of client.postPages(feed, { window, seen })) {
          posts.push(...page.posts);
          problems.push(...page.failures);
        }
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
      if (problems.length) failures.push(...problems.map(msg => `${key} [${window.since},${window.until}] ${msg}`));
      else completed.push(window);
    }
  }
  saveBatch(db, dir, posts);
  db.transaction(() => {
    for (const w of completed)
      db.run("DELETE FROM windows WHERE source=? AND since=? AND until=?", [w.source, w.since, w.until]);
  }).immediate();
  if (failures.length) throw new Error(failures.join("\n"));
}

if (import.meta.main) {
  try {
    const args = Bun.argv.slice(2);
    const { values } = parseArgs({
      args: args[0] === "--" ? args.slice(1) : args,
      options: { "backfill-account": { type: "string" } },
    });
    const token = process.env.THREADS_ACCESS_TOKEN;
    const keywords = process.env.THREADS_KEYWORDS ?? Object.keys(townships).map((c) => c.slice(0, -1) + "美食").join(",");
    await scan({
      dir: resolve(import.meta.dir, "../data"),
      client: token ? new ThreadsClient(token) : undefined,
      queries: keywords.split(",").map((q) => q.trim()).filter(Boolean),
      backfillAccount: values["backfill-account"],
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "掃描失敗。");
    process.exitCode = 1;
  }
}
