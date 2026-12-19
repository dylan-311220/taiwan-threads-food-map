import { checkRoutes, checkRouteStorage } from "./check-routes";
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { serve } from "../serve";
import { countyOnly, rankingStats, parseShopData } from "../src/model";
import { openCounties, otherCounties, townships } from "../src/townships";
import seed from "../data/shops.json";
import { checkZoom } from "./check-zoom";

const data = parseShopData(structuredClone(seed));
const url = process.env.UI_TEST_URL;
const server = url ? null : await serve({ port: 0 });
const site = url ?? `http://localhost:${server!.port}/`;
const browser = await chromium.launch();
const failures: unknown[] = [];

async function check(name: string, test: (p: Page) => Promise<void>, width = 1366, height = 800) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
  const errors: Error[] = [];
  page.on("pageerror", e => errors.push(e));
  page.on("console", message => {
    if (message.type() === "error") errors.push(new Error(message.text()));
  });
  page.setDefaultTimeout(4000);
  await page.route("https://tile.openstreetmap.org/**", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  try {
    await page.goto(site);
    await page.waitForSelector(".shop-card", { state: "attached" });
    await test(page);
    assert.deepEqual(errors, []);
    console.log("通過", name);
  } catch (error) {
    failures.push(error);
    console.error("失敗", name, error);
  } finally { await page.close(); }
}

async function hit(page: Page, selector: string) {
  const control = page.locator(selector);
  await control.waitFor({ state: "visible" });
  assert.ok(await control.evaluate(el => {
    const b = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(b.left + b.width/2, b.top + b.height/2));
  }), selector + " 中心應可點擊");
  await control.click({ trial: true });
}

async function resultCount(page: Page) {
  const count = Number.parseInt(await page.innerText("#result-count"), 10);
  assert.equal(await page.locator(".shop-card").count(), count);
  return count;
}

async function checkDesktopPanel(page: Page, name: string) {
  const panel = page.locator(".popover:visible");
  assert.equal(await panel.getAttribute("id"), name + "-panel");
  assert.equal(await page.getAttribute("#" + name + "-toggle", "aria-expanded"), "true");
  assert.ok(await panel.evaluate(el => {
    const top = el.getBoundingClientRect().top;
    return [...document.querySelectorAll("#county, .filter-btn, #reset")]
      .every(button => button.getBoundingClientRect().bottom <= top);
  }), "篩選面板應在所有篩選按鈕下方");
  assert.ok(await panel.evaluate(el => {
    const panel = el.getBoundingClientRect();
    const count = document.querySelector("#result-count")!.getBoundingClientRect();
    return panel.right <= count.left || panel.left >= count.right;
  }), "篩選面板不應遮住結果數量");
}

try {
  await check("路線儲存復原、未上圖店家與上限提示", checkRouteStorage);
  for (const [width, height] of [[1366, 800], [390, 844]]) {
    await check("我的美食路線 " + width, checkRoutes, width, height);
    await check("縣市順序、鄉鎮市區、空結果與全台概覽 " + width, async p => {
      assert.equal(await p.textContent("#shop-total"), data.shops.length.toLocaleString("zh-TW"));
      assert.ok((await p.textContent("#about"))?.includes("至少 2 次才會上圖"));
      assert.equal(await p.textContent("#county-total"), "13");
      assert.equal(await p.textContent("#open-counties"), openCounties.join("、"));
      if (width < 900) await p.click("#filter-toggle");
      assert.deepEqual(await p.locator("#county option:enabled").allTextContents(), ["全部縣市", ...openCounties]);
      assert.deepEqual(await p.locator("#county option:disabled").allTextContents(),
        otherCounties.map(c => c + "（開發中）"));
      for (const county of openCounties) {
        await p.selectOption("#county", county);
        const shops = data.shops.filter(s => s.county === county);
        assert.equal(await resultCount(p), shops.length, county);
        assert.equal(await p.textContent("#area"), county);
        assert.ok(await p.isHidden("#town-panel"));
        if (!shops.length) {
          assert.equal(await p.innerText("#shops .empty strong"), "沒有符合條件的店家");
          assert.equal(await p.locator(".food-marker, .cluster").count(), 0);
        }
        await p.click("#town-toggle");
        const towns = townships[county].map(([name]) => name);
        const chips = p.locator("#town-chips button");
        assert.deepEqual(await chips.allTextContents(), towns);
        const town = county === "彰化縣" ? "員林市" : towns[0];
        const chip = p.getByRole("button", { name: town, exact: true });
        await chip.click();
        assert.equal(await chip.getAttribute("aria-pressed"), "true");
        assert.equal(await p.textContent("#area"), county + " · " + town);
        assert.equal(await resultCount(p), shops.filter(s => !countyOnly(s) && s.township === town).length);
        await p.click("#town-toggle");
      }
      if (width < 900) await p.click("#filter-toggle");
      await p.click("#home-map");
      assert.equal(await p.inputValue("#county"), "");
      assert.equal(await resultCount(p), data.shops.length);
      assert.ok(await p.locator(".cluster").count() > 0);
    }, width, height);
  }

  for (const width of [1440, 1024]) {
    await check("桌機依序篩選縣市、鄉鎮市區、美食類別與討論度 " + width, async p => {
      const total = await resultCount(p);
      assert.equal(total, data.shops.length);
      await p.click("#county");
      await p.keyboard.press("ArrowDown");
      await p.keyboard.press("ArrowDown");
      await p.keyboard.press("Enter");
      assert.equal(await p.inputValue("#county"), "台北市");
      assert.ok(await p.isVisible("#town-toggle"));
      assert.ok(await p.isHidden("#town-panel"), "選擇縣市不應自動展開鄉鎮市區");
      assert.equal(await p.getAttribute("#town-toggle", "aria-expanded"), "false");
      const county = await resultCount(p);
      assert.ok(county > 0 && county < total);

      await p.click("#town-toggle");
      await checkDesktopPanel(p, "town");
      await p.getByRole("button", { name: "信義區", exact: true }).click();
      await checkDesktopPanel(p, "town");
      const town = await resultCount(p);
      assert.ok(town > 0 && town < county);

      await p.click("#category-toggle");
      await checkDesktopPanel(p, "category");
      assert.ok(await p.isHidden("#town-panel"));
      await p.getByRole("button", { name: "拉麵", exact: true }).click();
      await checkDesktopPanel(p, "category");
      const category = await resultCount(p);
      assert.ok(category > 0 && category < town);

      await p.click("#advanced-toggle");
      await p.click("#mentions");
      await p.keyboard.press("ControlOrMeta+a");
      await p.keyboard.press("3");
      await checkDesktopPanel(p, "advanced");
      const advanced = await resultCount(p);
      const expected = data.shops.filter(s => s.county === "台北市" && s.township === "信義區" &&
        s.categories.includes("拉麵") && (rankingStats(s)?.mentions ?? 0) >= 3);
      assert.equal(advanced, expected.length);
      assert.ok(advanced > 0 && advanced < category);
      await p.click("#reset");
      assert.equal(await resultCount(p), total);
      assert.ok(await p.isHidden("#town-toggle"));
      assert.equal(await p.locator(".popover:visible").count(), 0);

      await p.click("#category-toggle");
      await checkDesktopPanel(p, "category");
      await p.click("#map", { position: { x: 30, y: 150 } });
      assert.ok(await p.isHidden("#category-panel"));
    }, width);
  }

  await check("桌機重按、Escape 與點選縣市選單都能關閉面板", async p => {
    await p.click("#category-toggle");
    await checkDesktopPanel(p, "category");
    await p.click("#category-toggle");
    assert.ok(await p.isHidden("#category-panel"));
    await p.click("#advanced-toggle");
    await p.click("#mentions");
    await p.keyboard.press("Escape");
    assert.ok(await p.isHidden("#advanced-panel"));
    assert.equal(await p.evaluate(() => document.activeElement?.id), "advanced-toggle");
    await p.click("#category-toggle");
    await p.click("#county");
    assert.ok(await p.isHidden("#category-panel"));
  });

  await check("手機展開篩選後可連續選取美食類別", async p => {
    const total = await resultCount(p);
    await p.click("#filter-toggle");
    await p.click("#category-toggle");
    await p.getByRole("button", { name: "牛肉麵", exact: true }).click();
    const first = await resultCount(p);
    assert.ok(first > 0 && first < total);
    await p.getByRole("button", { name: "炸雞", exact: true }).click();
    assert.ok(await resultCount(p) > first);
    assert.equal(await p.locator("#category-chips [aria-pressed=true]").count(), 2);
    assert.ok(await p.isVisible("#category-panel"));
  }, 390, 844);

  for (const [width, height] of [[1366, 800], [390, 844], [320, 568]]) {
    await check("店家列表與彈窗只有文字和介面圖示 " + width, async p => {
      if (width < 900) await p.click("#drawer-handle");
      await p.evaluate(() => document.fonts.ready);
      assert.equal(await p.locator("#shops .shop-card").count(), data.shops.length);
      assert.equal(await p.locator("#shops img, #shops .thumbnail").count(), 0);
      assert.ok(await p.locator("#shops").evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth));
      const first = p.locator(".shop-card").first();
      const name = await first.locator("h3").innerText();
      await first.click();
      await p.waitForSelector(".popup");
      assert.equal(await p.innerText(".popup h3"), name);
      assert.equal(await p.locator(".leaflet-popup img, .leaflet-popup .thumbnail").count(), 0);
      await hit(p, ".map-link");
      const popup = (await p.locator(".popup").boundingBox())!;
      const controls = (await p.locator(".map-controls").boundingBox())!;
      assert.ok(popup.x + popup.width <= controls.x || popup.y + popup.height <= controls.y,
        "地圖控制項不應遮住店家彈窗");
    }, width, height);
  }

  await check("排序、縮放保留彈窗與卡片，跨區搜尋更新視野", async p => {
    const card = await p.locator(".shop-card").first().elementHandle();
    const first = await p.locator(".shop-card h3").first().innerText();
    await p.fill("#keyword", " ");
    assert.ok(await card!.evaluate(el => el.isConnected));
    await p.locator(".locate-card").first().click();
    await p.waitForSelector(".popup");
    assert.equal(await p.locator(".popup h3").innerText(), first);
    await p.selectOption("#sort", "likes");
    assert.equal(await p.locator(".popup h3").innerText(), first);
    await p.click("#zoom-in");
    assert.equal(await p.locator(".popup h3").innerText(), first);
    assert.equal(await p.locator(".selected h3").innerText(), first);
    assert.ok(await p.locator(".food-marker[tabindex='0']").count() < 20);
    await p.fill("#keyword", "福順牛肉湯");
    assert.equal(await p.locator(".shop-card h3").innerText(), "福順牛肉湯");
    await p.waitForSelector(".popup", { state: "detached" });
    assert.equal(await p.locator(".selected").count(), 0);
    assert.doesNotMatch(await p.innerText("#area"), /板橋/);
    assert.ok(await p.locator(".food-marker,.cluster").evaluateAll(els => {
      const b = document.querySelector("#map")!.getBoundingClientRect();
      return els.some(el => { const r = el.getBoundingClientRect();
        return r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top; });
    }));
  });

  for (const [w,h] of [[568,320], [667,375], [844,390]]) {
    await check("橫向連結及空結果控制項 " + w, async p => {
      await p.fill("#keyword", "優仕紳");
      await p.click("#drawer-handle");
      await p.click(".locate-card");
      await hit(p, ".map-link");
      assert.match(await p.locator(".map-link").getAttribute("href") ?? "", /^https:\/\/www.google.com\/maps\/search/);
      await p.fill("#keyword", "noresultzzz");
      for (const id of ["home-map", "zoom-in", "zoom-out", "locate-user", "expand-map"]) await hit(p, "#" + id);
    }, w,h);
  }

  await check("群組鍵盤與滿版焦點", async p => {
    for (const key of ["Enter", "Space"]) {
      const cluster = p.locator(".cluster").first();
      const before = await cluster.elementHandle();
      await cluster.focus();
      await p.keyboard.press(key);
      assert.ok(!await before!.evaluate(el => el.isConnected));
      await p.click("#home-map");
    }
    await p.click("#expand-map");
    await p.focus("#home-map");
    await p.keyboard.press("Tab");
    assert.ok(await p.locator("#sort").evaluate(el => !!el.closest("[inert]")));
    await p.keyboard.press("Escape");
    assert.equal(await p.evaluate(() => document.activeElement?.id), "expand-map");
    assert.equal(await p.locator("#sort").evaluate(el => !!el.closest("[inert]")), false);
  });

  await check("手機從卡片進入彈窗，關閉後焦點回到抽屜", async p => {
    await p.click("#drawer-handle");
    await p.locator(".locate-card").first().press("Enter");
    await p.waitForSelector(".map-link");
    assert.ok(await p.evaluate(() => !!document.activeElement?.closest(".leaflet-popup")));
    await p.locator(".leaflet-popup-close-button").press("Enter");
    assert.equal(await p.evaluate(() => document.activeElement?.id), "drawer-handle");
    assert.equal(await p.locator(".selected").count(), 0);
  },390,844);
  await check("高雄暫列來源不影響門檻、排名與討論提及", async p => {
    const total = data.shops.reduce((sum, s) => sum + (rankingStats(s)?.mentions ?? 0), 0);
    assert.equal(await p.textContent("#mentions-total"), total.toLocaleString("zh-TW"));
    await p.clock.setFixedTime(new Date(data.updatedAt));
    await p.selectOption("#county", "高雄市");
    const provisional = data.shops.filter(s => s.county === "高雄市" && !rankingStats(s)).length;
    assert.equal(await p.locator(".mentions-tag", { hasText: "來源待確認" }).count(), provisional);
    await p.selectOption("#sort", "likes");
    if (provisional) assert.equal(await p.locator(".mentions-tag").last().innerText(), "來源待確認");
    await p.click("#advanced-toggle");
    await p.fill("#likes", "1900");
    await p.selectOption("#recency", "7");
    assert.equal(await p.locator(".mentions-tag", { hasText: "來源待確認" }).count(), 0);
    const expectedRecent = data.shops.filter(s => {
      const stats = rankingStats(s);
      return s.county === "高雄市" && stats && stats.totalLikes >= 1900 &&
        Date.parse(stats.lastMentionedAt) >= Date.parse(data.updatedAt) - 7 * 86400000;
    }).length;
    assert.equal(await p.locator(".shop-card").count(), expectedRecent);
    await p.click("#reset");
    await p.selectOption("#county", "台南市");
    await p.click("#town-toggle");
    await p.getByRole("button", { name: "善化區", exact: true }).click();
    await p.click("#category-toggle");
    await p.locator("#category-chips button", { hasText: "牛肉湯" }).click();
    await p.fill("#keyword", "順福");
    assert.equal(await p.innerText(".shop-card h3"), "福順牛肉湯");
    await p.fill("#keyword", "zzz");
    await p.click("#empty-reset");
    assert.equal(await p.locator(".shop-card").count(), data.shops.length);
  });

  await check("缺必要欄位保留重試，缺備註可搜尋，無資料不要求重設", async p => {
    const shop = data.shops[0];
    let payload: unknown;
    await p.route("**/data/shops.json", route => route.fulfill({ json: payload }));
    for (const field of ["categories","sources","lat","lastMentionedAt"]) {
      payload = { ...data, shops: [{ ...shop, [field]: undefined }] };
      await p.reload();
      await p.waitForSelector("#retry");
      await p.fill("#keyword", "zzz");
      assert.equal(await p.locator("#retry").count(), 1);
      assert.equal(await p.innerText("#shop-total"), "0");
    }
    const name = '<b>店名</b> & "美食"';
    payload = { ...data, shops: [{ ...shop, note: undefined, name,
      sources: [{ ...shop.sources[0], summary: "<em>摘要</em>" }] }] };
    await p.click("#retry");
    await p.waitForSelector("#empty-reset");
    await p.click("#empty-reset");
    assert.equal(await p.innerText(".shop-card h3"), name);
    await p.click(".locate-card");
    assert.equal(await p.locator(".popup em, .popup b, .shop-card b, .shop-card a, .popup h3 a").count(), 0);
    const link = new URL((await p.getAttribute(".map-link", "href"))!);
    assert.equal(link.searchParams.get("query"), name + " " + shop.county + " " + shop.township);
    payload = { ...data, shops: [] };
    await p.reload();
    await p.waitForSelector("text=尚未收錄店家");
    assert.equal(await p.locator("#empty-reset").count(), 0);
    assert.match(await p.innerText(".empty"), /2026/);
  });

  await check("拒絕定位、取消後的回呼及排除縣市暫放點", async p => {
    await p.evaluate(() => {
      navigator.geolocation.getCurrentPosition = (ok, error) => {
        document.addEventListener("deny", () => error?.({ code: 1 } as GeolocationPositionError), { once:true });
        document.addEventListener("allow", () => ok({ coords: { latitude: 25.084094, longitude: 121.562208 } } as GeolocationPosition), { once:true });
      };
    });
    const signal = (name: string) => p.evaluate(n => document.dispatchEvent(new Event(n)), name);
    await p.click("#locate-user");
    await signal("deny");
    assert.match(await p.innerText("#location-status"), /權限/);
    await p.click("#locate-user");
    await p.click("#home-map");
    await signal("allow");
    assert.ok(await p.locator("#nearby-chip").isHidden());
    await p.click("#locate-user");
    await signal("allow");
    assert.ok(await p.locator("#nearby-chip").isVisible());
    const names = await p.locator(".shop-card h3").allInnerTexts();
    assert.ok(names.length > 0);
    assert.ok(!data.shops.some(s => countyOnly(s) && names.includes(s.name)));
    await p.click("#clear-nearby");
    assert.equal(await p.locator(".shop-card").count(), data.shops.length);
  });

  await check("預設動畫下保留選取且鍵盤只抵達畫面內標記", async p => {
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await p.reload();
    await p.locator(".locate-card").first().click();
    await p.locator(".map-link").waitFor();
    await p.selectOption("#sort", "recent");
    await p.click("#zoom-in");
    await p.waitForFunction(() => !document.querySelector(".leaflet-zoom-anim, .leaflet-pan-anim"));
    await hit(p, ".map-link");
    assert.ok(await p.locator(".food-marker[tabindex='0'], .cluster[tabindex='0']").evaluateAll(els => {
      const b = document.querySelector("#map")!.getBoundingClientRect();
      return els.every(el => { const r = el.getBoundingClientRect();
        return r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top; });
    }));
    await p.click(".leaflet-popup-close-button");
    await p.waitForSelector(".popup", { state: "detached" });
    await p.locator(".food-marker[tabindex='0']").first().press("Space");
    await p.waitForSelector(".popup");
    assert.equal(await p.locator(".selected").count(), 1);
  });

  await check("縮放與飛行逐幀更新、減少動態效果與長任務檢查", checkZoom);
} finally {
  await browser.close();
  server?.stop(true);
}
assert.equal(failures.length, 0);
