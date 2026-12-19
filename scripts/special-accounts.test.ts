import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ShopData } from "../src/model";
import feed from "./fixtures/special-account.json";
import { scan } from "./scan-threads";
import { ThreadsClient } from "./threads-api";

const now = Date.parse(feed.shared.timestamp);
const queries = ["台南美食"];
const account = "zeke_6973";
let dir: string;
const shopsFile = () => Bun.file(join(dir, "shops.json"));
const pendingFile = () => Bun.file(join(dir, "pending-shops.json"));
const readData = async (): Promise<ShopData> => {
  const data = await shopsFile().json();
  data.shops.push(...(await pendingFile().json()).shops);
  return data;
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "threads-scan-"));
  await Bun.write(pendingFile(), JSON.stringify({ updatedAt: feed.old.timestamp, shops: [] }));
  await Bun.write(shopsFile(), JSON.stringify({ updatedAt: feed.old.timestamp, shops: [] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function mockGraph(intercept?: (path: string, url: URL) => Response | undefined) {
  const requests: URL[] = [];
  const delays: number[] = [];
  const pages: Record<string, unknown> = {
    profile_posts: { data: [feed.shared], paging: { cursors: { after: "older" } } },
    "profile_posts/older": { data: [feed.question, feed.old, feed.ordinary] },
    keyword_search: { data: [feed.shared, feed.ordinary, feed.old, {
      ...feed.ordinary, id: "future", timestamp: "2026-12-11T12:00:01Z",
    }] },
    "shared/conversation": {
      data: [feed.sharedReply],
      paging: { next: "https://graph.threads.net/v1.0/shared/conversation?after=more&access_token=fixture" },
    },
    "shared/conversation/more": { data: [feed.sharedReply] },
    "question/conversation": { data: [feed.questionReply] },
    "old/conversation": { data: [feed.oldReply] },
  };
  const client = new ThreadsClient("fixture", async (url, init) => {
    expect(url.origin).toBe("https://graph.threads.net");
    expect(url.searchParams.has("access_token")).toBe(false);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer fixture");
    requests.push(url);
    const path = url.pathname.slice("/v1.0/".length);
    const response = intercept?.(path, url);
    if (response) return response;
    if (path.endsWith("/insights"))
      return Response.json({ data: [{ name: "likes", values: [{ value: 7 }] }] });
    const key = [path, url.searchParams.get("after")].filter(Boolean).join("/");
    if (!(key in pages)) throw new Error("Missing fixture for " + key);
    return Response.json(pages[key]);
  }, async (ms) => { delays.push(ms); });
  return { client, requests, delays };
}

test("掃描只要求文字及統計欄位，忽略貼文與留言夾帶的媒體", async () => {
  const image = "https://example.org/dish.jpg";
  const { client, requests } = mockGraph((path, url) => {
    if (path === "profile_posts") return Response.json({ data: [{ ...feed.shared, media_url: image }] });
    if (path === "keyword_search") return Response.json({ data: [] });
    if (path === "shared/conversation" && !url.searchParams.has("after")) return Response.json({
      data: [{ ...feed.sharedReply, image, photos: [image] }],
      paging: { next: "https://graph.threads.net/v1.0/shared/conversation?after=more&fields=id,media_url" },
    });
  });
  await scan({ dir, client, queries, now });
  for (const url of requests) {
    if (url.pathname.endsWith("/insights")) continue;
    expect(url.searchParams.get("fields")).toBe(url.pathname.endsWith("/conversation")
      ? "id,text,timestamp" : "id,text,timestamp,username,permalink,has_replies");
  }
  expect((await readData()).shops[0].mentions).toBe(2);
  expect(await shopsFile().text()).not.toContain(image);
});

test("手動重掃不保存貼文和留言的媒體，沒有新增提及也會清除舊圖片欄位", async () => {
  const image = "https://example.org/dish.jpg";
  const post = { ...feed.shared, url: feed.shared.permalink, author: feed.shared.username,
    text: feed.shared.text + " " + image + "?size=800",
    media: [{ url: image }], image, comments: [{ ...feed.sharedReply, photoUrl: image }] };
  await Bun.write(join(dir, "raw-posts.json"), JSON.stringify([post]));
  await scan({ dir, queries });
  const clean = await readData();
  expect(clean.shops[0].mentions).toBe(2);
  expect(clean.shops[0].sources[0].summary).toBe(feed.shared.text);
  expect(JSON.stringify(clean)).not.toContain(image);
  const legacy = structuredClone(clean);
  Object.assign(legacy.shops[0], { imageUrl: image });
  Object.assign(legacy.shops[0].sources[0], { photos: [image] });
  await Bun.write(shopsFile(), JSON.stringify(legacy));
  await scan({ dir, queries });
  expect(await readData()).toEqual(clean);
});

test("同一小時內合併指定帳號與搜尋結果，收錄只在留言出現的店家", async () => {
  const { client, requests } = mockGraph();
  await scan({ dir, client, queries, now });
  const listing = requests.filter((url) => ["/v1.0/profile_posts", "/v1.0/keyword_search"].includes(url.pathname));
  expect(listing).toHaveLength(3);
  for (const url of listing) {
    expect(url.searchParams.get("since")).toBe(String(now / 1000 - 3600));
    expect(url.searchParams.get("until")).toBe(String(now / 1000));
    if (url.pathname.endsWith("/profile_posts")) expect(url.searchParams.get("username")).toBe(account);
  }
  expect(requests.filter((url) => url.pathname.endsWith("/shared/insights"))).toHaveLength(1);
  expect(requests.some((url) => /\/(old|future)\//.test(url.pathname))).toBe(false);
  const { shops } = await readData();
  expect(shops).toHaveLength(2);
  expect(shops[0]).toMatchObject({ name: "阿春牛肉麵", mentions: 3, postCount: 2, totalLikes: 14 });
  expect(shops[0].sources[0]).toMatchObject({ kind: "special-account", mentionIds: ["post", "reply:r1"] });
  expect(shops[0].sources[1].kind).toBeUndefined();
  expect(shops[1]).toMatchObject({
    name: "河畔食堂", township: "善化區", mentions: 1,
    sources: [{ author: "@zeke_6973", kind: "special-account", mentionIds: ["reply:r2"] }],
  });
});

test("回補遇到留言權限錯誤時保留游標，重新執行可續掃，全量重播也不重計", async () => {
  const backfill = { dir, queries, backfillAccount: account };
  const interrupted = mockGraph((path) => {
    if (path === "old/conversation") return Response.json({ error: { code: 10 } }, { status: 403 });
  });
  await expect(scan({ ...backfill, client: interrupted.client })).rejects.toThrow("HTTP 403");
  expect((await readData()).shops.map(s => s.name)).toEqual(["阿春牛肉麵", "河畔食堂"]);
  expect((await readData()).shops[0]).toMatchObject({ mentions: 2, postCount: 1 });

  const resumed = mockGraph();
  await scan({ ...backfill, client: resumed.client });
  expect(resumed.requests[0].searchParams.get("after")).toBe("older");
  expect(resumed.requests[0].searchParams.has("since")).toBe(false);
  expect(resumed.requests[0].searchParams.has("until")).toBe(false);
  expect(resumed.requests.some((url) => url.pathname.endsWith("/keyword_search"))).toBe(false);
  const { shops } = await readData();
  expect(shops[0]).toMatchObject({ name: "阿春牛肉麵", mentions: 4, postCount: 2, totalLikes: 14 });
  expect(shops[0].sources[1]).toMatchObject({ kind: "special-account", mentionIds: ["post", "reply:r3"] });
  expect(shops[1]).toMatchObject({ name: "河畔食堂", mentions: 1, postCount: 1 });

  const saved = await shopsFile().text();
  const replay = mockGraph();
  await scan({ ...backfill, client: replay.client });
  expect(replay.requests[0].searchParams.has("after")).toBe(false);
  expect(await shopsFile().text()).toBe(saved);
});

test("留言分頁限流時遵守 Retry-After 並指數退避，只新增尚未匯入的留言", async () => {
  const backfill = { dir, queries, backfillAccount: account };
  await scan({ ...backfill, client: mockGraph().client });
  let attempts = 0;
  const { client, delays } = mockGraph((path, url) => {
    if (path !== "shared/conversation" || !url.searchParams.has("after")) return;
    attempts++;
    if (attempts === 1) return new Response("", { status: 429, headers: { "Retry-After": "3" } });
    if (attempts === 2) return Response.json({ error: { code: 4 } }, { status: 400 });
    return Response.json({ data: [{ ...feed.sharedReply, id: "new" }] });
  });
  await scan({ ...backfill, client });
  expect(delays).toEqual([3000, 2000]);
  const shop = (await readData()).shops[0];
  expect(shop).toMatchObject({ mentions: 5, postCount: 2, totalLikes: 14 });
  expect(shop.sources[0].mentionIds).toEqual(["post", "reply:r1", "reply:new"]);
});

test("歷史來源重新匯入時補上指定帳號標記，保留原有提及與讚數", async () => {
  const media = feed.old;
  const post = { ...media, url: media.permalink, author: "@ZEKE_6973", likes: 7, comments: [feed.oldReply] };
  await Bun.write(join(dir, "raw-posts.json"), JSON.stringify([post]));
  await scan({ dir, queries, now });
  const legacy = await readData();
  delete legacy.shops[0].sources[0].kind;
  await Bun.write(shopsFile(), JSON.stringify(legacy));
  await scan({ dir, queries, now });
  expect((await readData()).shops[0]).toMatchObject({
    mentions: 2, postCount: 1, totalLikes: 7,
    sources: [{ kind: "special-account", mentionIds: ["post", "reply:r3"] }],
  });
});

for (const endpoint of ["profile_posts", "keyword_search"]) {
  test("P1-03、P2-01 同頁單篇失敗仍保留成功貼文，下次重試失敗時段 " + endpoint, async () => {
    const status = endpoint === "profile_posts" ? 403 : 429;
    const mock = (broken: boolean) => mockGraph((path) => {
      if (path === endpoint) return Response.json({ data: [feed.shared, feed.question] });
      if (path === "keyword_search" || path === "profile_posts") return Response.json({ data: [] });
      if (broken && path === "question/conversation") return Response.json({ error: { code: 10 } }, { status });
    });
    await expect(scan({ dir, client: mock(true).client, queries, now })).rejects.toThrow("HTTP " + status);
    expect((await readData()).shops.map(s => s.name)).toEqual(["阿春牛肉麵"]);
    const next = mock(false);
    await scan({ dir, client: next.client, queries, now: now + 3720000 });
    expect(next.requests.some(u => u.pathname.endsWith(endpoint) && Number(u.searchParams.get("since")) <= now / 1000 - 3600)).toBe(true);
    expect((await readData()).shops.map(s => s.mentions)).toEqual([2, 1]);
  });
}

test("P2-01 排程延遲兩分鐘不會漏掉上輪後第一分鐘", async () => {
  await scan({ dir, client: mockGraph().client, queries, now });
  const { client } = mockGraph((path) => {
    if (path === "keyword_search") return Response.json({ data: [{
      ...feed.ordinary, id: "gap", permalink: feed.ordinary.permalink + "gap", timestamp: "2026-12-11T12:01:00Z",
    }] });
  });
  await scan({ dir, client, queries, now: now + 3720000 });
  expect((await readData()).shops[0].postCount).toBe(3);
});

test("P1-04 跨頁回補固定字典，重播及頁面對調結果相同", async () => {
  const run = async (reverse: boolean) => {
    const items = [{ ...feed.shared, text: "善化區推薦阿春。", has_replies: false },
      { ...feed.question, text: "善化區「阿春」", has_replies: false }];
    if (reverse) items.reverse();
    const { client } = mockGraph((path,url) => {
      if (path === "profile_posts") return Response.json(url.searchParams.has("after")
        ? { data: [items[1]] } : { data: [items[0]], paging: { cursors: { after: "page2" } } });
    });
    await scan({ dir, queries, client, backfillAccount: account });
    return shopsFile().text();
  };
  const first = await run(false);
  expect((await readData()).shops[0].mentions).toBe(2);
  expect(await run(true)).toEqual(first);
  await Bun.write(shopsFile(), JSON.stringify({ updatedAt: feed.old.timestamp, shops: [] }));
  expect(await run(true)).toEqual(first);
});

test("權限不足時保留已知讚數", async () => {
  await scan({ dir, queries, now, client: mockGraph().client });
  const { client } = mockGraph(path => {
    if (path.endsWith("/insights")) return Response.json({ error: { code: 10 } }, { status: 403 });
  });
  await scan({ dir, queries, now, client });
  expect((await readData()).shops[0].totalLikes).toBe(14);
});

test("重複游標與跨站分頁會中止回補", async () => {
  for (const next of ["https://other.example/v1.0/profile_posts?after=foreign", "https://graph.threads.net/v1.0/profile_posts?after=older"]) {
    const { client } = mockGraph((path,url) => {
      if (path === "profile_posts" && url.searchParams.has("after"))
        return Response.json({ data: [], paging: { next } });
    });
    await expect(scan({ dir, queries, client, backfillAccount: account })).rejects.toThrow("分頁連結");
  }
});

test("P1-03 失敗貼文後的成功項目也保存，錯誤列出來源與貼文 ID", async () => {
  const { client } = mockGraph(path => {
    if (path === "profile_posts") return Response.json({ data: [feed.question, feed.shared] });
    if (path === "question/conversation") return Response.json({}, { status: 403 });
    if (path === "keyword_search") return Response.json({ data: [] });
  });
  await expect(scan({ dir, queries, client, now })).rejects.toThrow(/zeke_6973.*question/);
  expect((await readData()).shops[0].mentions).toBe(2);
});

test("手動匯入重播、反向及全新目錄寫出相同 JSON，錯誤輸入不覆寫", async () => {
  const input = join(dir, "raw-posts.json");
  const posts = [feed.shared, feed.question, feed.ordinary].map((media, i) => ({
    ...media, url: media.permalink.replace(".com", ".net") + "?ref=test#section", author: media.username,
    text: ["台南市善化區推薦阿春", "台南市新市區「阿春總店」", "台北市文山區「阿春」"][i], likes: 20,
  }));
  const initial = await shopsFile().text();
  await Bun.write(input, JSON.stringify(posts));
  await scan({ dir, queries });
  const snapshot = () => Promise.all([shopsFile().text(), pendingFile().text()]);
  const first = await snapshot();
  expect((await readData()).shops.map(s => s.mentions)).toEqual([2,1]);
  await Bun.write(input, JSON.stringify(posts.reverse()));
  await scan({ dir, queries });
  expect(await snapshot()).toEqual(first);
  await Bun.write(shopsFile(), initial);
  await Bun.write(pendingFile(), initial);
  await scan({ dir, queries });
  expect(await snapshot()).toEqual(first);
  await Bun.write(input, JSON.stringify([{ ...posts[0], author: "@zeke_6973" }]));
  await expect(scan({ dir, queries })).rejects.toThrow("作者");
  expect(await snapshot()).toEqual(first);
});

test("P3-03 API 拒絕數字時間戳且其餘貼文照常寫入", async () => {
  const { client } = mockGraph(path => {
    if (path === "profile_posts") return Response.json({ data: [{...feed.question, timestamp: 0}, feed.shared] });
    if (path === "keyword_search") return Response.json({ data: [] });
  });
  await expect(scan({ dir, client, queries, now })).rejects.toThrow(/question.*timestamp/);
  expect((await readData()).shops[0].mentions).toBe(2);
});

test("候補升級寫檔中斷後，重掃會完成搬移且不重複計數", async () => {
  const input = Bun.file(join(dir, "raw-posts.json"));
  const post = { ...feed.shared, url: feed.shared.permalink, author: feed.shared.username, likes: 7 };
  await Bun.write(input, JSON.stringify([post]));
  await scan({ dir, queries });
  const before = { map: await shopsFile().text(), pending: await pendingFile().text() };
  expect(JSON.parse(before.pending).shops[0].mentions).toBe(1);
  await Bun.write(input, JSON.stringify([{ ...post, comments: [feed.sharedReply] }]));
  await scan({ dir, queries });
  const after = { map: await shopsFile().text(), pending: await pendingFile().text() };
  expect(JSON.parse(after.map).shops[0]).toMatchObject({ mentions: 2, totalLikes: 7 });
  expect(JSON.parse(after.pending).shops).toEqual([]);

  for (const mapAlreadyReplaced of [false, true]) {
    await Bun.write(pendingFile(), before.pending);
    await Bun.write(join(dir, ".scan-state/pending.ready"), after.pending);
    if (!mapAlreadyReplaced) {
      await Bun.write(shopsFile(), before.map);
      await Bun.write(join(dir, ".scan-state/shops.next"), after.map);
    }
    await scan({ dir, queries });
    expect(await shopsFile().text()).toBe(after.map);
    expect(await pendingFile().text()).toBe(after.pending);
    expect(await Bun.file(join(dir, ".scan-state/pending.ready")).exists()).toBe(false);
  }
});
