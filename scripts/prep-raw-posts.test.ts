import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import seed from "../data/shops.json";
import { parseShopData } from "../src/model";
import { prepare } from "./prep-raw-posts";
import { readDumps } from "./threads-dumps";

const now = "2026-12-12T04:00:00Z";
const shops = parseShopData(structuredClone(seed)).shops;
const fixtures = resolve(import.meta.dir, "fixtures/prep");
const post = (id: string, text: string, timestamp = now) => ({
  id, text, timestamp, author: "@prep_test", url: "https://www.threads.com/@prep_test/post/" + id,
});
const prep = (...dumps: unknown[]) => prepare(dumps, shops, Date.parse(now));

test("跨縣市、跨區、中永和、留言衝突及缺少地點均待確認，保留精簡的線索", () => {
  const { raw, summary } = prep([
    post("two", "#高雄美食 #台南美食"),
    post("area", "新北中永和必吃" + "🍵".repeat(90)),
    post("mixed", "新北美食 桃園小吃"),
    post("unknown", "推薦牛肉麵"),
    { ...post("comments", "台北市信義區餐廳"), comments: [{ id: "c", text: "大安區", timestamp: now }] },
  ]);
  expect(raw).toEqual([]);
  expect(summary.review.map(r => [r.id, r.reason])).toEqual([
    ["area", "multipleTownships"], ["comments", "multipleTownships"], ["mixed", "mixedCounties"],
    ["two", "multipleCounties"], ["unknown", "foodWithoutRegion"],
  ]);
  expect(summary.review[0].signals).toEqual(expect.arrayContaining(["中和區", "永和區"]));
  expect(Array.from(summary.review[0].excerpt)).toHaveLength(80);
});

test("未開放地區、無店家線索的活動與批發丟棄，有店家線索的活動待確認", () => {
  const { raw, summary } = prep([
    post("closed", "臺中市北區美食"), post("stall", "台北美食節快閃擺攤活動"),
    post("sale", "高雄甜點批發團購販售"), post("unrelated", "天氣真好"), post("nofood", "台北散步"),
    post("shop", "台北小陳牛肉麵快閃"), post("new", "台南「測試食堂」活動"),
  ]);
  expect(raw).toEqual([]);
  expect(summary.droppedReasons).toEqual({ nonOpenCounty: 1, exclusion: 2, noRegion: 1, noFood: 1 });
  expect(summary.review.map(r => r.reason)).toEqual(["exclusionWithShop", "exclusionWithShop"]);
});

test("缺漏、無時區、無效日期與不合規的來源待確認，視窗含兩端且排除未來", () => {
  const item = (id: string, time?: string) => ({ ...post(id, "台北美食"), timestamp: time });
  const { raw, summary } = prep([
    item("missing"), item("bad", "2026-02-30T04:00:00Z"), item("local", "2026-12-12T12:00:00"),
    item("old", "2026-12-11T03:59:59Z"), item("future", "2026-12-12T04:00:01Z"),
    item("boundary", "2026-12-11T12:00:00+0800"), item("current", now),
    { ...item("source", now), author: "someone_else" },
    { ...item("comment", now), comments: [{ id: "m", text: "早餐" }] },
  ]);
  expect(raw.map(p => p.id)).toEqual(["boundary", "current"]);
  expect(raw[0].likes).toBeUndefined();
  expect(raw[0].text).toBe("台北美食");
  expect(summary.counts).toMatchObject({ inWindow: 4, candidates: 2, dropped: 2, review: 5 });
  expect(summary.droppedReasons).toEqual({ outsideWindow: 2 });
  expect(summary.review.map(r => r.reason)).toEqual([
    "invalidTimestamp", "invalidTimestamp", "invalidTimestamp", "invalidCommentTimestamp", "invalidSource",
  ]);
  expect(() => prepare([], shops, Date.parse(now), 0)).toThrow("--hours");
});

test("依縣市填入完整名稱或別名，避開重疊短名、路名與重複註記，不採用輸入猜測", () => {
  const { raw } = prep([
    post("alias", "中山區推薦福大蒸餃館"),
    post("long", "台南市安南區中山路咖啡（台南市安南區）"),
    { ...post("new", "板橋推薦「新餐廳」"), shopNames: ["猜測"] },
    post("other", "高雄推薦小陳牛肉麵"),
  ]);
  expect(raw[0].shopNames).toEqual(["福大蒸餃"]);
  expect(raw[1].text).toBe("台南市安南區中山路咖啡（台南市安南區）");
  expect(raw[2].text).toBe("板橋推薦「新餐廳」（新北市板橋區）");
  expect(raw.slice(2).every(p => !p.shopNames)).toBe(true);
});

test("跨檔合併、留言歸屬與去重不依賴順序，正確處理大 ID 及 UTC 時間", () => {
  const dumps = readDumps(fixtures, []);
  const result = prep(...dumps);
  expect(prep(...dumps.reverse())).toEqual(result);
  const { raw, summary } = result;
  expect(summary.counts).toEqual({
    inputPosts: 3, deduped: 2, inWindow: 2, candidates: 2, dropped: 0, review: 0, orphanComments: 1,
  });
  expect(raw[0]).toMatchObject({
    id: "new", timestamp: "2026-12-12T00:00:00.000Z", text: "推薦「測試小巷牛肉湯」（台南市善化區）", likes: 1231,
  });
  expect(raw[0].shopNames).toBeUndefined();
  expect(raw[1]).toMatchObject({
    id: "1234567890123456789", author: "@prep_test", url: "https://www.threads.com/@prep_test/post/PrepKnown",
    text: "台北信義區推薦小陳牛肉麵（台北市信義區）", shopNames: ["小陳牛肉麵"], likes: 15,
  });
  expect(raw[1].comments!.map(c => c.id)).toEqual(["b", "a"]);
  expect(raw[1].comments![0].shopNames).toEqual(["小陳牛肉麵"]);
  expect(prep(raw).raw).toEqual(raw);
});

test("帳號回覆與有父貼文的回覆分開處理，留言能提供餐飲線索", () => {
  const { raw } = prep({ replies: [post("profile", "台南市")] }, { data: [
    { id: "nested", replied_to: { id: "reply" }, text: "甜點", timestamp: now },
    { id: "reply", parentId: "profile", text: "善化區", timestamp: now },
  ] });
  expect(raw[0].text).toBe("台南市（台南市善化區）");
  expect(raw[0].comments!.map(c => c.id)).toEqual(["nested", "reply"]);
});

test("只有 ID 的留言容器能跨檔配對，自訂時窗依貼文時間篩選", () => {
  const dumps = [
    { id: "root", comments: { edges: [{ node: { id: "comment", content: { text: "左營區美食" }, timestamp: now } }] } },
    { results: [{ ...post("root", "高雄", "2026-12-12T02:30:00Z"), likes: { count: 0 } }] },
  ];
  expect(prep(...dumps).raw[0]).toMatchObject({ text: "高雄（高雄市左營區）", likes: 0 });
  expect(prepare(dumps, shops, Date.parse(now), 1).summary.droppedReasons).toEqual({ outsideWindow: 1 });
});

test("CLI：在隔離目錄執行 prep、scan 及重掃，只更新店家副本", async () => {
  const root = resolve(import.meta.dir, "..");
  const tmp = mkdtempSync(join(tmpdir(), "prep-scan-"));
  try {
    mkdirSync(join(tmp, "data"));
    for (const path of ["package.json", "data/shops.json", "scripts"])
      cpSync(join(root, path), join(tmp, path), { recursive: true });
    for (const path of ["src", "node_modules"]) symlinkSync(join(root, path), join(tmp, path));
    const run = (...args: string[]) => {
      const result = Bun.spawnSync([process.execPath, "run", ...args], {
        cwd: tmp, env: { ...process.env, THREADS_ACCESS_TOKEN: "" },
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
    };
    run("prep", "--", "--input", "scripts/fixtures/prep", "--now", now);
    expect((await Bun.file(join(tmp, "prep-summary.json")).json()).counts.candidates).toBe(2);
    run("scan");
    const file = join(tmp, "data/shops.json");
    const first = await Bun.file(file).text();
    const data = parseShopData(JSON.parse(first));
    expect(data.shops).toHaveLength(shops.length + 1);
    expect(data.shops.at(-1)).toMatchObject({ name: "測試小巷牛肉湯", county: "台南市", township: "善化區", totalLikes: 1231 });
    const known = data.shops.find(s => s.name === "小陳牛肉麵")!;
    expect(known.sources.at(-1)?.mentionIds).toEqual(["post", "reply:b"]);
    run("scan");
    expect(await Bun.file(file).text()).toBe(first);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
