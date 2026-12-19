import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import published from "../data/shops.json";
import pending from "../data/pending-shops.json";
import { parseShopData } from "../src/model";
import { otherCounties, townships } from "../src/townships";
import { prepare } from "./prep-raw-posts";
import { mergePosts } from "./scan-threads";
import { readDumps } from "./threads-dumps";

const seed = { ...published, shops: [...published.shops, ...pending.shops] };
const now = "2026-12-12T04:00:00Z";
const shops = parseShopData(structuredClone(seed)).shops;
const fixtures = resolve(import.meta.dir, "fixtures/prep");
const post = (id: string, text: string, timestamp = now) => ({
  id, text, timestamp, author: "@prep_test", url: "https://www.threads.com/@prep_test/post/" + id,
});
const prep = (...dumps: unknown[]) => prepare(dumps, shops, Date.parse(now));

test("同名行政區及單寫新竹需確認，縣市與行政區的線索可分布在貼文和留言", () => {
  const ambiguous = ["中山區", "中山", "中正區", "大安區", "信義區", "東區", "北區", "南區", "新竹"];
  const { raw, summary } = prep([
    ...ambiguous.map((area, i) => post("a" + i, area + "推薦福大蒸餃館")),
    post("conflict", "新竹市竹北市美食"),
    post("both", "新竹縣和新竹市美食"),
    { ...post("reply", "中山區咖啡"), comments: [{ id: "c", text: "基隆市", timestamp: now }] },
  ]);
  expect(summary.review).toHaveLength(ambiguous.length + 2);
  expect(summary.review.every(r => r.reason === "multipleCounties")).toBe(true);
  expect(summary.review[0].signals).toEqual(expect.arrayContaining(["中山區", "台北市", "基隆市"]));
  expect(raw.map(p => p.text)).toEqual(["中山區咖啡（基隆市中山區）"]);
});

test("開放地區全名與簡稱可提供唯一位置，桃園市名不等於桃園區", () => {
  const cases: [string, string, string | null][] = [
    ["台中市西區", "台中市", "西區"], ["臺中市北區", "台中市", "北區"],
    ["台中西區", "台中市", "西區"], ["台中大安", "台中市", "大安區"],
    ["基隆市仁愛區", "基隆市", "仁愛區"], ["基隆信義區", "基隆市", "信義區"],
    ["新竹縣竹北市", "新竹縣", "竹北市"], ["新竹竹東", "新竹縣", "竹東鎮"],
    ["新竹北區", "新竹市", "北區"], ["新竹市東區", "新竹市", "東區"],
    ["桃園市", "桃園市", null], ["桃園", "桃園市", null], ["桃園區", "桃園市", "桃園區"],
    ["桃園中壢區", "桃園市", "中壢區"], ["竹北市", "新竹縣", "竹北市"],
    ["台北信義區基隆路", "台北市", "信義區"], ["台南中西區", "台南市", "中西區"],
    ["高雄路竹", "高雄市", "路竹區"],
    ["彰化", "彰化縣", null], ["員林", "彰化縣", "員林市"], ["南投", "南投縣", null],
    ["花蓮", "花蓮縣", null], ["台東", "台東縣", null], ["臺東市", "台東縣", "台東市"],
    ["成功鎮", "台東縣", "成功鎮"], ["東河鄉", "台東縣", "東河鄉"],
    ["彰化員林成功路", "彰化縣", "員林市"],
  ];
  for (const [county, areas] of Object.entries(townships))
    for (const [area] of areas) cases.push([county + area, county, area]);
  const inputs = cases.map(([area], i) => post(String(i), area + "美食"));
  const { summary, raw } = prep(inputs);
  expect(summary.review).toEqual([]);
  expect(summary.candidates).toHaveLength(inputs.length);
  for (const { id, county, township } of summary.candidates)
    expect([county, township], inputs[Number(id)].text).toEqual(cases[Number(id)].slice(1));
  expect(prep(raw).raw).toEqual(raw);
});

test("彰化、南投、花蓮、台東候選可匯入，跨縣市同名店重掃不重計", () => {
  const places = [
    ["彰化縣", "員林市"], ["南投縣", "埔里鎮"], ["花蓮縣", "花蓮市"], ["台東縣", "台東市"],
  ];
  const { raw, summary } = prep(places.map(([county, town], i) => ({
    ...post(String(i), county + town + "推薦「測試咖啡」"), likes: 5,
  })));
  expect(summary.candidates.map(c => [c.county, c.township])).toEqual(places);
  const data = parseShopData({ updatedAt: now, shops: [] });
  mergePosts(data, raw);
  mergePosts(data, [...raw].reverse());
  expect(data.shops.map(s => [s.county, s.township])).toEqual(places);
  expect(data.shops.every(s => s.mentions === 1 && s.totalLikes === 5)).toBe(true);
});

test("同名簡稱需確認，縣市線索決定仁愛、信義的完整鄉區名", () => {
  const { raw, summary } = prep([
    post("a", "仁愛美食"), post("b", "信義美食"),
    post("c", "南投仁愛美食"), post("d", "南投信義美食"),
    post("e", "基隆仁愛美食"), post("f", "台北信義美食"),
  ]);
  expect(summary.review.map(r => [r.id, r.reason])).toEqual([["a", "multipleCounties"], ["b", "multipleCounties"]]);
  expect(summary.candidates.map(c => [c.county, c.township])).toEqual([
    ["南投縣", "仁愛鄉"], ["南投縣", "信義鄉"], ["基隆市", "仁愛區"], ["台北市", "信義區"],
  ]);
  expect(prep(raw).raw).toEqual(raw);
});

test("其餘縣市仍排除，開放與未開放地名混寫需確認", () => {
  const { raw, summary } = prep([
    ...otherCounties.map((county, i) => post(String(i), county + "美食")),
    post("mixed", "台中市西區與雲林美食"),
    post("open", "台中市西區與彰化美食"),
  ]);
  expect(raw).toEqual([]);
  expect(summary.droppedReasons).toEqual({ nonOpenCounty: 9 });
  expect(summary.review.map(r => r.reason)).toEqual(["mixedCounties", "multipleCounties"]);
});

test("prep 和 scan 區分引號內店名與地區，桃園區不殘留在店名前", () => {
  const { raw } = prep([
    post("a", "基隆市仁愛區推薦「和平咖啡」"),
    post("b", "桃園市桃園區阿春咖啡"),
    post("c", "新竹縣竹北市推薦「中山咖啡」"),
    post("d", "新竹市東區推薦「中山咖啡」"),
    post("e", "台中市西區推薦「中山咖啡」"),
  ]);
  const data = parseShopData({ updatedAt: now, shops: [] });
  mergePosts(data, raw);
  expect(data.shops.map(s => [s.county, s.township, s.name])).toEqual([
    ["基隆市", "仁愛區", "和平咖啡"],
    ["桃園市", "桃園區", "阿春咖啡"],
    ["新竹縣", "竹北市", "中山咖啡"],
    ["新竹市", "東區", "中山咖啡"],
    ["台中市", "西區", "中山咖啡"],
  ]);
});

test("跨縣市、跨區、中永和、留言衝突及缺少地點均待確認，保留精簡的線索", () => {
  const { raw, summary } = prep([
    post("two", "#高雄美食 #台南美食"),
    post("area", "新北中永和必吃" + "🍵".repeat(90)),
    post("mixed", "新北美食 苗栗小吃"),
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
    post("closed", "嘉義市東區美食"), post("stall", "台北美食節快閃擺攤活動"),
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
    post("alias", "台北市中山區推薦福大蒸餃館"),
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

test("post_groups 留言形狀解析、post_id/media_id 歸屬、comment_id 去重、orphan 與重跑冪等", () => {
  const commentTs = Math.floor(Date.parse("2026-12-12T03:00:00Z") / 1000);
  const laterTs = Math.floor(Date.parse("2026-12-12T03:30:00Z") / 1000);
  const postsDump = [
    post("18117662240465409", "台北美食推薦"),
    post("18117662240465410", "好喝咖啡"),
  ];
  const commentsDumpA = {
    post_groups: [
      {
        media_id: "18117662240465409",
        total_count: 2,
        has_next_page: false,
        end_cursor: null,
        comments: [
          {
            comment_id: "c1",
            comment_text: "大安區",
            comment_url: "https://www.threads.net/t/Dg9IAJsGo2W",
            author_username: "user_a",
            created_at: "2026-12-11 19:00:00",
            created_at_ts: commentTs,
            parent_id: "18117662240465409",
            post_id: "18117662240465409",
            is_direct_reply: true,
            like_count: 2,
          },
          {
            comment_id: "c2",
            comment_text: "推小陳牛肉麵",
            comment_url: "https://www.threads.net/t/Dg9IAJsGo2X",
            author_username: "user_b",
            created_at: "2026-12-11 19:30:00",
            created_at_ts: laterTs,
            parent_id: "missing_parent_comment",
            post_id: "18117662240465409",
            is_direct_reply: false,
            like_count: 1,
          },
        ],
      },
      {
        // 只靠 group.media_id 歸屬（留言本身不含 post_id），同名行政區無縣市應進 review
        media_id: "18117662240465410",
        total_count: 1,
        has_next_page: false,
        end_cursor: null,
        comments: [
          {
            comment_id: "c3",
            comment_text: "這家在中山區",
            comment_url: "https://www.threads.net/t/Dg9IAJsGo2Y",
            author_username: "user_c",
            created_at: "2026-12-11 19:00:00",
            created_at_ts: commentTs,
            is_direct_reply: true,
            like_count: 0,
          },
        ],
      },
      {
        // 找不到母貼文的留言計入 orphanComments
        media_id: "99999999999999999",
        total_count: 1,
        has_next_page: false,
        end_cursor: null,
        comments: [
          {
            comment_id: "orphan1",
            comment_text: "台南牛肉湯",
            comment_url: "https://www.threads.net/t/Dg9IAJsGo2Z",
            author_username: "user_d",
            created_at: "2026-12-11 19:00:00",
            created_at_ts: commentTs,
            parent_id: "99999999999999999",
            post_id: "99999999999999999",
            is_direct_reply: true,
            like_count: 0,
          },
        ],
      },
    ],
  };
  // 重複的 comment_id（含更長文字）與重複 orphan，測試去重與順序無關
  const commentsDumpB = {
    post_groups: [
      {
        media_id: "18117662240465409",
        comments: [
          {
            comment_id: "c1",
            comment_text: "在大安區超推",
            comment_url: "https://www.threads.net/t/Dg9IAJsGo2W",
            author_username: "user_a",
            created_at: "2026-12-11 19:00:00",
            created_at_ts: commentTs,
            parent_id: "18117662240465409",
            post_id: "18117662240465409",
            is_direct_reply: true,
            like_count: 2,
          },
        ],
      },
      {
        media_id: "99999999999999999",
        comments: [
          {
            comment_id: "orphan1",
            comment_text: "台南牛肉湯",
            created_at_ts: commentTs,
            post_id: "99999999999999999",
          },
        ],
      },
    ],
  };

  const first = prep(postsDump, commentsDumpA, commentsDumpB);
  const second = prep(commentsDumpB, commentsDumpA, postsDump);
  expect(second).toEqual(first);

  expect(first.summary.counts).toEqual({
    inputPosts: 2, deduped: 2, inWindow: 2, candidates: 1, dropped: 0, review: 1, orphanComments: 1,
  });
  expect(first.raw).toHaveLength(1);
  expect(first.raw[0].text).toBe("台北美食推薦（台北市大安區）");
  expect(first.raw[0].comments).toEqual([
    { id: "c1", text: "在大安區超推", timestamp: "2026-12-12T03:00:00.000Z", shopNames: undefined },
    { id: "c2", text: "推小陳牛肉麵", timestamp: "2026-12-12T03:30:00.000Z", shopNames: ["小陳牛肉麵"] },
  ]);
  expect(first.summary.review.map(r => [r.id, r.reason])).toEqual([["18117662240465410", "multipleCounties"]]);
  // 再用輸出重跑仍冪等
  expect(prep(first.raw).raw).toEqual(first.raw);
});

test("CLI：在隔離目錄執行 prep、scan 及重掃，只更新店家副本", async () => {
  const root = resolve(import.meta.dir, "..");
  const tmp = mkdtempSync(join(tmpdir(), "prep-scan-"));
  try {
    mkdirSync(join(tmp, "data"));
    for (const path of ["package.json", "data/shops.json", "data/pending-shops.json", "scripts"])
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
    expect(data.shops).toHaveLength(published.shops.length);
    const waiting = Bun.file(join(tmp, "data/pending-shops.json"));
    const initial = await waiting.text();
    const candidates = parseShopData(JSON.parse(initial));
    expect(candidates.shops).toHaveLength(pending.shops.length + 1);
    const candidate = candidates.shops.at(-1)!;
    expect(candidate).toMatchObject({ name: "測試小巷牛肉湯", county: "台南市", township: "善化區", totalLikes: 1231 });
    const known = data.shops.find(s => s.name === "小陳牛肉麵")!;
    expect(known.sources.at(-1)?.mentionIds).toEqual(["post", "reply:b"]);
    run("scan");
    expect(await Bun.file(file).text()).toBe(first);
    expect(await waiting.text()).toBe(initial);

    candidate.aliases = ["小巷測試分店"];
    await Bun.write(waiting, JSON.stringify(candidates));
    const input = join(tmp, "input");
    mkdirSync(input);
    for (const [id, name, mentions] of [["second", candidate.aliases[0], 2], ["third", candidate.name, 3]] as const) {
      await Bun.write(join(input, "posts.json"), JSON.stringify([{ ...post(id, "台南市善化區推薦" + name), likes: 9 }]));
      run("prep", "--", "--input", input, "--now", now);
      expect((await Bun.file(join(tmp, "data/raw-posts.json")).json())[0].shopNames).toEqual([candidate.name]);
      run("scan");
      const promoted = parseShopData(await Bun.file(file).json()).shops.filter(s => s.id === candidate.id);
      expect(promoted).toHaveLength(1);
      expect(promoted[0]).toMatchObject({ aliases: candidate.aliases, mentions, totalLikes: 1231 + 9 * (mentions - 1) });
      expect(promoted[0].sources[0]).toEqual(candidate.sources[0]);
      expect(parseShopData(await waiting.json()).shops.some(s => s.id === candidate.id)).toBe(false);
      const saved = await Bun.file(file).text();
      run("scan");
      expect(await Bun.file(file).text()).toBe(saved);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
