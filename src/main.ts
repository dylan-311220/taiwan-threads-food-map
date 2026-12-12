import { icon, renderIcons } from "./icons";
import { setupLocationControl } from "./location-control";
import { createFoodMap } from "./map";
import { countyOnly, escapeHtml as esc, parseShopData, rankingStats, type Shop } from "./model";
import { distanceMeters, nearbyRadiusMeters, type Coordinates } from "./nearby";
import { otherCounties, townships, type County } from "./townships";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const keyword = byId<HTMLInputElement>("keyword");
const county = byId<HTMLSelectElement>("county");
const mentions = byId<HTMLInputElement>("mentions");
const likes = byId<HTMLInputElement>("likes");
const recency = byId<HTMLSelectElement>("recency");
const sort = byId<HTMLSelectElement>("sort");
const categoryChoices = new Set<string>();
const townChoices = new Set<string>();
const list = byId("shops");
const drawer = byId("drawer-handle");
const mobile = matchMedia("(max-width: 899px)");
const formatDate = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const number = new Intl.NumberFormat("zh-TW");
const foodImages: Record<string, string> = {
  牛肉麵: "noodles",
  牛肉湯: "beef-soup",
  炸雞: "chicken",
  潤餅: "roll",
  炒飯: "rice",
  廣東粥: "congee",
  拉麵: "ramen",
  水餃: "dumpling",
  滷肉飯: "pork",
  火鍋: "hotpot",
};

renderIcons();
const cards = new Map<string, HTMLElement>();
const map = createFoodMap((id, restoreFocus) => {
  const previous = list.querySelector<HTMLElement>(".selected");
  previous?.classList.remove("selected");
  if (id) cards.get(id)?.classList.add("selected");
  if (restoreFocus && !list.closest("[inert]")) {
    const target = mobile.matches ? drawer : previous?.querySelector<HTMLButtonElement>(".locate-card");
    target?.focus();
  }
});
let shops: Shop[] = [];
let loaded = false;
let nearbyCenter: Coordinates | null = null;
const enabledCounties = Object.keys(townships);
byId("county-total").textContent = number.format(enabledCounties.length);
for (const name of enabledCounties) county.add(new Option(name, name));
for (const name of otherCounties) {
  const option = new Option(name + "（開發中）", name);
  option.disabled = true;
  county.add(option);
}
function selectedTowns() {
  return townships[county.value as County]?.filter((t) => townChoices.has(t[0])) ?? [];
}
function setDrawer(open: boolean) {
  byId("list-panel").classList.toggle("open", open);
  drawer.setAttribute("aria-expanded", String(open));
  drawer.setAttribute("aria-label", open ? "收合店家列表" : "展開店家列表");
}
drawer.onclick = () => setDrawer(drawer.getAttribute("aria-expanded") !== "true");
const disclosures = ["town", "category", "advanced"];
function closePopovers() {
  for (const name of disclosures) {
    byId(name + "-panel").hidden = true;
    byId(name + "-toggle").setAttribute("aria-expanded", "false");
  }
}
for (const name of disclosures) {
  const toggle = byId(name + "-toggle");
  const panel = byId(name + "-panel");
  toggle.onclick = () => {
    const open = panel.hidden;
    closePopovers();
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
}
const filters = byId("filter-toggle");
function showFilters(open: boolean) {
  filters.setAttribute("aria-expanded", String(open));
  byId("filter-controls").classList.toggle("open", open);
  document.querySelector(".toolbar")!.classList.toggle("open", open);
  if (!open) closePopovers();
  else setDrawer(false);
}
filters.onclick = () => showFilters(filters.getAttribute("aria-expanded") !== "true");
document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!target.closest(".filter-block, .select-wrap") && target !== filters && !filters.contains(target)) closePopovers();
  if (mobile.matches && !target.closest(".toolbar")) showFilters(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const expanded = document.querySelector<HTMLButtonElement>(".filter-btn[aria-expanded=true]");
  if (expanded) {
    closePopovers();
    expanded.focus();
  } else if (mobile.matches && filters.getAttribute("aria-expanded") === "true") {
    showFilters(false);
    filters.focus();
  }
});
const about = byId<HTMLDialogElement>("about");
byId("about-open").onclick = () => about.showModal();
byId("about-close").onclick = () => about.close();
about.addEventListener("click", (e) => {
  if (e.target === about) about.close();
});

function chips(id: string, names: string[], selected: Set<string>, change: () => void) {
  const container = byId(id);
  container.replaceChildren(
    ...names.map((name) => {
      const btn = document.createElement("button");
      btn.innerHTML = icon("check");
      btn.append(name);
      btn.setAttribute("aria-pressed", String(selected.has(name)));
      btn.onclick = () => {
        if (selected.has(name)) selected.delete(name);
        else selected.add(name);
        btn.setAttribute("aria-pressed", String(selected.has(name)));
        change();
      };
      return btn;
    }),
  );
}
function changeCounty() {
  townChoices.clear();
  closePopovers();
  byId("town-block").hidden = !county.value;
  if (county.value) {
    byId("town-panel").hidden = false;
    byId("town-toggle").setAttribute("aria-expanded", "true");
  }
  chips(
    "town-chips",
    (townships[county.value as County] ?? []).map((t) => t[0]),
    townChoices,
    () => {
      render({ fitResults: !!nearbyCenter });
      if (!nearbyCenter) map.region(county.value as County, selectedTowns());
    },
  );
  render({ fitResults: !!nearbyCenter });
  if (!nearbyCenter) map.region(county.value as County | "");
}
county.onchange = changeCounty;

function shopCard(shop: Shop) {
  const stats = rankingStats(shop);
  const image = shop.categories.map((c) => foodImages[c]).find(Boolean);
  const photo = image
    ? `<div class="thumbnail"><img width="64" height="64" loading="lazy" src="./assets/food/${image}.webp" alt=""></div>`
    : "";
  return `<article class="shop-card">
    <div class="shop-info">
      <h3>${esc(shop.name)}</h3>
      <button class="locate-card shop-meta" data-id="${esc(shop.id)}" aria-label="在地圖查看${esc(shop.name)}" title="在地圖查看${esc(shop.name)}">${icon("map-pin")}${esc(shop.county)}<span>·</span>${countyOnly(shop) ? "位置待確認" : esc(shop.township)}</button>
      <div class="shop-details">${shop.categories.map((c) => `<span class="category-tag">${esc(c)}</span>`).join("")}
        <span class="mentions-tag">${stats ? icon("flame") + number.format(stats.mentions) + " 次提及" : "來源待確認"}</span></div>
    </div>${photo}</article>`;
}
list.onclick = (event) => {
  const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>(".locate-card");
  if (!button) return;
  const shop = shops.find((s) => s.id === button.dataset.id);
  if (!shop) return;
  if (mobile.matches) setDrawer(false);
  map.locate(shop);
};
let lastQuery = "";
let previousResults: Shop[] | undefined;
function renderCards(results: Shop[]) {
  if (previousResults && previousResults.length === results.length &&
      results.every((s,i) => s === previousResults![i])) return;
  previousResults = results;
  list.scrollTop = 0;
  byId("list-panel").classList.toggle("has-message", !results.length);
  if (!results.length) {
    if (!shops.length) {
      list.innerHTML = `<div class="empty"><strong>尚未收錄店家</strong><span>資料更新 ${esc(byId("updated").textContent ?? "")}</span></div>`;
      return;
    }
    list.innerHTML = `<div class="empty">${icon("search")}<strong>沒有符合條件的店家</strong><span>試試其他地區或放寬篩選條件。</span><button id="empty-reset">清除篩選</button></div>`;
    byId("empty-reset").onclick = () => {
      reset();
      showFilters(false);
      keyword.focus();
    };
    return;
  }
  const wanted = new Set(results.map(s => s.id));
  list.querySelector(".empty")?.remove();
  for (const [id, card] of cards) if (!wanted.has(id)) card.remove();
  let cursor = list.firstElementChild;
  for (const shop of results) {
    let card = cards.get(shop.id);
    if (!card) {
      const template = document.createElement("template");
      template.innerHTML = shopCard(shop);
      card = template.content.firstElementChild as HTMLElement;
      cards.set(shop.id, card);
    }
    if (cursor !== card) list.insertBefore(card, cursor);
    else cursor = cursor.nextElementSibling;
  }
}

// Explicit region and location flights need to start from the current view.
function render({ fitResults = true } = {}) {
  byId("nearby-chip").hidden = !nearbyCenter;
  if (!loaded) return;
  const query = keyword.value.trim().toLocaleLowerCase();
  lastQuery = query;
  const threshold = recency.value ? Date.now() - Number(recency.value) * 86400000 : -Infinity;
  const minMentions = Math.max(0, mentions.valueAsNumber || 0);
  const minLikes = Math.max(0, likes.valueAsNumber || 0);
  const filtered = shops.filter(shop => {
    const stats = rankingStats(shop);
    return (!county.value || shop.county === county.value) &&
      (!townChoices.size || (!countyOnly(shop) && townChoices.has(shop.township))) &&
      (stats ? stats.mentions >= minMentions && stats.totalLikes >= minLikes &&
        (!recency.value || Date.parse(stats.lastMentionedAt) >= threshold) : !minMentions && !minLikes && !recency.value) &&
      (!categoryChoices.size || shop.categories.some(c => categoryChoices.has(c))) &&
      (!query || [shop.name, shop.note, ...(shop.aliases ?? [])].some(s => s.toLocaleLowerCase().includes(query))) &&
      (!nearbyCenter || (!countyOnly(shop) && distanceMeters(nearbyCenter, shop) <= nearbyRadiusMeters));
  });
  const score = (s: Shop) => {
    const stats = rankingStats(s);
    if (!stats) return -Infinity;
    if (sort.value === "likes") return stats.totalLikes;
    return sort.value === "recent" ? Date.parse(stats.lastMentionedAt) : stats.mentions;
  };
  const advancedCount = Number(minMentions > 0) + Number(minLikes > 0) + Number(!!recency.value);
  byId("category-toggle").querySelector("span")!.textContent = categoryChoices.size
    ? `美食類別 · ${categoryChoices.size}`
    : "美食類別";
  byId("advanced-toggle").querySelector("span")!.textContent = advancedCount
    ? `進階篩選 · ${advancedCount}`
    : "進階篩選";
  byId("reset").toggleAttribute(
    "disabled",
    !query && !county.value && !categoryChoices.size && !advancedCount && !nearbyCenter && sort.value === "mentions",
  );
  byId("town-toggle").querySelector("span")!.textContent = townChoices.size ? `鄉鎮市區 · ${townChoices.size}` : "鄉鎮市區";
  for (const [id, applied] of [["county", !!county.value], ["town-toggle", !!townChoices.size],
    ["category-toggle", !!categoryChoices.size], ["advanced-toggle", !!advancedCount]] as const) {
    byId(id).classList.toggle("applied", applied);
  }
  const activeFilters = !!(county.value || categoryChoices.size || advancedCount);
  filters.classList.toggle("applied", activeFilters);
  const filterCount = byId("filter-count");
  filterCount.hidden = !activeFilters;
  filterCount.textContent = String(Number(!!county.value) + townChoices.size + categoryChoices.size + advancedCount);
  if (nearbyCenter) byId("nearby-count").textContent = `附近 5 公里 · ${number.format(filtered.length)} 家店`;
  byId("result-count").innerHTML = `${filtered.length}<span class="sr"> 家店</span>`;
  map.render(filtered, fitResults);
  renderCards(filtered.toSorted((a,b) => score(b) - score(a)));
}
function clearNearby() {
  cancelLocationRequest();
  nearbyCenter = null;
  map.setNearby(null);
}
function resetToOverview() {
  clearNearby();
  county.value = "";
  changeCounty();
}
byId("home-map").onclick = resetToOverview;
byId("area-label").onclick = resetToOverview;

function reset() {
  keyword.value = recency.value = "";
  mentions.value = likes.value = "0";
  sort.value = "mentions";
  categoryChoices.clear();
  byId("category-chips")
    .querySelectorAll("button")
    .forEach((b) => b.setAttribute("aria-pressed", "false"));
  closePopovers();
  resetToOverview();
}
byId("reset").onclick = reset;
keyword.oninput = () => {
  if (keyword.value.trim().toLocaleLowerCase() !== lastQuery) render();
};
likes.oninput = mentions.oninput = () => render();
recency.onchange = () => render();
sort.onchange = () => {
  render();
  if (mobile.matches && !list.querySelector(".selected")) setDrawer(true);
};

const cancelLocationRequest = setupLocationControl((center) => {
  nearbyCenter = center;
  if (mobile.matches) setDrawer(false);
  render({ fitResults: false });
  map.setNearby(center);
});
byId("clear-nearby").onclick = () => {
  clearNearby();
  render({ fitResults: false });
  map.region(county.value as County | "", selectedTowns());
  byId("locate-user").focus();
};

async function loadData() {
  try {
    const response = await fetch("./data/shops.json", { cache: "no-cache" });
    if (!response.ok) throw new Error("店家資料無法讀取");
    const data = parseShopData(await response.json());
    shops = data.shops;
    byId("shop-total").textContent = number.format(shops.length);
    byId("mentions-total").textContent = number.format(shops.reduce((n, s) => n + (rankingStats(s)?.mentions ?? 0), 0));
    byId("updated").textContent = formatDate.format(new Date(data.updatedAt));
    chips("category-chips", [...new Set(shops.flatMap((s) => s.categories))], categoryChoices, render);
    loaded = true;
    render();
  } catch {
    loaded = false;
    shops = [];
    cards.clear();
    previousResults = undefined;
    map.render([]);
    for (const id of ["shop-total", "mentions-total", "result-count"]) byId(id).textContent = "0";
    byId("updated").textContent = "讀取失敗";
    byId("list-panel").classList.add("has-message");
    list.innerHTML =
      '<div class="empty"><strong>無法讀取店家資料</strong><button id="retry">重新載入</button></div>';
    byId("retry").onclick = async () => {
      await loadData();
      if (loaded) keyword.focus();
    };
  }
}
void loadData();
