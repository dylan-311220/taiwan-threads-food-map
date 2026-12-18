export const routeKey = "cui-shi-routes-v1";
export const routeLimit = 5;
export type FoodRoute = { name: string; shopIds: string[] };

function nonblank(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

export function loadRoutes(validIds: Set<string>, read = () => localStorage.getItem(routeKey)): FoodRoute[] {
  try {
    const data = JSON.parse(read() ?? "[]");
    if (!Array.isArray(data) || data.length > routeLimit) return [];
    const routes: FoodRoute[] = [];
    for (const route of data) {
      if (!nonblank(route?.name) || !Array.isArray(route.shopIds) ||
          !route.shopIds.every(nonblank) || new Set(route.shopIds).size !== route.shopIds.length) return [];
      routes.push({ name: route.name.trim(), shopIds: route.shopIds.filter((id: string) => validIds.has(id)) });
    }
    return routes;
  } catch {
    return [];
  }
}

export function saveRoutes(routes: FoodRoute[]) {
  try {
    localStorage.setItem(routeKey, JSON.stringify(routes));
    return true;
  } catch {
    return false;
  }
}

export function createRoute(routes: FoodRoute[], name: string) {
  if (routes.length >= routeLimit || !name.trim()) return;
  const route: FoodRoute = { name: name.trim(), shopIds: [] };
  routes.push(route);
  return route;
}

export function addStop(route: FoodRoute, id: string) {
  if (route.shopIds.includes(id)) return false;
  route.shopIds.push(id);
  return true;
}

export function moveStop(route: FoodRoute, index: number, delta: -1 | 1) {
  const ids = route.shopIds;
  const to = index + delta;
  if (ids[index] && ids[to]) [ids[index], ids[to]] = [ids[to], ids[index]];
}
