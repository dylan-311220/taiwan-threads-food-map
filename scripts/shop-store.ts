import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseShopData, timestamp, type Shop, type ShopData } from "../src/model";

export const mapEligible = (shop: Shop) => shop.mentions >= 2;

export function openStoreLock(dir: string) {
  const state = resolve(dir, ".scan-state");
  mkdirSync(state, { recursive: true });
  const db = new Database(resolve(state, "scan.sqlite"));
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}

const stagedMap = (dir: string) => resolve(dir, ".scan-state/shops.next");
const readyPending = (dir: string) => resolve(dir, ".scan-state/pending.ready");

// pending.ready 出現時，兩份新資料都已寫好。最後一次 rename 同時完成候補更新並清除標記。
function finishPromotion(dir: string) {
  if (!existsSync(readyPending(dir))) return;
  if (existsSync(stagedMap(dir))) renameSync(stagedMap(dir), resolve(dir, "shops.json"));
  renameSync(readyPending(dir), resolve(dir, "pending-shops.json"));
}

export function readStore(dir: string) {
  using db = openStoreLock(dir);
  return db.transaction(() => readStoreUnderLock(dir)).immediate();
}

export function readStoreUnderLock(dir: string) {
  finishPromotion(dir);
  function read(name: string, eligible: boolean) {
    const path = resolve(dir, name);
    const text = readFileSync(path, "utf8");
    const raw = JSON.parse(text);
    const stored = JSON.stringify(raw);
    const data = parseShopData(raw);
    if (data.shops.some(shop => mapEligible(shop) !== eligible))
      throw new Error(name + " 的店家討論度不符合收錄門檻。");
    return { path, text, stored, data, eligible };
  }
  const published = read("shops.json", true);
  const pending = read("pending-shops.json", false);
  // 一起驗證跨檔 ID、縣市內正名與別名的唯一性。
  const data = parseShopData({ updatedAt: published.data.updatedAt, shops: [...published.data.shops, ...pending.data.shops] });
  return { dir, files: [published, pending], data };
}

export function saveStore({ dir, files, data }: ReturnType<typeof readStore>, latest: number) {
  parseShopData(data);
  const changes = files.flatMap(({ path, stored, data: previous, eligible }) => {
    const shops = data.shops.filter(shop => mapEligible(shop) === eligible);
    const next: ShopData = { updatedAt: previous.updatedAt, shops };
    if (JSON.stringify(next) === stored) return [];
    next.updatedAt = new Date(Math.max(latest, timestamp(previous.updatedAt))).toISOString();
    return [{ path, text: JSON.stringify(next, null, 2) + "\n" }];
  });
  if (!changes.length) return;

  const temp = resolve(dir, ".scan-state/shops.tmp");
  if (changes.length === 1) {
    writeFileSync(temp, changes[0].text);
    renameSync(temp, changes[0].path);
    return;
  }
  const [published, pending] = changes;
  writeFileSync(stagedMap(dir), published.text);
  writeFileSync(temp, pending.text);
  renameSync(temp, readyPending(dir));
  finishPromotion(dir);
}
