# 脆食地圖

[開啟線上地圖](https://dylan-311220.github.io/taiwan-threads-food-map/) · [查看店家資料](https://dylan-311220.github.io/taiwan-threads-food-map/data/shops.json)

用 Leaflet 與 OpenStreetMap 探索 Threads 公開討論推薦的台灣店家。目前開放基隆市、台北市、新北市、桃園市、新竹市、新竹縣、台中市、彰化縣、南投縣、台南市、高雄市、花蓮縣、台東縣，共 249 個鄉鎮市區。其餘 9 個縣市在選單中標示為「開發中」。

原始種子快照收錄 203 家、228 筆來源關聯、577 次估計提及。高雄有 24 家的來源待確認，保留原始資料供核對，暫不採計相關的 25 次提及、讚數與日期。這份快照計入 552 次提及，僅有待查來源的店家列在排名之後。[高雄種子店家清單](KAOHSIUNG-SEED.md)

店家列表以文字顯示店名、地區、類別與提及次數。點選任一列可定位並開啟彈窗，查看推薦摘要和來源。只有彈窗內的「Google 地圖搜尋」會開啟 Google 地圖。位置依行政區估算。11 家分店未定、榮興水果店及高雄 12 家尚待確認行政區的店家，僅供縣市與關鍵字查詢，不計入行政區和附近 5 公里篩選，地圖搜尋也會略過不確定的區名。

## 本機執行

需要 Bun。請在專案根目錄執行以下指令。

```sh
bun install
bun run build
bun run start
```

開啟 <http://localhost:8090/>。開發時可使用 `bun run dev`，重新整理首頁會重新建置。正式版只需將整個 `dist/` 放上靜態網站服務。瀏覽器會從同站的 `data/shops.json` 載入資料，街道圖磚由 OpenStreetMap 提供。

若要在背景提供服務，可執行 `nohup bun run start > server.log 2>&1 < /dev/null &`。

## 靜態網站與掃描資料

`data/shops.json` 是網站唯一的店家資料來源。`bun run build` 驗證內容後在暫存目錄完成建置，再替換 `dist/`。發布內容為 HTML、前端靜態資產及唯一的資料檔 `dist/data/shops.json`。前端與 `serve.ts` 均不需要 SQLite。原始貼文、掃描進度、`.sqlite`、`.db` 檔都不會發布。

掃描與手動匯入都會略過貼文及留言的媒體欄位，不下載或儲存餐點照片。舊版店家資料仍可載入，建置及下次掃描時只會輸出資料模型內的欄位。

只有掃描工具使用 `data/.scan-state/scan.sqlite` 記錄寫入鎖、待重試的時段、回補游標與尚未完成回補的暫存頁。請保留這個私有目錄供下次執行使用。刪除後仍可瀏覽網站，但會失去續跑與補掃進度。

## 驗證

`bun test` 執行合併、模擬 API、真實種子、區界、建置及 HTTP 測試。執行 `bun run build` 後可用 `bun run test:ui` 跑無頭 Chromium 操作測試，需要 Playwright 配套的 Chromium 及系統相依套件（可用 `bunx playwright-core install --with-deps chromium` 安裝）。預設啟動暫時的本機站台，也可用 `UI_TEST_URL=http://localhost:8090/ bun run test:ui` 檢查既有服務。測試攔截外部圖磚，模擬定位和部分 JSON 回應。

## 手動匯入貼文

將原始資料存為 `data/raw-posts.json`，執行 `bun run scan`。以下為格式範例，網址與內容皆為示意。

```json
[
  {
    "id": "p1",
    "url": "https://www.threads.com/@food/post/example",
    "author": "@food",
    "timestamp": "2026-12-11T09:00:00+08:00",
    "text": "台南市善化區推薦「阿春牛肉麵」。",
    "likes": 12,
    "comments": [
      {
        "id": "c1",
        "timestamp": "2026-12-11T10:00:00+08:00",
        "text": "我也推薦阿春牛肉麵！"
      }
    ]
  }
]
```

- 時間須為含時區的有效 ISO 字串。網址限 HTTPS Threads 貼文頁，帳號必須與作者一致。匯入會統一為 `https://www.threads.com/@帳號/post/貼文碼`，並移除追蹤參數、片段。
- 貼文與留言各自比對地區。留言可沿用貼文地區。支援「台／臺」、行政區全名及多字區名的簡稱。跨縣市同名的行政區須有縣市線索才能定位。例如「仁愛」可指基隆市仁愛區或南投縣仁愛鄉，「新竹」也須區分縣、市。無法判定時，prep 會列入待確認，scan 會略過。
- 店名依既有店家、引號、明示的「店名」及常見餐飲名稱辨識。難以判斷時，可以在該貼文或留言附上 `"shopNames": ["店名"]`。新店使用經 Taiwan Atlas 區界檢驗的鄉鎮中心附近概略座標，類別可於匯入後校訂。
- 同縣市以正規化店名合併，忽略全半形、大小寫、空白、標點及總店、本店等常見詞尾。已核對的別名放在原店的 `aliases`。整批先建立店名字典，再比對每則內容。重疊處只計最長名稱，其他位置獨立出現的短名仍會計入。只有縣市時可命中既有店家，新店需有明確行政區。
- 每篇貼文及每則留言對同店各計一次，留言需保留穩定 ID。同篇的多則留言只佔一篇 `postCount`。原文讚數按來源計一次，新一輪取得讚數時只更新差額。同一批若有同篇的多個讚數版本，採最大值，避免依輸入順序決定結果。缺少讚數時保留已知數值。
- 重掃相同內容會保留原計數及更新時間。來源內的選填 `mentionIds`、`likes` 用於辨認已匯入的內容；對附錄估計值，`estimatedThrough`、`unverified` 用於逐次核對歷史提及。同店多篇的歷史提及先各保留一次，剩餘估計由同組舊留言抵銷。尚無法逐篇拆分的讚數以 `unallocatedLikes` 保留，直到所有 `pendingLikes` 都有讀值才替換總數。種子資料中的零讚可能表示原始資料未提供讚數。
- 掃描成功後執行 `bun run build`，靜態網站便會包含新的資料。資料格式詳見 [SPEC.md](SPEC.md)。

## 使用 Threads API

設定環境變數 `THREADS_ACCESS_TOKEN` 後，`bun run scan` 首次會掃描執行前一小時。之後每個帳號和查詢分別接續前次時段，重疊一分鐘，延遲區間按小時切分。失敗時會保留同批成功貼文並列出來源、時段和錯誤，下一輪自動重試未完成區段。預設搜尋「基隆美食、台北美食、新北美食、桃園美食、新竹美食、台中美食、彰化美食、南投美食、台南美食、高雄美食、花蓮美食、台東美食」。可以用半形逗號分隔的 `THREADS_KEYWORDS` 自訂查詢。關鍵字搜尋使用 `threads_keyword_search` 權限。[關鍵字搜尋](https://developers.facebook.com/documentation/threads/keyword-search.md)

同一次掃描也會讀取指定帳號在該時段內的所有貼文，包含沒有搜尋關鍵字的貼文，並逐頁擷取其留言。清單位於 `scripts/special-accounts.ts` 的 `SPECIAL_ACCOUNTS`，以小寫帳號填寫，目前收錄 @zeke_6973（饕餮熊）。貼文與留言共用既有的店家辨識與計數規則，來源會標記 `kind: "special-account"`。

公開帳號貼文需要可查詢該帳號的 `threads_profile_discovery` 權限。留言亦受權杖的回覆讀取權限與貼文擁有者限制。若指定帳號的對話無法讀取，掃描器會回報失敗，其他可讀來源仍可匯入。無權讀取的讚數會沿用已知值。[公開帳號貼文](https://developers.facebook.com/documentation/threads/retrieve-and-discover-posts/retrieve-posts.md) · [Threads 回覆權限](https://developers.facebook.com/documentation/threads/retrieve-and-manage-replies)

### 回補帳號歷史

```sh
bun run scan -- --backfill-account zeke_6973
```

回補使用同一個權杖，逐頁讀取 API 提供的完整貼文歷史與各篇留言。遇到限流會依 `Retry-After` 與指數退避重試。只在整頁成功時將該頁與下一頁游標一起暫存在掃描狀態。整批結束時跨頁比對店名、合併至 `data/shops.json`，再清理暫存頁。若遇到讀取失敗，仍會合併已讀取的貼文，保留續掃進度。中斷後在同一工作目錄重跑指令即可續掃。完成後會清除該帳號的游標，再次回補可讀取舊貼文的新留言，已匯入的提及只計一次。

## GitHub Pages 與每小時掃描

推送至 `main` 時，[部署流程](.github/workflows/deploy.yml) 會執行 `bun install --frozen-lockfile`、`bun test` 與 `bun run build`。全部通過後，GitHub Pages 只會發布 `dist/`。在 Settings → Pages 將 Source 設為 GitHub Actions。

[掃描流程](.github/workflows/scan.yml) 排定於每小時整點（UTC，`0 * * * *`）執行。尚未設定權杖時，流程會顯示通知並成功結束。啟用方式如下。

1. 前往 [Settings → Secrets and variables → Actions](https://github.com/dylan-311220/taiwan-threads-food-map/settings/secrets/actions)，選擇 **New repository secret**。
2. 名稱填入 `THREADS_ACCESS_TOKEN`，值填入具備上述查詢權限的 Threads API 存取權杖。只填權杖本身，省略 `Bearer` 前綴。
3. 等待下次排程，或在 [Actions → Scan Threads](https://github.com/dylan-311220/taiwan-threads-food-map/actions/workflows/scan.yml) 選擇 **Run workflow**，指定 `main`。

掃描與手動觸發會依序執行。只有 `data/shops.json` 變更時，流程才會提交這個檔案並觸發部署。若部分來源失敗，流程會先保存成功匯入的資料，再回報失敗。排程使用 Actions 快取記錄各來源的掃描時段與待重試時段。快取失效時會從最近一小時重新開始。公開儲存庫的快取可被分支讀取，歷史回補請使用本機的私有掃描目錄，避免暫存貼文進入快取。
