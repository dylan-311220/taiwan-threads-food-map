import { expect, test } from "bun:test";
import { addStop, createRoute, loadRoutes, moveStop, removeStop, saveRoutes, type FoodRoute } from "../src/routes";

const shop = { id: "a", name: "早餐店", lat: 25, lng: 121 };

test("名稱不可空白，最多五條路線，同店可分別加入不同路線", () => {
  const routes: FoodRoute[] = [];
  expect(createRoute(routes, "  ")).toBeUndefined();
  for (let i = 0; i < 5; i++) {
    const route = createRoute(routes, " 路線" + i + " ")!;
    expect(route.name).toBe("路線" + i);
    expect(addStop(route, shop)).toBe(true);
    expect(addStop(route, shop)).toBe(false);
    expect(route.shopIds).toEqual(["a"]);
  }
  expect(createRoute(routes, "第六條")).toBeUndefined();
  expect(routes).toHaveLength(5);
});

test("上下移動不越界，不改變其他店家順序", () => {
  const route = { name: "週末", shopIds: ["a", "b", "c"], snapshots: {} };
  moveStop(route, 0, -1);
  moveStop(route, 2, 1);
  moveStop(route, 1, 1);
  expect(route.shopIds).toEqual(["a", "c", "b"]);
  moveStop(route, 1, -1);
  expect(route.shopIds).toEqual(["c", "a", "b"]);
});

test("舊路線保留未知 ID，重排存檔後仍可在重新上圖時復原", () => {
  let raw = JSON.stringify([{ name: "早餐", shopIds: ["b", "a"] }]);
  const [route] = loadRoutes(new Map([["a", shop]]), () => raw);
  expect(route.shopIds).toEqual(["b", "a"]);
  expect(route.snapshots.b).toBeUndefined();
  moveStop(route, 0, 1);
  expect(saveRoutes([route], value => { raw = value; })).toBe(true);
  const [pending] = loadRoutes(new Map(), () => raw);
  expect(pending.shopIds).toEqual(["a", "b"]);
  expect(pending.snapshots.a).toEqual({ name: "早餐店", lat: 25, lng: 121 });
  const [back] = loadRoutes(new Map([["b", { ...shop, name: "豆漿店" }]]), () => raw);
  expect(back.snapshots.b.name).toBe("豆漿店");
});

test("新站點只存店名與座標，候補時保留，重新上圖使用最新資料，主動移除才清除", () => {
  const route = createRoute([], "早餐")!;
  addStop(route, shop);
  const read = () => JSON.stringify([route]);
  const [pending] = loadRoutes(new Map(), read);
  expect(pending.snapshots.a).toEqual({ name: "早餐店", lat: 25, lng: 121 });
  const updated = { name: "新店名", lat: 24, lng: 120 };
  expect(loadRoutes(new Map([["a", updated]]), read)[0].snapshots.a).toEqual(updated);
  removeStop(pending, 0);
  expect(pending.shopIds).toEqual([]);
  expect(pending.snapshots.a).toBeUndefined();
});

test("儲存資料損壞、格式不符或禁止存取時安全回復", () => {
  const route = { name: "早餐", shopIds: ["b", "a"] };
  for (const raw of [null, "{", "{}", "[null]", JSON.stringify(Array(6).fill(route)),
    "[{}]", ...[{ name: " " }, { shopIds: ["a", "a"] }, { shopIds: [1] }, { shopIds: "a" }]
      .map(change => JSON.stringify([route, { ...route, ...change }]))]) {
    expect(loadRoutes(new Map(), () => raw)).toEqual([]);
  }
  expect(loadRoutes(new Map(), () => { throw new Error("拒絕存取"); })).toEqual([]);
});
