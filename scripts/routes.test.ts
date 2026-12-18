import { expect, test } from "bun:test";
import { addStop, createRoute, loadRoutes, moveStop, type FoodRoute } from "../src/routes";

test("名稱不可空白，最多五條路線，同店可分別加入不同路線", () => {
  const routes: FoodRoute[] = [];
  expect(createRoute(routes, "  ")).toBeUndefined();
  for (let i = 0; i < 5; i++) {
    const route = createRoute(routes, " 路線" + i + " ")!;
    expect(route.name).toBe("路線" + i);
    expect(addStop(route, "a")).toBe(true);
    expect(addStop(route, "a")).toBe(false);
    expect(route.shopIds).toEqual(["a"]);
  }
  expect(createRoute(routes, "第六條")).toBeUndefined();
  expect(routes).toHaveLength(5);
});

test("上下移動不越界，不改變其他店家順序", () => {
  const route = { name: "週末", shopIds: ["a", "b", "c"] };
  moveStop(route, 0, -1);
  moveStop(route, 2, 1);
  moveStop(route, 1, 1);
  expect(route.shopIds).toEqual(["a", "c", "b"]);
  moveStop(route, 1, -1);
  expect(route.shopIds).toEqual(["c", "a", "b"]);
});

test("略過失效店家，儲存資料損壞、格式不符或禁止存取時安全回復", () => {
  const ids = new Set(["a", "b"]);
  const route = { name: "早餐", shopIds: ["b", "失效", "a"] };
  expect(loadRoutes(ids, () => JSON.stringify([route]))).toEqual([{ name: "早餐", shopIds: ["b", "a"] }]);
  for (const raw of [null, "{", "{}", "[null]", JSON.stringify(Array(6).fill(route)),
    "[{}]", ...[{ name: " " }, { shopIds: ["a", "a"] }, { shopIds: [1] }, { shopIds: "a" }]
      .map(change => JSON.stringify([route, { ...route, ...change }]))]) {
    expect(loadRoutes(ids, () => raw)).toEqual([]);
  }
  expect(loadRoutes(ids, () => { throw new Error("拒絕存取"); })).toEqual([]);
});
