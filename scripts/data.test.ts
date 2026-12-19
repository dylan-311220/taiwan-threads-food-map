import { expect, test } from "bun:test";
import published from "../data/shops.json";
import pending from "../data/pending-shops.json";
import snapshot from "./fixtures/seed-shops.json";
import { countyOnly, mapsUrl, parseShopData, rankingStats, threadUrl, type ShopData } from "../src/model";
import { migrateSeeds } from "./baselines";
import { insideTownship, markerPosition } from "./geography";
import { openCounties, otherCounties, townships } from "../src/townships";
import { mergePosts } from "./scan-threads";

const seed = { ...published, shops: [...published.shops, ...pending.shops] };
const dataset = () => parseShopData(structuredClone(seed));

test("13 個開放縣市依地理順序排列，249 個行政區中心均通過區界及店家驗證", () => {
  expect(openCounties).toEqual([
    "基隆市", "台北市", "新北市", "桃園市", "新竹市", "新竹縣", "台中市",
    "彰化縣", "南投縣", "台南市", "高雄市", "花蓮縣", "台東縣",
  ]);
  expect(openCounties.map(c => townships[c].length)).toEqual([7, 12, 29, 13, 3, 13, 29, 26, 13, 37, 38, 13, 16]);
  expect(otherCounties).toEqual(["苗栗縣", "雲林縣", "嘉義市", "嘉義縣", "屏東縣", "宜蘭縣", "澎湖縣", "金門縣", "連江縣"]);
  expect(new Set([...openCounties, ...otherCounties]).size).toBe(22);
  const validate = (county: string, township: string) =>
    parseShopData({ updatedAt: seed.updatedAt, shops: [{ ...seed.shops[0], county, township }] });
  for (const county of openCounties) {
    const rows = townships[county];
    expect(new Set(rows.map(([name]) => name)).size).toBe(rows.length);
    for (const [township, lat, lng] of rows) {
      expect(insideTownship({ county, township, lat, lng }), county + township).toBe(true);
      expect(validate(county, township).shops[0].county).toBe(county);
    }
  }
  expect(() => validate("新竹市", "竹北市")).toThrow("township");
  for (const county of otherCounties) expect(() => validate(county, "東區")).toThrow("county");
});

test("地圖只含至少兩次提及的店家，候補與地圖沒有重複 ID、店名或別名", () => {
  expect(published.shops.every(shop => shop.mentions >= 2)).toBe(true);
  expect(pending.shops.every(shop => shop.mentions === 1)).toBe(true);
  expect(dataset().shops).toHaveLength(published.shops.length + pending.shops.length);
});

test("地圖及候補的店家和來源都沒有圖片欄位或圖片網址", () => {
  for (const shop of seed.shops) {
    for (const row of [shop, ...shop.sources]) {
      expect(Object.keys(row).join(" ")).not.toMatch(/image|photo|picture|thumbnail|media|img/i);
    }
    expect(JSON.stringify(shop)).not.toMatch(/data:image\/|\/assets\/food\/|\.(?:jpe?g|webp|png|gif|avif)\b/i);
  }
});

test("舊快照可載入，捨棄店家及來源中的媒體欄位", () => {
  const shop = dataset().shops[0];
  const url = "https://example.org/food.jpg";
  const legacy = { ...shop, image: url, photoUrl: url, photos: [url], note: shop.note + " " + url,
    sources: shop.sources.map(s => ({ ...s, media_url: url, thumbnail: url,
      url: s.url + "?image=" + url, summary: s.summary + " " + url + "?size=1024" })) };
  expect(parseShopData({ updatedAt: seed.updatedAt, shops: [legacy] }).shops).toEqual([shop]);
});

test("P2-15 真實資料逐店核對統計、來源與位置", () => {
  const { shops } = dataset();
  expect(shops.length).toBeGreaterThanOrEqual(snapshot.shops.length);
  for (const s of shops) {
    expect(s.sources.reduce((n, t) => n + (t.unverified ?? 0) + t.mentionIds!.length,
      s.unallocatedMentions ?? 0)).toBe(s.mentions);
    expect(s.sources.reduce((n, t) => n + (t.pendingLikes ? 0 : t.likes ?? 0),
      s.unallocatedLikes ?? 0)).toBe(s.totalLikes);
    for (const t of s.sources) {
      expect(threadUrl(t.url)?.url).toBe(t.url);
      if (t.author === "@zeke_6973") expect(t.kind).toBe("special-account");
      if (t.summary.includes("來源待確認")) expect(t.provisional).toBe(true);
      if (t.pendingLikes) expect(s.unallocatedLikes).toBeDefined();
    }
    if (countyOnly(s)) {
      expect(s.locationPrecision).toBe("county");
      expect(new URL(mapsUrl(s)).searchParams.get("query")).toBe(s.name + " " + s.county);
    } else {
      expect(s.locationPrecision).toBe("township");
      expect(insideTownship(s), s.name).toBe(true);
    }
  }
});

test("P2-04 高雄暫列來源不參與排名及讚數更新，有新來源只計可信數字", () => {
  const data = parseShopData(structuredClone(snapshot));
  const shop = data.shops.find(s => s.sources[0].provisional)!;
  expect(rankingStats(shop)).toBeNull();
  const old = structuredClone(shop);
  const source = shop.sources[0];
  const post = { id: "old", url: source.url, author: source.author, text: "", likes: 1960, timestamp: data.updatedAt };
  mergePosts(data, [post]);
  expect(shop).toEqual(old);
  mergePosts(data, [{ ...post, id: "new", url: source.url + "new", likes: 6,
    text: shop.county + shop.township + "「" + shop.name + "」" }]);
  expect(rankingStats(shop)).toMatchObject({ totalLikes: 6, mentions: 1 });
});

test("P2-06 所有行政區的極端偏移皆回到區界內，舊快照修正後可重播", () => {
  for (const [county, towns] of Object.entries(townships)) for (const [township] of towns) {
    const region = { county: county as keyof typeof townships, township };
    for (const hash of [Buffer.alloc(32), Buffer.alloc(32, 255)])
      expect(insideTownship({ ...region, ...markerPosition(region, hash) }), county + township).toBe(true);
  }
  const data = dataset();
  for (const name of ["木麒麟", "麒麟", "富霸王", "福大"]) {
    const shop = data.shops.find(s => s.name === name)!;
    shop.lat = 25.071158;
    shop.lng = 121.540637;
    expect(insideTownship(shop)).toBe(false);
  }
  migrateSeeds(data);
  expect(data).toEqual(seed as ShopData);
  migrateSeeds(data);
  expect(data).toEqual(seed as ShopData);
});

test("P2-07 無備註可搜尋，必要欄位或計數錯誤時指出店家及欄位", () => {
  const first = { ...seed.shops[0], note: undefined };
  const wrap = (s: unknown) => parseShopData({ updatedAt: seed.updatedAt, shops: [s] });
  expect(wrap(first).shops[0].note).toBe("");
  for (const [field, value] of Object.entries({ categories: null, sources: undefined, lat: NaN,
    lng: Infinity, mentions: -1, totalLikes: 0.5, lastMentionedAt: 0, name: "… " })) {
    expect(() => wrap({ ...first, [field]: value })).toThrow(new RegExp(first.id + ".*" + field));
  }
});

test("P2-07 禁止同縣市別名衝突及缺少合計的待分配來源", () => {
  const data = dataset();
  data.shops[1].aliases = ["小陳・牛肉麵"];
  expect(() => parseShopData(data)).toThrow("aliases");
  const legacy = parseShopData(structuredClone(snapshot));
  const pending = legacy.shops.find(s => s.unallocatedLikes)!;
  delete pending.unallocatedLikes;
  expect(() => parseShopData(legacy)).toThrow("unallocatedLikes");
});
