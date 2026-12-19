import type { Shop } from "./model";

export const routeKey = "cui-shi-routes-v1";
export const routeLimit = 5;
export type StopSnapshot = Pick<Shop, "name" | "lat" | "lng">;
export type FoodRoute = { name: string; shopIds: string[]; snapshots: Record<string, StopSnapshot> };

function snapshot({ name, lat, lng }: StopSnapshot): StopSnapshot {
  return { name, lat, lng };
}

function nonblank(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

export function loadRoutes(shops: ReadonlyMap<string, StopSnapshot>, read = () => localStorage.getItem(routeKey)): FoodRoute[] {
  try {
    const data = JSON.parse(read() ?? "[]");
    if (!Array.isArray(data) || data.length > routeLimit) return [];
    const routes: FoodRoute[] = [];
    for (const route of data) {
      if (!nonblank(route?.name) || !Array.isArray(route.shopIds) ||
          !route.shopIds.every(nonblank) || new Set(route.shopIds).size !== route.shopIds.length) return [];
      // 舊版只有 shopIds。上圖店家更新快照，未上圖的站點即使沒有快照也保留。
      const snapshots: FoodRoute["snapshots"] = Object.create(null);
      for (const id of route.shopIds) {
        const stop = shops.get(id) ?? route.snapshots?.[id];
        if (nonblank(stop?.name) && Number.isFinite(stop.lat) && Math.abs(stop.lat) <= 90 &&
            Number.isFinite(stop.lng) && Math.abs(stop.lng) <= 180) snapshots[id] = snapshot(stop);
      }
      routes.push({ name: route.name.trim(), shopIds: route.shopIds, snapshots });
    }
    return routes;
  } catch {
    return [];
  }
}

export function saveRoutes(routes: FoodRoute[], write = (value: string) => localStorage.setItem(routeKey, value)) {
  try {
    write(JSON.stringify(routes));
    return true;
  } catch {
    return false;
  }
}

export function createRoute(routes: FoodRoute[], name: string) {
  if (routes.length >= routeLimit || !name.trim()) return;
  const route: FoodRoute = { name: name.trim(), shopIds: [], snapshots: Object.create(null) };
  routes.push(route);
  return route;
}

export function addStop(route: FoodRoute, shop: StopSnapshot & { id: string }) {
  const { id } = shop;
  if (route.shopIds.includes(id)) return false;
  route.shopIds.push(id);
  route.snapshots[id] = snapshot(shop);
  return true;
}

export function removeStop(route: FoodRoute, index: number) {
  const [id] = route.shopIds.splice(index, 1);
  delete route.snapshots[id];
}

export function moveStop(route: FoodRoute, index: number, delta: -1 | 1) {
  const ids = route.shopIds;
  const to = index + delta;
  if (ids[index] && ids[to]) [ids[index], ids[to]] = [ids[to], ids[index]];
}
