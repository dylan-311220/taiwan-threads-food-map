import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseShopData, timestamp, type Shop } from "../src/model";
import { otherCounties, townships, type County } from "../src/townships";
import { parsePost, type RawMention, type RawPost } from "./posts";
import { foodTypes } from "./recognition";
import { chronological, normalizeDumps, readDumps } from "./threads-dumps";

const counties = Object.keys(townships) as County[];
const outside = [...new Set(otherCounties.map(c => c.slice(0, -1)))];
const exclusions = ["活動", "美食節", "快閃", "擺攤", "批發", "販售", "團購"];
const food = [...foodTypes, "美食", "夜市", "餐廳", "早午餐", "好吃", "必吃", "推薦"];
const districts = new Map<string, { county: County; township: string }>();
for (const county of counties) for (const [township] of townships[county]) {
  const region = { county, township };
  districts.set(township, region);
  if (township.length > 2) districts.set(township.slice(0, -1), region);
}
// 與 recognition 一樣，遮住路名並優先匹配長地名，避免把安南區拆成南區。
const names = [...districts.keys()].sort((a, b) => b.length - a.length);
const streets = new RegExp(`(?:${names.filter(n => !n.endsWith("區")).join("|")})(?:路|街|大道)`, "gu");
const districtPattern = new RegExp(names.join("|"), "gu");
// 「台中市北區」的北區不是獨立的台南線索。
const fullNames = names.filter(n => n.endsWith("區"));
const outsideAddress = new RegExp(`(?:${outside.join("|")})[縣市]?\\s*(?:${fullNames.join("|")})`, "gu");
const normalize = (s: string) => s.normalize("NFKC").replaceAll("臺", "台");

function dictionary(shops: Shop[]) {
  const terms = [...new Set([...food, ...shops.flatMap(s => s.categories).filter(c => c !== "其他")])];
  const byLabel = new Map<string, Shop[]>();
  for (const shop of shops) for (const label of [shop.name, ...(shop.aliases ?? [])]) {
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label)!.push(shop);
  }
  const labels = [...byLabel].sort(([a], [b]) => b.length - a.length);
  return { terms, labels };
}

function signalsFor(post: RawPost, { terms, labels }: ReturnType<typeof dictionary>) {
  const items = [post, ...post.comments!];
  const text = normalize(items.map(i => i.text).join("\n"));
  const hits = (words: string[]) => words.filter(word => text.includes(word));
  const known = new Map<RawMention, Shop[]>();
  const address = items.map(item => {
    let plain = item.text;
    const matches: Shop[] = [];
    for (const [label, shops] of labels) {
      if (!plain.includes(label)) continue;
      matches.push(...shops);
      plain = plain.replaceAll(label, " ");
    }
    if (matches.length) known.set(item, matches);
    return normalize(plain);
  }).join("\n").replace(streets, " ").replace(outsideAddress, " ").replaceAll("中永和", "中和 永和");

  const explicit = counties.filter(c => text.includes(c.slice(0, -1)));
  const regions = new Set([...address.matchAll(districtPattern)].map(m => districts.get(m[0])!));
  const open = new Set([...explicit, ...[...regions].map(r => r.county)]);
  const [county] = open;
  const [region] = regions;
  const township = region?.township ?? null;
  const closed = hits(outside);
  const excluded = hits(exclusions);
  const foods = hits(terms);
  const shop = known.size > 0 || /店名|店家|門市|地址|營業時間|餐廳|餐館|小館|麵店|早餐店|[「『“"][^」』”"\n]{1,60}[」』”"]/u.test(text);
  const signals = [...open, ...[...regions].map(r => r.township), ...closed, ...foods, ...excluded];
  if (shop) signals.push("店家線索");

  function classify() {
    if (!post.timestamp) return "invalidTimestamp";
    if (closed.length && !open.size) return "nonOpenCounty";
    if (open.size > 1) return "multipleCounties";
    if (regions.size > 1) return "multipleTownships";
    if (closed.length) return "mixedCounties";
    if (excluded.length) return shop ? "exclusionWithShop" : "exclusion";
    if (!open.size) return foods.length ? "foodWithoutRegion" : "noRegion";
    if (!foods.length) return "noFood";
    if (post.comments!.some(c => !c.timestamp)) return "invalidCommentTimestamp";
    return "candidate";
  }
  return { reason: classify(), signals, known, county, township };
}

interface Listing { id: string; author: string }
interface Review extends Listing { url: string; excerpt: string; signals: string[]; reason: string }
interface Candidate extends Listing { county: County; township: string | null }

export function prepare(dumps: unknown[], shops: Shop[], now: number, hours = 24) {
  if (!Number.isFinite(hours) || hours <= 0) throw new Error("--hours 必須為正數。");
  const { posts, inputPosts, orphanComments } = normalizeDumps(dumps);
  const dict = dictionary(shops);
  const raw: RawPost[] = [];
  const review: Review[] = [];
  const candidates: Candidate[] = [];
  const counts = { inputPosts, deduped: posts.length, inWindow: 0, candidates: 0, dropped: 0, review: 0, orphanComments };
  const droppedReasons: Record<string, number> = {};
  function drop(reason: string) {
    counts.dropped++;
    droppedReasons[reason] = (droppedReasons[reason] ?? 0) + 1;
  }

  for (const post of posts) {
    if (post.timestamp) {
      const time = timestamp(post.timestamp);
      if (time < now - hours * 3600000 || time > now) {
        drop("outsideWindow");
        continue;
      }
      counts.inWindow++;
    }
    const { id, author, url, text } = post;
    const { reason, county, township, signals, known } = signalsFor(post, dict);
    if (["nonOpenCounty", "exclusion", "noRegion", "noFood"].includes(reason)) {
      drop(reason);
      continue;
    }
    const flag = (reason: string) => review.push({
      id, author, url, excerpt: Array.from(text.replace(/\s+/gu, " ")).slice(0, 80).join(""), signals, reason,
    });
    if (reason !== "candidate") {
      flag(reason);
      continue;
    }
    for (const [item, matches] of known) {
      const names = new Set(matches.filter(s => s.county === county).map(s => s.name));
      if (names.size) item.shopNames = [...names];
    }
    if (township) {
      const annotation = `（${county}${township}）`;
      if (!text.replaceAll("臺", "台").includes(annotation)) post.text += annotation;
    }
    // 以掃描器的契約做最後檢查，不以數字 ID 杜撰 permalink。
    try {
      const parsed = parsePost(post);
      parsed.comments!.sort(chronological);
      raw.push(parsed);
      candidates.push({ id, author, county, township });
    } catch {
      flag("invalidSource");
    }
  }
  counts.candidates = candidates.length;
  counts.review = review.length;
  const summary = { generatedAt: new Date(now).toISOString(), windowHours: hours, counts, droppedReasons, review, candidates };
  return { raw, summary };
}

if (import.meta.main) {
  try {
    const args = Bun.argv.slice(2);
    const { values } = parseArgs({
      args: args[0] === "--" ? args.slice(1) : args,
      options: {
        input: { type: "string" }, hours: { type: "string", default: "24" }, now: { type: "string" },
        out: { type: "string", default: "data/raw-posts.json" },
        summary: { type: "string", default: "prep-summary.json" },
      },
    });
    if (!values.input) throw new Error("用法：bun run prep -- --input <dir> [--hours 24] [--now <ISO>] [--out <file>] [--summary <file>]");
    const out = resolve(values.out);
    const summaryPath = resolve(values.summary);
    const data = resolve(import.meta.dir, "../data/shops.json");
    if (new Set([out, summaryPath, data]).size !== 3) throw new Error("輸出檔及 shops.json 不能同名。");
    const dumps = readDumps(resolve(values.input), [out, summaryPath, data]);
    const shops = parseShopData(await Bun.file(data).json()).shops;
    const now = values.now === undefined ? Date.now() : timestamp(values.now, "--now");
    const { raw, summary } = prepare(dumps, shops, now, Number(values.hours));
    for (const [path, value] of [[out, raw], [summaryPath, summary]] as const) {
      mkdirSync(dirname(path), { recursive: true });
      const temporary = path + "." + process.pid + ".tmp";
      try {
        writeFileSync(temporary, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" });
        renameSync(temporary, path);
      } finally {
        rmSync(temporary, { force: true });
      }
    }
    console.error(`已寫入 ${raw.length} 篇候選貼文，${summary.review.length} 篇待確認。詳見 ${summaryPath}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "整理貼文失敗。");
    process.exitCode = 1;
  }
}
