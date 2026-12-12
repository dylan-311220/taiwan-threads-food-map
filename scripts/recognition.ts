import { nameKey, type Shop } from "../src/model";
import { openCounties, type County } from "../src/townships";
import { hasPlace, regionSignals } from "./regions";
import type { RawMention, RawPost } from "./posts";
import type { Region } from "./geography";

const normalize = (text: string) => text.normalize("NFKC").replaceAll("臺", "台").trim();
export const foodTypes = [
  "牛肉麵",
  "牛肉湯",
  "涼麵",
  "乾拌麵",
  "意麵",
  "拉麵",
  "麻辣燙",
  "炸雞",
  "水餃",
  "潤餅",
  "炒飯",
  "火鍋",
  "廣東粥",
  "滷肉飯",
  "咖啡",
  "茶飲",
  "小吃",
  "食堂",
  "餐酒館",
  "甜點",
];
const nameEndings = [...foodTypes, "餐廳", "餐館", "小館", "麵店", "小吃店", "早餐店", "咖啡館", "甜點店"];
const foodName = new RegExp(
  `(?:^|[\\s\\p{P}])([\\p{L}\\d]{1,12}(?:${nameEndings.join("|")}))(?=$|[\\s\\p{P}]|很好吃|必吃)`,
  "gu",
);

function location(text: string, parent?: Region, parentCounty?: County) {
  const { open, towns, closed } = regionSignals(text, parent?.county ?? parentCounty);
  if (closed.length || open.length !== 1 || towns.length > 1) return {};
  const [county] = open;
  const [township] = towns;
  if (township) return { county, region: { county, township } };
  return { county, region: county === parent?.county ? parent : undefined };
}

export const explicitShopPattern = /[「【『“"]([^「」【】『』“”"\n]{1,60})[」】』”"]|(?:店名|店家)\s*:\s*([^,。.!?、;；\n]{1,60})/gu;
function extract(item: RawMention) {
  const explicit = item.shopNames?.length;
  const names = explicit ? item.shopNames!.map(normalize) : [];
  let plain = normalize(item.text).replace(explicitShopPattern, (_, first, second) => {
    if (!explicit) names.push((first ?? second).trim());
    return " ";
  });
  if (explicit) for (const name of names) if (name) plain = plain.replaceAll(name, " ");
  return { item, names: names.filter(nameKey), plain, explicit };
}

type Candidate = { name: string; region: Region; shop?: Shop };
type Dictionary = Map<string, Candidate>;
const compact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function matchText(dict: Dictionary, text: string, matches: Set<Candidate>) {
  const hits: { start: number; end: number; candidate: Candidate }[] = [];
  for (const [key, candidate] of dict) {
    for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1))
      hits.push({ start: i, end: i + key.length, candidate });
  }
  // 先標記最長命中的範圍，只略過與它重疊的短名。
  const occupied = new Set<number>();
  for (const hit of hits.sort((a,b) => (b.end-b.start) - (a.end-a.start) || a.start-b.start)) {
    if (occupied.has(hit.start) || occupied.has(hit.end - 1)) continue;
    for (let i = hit.start; i < hit.end; i++) occupied.add(i);
    matches.add(hit.candidate);
  }
}

export function recognize(posts: RawPost[], shops: Shop[]) {
  const dictionaries = new Map(openCounties.map(c => [c, new Map<string, Candidate>()]));
  const labels = new Set<string>();
  for (const shop of shops) {
    if (!nameKey(shop.name)) continue;
    const candidate = { name: shop.name, region: shop, shop };
    for (const name of [shop.name, ...(shop.aliases ?? [])]) {
      const key = nameKey(name);
      if (key) {
        dictionaries.get(shop.county)!.set(key, candidate);
        labels.add(normalize(name));
      }
    }
  }
  const batches = posts.map(post => {
    const items = [post, ...(post.comments ?? [])].map(extract);
    for (const item of items) for (const name of item.names) labels.add(name);
    return { post, items };
  });

  // 「我推永和豆漿」沿用主文地區，不把店名內的「永和」當成另一區。
  const withPlace = [...labels].filter(name => name.length > 2 && hasPlace(name))
    .sort((a,b) => b.length - a.length);
  function resolveItem(part: ReturnType<typeof extract>, parent?: Region, parentCounty?: County) {
    const { item, names, explicit } = part;
    let address = part.plain;
    for (const name of withPlace) address = address.replaceAll(name, " ");
    const { region, county } = location(address, parent, parentCounty);
    const dict = county && dictionaries.get(county);
    let plain = explicit ? "" : part.plain;
    if (region) plain = plain.replaceAll(region.township, " ");
    if (county) plain = plain.replaceAll(county, " ").replaceAll(county.slice(0, -1), " ");
    if (region && dict) {
      plain = plain.replace(/我推薦|我推|大推|推薦|必吃|推:?/gu, " ");
      for (const name of names) {
        const key = nameKey(name);
        if (!dict.has(key)) dict.set(key, { name, region });
      }
    }
    return { item, dict, names, county, region, plain, text: compact(plain) };
  }

  // 先收完全批明示名稱，再處理餐飲詞尾，最後每則都用同一份字典。
  const resolved = batches.map(({post, items}) => {
    const [root, ...replies] = items;
    const first = resolveItem(root);
    return { post, items: [first, ...replies.map(item => resolveItem(item, first.region, first.county))] };
  });
  for (const { items } of resolved) for (const { dict, region, plain, text } of items) {
    if (!dict || !region) continue;
    const cleaned = region.township.length > 2 ? plain.replaceAll(region.township.slice(0, -1), " ") : plain;
    for (const [, name] of cleaned.matchAll(foodName)) {
      const key = nameKey(name);
      if (!key || dict.has(key)) continue;
      // 防止「十一・香牛肉麵」另建「香牛肉麵」，也排除已知店名前的修飾語。
      if ([...dict.keys()].some(k => (k.includes(key) && text.includes(k)) || key.endsWith(k))) continue;
      dict.set(key, { name, region });
    }
  }

  return resolved.map(({ post, items }) => ({
    post,
    mentions: items.map(({ item, dict, names, text }) => {
      const matches = new Set<Candidate>();
      if (dict) {
        for (const name of names) {
          const candidate = dict.get(nameKey(name));
          if (candidate) matches.add(candidate);
        }
        matchText(dict, text, matches);
      }
      return { item, matches };
    }),
  }));
}
