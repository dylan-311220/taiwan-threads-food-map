import { townships, type County } from "./townships";

export interface Source {
  url: string;
  author: string;
  summary: string;
  kind?: "special-account";
  provisional?: boolean;
  mentionIds?: string[];
  likes?: number;
  lastMentionedAt?: string;
  estimatedThrough?: string;
  unverified?: number;
  // 這篇的舊讚數只知道合計，等同組每篇都讀到後才替換。
  pendingLikes?: boolean;
}
export interface Shop {
  id: string;
  name: string;
  aliases?: string[];
  county: County;
  township: string;
  locationPrecision?: "county" | "township";
  lat: number;
  lng: number;
  categories: string[];
  mentions: number;
  postCount: number;
  totalLikes: number;
  lastMentionedAt: string;
  sources: Source[];
  note: string;
  unallocatedLikes?: number;
  unallocatedMentions?: number;
}
export interface ShopData { updatedAt: string; shops: Shop[] }

// 只保留資料模型內的欄位，舊快照夾帶的媒體等額外資料不隨掃描或建置發布。
const shopFields: Record<keyof Shop, true> = {
  id: true, name: true, aliases: true, county: true, township: true, locationPrecision: true,
  lat: true, lng: true, categories: true, mentions: true, postCount: true, totalLikes: true,
  lastMentionedAt: true, sources: true, note: true, unallocatedLikes: true, unallocatedMentions: true,
};
const sourceFields: Record<keyof Source, true> = {
  url: true, author: true, summary: true, kind: true, provisional: true, mentionIds: true, likes: true,
  lastMentionedAt: true, estimatedThrough: true, unverified: true, pendingLikes: true,
};

function keepFields(row: object, fields: object) {
  for (const key of Object.keys(row)) {
    if (!Object.hasOwn(fields, key)) Reflect.deleteProperty(row, key);
  }
}

// 貼文也可能直接貼上圖片連結。只檢查文字，不連線查詢網址。
export function stripImageLinks(text: string) {
  const cleaned = text.replace(/(?:https?:\/\/|data:image\/)[^\s"'<>，。！？、」】]+/gi, url =>
    /^(?:data:image\/)|\.(?:jpe?g|png|gif|webp|avif|heic|svg|bmp|tiff?)\b/i.test(url) ? "" : url);
  return cleaned === text ? text : cleaned.trim();
}

export function timestamp(value: unknown, field = "timestamp"): number {
  const match = typeof value === "string" &&
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.exec(value);
  const ms = match ? Date.parse(value as string) : NaN;
  if (!match || !Number.isFinite(ms) ||
      new Date(match[1] + "T00:00:00Z").toISOString().slice(0, 10) !== match[1])
    throw new Error(field + " 需要含時區的有效 ISO 日期。");
  return ms;
}

export function nameKey(name: string) {
  const key = name.normalize("NFKC").toLowerCase().replaceAll("臺", "台").replace(/[^\p{L}\p{N}]/gu, "");
  return key.replace(/(?<=.{2})(?:創始老店|創始店|旗艦店|直營店|總店|本店|分店|有限公司|店)+$/u, "");
}

export function threadUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !/^(www\.)?threads\.(com|net)$/.test(url.hostname) ||
      url.username || url.password || url.port) return null;
    const match = /^\/@([\w.]{1,30})\/post\/([\w-]+)\/?$/.exec(url.pathname);
    if (!match) return null;
    const author = "@" + match[1].toLowerCase();
    return { author, code: match[2], url: "https://www.threads.com/" + author + "/post/" + match[2] };
  } catch { return null; }
}
export function sourceUrl(url: string) {
  return threadUrl(url)?.url ?? null;
}

export function countyOnly(shop: Shop) {
  return shop.locationPrecision === "county" || shop.township.includes("分店未定") ||
    shop.township === "鄉鎮待確認" || shop.note?.includes("鄉鎮待確認");
}

// 保留原始估計供核對。若後來另有實際來源，只使用該來源的統計。
export function rankingStats(shop: Shop) {
  if (!shop.sources.some(s => s.provisional)) return shop;
  const verified = shop.sources.filter(s => !s.provisional);
  if (!verified.length) return null;
  return {
    mentions: verified.reduce((sum, s) => sum + (s.mentionIds?.length ?? 0), 0),
    totalLikes: verified.reduce((sum, s) => sum + (s.likes ?? 0), 0),
    lastMentionedAt: verified.map(s => s.lastMentionedAt ?? "").sort().at(-1)!,
  };
}

export function mapsUrl(shop: Shop) {
  const url = new URL("https://www.google.com/maps/search/");
  const parts = [shop.name, shop.county];
  if (!countyOnly(shop)) parts.push(shop.township);
  url.search = new URLSearchParams({ api: "1", query: parts.join(" ") }).toString();
  return url.href;
}
export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

const validCount = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
const nonempty = (s: unknown): s is string => typeof s === "string" && !!s.trim();
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(nonempty);

export function parseShopData(value: unknown): ShopData {
  if (!value || typeof value !== "object" || !("shops" in value) || !Array.isArray(value.shops))
    throw new Error("shops 必須為陣列。");
  timestamp("updatedAt" in value && value.updatedAt, "updatedAt");
  const ids = new Set<string>();
  const names = new Map<string, string>();
  for (const [i, row] of value.shops.entries()) {
    const shop = row as Shop;
    function check(ok: unknown, field: string) {
      if (!ok) throw new Error(`店家 ${shop?.id ?? i} 的 ${field} 格式錯誤或重複。`);
    }
    check(nonempty(shop?.id) && !ids.has(shop.id), "id");
    ids.add(shop.id);
    check(nonempty(shop.name) && nameKey(shop.name), "name");
    check(Object.hasOwn(townships, shop.county), "county");
    check(nonempty(shop.township) && (townships[shop.county].some(t => t[0] === shop.township) ||
      ["鄉鎮待確認", "連鎖（分店未定）"].includes(shop.township)), "township");
    check(shop.locationPrecision === undefined || ["county", "township"].includes(shop.locationPrecision), "locationPrecision");
    check(shop.aliases === undefined || (strings(shop.aliases) && shop.aliases.every(nameKey)), "aliases");
    for (const name of [shop.name, ...(shop.aliases ?? [])]) {
      const key = shop.county + "|" + nameKey(name);
      check(!names.has(key) || names.get(key) === shop.id, name === shop.name ? "name" : "aliases");
      names.set(key, shop.id);
    }
    check(Number.isFinite(shop.lat) && Math.abs(shop.lat) <= 90, "lat");
    check(Number.isFinite(shop.lng) && Math.abs(shop.lng) <= 180, "lng");
    check(strings(shop.categories) && shop.categories.length, "categories");
    if (shop.note === undefined) shop.note = "";
    check(typeof shop.note === "string", "note");
    shop.note = stripImageLinks(shop.note);
    for (const field of ["mentions", "postCount", "totalLikes"] as const) check(validCount(shop[field]), field);
    for (const field of ["unallocatedLikes", "unallocatedMentions"] as const)
      check(shop[field] === undefined || validCount(shop[field]), field);
    timestamp(shop.lastMentionedAt, shop.id + ".lastMentionedAt");
    check(Array.isArray(shop.sources) && shop.sources.length === shop.postCount && shop.mentions >= shop.postCount, "sources");
    const codes = new Set<string>();
    for (const [index, source] of shop.sources.entries()) {
      const field = "sources[" + index + "].";
      const link = threadUrl(source?.url);
      check(link && !codes.has(link.code), field + "url");
      codes.add(link!.code);
      check(nonempty(source.author) && source.author.toLowerCase() === link!.author, field + "author");
      check(typeof source.summary === "string", field + "summary");
      source.url = link!.url;
      source.summary = stripImageLinks(source.summary);
      check(source.kind === undefined || source.kind === "special-account", field + "kind");
      for (const key of ["provisional", "pendingLikes"] as const)
        check(source[key] === undefined || typeof source[key] === "boolean", field + key);
      for (const key of ["likes", "unverified"] as const)
        check(source[key] === undefined || validCount(source[key]), field + key);
      for (const key of ["estimatedThrough", "lastMentionedAt"] as const)
        if (source[key] !== undefined) timestamp(source[key], shop.id + "." + field + key);
      const refs = source.mentionIds;
      check(refs === undefined || (strings(refs) && refs.length === new Set(refs).size), field + "mentionIds");
      if (source.unverified) check(source.estimatedThrough, field + "estimatedThrough");
      keepFields(source, sourceFields);
    }
    check(shop.sources.some(s => s.pendingLikes) === (shop.unallocatedLikes !== undefined), "unallocatedLikes");
    if (shop.sources.every(s => s.mentionIds)) {
      const mentions = shop.sources.reduce((n,s) => n + s.mentionIds!.length + (s.unverified ?? 0),
        shop.unallocatedMentions ?? 0);
      const likes = shop.sources.reduce((n,s) => n + (s.pendingLikes ? 0 : s.likes ?? 0),
        shop.unallocatedLikes ?? 0);
      check(mentions === shop.mentions, "mentions");
      check(likes === shop.totalLikes, "totalLikes");
    }
    keepFields(shop, shopFields);
  }
  return { updatedAt: (value as ShopData).updatedAt, shops: value.shops };
}
