import { openCounties, otherCounties, townships, type County } from "../src/townships";

// 同一簡稱在各縣市的全名可能不同，例如基隆市仁愛區與南投縣仁愛鄉。
type Place = { county: County; township?: string };
const places = new Map<string, Place[]>();
const aliases = new Set<string>();
const fullTowns = new Set<string>();
function add(name: string, county: County, township?: string) {
  if (!places.has(name)) places.set(name, []);
  places.get(name)!.push({ county, township });
}

for (const county of openCounties) {
  const short = county.slice(0, -1);
  add(county, county);
  add(short, county);
  aliases.add(short);
  for (const [township] of townships[county]) {
    fullTowns.add(township);
    add(township, county, township);
    const alias = township.slice(0, -1);
    // 「桃園」、「花蓮」等簡稱只能推知縣市。東區等單字區名不縮寫。
    if (alias.length > 1 && alias !== short) {
      aliases.add(alias);
      add(alias, county, township);
    }
  }
}

const outside = [...new Set(otherCounties.map(c => c.slice(0, -1)))];
// 「高雄路竹」的「路」屬於路竹區。
const streets = new RegExp(`(?:${[...aliases].join("|")})(?:路(?!竹)|街|大道)`, "gu");
// 「嘉義市東區」的東區不應另算成開放地區的線索。
const outsideAddress = new RegExp(`(${outside.join("|")})[縣市]?(?:\\s*(?:${[...fullTowns].join("|")}))?`, "gu");
// 由左至右優先取完整地名，避免把「台中西區」讀成「中西區」或把「安南區」拆成「南區」。
const placePattern = new RegExp([...places.keys()].sort((a, b) => b.length - a.length).join("|"), "gu");

export function hasPlace(name: string) {
  return !!name.match(placePattern);
}

export function regionSignals(text: string, parentCounty?: County) {
  const closed = new Set<string>();
  const address = text.replace(streets, " ").replace(outsideAddress, (_, county) => {
    closed.add(county);
    return " ";
  }).replaceAll("中永和", "中和 永和");

  const clues: Place[][] = [];
  let namedCounty = false;
  for (const [name] of address.matchAll(placePattern)) {
    const matches = places.get(name)!;
    clues.push(matches);
    if (matches.length === 1 && !matches[0].township) namedCounty = true;
  }
  if (!namedCounty && parentCounty) clues.push([{ county: parentCounty }]);

  // 取縣市線索的交集。若互相矛盾，保留所有可能縣市供人工確認。
  const matches = clues.flat();
  const possible = [...new Set(matches.map(p => p.county))];
  const common = possible.filter(c => clues.every(group => group.some(p => p.county === c)));
  const open = common.length ? common : possible;
  const towns = new Set<string>();
  for (const { county, township } of matches) {
    if (township && open.includes(county)) towns.add(township);
  }
  return { open, towns: [...towns], closed: [...closed] };
}
