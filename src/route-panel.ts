import type { createFoodMap } from "./map";
import type { Shop } from "./model";
import { addStop, createRoute, loadRoutes, moveStop, removeStop, routeLimit, saveRoutes, type FoodRoute } from "./routes";

function button(text: string, action: () => void, label?: string) {
  const el = document.createElement("button");
  el.textContent = text;
  el.onclick = action;
  if (label) el.setAttribute("aria-label", label);
  return el;
}

export function setupRoutes(shops: Shop[], map: ReturnType<typeof createFoodMap>) {
  const byId = new Map(shops.map(shop => [shop.id, shop]));
  const routes = loadRoutes(byId);
  const list = document.getElementById("list-panel")!;
  const panel = document.getElementById("routes-panel")!;
  const content = document.getElementById("routes")!;
  const open = document.querySelector<HTMLButtonElement>("#routes-open")!;
  const close = document.getElementById("routes-close")!;
  const picker = document.querySelector<HTMLDialogElement>("#route-picker")!;
  const options = document.getElementById("route-options")!;
  let active = routes[0];

  function render() {
    content.replaceChildren();
    if (!routes.length) content.textContent = "從店家卡片或地圖彈窗加入第一家店。";
    for (const route of routes) {
      const section = document.createElement("section");
      const header = document.createElement("div");
      const select = button(route.name, () => {
        active = route;
        render();
      });
      select.setAttribute("aria-pressed", String(active === route));
      header.append(select, button("改名", () => {
        const name = prompt("輸入路線名稱", route.name)?.trim();
        if (!name) return;
        route.name = name;
        save();
      }), button("刪除", () => {
        if (!confirm(`確定刪除「${route.name}」整條路線？`)) return;
        routes.splice(routes.indexOf(route), 1);
        if (active === route) active = routes[0];
        save();
      }));
      section.append(header);
      if (!route.shopIds.length) section.append("尚未加入店家");
      route.shopIds.forEach((id, index) => {
        const shop = byId.get(id);
        const saved = route.snapshots[id];
        const name = shop?.name ?? (saved ? `${saved.name}（未上圖）` : `未上圖店家（${id}）`);
        const row = document.createElement("div");
        const locate = button(`${index + 1}. ${name}`, () => {
          if (!shop) return;
          if (active !== route) {
            active = route;
            render();
          }
          map.locate(shop);
        });
        locate.disabled = !shop;
        const move = (delta: -1 | 1) => {
          moveStop(route, index, delta);
          active = route;
          save();
        };
        const up = button("↑", () => move(-1), "上移" + name);
        const down = button("↓", () => move(1), "下移" + name);
        up.disabled = index === 0;
        down.disabled = index === route.shopIds.length - 1;
        row.append(locate, up, down, button("移除", () => {
          removeStop(route, index);
          save();
        }, "移除" + name));
        section.append(row);
      });
      content.append(section);
    }
    map.showRoute(active ? active.shopIds.map(id => byId.get(id) ?? active.snapshots[id]) : []);
  }

  function save() {
    if (!saveRoutes(routes)) alert("瀏覽器無法儲存路線，重新整理後將失去這次變更。");
    if (!panel.hidden) render();
  }

  function create(shop?: Shop) {
    if (routes.length >= routeLimit) return alert("最多只能建立 5 條路線，無法再新增。");
    const name = prompt("輸入路線名稱");
    if (name === null) return;
    const route = createRoute(routes, name);
    if (!route) return alert("請輸入路線名稱。");
    if (shop) addStop(route, shop);
    active = route;
    picker.close();
    save();
  }

  open.disabled = false;
  open.onclick = () => {
    list.hidden = true;
    panel.hidden = false;
    render();
    close.focus();
  };
  close.onclick = () => {
    panel.hidden = true;
    list.hidden = false;
    map.showRoute([]);
    open.focus();
  };
  document.getElementById("route-new")!.onclick = () => create();
  picker.querySelector("button")!.onclick = () => picker.close();

  // Leaflet stops popup clicks before they bubble to the document.
  document.addEventListener("click", event => {
    const id = event.target instanceof Element && event.target.closest<HTMLElement>(".add-route")?.dataset.shop;
    const shop = id && byId.get(id);
    if (!shop) return;
    if (!routes.length) return create(shop);
    options.replaceChildren(...routes.map(route => button(route.name, () => {
      if (!addStop(route, shop)) return alert("這家店已存在於此路線。");
      picker.close();
      active = route;
      save();
    })), button("＋新增路線", () => create(shop)));
    picker.showModal();
  }, true);
}
