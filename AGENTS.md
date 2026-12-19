# AGENTS.md — 脆食地圖 (taiwan-threads-food-map)

Guidance for AI coding agents (Codex, Antigravity/agy, Muse, etc.) working in this repository. Owner: Wei-Han (GitHub: dylan-311220).

## What this project is

A pure-frontend Taiwan food map built from Threads food posts. TypeScript + Bun, Leaflet + OpenStreetMap, no backend. Published shop data lives in `data/shops.json`; `bun run build` produces a static `dist/` deployed to GitHub Pages (https://dylan-311220.github.io/taiwan-threads-food-map/). A local Bun server (`serve.ts`, port 8090) serves the same build on the owner's machine (dylan-playground) behind Tailscale Serve.

The 13 open regions in UI order are 基隆市、台北市、新北市、桃園市、新竹市、新竹縣、台中市、彰化縣、南投縣、台南市、高雄市、花蓮縣、台東縣. 員林市 is a township-level city in 彰化縣. The remaining nine counties render as 開發中 (in development).

## Hard rules (do not violate)

1. **No food images.** Do not fetch, store, or display shop/food photos anywhere: no image fields in `shops.json`, no shop `<img>` in list cards or popups, no image handling in the scan pipeline. The owner explicitly does not want food pictures. (Brand/relief artwork assets are fine.)
2. **Static JSON only.** The shipped site is pure static files: `dist/` + `data/shops.json`. SQLite (`bun:sqlite`) may be used ONLY as scan-time state for dedupe/bookkeeping under `data/.scan-state/`; never ship a database or require a backend.
3. **Dedupe at ingestion.** Scan-time dedupe must identify duplicate shops before writing `shops.json`: normalized name + county matching, aliases merged, order-independent and idempotent rescans (re-running the same window must not double-count mentions/likes). Per-post baselines prevent double-counting on first backfill.
4. **Provisional data stays flagged.** Sources with unconfirmed district/placement carry `provisional: true` and are excluded from headline stats and nearby results until verified. Never silently promote provisional data.
5. **Shop names are plain text.** Only the popup's 「Google 地圖搜尋」 button links out (Google Maps search with county + township in the query). Do not turn shop names into links.
6. **No secrets in the repo.** `THREADS_ACCESS_TOKEN` and any credentials stay in environment/secret storage, never committed. The official Threads API path in the scan script is dormant; do not revive it or add GitHub Actions scanning unless the owner asks.
7. **Map threshold.** Only shops with `mentions >= 2` belong in `data/shops.json`. Track one-mention shops in `data/pending-shops.json` in Git, never in `dist/`. Prep matches exact names and aliases across both files. Scan merges both catalogs under the same write lock, dedupes mentions and likes, then moves the entire record to the map at the second mention. Preserve IDs, sources, baselines, aliases and provisional flags. Each county/name or alias and each ID must belong to just one shop across both files.

## Data pipeline

Muse runs daily at 12:00 Asia/Taipei. Fetch dumps → prep → read summary → resolve review items → scan → publish → report. **On the normal path Muse reads only `prep-summary.json` and the single publish JSON on stdout.** Keep the full results, logs and intermediate JSON out of the conversation and out of Git. Stop on any command failure and report the failed step.

1. From the repo root on `main`, create a fresh ignored directory and pin the end of the 24-hour window.

   ```sh
   dumps=$(mktemp -d data/threads.XXXXXXXX)
   end=$(date -u +%Y-%m-%dT%H:%M:%SZ)
   ```

2. Use the existing fixed Threads connector commands for 基隆美食, 台北美食, 新北美食, 桃園美食, 新竹美食, 台中美食, 彰化美食, 南投美食, 台南美食, 高雄美食, 花蓮美食, 台東美食, @zeke_6973's threads/replies and post comments. Redirect each JSON response to its own `"$dumps/NAME.json"` (one file per page). Request text and metadata only. For a comment page without parent IDs, save it under `{"postId":"…","comments":[…]}` using the ID passed to the fetch. Never infer the parent from the filename. Only add accounts the owner names to `SPECIAL_ACCOUNTS`.
3. Run prep and read the summary. Check the input, review and orphan counts. An unexpected zero can mean a failed fetch or an unsupported shape.

   ```sh
   bun run prep -- --input "$dumps" --hours 24 --now "$end" --out data/raw-posts.json --summary prep-summary.json &&
     cat prep-summary.json
   ```

4. Only for flagged IDs, consult the relevant source if necessary. Leave uncertain items out. Append verified records to `data/raw-posts.json` in the scanner's existing array format before scanning. Resolve conflicting clues and supply new `shopNames` only with evidence. Re-running prep replaces this file. Verify corrections against real-world sources, record the evidence, and never guess a township or promote provisional sources.
5. Scan the local file and publish. The empty token keeps the official API dormant. Playwright requires Chromium and its system libraries (see README). On dylan-playground the current local library directory is included below. Omit that setting when the dependencies are installed system-wide. Report the summary counts, review decisions, added/updated shops and deployment status.

   ```sh
   libs=/tmp/foodmap-work/browser-libs/usr/lib/x86_64-linux-gnu
   if [ -O "$libs" ]; then export LD_LIBRARY_PATH="$libs${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"; fi
   THREADS_ACCESS_TOKEN='' bun run scan >"$dumps/scan.log" 2>&1 &&
     bun run publish 2>"$dumps/publish.log"
   ```

### Prep input and decisions

`bun run prep -- --input <dir>` uses the paths and 24 hours above by default. `--now` accepts ISO time with a timezone and defaults to the current time. Reuse the same value for reproducible output, including `generatedAt`. Prep reads JSON files recursively, including normalized post arrays and nested objects such as `data.edges[].node`, search results and profile feeds. Examples live in `scripts/fixtures/prep/`.

- Supply a stable `id` (also `pk`, `postId`, `thread_id`, `media_id`) and `text` (also `body`, `message`, `content`, `caption.text`). Use `author`, `username`, `handle` or a nested user/author/owner username. A Threads `url`, `permalink` or `link` can supply the handle. A real `shortcode` or `code` plus handle can supply the permalink.
- Times include `timestamp`, `created_at`, `taken_at`, `published_at` and camelCase variants. Use zoned ISO strings or Unix seconds/milliseconds. Likes accept `likes`, `likes.count`, `like_count`, `likes_count` and camelCase variants. Missing likes stay omitted so scan preserves existing totals.
- Nested `comments`/`replies` inherit the post ID. Separate comments can use `parent_id`, `root_post_id`, `reply_to_id`, `post_id` distinct from the comment ID, camelCase equivalents or `replied_to.id`. Unlinked profile replies with their own permalinks are posts. Prep groups by ID, keeps the longest text and maximum likes, merges unique comments and counts missing parents in `counts.orphanComments`. `deduped` counts unique posts. Output sorts by UTC timestamp then ID.
- Across post and comments, a candidate needs one open county (a unique township can imply it), at most one township, a food term and no exclusion. Prep uses `src/townships.ts`, scan's `foodTypes`, shop categories except 其他, plus 美食、夜市、餐廳、早午餐、好吃、必吃、推薦. It appends a unique clue such as （台北市信義區） once. Only exact name or alias occurrences in each item's text supply canonical `shopNames` for that county. Scan still performs its own recognition, mention dedupe and likes updates.
- Prep and scan share `scripts/regions.ts`. When a township name or abbreviation belongs to several open counties (e.g. 中山區 in 台北市 and 基隆市), require county context. A reply can inherit that context from its parent. Bare 新竹 needs another clue to distinguish 新竹市 and 新竹縣. Bare 桃園、彰化、南投、花蓮、台東 identify only the county or municipality. Use the full township name to identify 桃園區、彰化市、南投市、花蓮市、台東市. Resolve 仁愛 and 信義 to the correct 鄉 or 區 using the county. Send unresolved or conflicting matches to prep review and skip them in scan. Never choose by list order.
- Drop posts outside the inclusive window, posts confined to closed counties, posts lacking food evidence, and 活動、美食節、快閃、擺攤、批發、販售、團購 without shop evidence. Review conflicting counties or districts (including 中永和), food without a region, invalid post times, unusable candidate sources or comment times, and exclusions with shop evidence such as a known or quoted name, address, business hours or restaurant wording. Review entries never enter scan automatically.

### Publish

`bun run publish` runs `bun test`, checks both shop files, reports the candidate count in `pending`, and compares published shop IDs and contents against pre-commit `git show HEAD:data/shops.json`. No changes means exit 0 with `changed:false`. `bun run publish -- --dry-run` stops after tests and the diff. For changes, publish builds, runs the UI checks, commits only the two shop files (including pending-only changes), then pushes `origin main`. The push triggers `.github/workflows/deploy.yml`. There is no scheduled GitHub Actions scan.

Publish checks the Pages JSON count and contents for up to five minutes, including updates with unchanged counts. It uses Linux `/proc` and `lsof` on dylan-playground to restart only this project's `bun serve.ts` on 8090 and verify HTTP 200. `deployed` and `localServer` are true only for completed checks. Progress and errors go to stderr. A nonzero exit after commit needs investigation of the push, deployment or local restart even if the working tree is now clean.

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
- `scripts/prep-raw-posts.ts`, `scripts/threads-dumps.ts` — connector normalization, classification and review
- `scripts/regions.ts`, `scripts/recognition.ts` — shared county and township signals, shop recognition
- `scripts/scan-threads.ts` — ingestion, dedupe, special accounts
- `scripts/publish-scan.ts` — daily data checks, commit, push and deployment verification
- `scripts/check-ui.ts` — Playwright UI regression checks
- `data/shops.json` — published shops with at least two mentions
- `data/pending-shops.json` — one-mention candidates used by prep and scan
- `scripts/shop-store.ts` — validation and partitioning of both shop files
- `SPEC.md` — original product spec
