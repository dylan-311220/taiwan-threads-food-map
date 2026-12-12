import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Map as LeafletMap } from "leaflet";

declare global {
  interface Window {
    testMap: LeafletMap;
    zoomSamples: number[];
    zoomDone: boolean;
    longTasks: number[];
  }
}

export async function checkZoom(page: Page) {
  // Capture the real Leaflet instance at initialization, only in this test.
  await page.addInitScript(() => {
    Object.defineProperty(window, "L", {
      configurable: true,
      set(leaflet: typeof import("leaflet")) {
        Object.defineProperty(window, "L", { value: leaflet, configurable: true, writable: true });
        leaflet.Map.addInitHook(function (this: LeafletMap) { window.testMap = this; });
      }
    });
  });
  await page.route("https://tile.openstreetmap.org/**", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const errors: string[] = [];
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.reload();
  await page.waitForSelector(".cluster");
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.longTasks = [];
    new PerformanceObserver(list => {
      for (const task of list.getEntries()) window.longTasks.push(task.duration);
    }).observe({ type: "longtask" });
    navigator.geolocation.getCurrentPosition = ok => ok({
      coords: { latitude: 25.084094, longitude: 121.562208 }
    } as GeolocationPosition);
  });

  async function sample(action: () => Promise<unknown>, direction: 1 | -1) {
    await page.evaluate(() => {
      const map = window.testMap;
      window.zoomDone = false;
      window.zoomSamples = [map.getZoom()];
      let frame: number;
      function tick() {
        window.zoomSamples.push(map.getZoom());
        frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
      map.once("zoomend", () => {
        cancelAnimationFrame(frame);
        window.zoomSamples.push(map.getZoom());
        window.zoomDone = true;
      });
    });
    await action();
    await page.waitForFunction(() => window.zoomDone);
    const levels = await page.evaluate(() => window.zoomSamples);
    const start = levels[0], end = levels.at(-1)!;
    const intermediate = levels.filter(z => !Number.isInteger(z) && (z - start) * direction > 0 && (end - z) * direction > 0);
    assert.ok(new Set(intermediate).size >= 2, JSON.stringify(levels));
    return end;
  }

  const start = await page.evaluate(() => window.testMap.getZoom());
  assert.equal(await sample(() => page.evaluate(() => {
    window.testMap.setZoom(window.testMap.getZoom() + 1, { animate: true });
  }), 1), start + 1);
  const afterButtons = await sample(() => page.evaluate(() => {
    const button = document.getElementById("zoom-out")!;
    button.click();
    button.click();
  }), -1);
  assert.ok(Math.abs(afterButtons - start) < 1e-6);
  await page.locator("#map").hover();
  await sample(() => page.mouse.wheel(0, -120), 1);
  await sample(() => page.mouse.wheel(0, 120), -1);
  assert.equal(await sample(() => page.locator(".locate-card").first().click(), 1), 17);
  await page.waitForSelector(".popup");
  await sample(() => page.click("#zoom-in"), 1);
  assert.equal(await page.innerText(".popup h3"), await page.innerText(".selected h3"));
  await sample(() => page.click("#locate-user"), -1);
  const home = await sample(() => page.click("#home-map"), -1);
  assert.ok(Math.abs(home - start) < 1e-6);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.click("#zoom-in");
  assert.equal(await page.evaluate(() => window.testMap.getZoom()), home + 0.5);
  const tasks = await page.evaluate(() => window.longTasks);
  assert.ok(tasks.every(ms => ms <= 200), JSON.stringify(tasks));
  assert.deepEqual(errors, []);
}
