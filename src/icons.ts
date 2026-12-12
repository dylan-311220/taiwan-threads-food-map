import { createElement, ArrowDownWideNarrow, ArrowUpRight, BookOpen, Check, ChevronDown, Clock3,
  Crosshair, ExternalLink, Flame, Heart, List, LocateFixed, Map, MapPin, MapPinned, Maximize,
  MessagesSquare, Minus, Navigation, Plus, RotateCcw, ScanLine, Search, SlidersHorizontal,
  Store, Tags, Utensils, X } from "lucide";

const icons = { check: Check, "arrow-down-wide-narrow": ArrowDownWideNarrow, "arrow-up-right": ArrowUpRight,
  "book-open": BookOpen, "chevron-down": ChevronDown, "clock": Clock3, crosshair: Crosshair,
  "external-link": ExternalLink, flame: Flame, heart: Heart, list: List, "locate-fixed": LocateFixed,
  map: Map, "map-pin": MapPin, "map-pinned": MapPinned, maximize: Maximize, "messages-square": MessagesSquare,
  minus: Minus, navigation: Navigation, plus: Plus, "rotate-ccw": RotateCcw, "scan-line": ScanLine,
  search: Search, "sliders-horizontal": SlidersHorizontal, store: Store, tags: Tags, utensils: Utensils, x: X
};
const cache: Partial<Record<keyof typeof icons, string>> = {};
export function icon(name: keyof typeof icons) {
  return cache[name] ??= createElement(icons[name], { width: "18", height: "18", "stroke-width": "1.7", "aria-hidden": "true" }).outerHTML;
}
export function renderIcons() {
  for (const el of document.querySelectorAll<HTMLElement>("[data-icon]")) el.outerHTML = icon(el.dataset.icon as keyof typeof icons);
}
