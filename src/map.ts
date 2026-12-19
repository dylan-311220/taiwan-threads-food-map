import type { StopSnapshot } from "./routes";
import L from "leaflet";
import { icon } from "./icons";
import { countyOnly, escapeHtml as esc, mapsUrl, rankingStats, type Shop } from "./model";
import { nearbyRadiusMeters, type Coordinates } from "./nearby";
import type { County } from "./townships";

const overview: L.LatLngBoundsExpression = [[21.76, 120.01], [25.42, 122.01]];
const flightDuration = 0.65;
const zoomDuration = 0.28;
const zoomDelta = 0.5;
const zoomAnimationThreshold = 3;
const fadeOptions = { duration: 140, easing: "ease-out" };
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Leaflet's CSS zoom commits the destination on the first frame. Route the
// native controls through flyTo so each gesture can continue from the live view.
class FoodMap extends L.Map {
  clampZoom(zoom: number) {
    return Math.max(this.getMinZoom(), Math.min(this.getMaxZoom(), zoom));
  }

  override setView(center: L.LatLngExpression, zoom?: number, options?: L.ZoomPanOptions & { zoom?: L.ZoomOptions }) {
    if (reducedMotion.matches) return super.setView(center, zoom, { animate: false });
    const from = this.getZoom();
    const target = zoom == null ? from : this.clampZoom(zoom);
    if (from == null || from === target || !L.Browser.any3d ||
        options?.animate === false || options?.zoom?.animate === false) {
      return super.setView(center, zoom, options);
    }
    const duration = Math.abs(target - from) <= zoomAnimationThreshold ? zoomDuration : flightDuration;
    return this.flyTo(center, target, { duration, ...options });
  }
}

const countyBounds: Record<County, L.LatLngBoundsExpression> = {
  基隆市: [[25.05, 121.62], [25.20, 121.81]],
  台北市: [[24.96, 121.45], [25.21, 121.67]], 新北市: [[24.67, 121.28], [25.30, 122.01]],
  桃園市: [[24.58, 120.98], [25.13, 121.49]],
  新竹市: [[24.71, 120.87], [24.86, 121.04]], 新竹縣: [[24.42, 120.92], [24.95, 121.42]],
  台中市: [[23.99, 120.45], [24.45, 121.46]],
  彰化縣: [[23.78, 120.22], [24.21, 120.69]], 南投縣: [[23.43, 120.61], [24.25, 121.35]],
  台南市: [[22.88, 120.03], [23.41, 120.65]], 高雄市: [[22.46, 120.17], [23.48, 121.05]],
  花蓮縣: [[23.09, 120.98], [24.38, 121.78]], 台東縣: [[21.94, 120.73], [23.45, 121.62]]
};
const labels: [number, number, string, string?, string?][] = [
  [24.15,120.64,"台中市","Taichung"], [22.64,120.29,"高雄市","Kaohsiung"],
  [24.80,120.98,"新竹市"], [24.0,121.61,"花蓮縣","Hualien"], [22.75,121.13,"台東縣","Taitung"],
  [23.57,119.57,"澎湖縣"], [24.78,121.76,"宜蘭縣"], [23.49,120.45,"嘉義市"], [24.53,118.03,"廈門市","Xiamen"],
  [25.00,118.59,"泉州市"], [25.44,119.02,"莆田市"], [26.075,119.30,"福州市","Fuzhou"],
  [23.43,119.62,"臺 灣 海 峽","TAIWAN STRAIT","ocean west-sea"], [23.36,122.34,"太 平 洋","PACIFIC OCEAN","ocean"],
  [24.60,117.88,"福 建 省","","province"], [23.68,121.20,"中央山脈","","mountains"]
];

function popup(shop: Shop) {
  const refs = shop.sources.map(s =>
    `<li>${esc(s.summary)} ${esc(s.author)}</li>`).join("");
  const stats = rankingStats(shop);
  const location = countyOnly(shop) ? "位置待確認" : shop.township + "（概略位置）";
  return `<div class="popup"><div class="popup-details"><small>${esc(shop.county)} · ${esc(location)}</small><h3>${esc(shop.name)}</h3><p class="heat">${stats ? icon("flame") + " " + stats.mentions + " 次提及" : "來源待確認"}</p><ul>${refs}</ul></div><div class="popup-actions"><button class="add-route" data-shop="${esc(shop.id)}">＋加入路線</button><a class="map-link" href="${esc(mapsUrl(shop))}" target="_blank" rel="noopener">${icon("navigation")} Google 地圖搜尋</a></div></div>`;
}

export function createFoodMap(onSelection: (id: string | null, restoreFocus: boolean) => void) {
  const map = new FoodMap("map", {
    zoomControl: false, minZoom: 6, maxZoom: 19, zoomSnap: 0, zoomDelta,
    wheelPxPerZoomLevel: 120, wheelDebounceTime: 32, doubleClickZoom: true,
    zoomAnimationThreshold, zoomAnimation: !reducedMotion.matches, markerZoomAnimation: !reducedMotion.matches,
    attributionControl: true, fadeAnimation: !reducedMotion.matches
  });
  const flight = () => ({ animate: !reducedMotion.matches, duration: flightDuration });
  // Scale the current tiles between throttled updates during long flights.
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, updateWhenZooming: false, updateWhenIdle: false, updateInterval: 120,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  const atlasPane = map.createPane("atlas");
  atlasPane.style.zIndex = "350";
  const atlas = L.imageOverlay("./assets/taiwan-relief.webp", [[19.311143355,115.3125],[28.304380683,126.5625]], { pane: "atlas", interactive: false });
  const labelLayer = L.layerGroup();
  for (const [lat, lng, zh, en, type = ""] of labels) {
    L.marker([lat,lng], { interactive: false, keyboard: false, pane: "atlas", icon: L.divIcon({
      className: "atlas-label " + type, iconSize: [100,36], iconAnchor: [50,12],
      html: `<span>${zh}</span>${en ? `<small>${en}</small>` : ""}`
    }) }).addTo(labelLayer);
  }
  const shell = document.querySelector<HTMLElement>(".map-shell")!;
  const area = document.getElementById("area")!;
  const markers = new Map<string, L.Marker>();
  const routeLayers = L.layerGroup().addTo(map);
  const stops = new Map<string, L.Marker>();
  const locationLayers = L.layerGroup().addTo(map);
  let visible: Shop[] = [];
  let areaName = "全台概覽";
  let selected: Shop | null = null;
  let pending: Shop | null = null;

  function clearSelection() {
    pending = null;
    map.closePopup();
    area.textContent = areaName;
  }
  function overviewView(initial = false) {
    clearSelection();
    map.invalidateSize({ pan: false });
    const padding: L.FitBoundsOptions = { paddingTopLeft: [24, 64], paddingBottomRight: [24, 56] };
    if (initial) map.fitBounds(overview, { ...padding, animate: false });
    else map.flyToBounds(overview, { ...padding, ...flight() });
  }
  overviewView(true);

  function popupOptions(): L.PopupOptions {
    const size = map.getSize();
    // 一般彈窗右側留出縮放按鈕及間距，避免窄螢幕上遮住地圖搜尋連結。
    const controlsPadding = 64;
    const maxWidth = size.y < 320 ? Math.max(220, size.x - 320) : size.x - 16 - controlsPadding;
    return { maxWidth: Math.min(288, maxWidth), autoPan: size.y >= 320,
      autoPanPaddingTopLeft: L.point(12, 64), autoPanPaddingBottomRight: L.point(controlsPadding, 44), offset: L.point(0, -10) };
  }

  function resize() {
    map.invalidateSize({ animate: false });
    const height = map.getSize().y;
    const short = height < 320;
    shell.style.setProperty("--map-height", height + "px");
    shell.classList.toggle("compact", short);
    // 低高度時把同一彈窗置於固定圖層，避免平移把連結推到抽屜下方。
    const pane = map.getPane("popupPane")!;
    const parent = short ? map.getContainer() : map.getPane("mapPane")!;
    if (pane.parentElement !== parent) parent.append(pane);
    for (const marker of [...markers.values(), ...stops.values()]) {
      const detail = marker.getPopup();
      if (detail) Object.assign(detail.options, popupOptions());
      if (detail?.isOpen()) detail.update();
    }
    repaint();
  }

  function single(shop: Shop | StopSnapshot, tier: string, size: number, order?: number) {
    const marker = L.marker([shop.lat,shop.lng], { title: order ? order + ". " + shop.name : shop.name, alt: shop.name,
      zIndexOffset: order ? 2000 : 0, icon: L.divIcon({
      className: order ? "route-stop" : "food-marker " + tier, html: order ? String(order) : icon("utensils"), iconSize: [size,size], iconAnchor: [size/2,size/2]
    }) });
    if (!("id" in shop)) return marker.bindPopup(() => esc(shop.name) + "（未上圖）", popupOptions());
    marker.bindPopup(() => popup(shop), popupOptions());
    marker.on("popupopen", () => {
      selected = shop;
      area.textContent = countyOnly(shop) ? shop.county + " · 位置待確認" : shop.county + " · " + shop.township;
      onSelection(shop.id, false);
      const close = marker.getPopup()?.getElement()?.querySelector<HTMLElement>(".leaflet-popup-close-button");
      close?.setAttribute("aria-label", "關閉店家資訊");
      close?.setAttribute("title", "關閉店家資訊");
      close?.focus({ preventScroll: true });
    });
    marker.on("popupclose", () => {
      if (selected !== shop) return;
      selected = null;
      area.textContent = areaName;
      const active = document.activeElement;
      const restore = !pending && (active === document.body || !!marker.getPopup()?.getElement()?.contains(active));
      if (restore && shell.classList.contains("expanded")) map.getContainer().focus();
      onSelection(null, restore);
    });
    return marker;
  }

  function cluster(group: Shop[], tier: string, size: number, showName: boolean) {
    const bounds = L.latLngBounds(group.map(s => [s.lat, s.lng]));
    const title = `放大查看 ${group.length} 家店`;
    const marker = L.marker(bounds.getCenter(), { title, alt: title, icon: L.divIcon({
      className: "cluster " + tier, iconSize: [size,size], iconAnchor: [size/2,size/2],
      html: `<strong>${group.length}</strong>${showName ? `<span>${esc(group[0].county)}</span>` : ""}`
    }) });
    marker.on("click", () => {
      const target = map.getBoundsZoom(bounds, false, L.point(110, 110));
      const zoom = Math.min(17, Math.max(map.getZoom() + 1, target));
      map.flyTo(bounds.getCenter(), zoom, flight());
    });
    return marker;
  }

  // Retire the overview at its scale boundary, before a long flight would
  // resize the relief to hundreds of thousands of pixels.
  const overviewLayers = L.layerGroup([atlas, labelLayer]);
  let showAtlas = map.getZoom() < 9.3;
  if (showAtlas) overviewLayers.addTo(map);
  let atlasFade: Animation | undefined;
  map.on("zoom", () => {
    const show = map.getZoom() < 9.3;
    if (show === showAtlas) return;
    showAtlas = show;
    atlasFade?.cancel();
    if (show) overviewLayers.addTo(map);
    if (reducedMotion.matches) {
      if (!show) overviewLayers.remove();
      return;
    }
    atlasFade = atlasPane.animate({ opacity: show ? [0, 1] : [1, 0] }, fadeOptions);
    if (!show) atlasFade.onfinish = () => overviewLayers.remove();
  });

  // Keep the existing markers moving with Leaflet. Only reconcile groups
  // once the view settles, and crossfade just the visible splits/merges.
  let lastZoom = map.getZoom();
  function repaint() {
    const zoom = map.getZoom();
    const fade = zoom !== lastZoom && !reducedMotion.matches;
    lastZoom = zoom;
    document.getElementById("zoom-out")!.toggleAttribute("disabled", zoom <= 6);
    document.getElementById("zoom-in")!.toggleAttribute("disabled", zoom >= 19);
    const viewport = map.getBounds();
    const buffered = viewport.pad(0.15);
    const groups: { center: L.Point; shops: Shop[] }[] = [];
    for (const shop of visible) {
      if (zoom >= 16 && shop !== selected && !buffered.contains(shop)) continue;
      const pos = map.project([shop.lat,shop.lng], zoom);
      const group = zoom < 16 && groups.find(g => g.center.distanceTo(pos) < 44);
      if (group) group.shops.push(shop);
      else groups.push({ center: pos, shops: [shop] });
    }
    const keep = new Set<string>();
    for (const { shops } of groups) {
      const shop = shops[0];
      const isSingle = shops.length === 1;
      const showName = zoom < 8.4 && shops.every(s => s.county === shop.county);
      const key = isSingle ? shop.id : JSON.stringify([showName, ...shops.map(s => s.id)]);
      keep.add(key);
      let marker = markers.get(key);
      if (!marker) {
        const peak = Math.max(...shops.map(s => rankingStats(s)?.mentions ?? 0));
        const tier = peak >= 4 ? "high" : peak >= 2 ? "medium" : peak ? "low" : "unverified";
        const size = (tier === "high" ? 36 : tier === "medium" ? 31 : 26) + (isSingle ? 0 : 7);
        marker = (isSingle ? single(shop, tier, size) : cluster(shops, tier, size, showName)).addTo(map);
        markers.set(key, marker);
        const element = marker.getElement()!;
        if (fade && viewport.contains(marker.getLatLng())) element.animate({ opacity: [0, 1] }, fadeOptions);
        element.setAttribute("aria-label", marker.options.title!);
        element.addEventListener("keydown", e => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          if (!isSingle) map.getContainer().focus({ preventScroll: true });
          marker!.fire("click");
        });
      }
      const element = marker.getElement()!;
      const tabIndex = viewport.contains(marker.getLatLng()) ? 0 : -1;
      if (element.tabIndex !== tabIndex) element.tabIndex = tabIndex;
    }
    for (const [key, marker] of markers) if (!keep.has(key)) {
      markers.delete(key);
      if (fade && viewport.contains(marker.getLatLng()) && !marker.isPopupOpen()) {
        const element = marker.getElement()!;
        element.inert = true;
        element.tabIndex = -1;
        element.animate({ opacity: [1, 0] }, fadeOptions).onfinish = () => marker.remove();
      } else marker.remove();
    }
    if (showAtlas) {
      // The relief already names cities. Leave room for live cluster counts and captions.
      const obstacles: DOMRect[] = [];
      for (const marker of markers.values()) {
        const el = marker.getElement()!;
        obstacles.push(el.getBoundingClientRect());
        const caption = el.querySelector("span");
        if (caption) obstacles.push(caption.getBoundingClientRect());
      }
      const labelBoxes: [HTMLElement, DOMRect][] = [];
      labelLayer.eachLayer(layer => {
        const el = (layer as L.Marker).getElement();
        const label = el?.firstElementChild?.getBoundingClientRect();
        if (el && label) labelBoxes.push([el, label]);
      });
      for (const [el, label] of labelBoxes) {
        el.style.visibility = obstacles.some(box =>
          label.left < box.right + 3 && label.right > box.left - 3 &&
          label.top < box.bottom + 8 && label.bottom > box.top - 3) ? "hidden" : "";
      }
    }
  }
  map.on("moveend", repaint);
  map.on("zoomend", () => {
    if (selected) markers.get(selected.id)?.getPopup()?.update();
  });
  new ResizeObserver(resize).observe(shell);
  // Repeated clicks advance the destination, even between animation frames.
  let buttonTarget: number | undefined;
  map.on("movestart moveend", () => { buttonTarget = undefined; });
  function stepZoom(delta: number) {
    const zoom = map.clampZoom((buttonTarget ?? map.getZoom()) + delta);
    map.setZoom(zoom);
    if (map.getZoom() !== zoom) buttonTarget = zoom;
  }
  document.getElementById("zoom-in")!.onclick = () => stepZoom(zoomDelta);
  document.getElementById("zoom-out")!.onclick = () => stepZoom(-zoomDelta);
  const expand = document.getElementById("expand-map")!;
  function setExpanded(active: boolean) {
    shell.classList.toggle("expanded", active);
    expand.innerHTML = icon(active ? "x" : "maximize");
    expand.setAttribute("aria-label", expand.title = active ? "收合地圖" : "展開地圖");
    expand.setAttribute("aria-expanded", String(active));
    for (const node of document.querySelectorAll<HTMLElement>(".skip, .topbar, .intro, .toolbar, #list-panel, #routes-panel, footer"))
      node.inert = active;
    resize();
  }
  expand.onclick = () => setExpanded(!shell.classList.contains("expanded"));
  document.addEventListener("keydown", e => { if (e.key === "Escape" && shell.classList.contains("expanded")) { setExpanded(false); expand.focus(); } });
  resize();
  return {
    showRoute(route: (Shop | StopSnapshot | undefined)[]) {
      clearSelection();
      map.stop();
      routeLayers.clearLayers();
      stops.clear();
      const located = route.flatMap((shop, i) => shop ? [{ shop, order: i + 1 }] : []);
      if (!located.length) return;
      resize();
      const points = located.map(({ shop }): L.LatLngTuple => [shop.lat, shop.lng]);
      if (points.length > 1) L.polyline(points, {
        className: "route-line", color: "#4731ac", weight: 5, interactive: false
      }).addTo(routeLayers);
      for (const { shop, order } of located) {
        const marker = single(shop, "", 44, order).addTo(routeLayers);
        if ("id" in shop) stops.set(shop.id, marker);
      }
      const short = map.getSize().y < 240;
      map.flyToBounds(L.latLngBounds(points), {
        maxZoom: 17, paddingTopLeft: short ? [120, 26] : [42, 92],
        paddingBottomRight: short ? [170, 26] : [82, 68], ...flight()
      });
    },
    render(shops: Shop[], fitResults = true) {
      if (shops.length === visible.length && shops.every((s,i) => visible[i] === s)) return;
      visible = shops;
      if ((selected && !shops.includes(selected)) || (pending && !shops.includes(pending))) {
        clearSelection();
        map.stop();
      }
      repaint();
      if (!fitResults || !shops.length) return;
      const viewport = map.getBounds();
      if (!shops.some(s => viewport.contains(s))) {
        const bounds = L.latLngBounds(shops.map(s => [s.lat,s.lng]));
        map.stop().fitBounds(bounds, { maxZoom: 15, padding: [32,32], animate: false });
      }
    },
    setNearby(center: Coordinates | null) {
      locationLayers.clearLayers();
      if (!center) return;
      areaName = "回到全台概覽";
      clearSelection();
      const circle = L.circle(center, {
        radius: nearbyRadiusMeters, className: "nearby-radius", interactive: false,
        weight: 2.5, fillOpacity: 0.085, dashArray: "7 5"
      }).addTo(locationLayers);
      const marker = L.marker(center, {
        icon: L.divIcon({ className: "user-position", iconSize: [18, 18] }),
        title: "你的位置", keyboard: false, interactive: false, zIndexOffset: 1000
      }).addTo(locationLayers);
      marker.getElement()?.setAttribute("role", "img");
      marker.getElement()?.setAttribute("aria-label", "你的位置");
      map.invalidateSize({ pan: false });
      const controlsHeight = document.querySelector<HTMLElement>(".map-top")!.getBoundingClientRect().bottom
        - shell.getBoundingClientRect().top;
      map.flyToBounds(circle.getBounds(), {
        paddingTopLeft: [16, controlsHeight + 10], paddingBottomRight: [16, 48], ...flight()
      });
    },
    region(county: County | "", towns: readonly (readonly [string, number, number])[] = []) {
      areaName = towns.length === 1 ? county + " · " + towns[0][0] : county || "全台概覽";
      clearSelection();
      if (!county) return overviewView();
      const bounds = towns.length ? L.latLngBounds(towns.map(t => [t[1],t[2]])) : countyBounds[county];
      map.flyToBounds(bounds, { maxZoom: towns.length ? 14 : 12, padding: [40,45], ...flight() });
    },
    locate(shop: Shop) {
      // Stopping popup auto-pan can emit moveend before the new flight starts.
      pending = null;
      map.stop();
      pending = shop;
      map.closePopup();
      const open = () => {
        if (pending !== shop) return;
        pending = null;
        (stops.get(shop.id) ?? markers.get(shop.id))?.openPopup();
      };
      if (map.getZoom() === 17 && map.getCenter().distanceTo([shop.lat,shop.lng]) < 1) open();
      else {
        map.once("moveend", open);
        map.flyTo([shop.lat,shop.lng], 17, flight());
      }
    }
  };
}
