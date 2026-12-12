import type { Coordinates } from "./nearby";

export function setupLocationControl(onLocated: (center: Coordinates) => void) {
  const locate = document.getElementById("locate-user") as HTMLButtonElement;
  const idleLabel = locate.title;
  const status = document.getElementById("location-status")!;
  let messageTimer: number | undefined;
  let requestId = 0;

  function showMessage(message: string) {
    window.clearTimeout(messageTimer);
    status.textContent = message;
    if (message) messageTimer = window.setTimeout(() => { status.textContent = ""; }, 4500);
  }

  function setLoading(loading: boolean) {
    locate.setAttribute("aria-disabled", String(loading));
    locate.setAttribute("aria-busy", String(loading));
    locate.title = loading ? "定位中…" : idleLabel;
    locate.setAttribute("aria-label", locate.title);
  }

  locate.onclick = () => {
    if (locate.getAttribute("aria-busy") === "true") return;
    if (!window.isSecureContext) {
      showMessage("請使用 HTTPS 網址開啟地圖，才能定位。");
      return;
    }
    if (!navigator.geolocation) {
      showMessage("這個瀏覽器不支援定位。");
      return;
    }

    const id = ++requestId;
    showMessage("");
    setLoading(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (id !== requestId) return;
      setLoading(false);
      onLocated({ lat: coords.latitude, lng: coords.longitude });
    }, (error) => {
      if (id !== requestId) return;
      setLoading(false);
      if (error.code === 1) {
        showMessage("未取得定位權限。可在瀏覽器設定中允許定位後再試一次。");
      } else if (error.code === 3) {
        showMessage("定位逾時，請再試一次。");
      } else {
        showMessage("暫時找不到你的位置，請確認裝置已開啟定位。");
      }
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  };

  // Ignore a pending refresh if the user clears nearby mode before it finishes.
  return function cancelRequest() {
    requestId++;
    setLoading(false);
    showMessage("");
  };
}
