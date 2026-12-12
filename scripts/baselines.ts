import { createHash } from "node:crypto";
import { countyOnly, sourceUrl, type ShopData, type Shop, type Source } from "../src/model";
import { insideTownship, markerPosition } from "./geography";

const aliases: Record<string, string[]> = {
  "shanhua-01": ["順福牛肉湯"],
  "shop-4df7d9019b821c2b": ["胡鬚忠", "鬍鬚忠", "胡鬚忠牛肉湯"],
  "shop-d3d468709645ae3d": ["木子樑茶"],
  "shop-17bc7dd8bc31b31a": ["福大山東蒸餃大王", "福大蒸餃館"],
};

// 每篇至少一次提及。多出的估計提及可由任一舊來源的歷史留言抵銷。
export function initializeBaselines(data: ShopData) {
  const known = new Map<string, number>();
  for (const shop of data.shops) {
    for (const source of shop.sources) {
      if (source.provisional || source.pendingLikes) continue;
      const likes = source.likes ?? (shop.postCount === 1 ? shop.totalLikes : undefined);
      if (likes !== undefined) known.set(sourceUrl(source.url)!, likes);
    }
  }
  for (const shop of data.shops) {
    const legacy = shop.sources.filter(s => !s.mentionIds);
    if (!legacy.length) continue;
    const accounted = shop.sources.filter(s => s.mentionIds);
    const extra = shop.mentions - legacy.length -
      accounted.reduce((sum, s) => sum + s.mentionIds!.length + (s.unverified ?? 0), 0);
    if (legacy.length > 1 && extra > 0) shop.unallocatedMentions = extra;
    for (const source of legacy) {
      source.mentionIds = [];
      source.estimatedThrough = data.updatedAt;
      source.unverified = legacy.length === 1 ? extra + 1 : 1;
      if (shop.postCount === 1) source.likes = shop.totalLikes;
      else source.likes ??= known.get(sourceUrl(source.url)!);
    }
    const missing = legacy.filter(s => s.likes === undefined);
    const remaining = shop.totalLikes - shop.sources.reduce((sum, s) => sum + (s.likes ?? 0), 0);
    if (missing.length === 1 && remaining >= 0) missing[0].likes = remaining;
    else if (missing.length || remaining !== 0) {
      // 無法拆分或舊資料互相矛盾時，一律保留快照，絕不推定某篇為零讚。
      const pending = remaining < 0 || !missing.length ? legacy : missing;
      shop.unallocatedLikes = remaining + pending.reduce((sum, s) => sum + (s.likes ?? 0), 0);
      for (const source of pending) {
        source.pendingLikes = true;
        delete source.likes;
      }
    }
  }
}

export function setLikes(shop: Shop, source: Source, likes?: number) {
  if (likes === undefined || source.provisional) return;
  if (!source.pendingLikes) {
    shop.totalLikes += likes - (source.likes ?? 0);
    source.likes = likes;
    return;
  }
  source.likes = likes;
  const pending = shop.sources.filter(s => s.pendingLikes);
  if (pending.some(s => s.likes === undefined)) return;
  shop.totalLikes += pending.reduce((sum, s) => sum + s.likes!, 0) - shop.unallocatedLikes!;
  for (const s of pending) delete s.pendingLikes;
  delete shop.unallocatedLikes;
}

export function migrateSeeds(data: ShopData) {
  for (const shop of data.shops) {
    if (aliases[shop.id]) shop.aliases ??= aliases[shop.id];
    for (const source of shop.sources) {
      if (source.summary.includes("來源待確認")) source.provisional = true;
    }
    shop.locationPrecision = countyOnly(shop) ? "county" : "township";
    if (shop.locationPrecision === "township" && !insideTownship(shop))
      Object.assign(shop, markerPosition(shop, createHash("sha256").update(shop.id).digest()));
  }
  initializeBaselines(data);
}
