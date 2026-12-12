// 固定歷史提及與讚數，避免每小時更新的 shops.json 改變回補測試的起點。
import seed from "./fixtures/seed-shops.json";
import { townships } from "../src/townships";
import { expect, test } from "bun:test";
import { mergePosts, type RawPost } from "./scan-threads";
import type { ShopData } from "../src/model";

const time = "2026-12-11T03:00:00Z";
const base: RawPost = {
  id: "root",
  url: "https://www.threads.com/@food/post/abc",
  author: "@food",
  timestamp: time,
  text: "臺南市善化區，大推「阿春牛肉麵」！",
  likes: 12,
  comments: [{ id: "r1", text: "阿春牛肉麵", timestamp: "2026-12-11T04:00:00Z" }],
};

test("重掃、更新讚數及追加留言，依來源與留言 ID 合併", () => {
  const data: ShopData = { updatedAt: time, shops: [] };
  mergePosts(data, [base, base]);
  expect(data.shops).toHaveLength(1);
  const shop = data.shops[0];
  expect(shop).toMatchObject({ name: "阿春牛肉麵", mentions: 2, postCount: 1, totalLikes: 12 });
  mergePosts(data, [
    {
      ...base,
      likes: 11,
      url: "https://www.threads.net/@food/post/abc?x=1",
      comments: [{ id: "r2", text: "阿春牛肉麵", timestamp: "2026-12-11T05:00:00Z" }],
    },
  ]);
  expect(shop).toMatchObject({
    mentions: 3,
    postCount: 1,
    totalLikes: 11,
    lastMentionedAt: "2026-12-11T05:00:00.000Z",
  });
  mergePosts(data, [{ ...base, id: "p2", url: "https://www.threads.com/@other/post/def", author: "@other", comments: [] }]);
  expect(shop).toMatchObject({ mentions: 4, postCount: 2, totalLikes: 23 });
  expect(shop.sources).toHaveLength(2);
});

test("種子快照保留估計值，新增留言及讚數可獨立更新", () => {
  const data: ShopData = {
    updatedAt: time,
    shops: [
      {
        id: "seed",
        name: "阿春牛肉麵",
        county: "台南市",
        township: "善化區",
        lat: 23.1,
        lng: 120.3,
        categories: ["牛肉麵"],
        mentions: 6,
        postCount: 1,
        totalLikes: 12,
        lastMentionedAt: time,
        sources: [{ url: base.url, author: "@food", summary: "推薦阿春牛肉麵。" }],
        note: "",
      },
    ],
  };
  mergePosts(data, [{ ...base, likes: 14 }]);
  expect(data.shops[0]).toMatchObject({ mentions: 7, postCount: 1, totalLikes: 14 });
  const once = JSON.stringify(data);
  mergePosts(data, [{ ...base, likes: 14 }]);
  expect(JSON.stringify(data)).toBe(once);
});

test("同縣市同名異區合併，多地區與未開放縣市不匯入", () => {
  const data: ShopData = { updatedAt: time, shops: [] };
  const posts = [
    "新北市板橋區推薦阿春牛肉麵。",
    "新店區 推薦「阿春牛肉麵」",
    "高雄市信義區推薦「阿春牛肉麵」",
    "屏東縣三民路推薦「阿春牛肉麵」",
    "台北市大安區與信義區推薦「阿春牛肉麵」",
  ].map((text, i) => ({ ...base, text, id: String(i), url: base.url + i, comments: [] }));
  mergePosts(data, posts);
  expect(data.shops).toHaveLength(1);
  expect(data.shops[0]).toMatchObject({ county: "新北市", mentions: 2, postCount: 2 });
});

test("高雄貼文與留言可辨識區名簡稱，店名裡的三民路不會蓋過鳳山區", () => {
  const data: ShopData = { updatedAt: time, shops: [] };
  mergePosts(data, [{
    ...base,
    text: "高雄鳳山區推薦「三民路早餐之家」。",
    comments: [
      { id: "1", text: "三民路早餐之家", timestamp: time },
      { id: "2", text: "鹽埕推薦「堀江麵」。", timestamp: time },
    ],
  }]);
  expect(data.shops.map(({ county, township, name, mentions }) => [county, township, name, mentions])).toEqual([
    ["高雄市", "鳳山區", "三民路早餐之家", 2],
    ["高雄市", "鹽埕區", "堀江麵", 1],
  ]);
});


function dataset(): ShopData { return structuredClone(seed) as ShopData; }
function example(text: string, id = "one"): RawPost {
  return { ...base, id, url: "https://www.threads.com/@food/post/" + id, text, likes: 20, comments: [] };
}
function collect(posts: RawPost[]) {
  const data: ShopData = { updatedAt: time, shops: [] };
  mergePosts(data, posts);
  return data;
}

test("P1-01 首次回補舊來源不重計，多店共用貼文只更新讚數差額", () => {
  const data = dataset();
  const shop = data.shops.find(s => s.name === "鬍鬚忠牛肉湯")!;
  const other = data.shops.find(s => s.name === "富霸王")!;
  const source = shop.sources.find(s => s.url.endsWith("DgXn5vsoESg"))!;
  const post = { ...example("台南市中西區「鬍鬚忠牛肉湯」"), url: source.url,
    author: source.author, likes: 7983, timestamp: shop.lastMentionedAt };
  mergePosts(data, [post]);
  expect(shop).toMatchObject({ mentions: 2, totalLikes: 8459, postCount: 2 });
  expect(other.totalLikes).toBe(8805);
  const once = JSON.stringify(data);
  mergePosts(data, [post]);
  expect(JSON.stringify(data)).toEqual(once);
  mergePosts(data, [{ ...post, likes: 7980 }]);
  expect(shop.totalLikes).toBe(8456);
  mergePosts(data, [{ ...post, likes: 7984, comments: [
    { id: "new", text: "推鬍鬚忠牛肉湯", timestamp: "2026-12-12T00:00:00Z" },
  ] }]);
  expect(shop).toMatchObject({ mentions: 3, totalLikes: 8460 });
});

test("P1-01 無法拆分的舊總讚數在取得所有基準前保留，不能從零累加", () => {
  const data = collect([example("善化區「阿春」"), example("善化區「阿春」", "two")]);
  const shop = data.shops[0];
  shop.sources = shop.sources.map(({ url, author, summary }) => ({ url, author, summary }));
  shop.mentions = 5;
  mergePosts(data, [{ ...example("善化區「阿春」"), likes: 18, comments: [
    { id: "r", text: "推阿春", timestamp: time },
  ] }]);
  expect(shop).toMatchObject({ mentions: 5, totalLikes: 40 });
  mergePosts(data, [{ ...example("善化區「阿春」", "two"), likes: 23 }]);
  expect(shop).toMatchObject({ mentions: 5, totalLikes: 41 });
});

test("P1-02 空白、純標點和空店名不會建立或命中", () => {
  const bad = [example("台北市中山區「  」"), example("台北市中山區我只是在散步", "walk"),
    { ...example("台北市中山區", "invalid"), shopNames: ["　", "！ 。"] }];
  const data = collect(bad);
  mergePosts(data, bad);
  expect(data.shops).toHaveLength(0);
  const old = collect([example("台北市中山區「測試」")]);
  old.shops[0].name = "";
  mergePosts(old, [bad[1]]);
  expect(old.shops[0].mentions).toBe(1);
});

test("P1-04 正序、逆序、多次重播的整份 JSON 相同，包含初次未標記的店名", () => {
  const posts = [example("台南市善化區推薦阿春。"), example("台南市善化區推薦「阿春」。", "two"),
    example("板橋區「小明」", "three")];
  const a = collect(posts);
  expect(a.shops.find(s => s.name === "阿春")).toMatchObject({ mentions: 2, totalLikes: 40, postCount: 2 });
  const original = JSON.stringify(a);
  expect(JSON.stringify(collect([...posts].reverse()))).toBe(original);
  mergePosts(a, [posts[1], posts[0], posts[2]]);
  expect(JSON.stringify(a)).toBe(original);
});

test("P2-03 同縣市跨區以正規化店名合併，保留不同縣市", () => {
  const posts = [example("台北市中山區「ＡＢ・阿春 總店」"), example("台北市大安區「ab阿春」", "b"),
    example("台北市信義區「AB-阿春（本店）」", "c"), example("新北市永和區「ab阿春」", "d")];
  const data = collect(posts);
  expect(data.shops).toHaveLength(2);
  expect(data.shops.find(s => s.county === "台北市")?.mentions).toBe(3);
  expect(collect([...posts].reverse())).toEqual(data);
  const before = JSON.stringify(data);
  mergePosts(data, posts);
  expect(JSON.stringify(data)).toEqual(before);
});

test("P2-03 長店名只命中一次，獨立短名可命中，別名併回原店", () => {
  const data = dataset();
  const count = data.shops.length;
  const find = (name: string) => data.shops.find(s => s.name === name)!;
  const posts = [example("台北市中山區推薦「福大蒸餃」"), example("善化區推「順福牛肉湯」", "alias"),
    example("台北市文山區推薦十一香牛肉麵。", "long")];
  mergePosts(data, posts);
  expect(find("福大").mentions).toBe(1);
  expect(find("福大蒸餃").mentions).toBe(4);
  expect(find("十一香").mentions).toBe(7);
  expect(find("十一香牛肉麵").mentions).toBe(3);
  expect(find("福順牛肉湯").mentions).toBe(4);
  expect(data.shops.length).toBe(count);
  mergePosts(data, [example("台北市中山區「福大蒸餃」和福大", "both")]);
  expect(find("福大").mentions).toBe(2);
  expect(find("福大蒸餃").mentions).toBe(5);
});

test("同名行政區需縣市佐證，留言可沿用主文縣市，跨縣市同名店分開且重掃不重計", () => {
  const posts = [
    ...["中山區", "中正", "信義區", "大安區", "東區", "北區", "南區", "中永和",
      "新竹", "新竹市竹北市", "嘉義市東區"].map((place, i) => example(place + "「測試咖啡」", "x" + i)),
    example("台北市中山區「測試咖啡」", "taipei"),
    { ...example("基隆美食", "keelung"), comments: [{ id: "c", text: "中山區「測試咖啡」", timestamp: time }] },
    { ...example("新竹市北區", "city"), comments: [{ id: "c", text: "新竹推「測試咖啡」", timestamp: time }] },
    example("新竹縣竹北市「測試咖啡」", "county"),
    example("臺中西區「測試咖啡」", "taichung"),
    example("桃園中壢「測試咖啡」", "taoyuan"),
    example("桃園市「未指明地點咖啡」", "noTown"),
  ];
  const data = collect(posts);
  expect(data.shops.map(s => s.county + s.township).sort()).toEqual([
    "台北市中山區", "基隆市中山區", "新竹市北區", "新竹縣竹北市", "台中市西區", "桃園市中壢區",
  ].sort());
  expect(data.shops.every(s => s.mentions === 1 && s.totalLikes === 20)).toBe(true);
  const saved = structuredClone(data);
  mergePosts(data, [...posts].reverse());
  expect(data).toEqual(saved);
});

test("掃描略過無縣市的同名簡稱，留言沿用縣市後選對鄉或區", () => {
  const data = collect([
    example("仁愛推薦「待確認咖啡」", "unknown"),
    example("信義推薦「待確認小吃」", "ambiguous"),
    { ...example("南投美食", "nantou"), comments: [
      { id: "1", text: "仁愛推薦「山景咖啡」", timestamp: time },
      { id: "2", text: "信義推薦「山景小吃」", timestamp: time },
    ] },
    example("基隆仁愛推薦「港邊咖啡」", "keelung"),
  ]);
  expect(data.shops.map(s => [s.county, s.township, s.name])).toEqual([
    ["基隆市", "仁愛區", "港邊咖啡"], ["南投縣", "仁愛鄉", "山景咖啡"], ["南投縣", "信義鄉", "山景小吃"],
  ]);
});

test("P2-02 全部開放鄉鎮市區全名皆可辨識，留言排除店名內地名後沿用主文", () => {
  for (const [county, areas] of Object.entries(townships)) for (const [town] of areas) {
    const result = collect([example(county + town + "推薦「阿春牛肉麵」")]);
    expect(result.shops.map(s => [s.county, s.township]), county + town).toEqual([[county, town]]);
  }
  const data = collect([{ ...example("台北市南港區，吃什麼？"), comments: [
    { id: "1", text: "我推「永和豆漿」。", timestamp: time },
    { id: "2", text: "南港區、信義區「其他店」", timestamp: time },
  ] }]);
  expect(data.shops.map(s => s.name)).toEqual(["永和豆漿"]);
  expect(data.shops[0].township).toBe("南港區");
});

test("P2-14 拒絕冒名、帳密及連接埠，統一網址、移除查詢及片段", () => {
  expect(() => collect([{ ...base, author: "@zeke_6973" }])).toThrow();
  for (const host of ["a:b@threads.com", "threads.net:9000", "threads.com.example.org"]) {
    expect(() => collect([{ ...base, url: "https://" + host + "/@food/post/abc" }])).toThrow();
  }
  const data = collect([{ ...base, url: "https://threads.net/@Food/post/abc/?tracking=x#id" }, base]);
  expect(data.shops[0].sources.map(s => s.url)).toEqual([base.url]);
});

test("P3-03 只接受帶時區的有效日期，同一時間一律儲存 UTC", () => {
  for (const timestamp of [0, undefined, "2026-02-30T03:00:00Z", "2026-12-11T03:00:00"]) {
    expect(() => collect([{ ...base, timestamp: timestamp as string }])).toThrow();
  }
  expect(collect([{ ...base, timestamp: "2026-12-11T11:00:00+0800" }])).toEqual(collect([base]));
});

test("P1-01 多來源舊格式第一次回補可從其他店推導逐篇基準", () => {
  const data = dataset();
  for (const s of data.shops) {
    s.sources = s.sources.map(({ url, author, summary, kind }) => ({ url, author, summary, kind }));
    delete s.unallocatedLikes;
    delete s.unallocatedMentions;
  }
  const shop = data.shops.find(s => s.name === "鬍鬚忠牛肉湯")!;
  const source = shop.sources.find(s => s.url.endsWith("DgXn5vsoESg"))!;
  mergePosts(data, [{ ...example("台南市中西區「鬍鬚忠牛肉湯」"), ...source, likes: 7983 }]);
  expect(shop.sources.map(s => s.likes).sort()).toEqual([476, 7983]);
  expect(shop).toMatchObject({ mentions: 2, totalLikes: 8459, postCount: 2 });
});

test("跨貼文及留言的正規化與別名都與輸入順序無關", () => {
  const first = { ...example("台北市中山區「ＡＢ・餐廳」", "xyz"), comments: [
    { id: "z", timestamp: time, text: "推AB餐廳" }, { id: "a", timestamp: time, text: "AB-餐廳總店" },
  ] };
  const second = example("台北市大安區「AB餐廳本店」", "abc");
  const posts = [second, { ...first, comments: [...first.comments].reverse() }];
  const data = collect([first, second]);
  expect(data.shops).toHaveLength(1);
  expect(data.shops[0].mentions).toBe(4);
  const saved = JSON.stringify(data);
  expect(JSON.stringify(collect(posts))).toEqual(saved);
  mergePosts(data, posts);
  expect(JSON.stringify(data)).toEqual(saved);
});

test("P2-02、P2-03 已知店名裡的地名不改變留言地區，單寫縣市可命中舊店", () => {
  const data = dataset();
  const shop = data.shops.find(s => s.name === "永和豆漿")!;
  const count = shop.mentions;
  mergePosts(data, [{...example("台北市南港區，早餐吃什麼？"), comments: [
    { id: "yes", timestamp: time, text: "我推永和豆漿" },
    { id: "no", timestamp: time, text: "南港區或信義區的永和豆漿" },
  ] }, example("台北市「永和豆漿」", "city")]);
  expect(shop.mentions).toBe(count + 2);
});

test("P2-03 純文字長名跨標點時不從餐飲詞尾產生另一筆短名", () => {
  const data = dataset();
  const count = data.shops.length;
  const shop = data.shops.find(s => s.name === "十一香牛肉麵")!;
  const before = shop.mentions;
  const posts = [example("文山區推薦十一・香牛肉麵！"), example("台北市文山區超愛十一香牛肉麵！", "two")];
  mergePosts(data, posts);
  expect(data.shops.length).toBe(count);
  expect(shop.mentions).toBe(before + 2);
  const saved = JSON.stringify(data);
  mergePosts(data, posts.reverse());
  expect(JSON.stringify(data)).toEqual(saved);
});

test("P2-14 同碼不同作者不可改標既有來源", () => {
  const data = collect([base]);
  const original = JSON.stringify(data);
  expect(() => mergePosts(data, [{ ...base, url: base.url.replace("@food", "@zeke_6973"),
    author: "@zeke_6973" }])).toThrow("作者");
  expect(JSON.stringify(data)).toBe(original);
});

test("正規化可處理複合店名詞尾，手動指定同店異寫也只計一次", () => {
  const data = collect([example("台南市善化區「阿春小吃店」"),
    { ...example("臺南市安南區", "two"), shopNames: ["阿春・小吃店（總店）", "阿春小吃"] }]);
  expect(data.shops).toHaveLength(1);
  expect(data.shops[0].mentions).toBe(2);
});
