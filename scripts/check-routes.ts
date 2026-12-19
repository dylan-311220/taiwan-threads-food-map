import seed from "../data/shops.json";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";

export async function checkRoutes(p: Page) {
  const mobile = p.viewportSize()!.width < 900;
  if (mobile) await p.click("#drawer-handle");
  const cards = p.locator(".shop-card");
  const first = await cards.nth(0).locator("h3").innerText();
  const second = await cards.nth(1).locator("h3").innerText();
  const rows = p.locator("#routes section > div:not(:first-child) button:first-child");
  const markers = p.locator(".route-stop");
  const line = p.locator(".route-line");
  p.once("dialog", d => d.accept("散步"));
  await cards.first().locator(".add-route").click();
  assert.ok(await p.isHidden("#routes-panel"));
  await cards.nth(1).locator(".locate-card").click();
  await p.click(".popup .add-route");
  await p.click("#route-options button");
  assert.ok(await p.isHidden("#routes-panel"));
  await p.click("#routes-open");
  assert.deepEqual(await rows.allTextContents(), ["1. " + first, "2. " + second]);
  await p.getByRole("button", { name: "上移" + second, exact: true }).click();
  const ordered = ["1. " + second, "2. " + first];
  async function verify() {
    assert.deepEqual(await rows.allTextContents(), ordered);
    assert.deepEqual(await markers.allTextContents(), ["1", "2"]);
    assert.equal(await markers.first().getAttribute("title"), ordered[0]);
    await line.waitFor({ state: "visible" });
    assert.match(await line.getAttribute("d") ?? "", /L/);
    assert.ok(await markers.evaluateAll(els => els.every(el => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    })));
  }
  await verify();
  // 只在下一次載入模擬第二家店下圖，重存後再使用真實清單。
  const id = await cards.nth(1).locator(".add-route").getAttribute("data-shop");
  await p.route("**/data/shops.json", route => route.fulfill({
    json: { ...seed, shops: seed.shops.filter(shop => shop.id !== id) }
  }), { times: 1 });
  await p.reload();
  await p.click("#routes-open");
  assert.deepEqual(await rows.allTextContents(), [ordered[0] + "（未上圖）", ordered[1]]);
  assert.ok(await rows.first().isDisabled());
  assert.deepEqual(await markers.allTextContents(), ["1", "2"]);
  await line.waitFor({ state: "visible" });
  await p.getByRole("button", { name: "下移" + second + "（未上圖）" }).click();
  await p.reload();
  await p.click("#routes-open");
  assert.deepEqual(await rows.allTextContents(), ["1. " + first, "2. " + second]);
  await p.getByRole("button", { name: "上移" + second, exact: true }).click();
  await p.reload();
  await p.waitForSelector("#routes-open:enabled");
  assert.ok(await p.isHidden("#routes-panel"));
  await p.click("#routes-open");
  await verify();
  await rows.first().click();
  assert.equal(await p.innerText(".popup h3"), second);
  await p.click(".popup .add-route");
  let message = "";
  p.once("dialog", async d => { message = d.message(); await d.accept(); });
  await p.click("#route-options button");
  assert.match(message, /已存在/);
  await p.click("#route-picker [aria-label=取消]");
  assert.equal(await rows.count(), 2);
  p.once("dialog", d => d.accept("晚餐"));
  await p.click("#route-new");
  assert.equal(await markers.count(), 0);
  assert.equal(await line.count(), 0);
  await p.getByRole("button", { name: "散步" }).click();
  await verify();
  await p.click("#routes-close");
  assert.equal(await markers.count(), 0);
  assert.equal(await line.count(), 0);
  await p.click("#routes-open");
  p.once("dialog", d => d.accept("午餐"));
  await p.click("#routes button:text-is('改名')");
  await p.getByRole("button", { name: "移除" + second, exact: true }).click();
  p.once("dialog", d => d.accept());
  await p.locator("#routes section").last().getByText("刪除").click();
  await p.reload();
  await p.click("#routes-open");
  assert.deepEqual(await rows.allTextContents(), ["1. " + first]);
  assert.deepEqual(await p.locator("#routes [aria-pressed]").allTextContents(), ["午餐"]);
}

export async function checkRouteStorage(p: Page) {
  await p.evaluate(() => localStorage.setItem("cui-shi-routes-v1", "{"));
  await p.reload();
  await p.click("#routes-open");
  assert.equal(await p.locator("#routes section").count(), 0);
  p.once("dialog", d => d.accept("早午餐"));
  await p.click("#route-new");
  const id = await p.locator(".shop-card .add-route").first().getAttribute("data-shop");
  await p.evaluate(id => {
    const routes = JSON.parse(localStorage.getItem("cui-shi-routes-v1")!);
    routes[0].shopIds = ["missing", id];
    for (let i = 2; i <= 5; i++) routes.push({ name: String(i), shopIds: [] });
    localStorage.setItem("cui-shi-routes-v1", JSON.stringify(routes));
  }, id);
  await p.reload();
  await p.click("#routes-open");
  assert.deepEqual(await p.locator(".route-stop").allTextContents(), ["2"]);
  assert.ok(await p.getByText("1. 未上圖店家（missing）", { exact: true }).isDisabled());
  assert.equal(await p.locator(".route-line").count(), 0);
  let message = "";
  p.once("dialog", async d => { message = d.message(); await d.dismiss(); });
  await p.click("#route-new");
  assert.match(message, /5 條/);
  assert.equal(await p.locator("#routes section").count(), 5);
}
