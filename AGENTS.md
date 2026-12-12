# AGENTS.md — 脆食地圖 (taiwan-threads-food-map)

Guidance for AI coding agents (Codex, Antigravity/agy, Muse, etc.) working in this repository. Owner: Wei-Han (GitHub: dylan-311220).

## What this project is

A pure-frontend Taiwan food map built from Threads food posts. TypeScript + Bun, Leaflet + OpenStreetMap, no backend. All shop data lives in `data/shops.json`; `bun run build` produces a static `dist/` deployed to GitHub Pages (https://dylan-311220.github.io/taiwan-threads-food-map/). A local Bun server (`serve.ts`, port 8090) serves the same build on the owner's machine (dylan-playground) behind Tailscale Serve.

Open regions: Taipei, New Taipei, Tainan, Kaohsiung. Other counties render as 開發中 (in development).

## Hard rules (do not violate)

1. **No food images.** Do not fetch, store, or display shop/food photos anywhere: no image fields in `shops.json`, no shop `<img>` in list cards or popups, no image handling in the scan pipeline. The owner explicitly does not want food pictures. (Brand/relief artwork assets are fine.)
2. **Static JSON only.** The shipped site is pure static files: `dist/` + `data/shops.json`. SQLite (`bun:sqlite`) may be used ONLY as scan-time state for dedupe/bookkeeping under `data/.scan-state/`; never ship a database or require a backend.
3. **Dedupe at ingestion.** Scan-time dedupe must identify duplicate shops before writing `shops.json`: normalized name + county matching, aliases merged, order-independent and idempotent rescans (re-running the same window must not double-count mentions/likes). Per-post baselines prevent double-counting on first backfill.
4. **Provisional data stays flagged.** Sources with unconfirmed district/placement carry `provisional: true` and are excluded from headline stats and nearby results until verified. Never silently promote provisional data.
5. **Shop names are plain text.** Only the popup's 「Google 地圖搜尋」 button links out (Google Maps search with county + township in the query). Do not turn shop names into links.
6. **No secrets in the repo.** `THREADS_ACCESS_TOKEN` and any credentials stay in environment/secret storage, never committed. The official Threads API path in the scan script is dormant; do not revive it or add GitHub Actions scanning unless the owner asks.

## Data pipeline

- `bun run scan` (`scripts/scan-threads.ts`) ingests posts from `data/raw-posts.json` (written by the owner's Muse daily scan) or, if a token is configured, the official API. It extracts shops, dedupes, updates mentions （討論度） and likes, and rewrites `data/shops.json`.
- Special accounts (e.g. @zeke_6973 饕餮熊） are listed in the scan script's SPECIAL_ACCOUNTS mechanism; their posts and comments are included in scans, and backfill mode is resumable/idempotent. Only add accounts the owner names.
- Scanning schedule: the owner's Muse runs a daily 12:00 Asia/Taipei scan of the past 24h of Threads food posts, writes `data/raw-posts.json`, runs `bun run scan`, commits changed `shops.json`, and pushes. Push to `main` triggers `.github/workflows/deploy.yml` (build + GitHub Pages deploy). There is intentionally NO scheduled GitHub Actions scan.
- Data corrections (wrong township, duplicates, mis-extractions) are verified against real-world sources first, then applied as explicit edits with the evidence noted; do not guess a shop's township.

## Frontend conventions

- Filters: county select, 鄉鎮市區， 美食類別， 進階篩選 (min mentions, min likes, recency), keyword search, sort, and a Google-Maps-style locate button (geolocation permission only on tap; 5 km radius filter). Filter panels open only on explicit button clicks — never auto-open a panel as a side effect of another control.
- 「全台概覽」 resets county/township filters and nearby mode and returns to the full overview.
- Map zoom is fractional (zoomSnap 0, 0.5 steps) with smooth animation; respect `prefers-reduced-motion`.
- Touch targets ≥44px; keep cluster/label contrast accessible; desktop and mobile layouts both matter (mobile breakpoint ≤899px uses a collapsible filter panel).

## Development workflow

- Toolchain: Bun (runtime + build + test), TypeScript. PATH on the dev machine needs `$HOME/.bun/bin` and the nvm Node bin dir.
- Before committing: `bun run build`, `bun test`, and the UI checks (`bun run test:ui`, Playwright headless) must pass. Add regression tests for any behavior you fix.
- Verify like a user: serve locally on port 8090, check HTTP 200, shop count, and the exact interaction you changed in a headless browser at desktop and mobile widths. After pushing, verify the live GitHub Pages URL serves the new build.
- Commits: short imperative messages (e.g. "Fix desktop filter panel behavior"). Push to `main` only with green tests; the Pages deploy is automatic on push.
- Agent routing: Codex (gpt-6.3-astra, xhigh) is the default coding agent for this repo. If Codex usage/quota is insufficient, hand over to Antigravity CLI (agy) with "neon high" settings and tell the owner — do not silently switch to other agents.
- Report token usage per Codex round when the owner asks; usage is under the owner's ChatGPT subscription login, not API billing.

## Key files

- `src/main.ts` — UI wiring, filters, list rendering
- `src/map.ts` — Leaflet map, markers, popups, zoom
- `src/model.ts` — data parsing/validation, stats (provisional exclusion)
- `src/style.css` — all styles incl. responsive breakpoints
- `scripts/scan-threads.ts` — ingestion, dedupe, special accounts
- `scripts/check-ui.ts` — Playwright UI regression checks
- `data/shops.json` — the dataset (single source of truth)
- `SPEC.md` — original product spec
