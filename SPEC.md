# 台灣 Threads 美食地圖 — 專案規格

## 目標
純前端網站：用 Leaflet + OpenStreetMap 渲染台灣地圖，把 Threads 上被推薦的美食店家標在地圖上，可依地區與指標篩選。資料以 JSON 儲存，由外部排程每小時執行本專案的掃描程式後更新。

## 技術
- TypeScript + Bun runtime build（package.json scripts: dev / build / start）
- Leaflet（npm leaflet）+ OSM tile layer
- 純前端，無後端 API；資料讀取同站的 data/shops.json（fetch）
- 部署：推送至 `main` 時，由 GitHub Actions 測試並執行 `bun run build`，將 `dist/`（index.html、assets、data/shops.json 等）發布至 GitHub Pages。使用相對路徑，同時支援專案子路徑與本機 `http://localhost:8090/`。
- 掃描 script：scripts/scan-threads.ts（Bun + TS，手動執行：bun run scan）。功能：讀取 Threads 貼文原始資料（輸入檔 data/raw-posts.json，格式見 script 內註解；或環境變數 THREADS_ACCESS_TOKEN 存在時呼叫 Threads API keyword search），依台灣 368 鄉鎮名稱比對貼文內容（目前支援 13 個縣市的 249 個鄉鎮市區），萃取店名與提及次數（mentions = 貼文+留言提及總和）、讚數、最新提及時間，合併更新 data/shops.json（去重：同縣市及正規化店名或已確認別名視為同一家，累加 mentions、更新 lastMentionedAt、append sources）。
- GitHub Actions 每小時整點掃描，也可手動觸發。缺少 `THREADS_ACCESS_TOKEN` 時顯示通知並成功結束。資料有變更時只提交 `data/shops.json`，再觸發部署。
- API 首次掃描最近一小時，之後依各來源已排定的截止時間接續，重疊一分鐘並重試未完成時段。分別取得關鍵字結果與 `SPECIAL_ACCOUNTS` 帳號的貼文（首個為 @zeke_6973，饕餮熊）。指定帳號的貼文與其留言均進入既有萃取流程，同時出現在兩處的提及只計一次。
- `bun run scan -- --backfill-account zeke_6973` 逐頁回補該帳號所有可讀取的歷史貼文與留言。掃描器會在限流時退避，只在完整讀取一頁後暫存該頁與續掃游標。一般掃描及回補均保留同批成功貼文，讀取失敗時列出錯誤。
- UI 設計遵循 .codex/skills/ui-ux-pro-max/SKILL.md（先讀它，用它的 design system 搜尋工具選風格、配色、字體）

## 儲存與匯入

- 掃描與回補不要求媒體欄位，匯入時忽略貼文和留言附帶的媒體。店家和來源只保留下列模型欄位。舊檔的圖片欄位在讀取時移除，單純清理欄位不改變 `updatedAt`。
- `data/shops.json` 為網站唯一店家資料來源。以 `bun run build` 建置純靜態 `dist/`，唯一的資料輸出為 `dist/data/shops.json`。前端及 `serve.ts` 都不依賴 SQLite。掃描工具專用的 `data/.scan-state/scan.sqlite` 僅供鎖定、補掃時段與回補暫存使用。原始貼文、`.sqlite`、`.db` 及其附屬檔案不得隨站發布。
- 整批收集明示店名後才比對原文及留言。縣市及店名構成唯一鍵。店名使用 NFKC、台／臺與小寫正規化，移除空白、標點及常見詞尾，拒絕空值。重疊命中保留長名。建立新店時以穩定雜湊在行政區界內產生估算點。區名比對優先完整名稱，留言可沿用主文地區。跨縣市同名的鄉鎮市區或簡稱若無法由其他線索確認縣市，prep 列入待確認，scan 略過。
- 以帳號和貼文碼比對標準化的 HTTPS Threads 網址，作者不符時拒絕匯入。時間須為含時區的有效 ISO 字串，匯入統一轉為 UTC。相同貼文及留言重播不改變輸出，同批重複讚數取最大值，跨批以新讀值更新差額。
- 前端、建置及掃描共用資料解析。缺少備註時補空字串，必要欄位錯誤時拒絕整份資料，避免部分顯示或覆寫。載入失敗可重試，資料尚空與篩選零筆分開顯示。

## 資料模型（data/shops.json）
- updatedAt: ISO 時間。掃描造成變更時，取原快照與本批貼文、留言中的最晚時間，讓同樣輸入可重現。
- shops: 陣列，每筆包含：
  - id: string
  - name: 店名
  - county: 基隆市 | 台北市 | 新北市 | 桃園市 | 新竹市 | 新竹縣 | 台中市 | 彰化縣 | 南投縣 | 台南市 | 高雄市 | 花蓮縣 | 台東縣
  - township: 鄉鎮市區名
  - lat, lng: 座標（店家或鄉鎮中心附近）
  - categories: 食物類別陣列
  - mentions: 討論度（在貼文與留言中被提到的次數總和）
  - postCount: 出現的貼文數
  - totalLikes: 相關貼文讚數總和
  - lastMentionedAt: ISO 時間
  - sources: [{ url: Threads 貼文連結, author: @帳號, summary: 一句話推薦重點 }]
    - 選填欄位 `kind` 的值為 `"special-account"` 時，表示來源貼文由指定帳號發表，包含在該串留言中辨識的推薦。
    - `provisional` 標記來源待確認。保留原始值供查核，排除於更新讚數、排名、熱度、討論提及及指標篩選。若僅有待查來源，列表標示狀態並排在有統計資料的店家之後。
    - `mentionIds` 記錄「post」及「reply:留言 ID」，`estimatedThrough` 與 `unverified` 記錄歷史估計截止時間及餘額，`lastMentionedAt` 記錄已讀取的最近提及，`likes` 為逐篇讚數。
  - `unallocatedMentions` 為多來源尚未分配的估計提及。無法逐篇拆分的讚數合計以 `unallocatedLikes` 保留，所有標記 `pendingLikes` 的來源都有讀值後才整組結算。
  - `aliases` 為已確認別名陣列。位置精度 `locationPrecision` 為 `county`（位置待確認）或 `township`（行政區估算）。前者保留縣市與關鍵字搜尋，排除於行政區和附近 5 公里篩選。
  - note: 備註（可空）

## 功能
1. 地圖：Leaflet 全台視角，店家以 marker 呈現；marker 顏色/大小依討論度分級；點擊 marker 開 popup（店名、地區、討論度、推薦重點、來源連結、Google Maps 連結）。
2. 地區篩選：依序開放基隆市、台北市、新北市、桃園市、新竹市、新竹縣、台中市、彰化縣、南投縣、台南市、高雄市、花蓮縣、台東縣。其餘 9 個縣市顯示「開發中」且不可選。不要把 368 鄉鎮全部展開；用縣市選單 + 鄉鎮多選 chips。選縣市後地圖飛到該縣市範圍。
3. 篩選指標（可組合）：
   - 討論度 mentions（分級或門檻）
   - 讚數總和 totalLikes
   - 最近提及時間（近 24 小時 / 近 7 天 / 全部）
   - 食物類別 categories（多選）
   - 關鍵字搜尋（店名/備註）
   - 排序：討論度高到低、最新提及、讚數高到低
4. 店家列表在桌機右側欄、手機底部抽屜以文字列出店名、地區、類別與提及次數。點選整列可定位並開啟彈窗。列表和彈窗不顯示餐點照片或預留縮圖空間。
5. 店名是純文字，只有彈窗內的「Google 地圖搜尋」按鈕開啟 Google Maps，查詢包含店名、縣市及已確認的鄉鎮。
6. 顯示資料更新時間與目前顯示店家數。
7. RWD：手機可用（地圖全屏、底部抽屜列表、篩選可收合）。

## 鄉鎮資料
- 基隆市 7 區、台北市 12 區、新北市 29 區、桃園市 13 區、新竹市 3 區、新竹縣 13 鄉鎮市、台中市 29 區、彰化縣 26 鄉鎮市（含員林市）、南投縣 13 鄉鎮市、台南市 37 區、高雄市 38 區、花蓮縣 13 鄉鎮市、台東縣 16 鄉鎮市，共 249 個鄉鎮市區。
- `src/townships.ts` 的座標取自 taiwan-atlas 的 `towns-10t.json`，使用各行政區最大多邊形的質心。質心在區界外時改用最大內切圓圓心。
- 其他縣市在 UI 顯示「開發中」。

## 種子資料
種子快照有 203 家、228 筆來源關聯、577 次估計提及。高雄 24 家待查來源的 25 次提及不列入頁面統計，採計 552 次。最初的種子包含下方附錄的 43 家店及高雄市的 32 家店，共 75 家、104 次估計提及。種子資料整理於 2026-12-11，店家座標取行政區中心附近的概略位置，mentions 依留言推薦次數估計，lastMentionedAt 使用來源貼文日期。

高雄市的 32 家店來自兩篇徵集貼文，共 41 次估計提及。每店計入一篇貼文，依所屬討論串記錄原文讚數。行政區待查的 12 家店依清單暫歸區，並在 note 保留「鄉鎮待確認」。[高雄種子店家與來源](KAOHSIUNG-SEED.md)

## 驗收
- bun install && bun run build 成功
- bun run start 後 http://localhost:8090 可開啟：地圖與 marker 正常、篩選可用、Google Maps 連結正確、手機寬度可用

## 附錄：種子店家（店名｜縣市｜鄉鎮｜類別｜mentions 估計｜來源）
台北市 信義區（永春站虎林街一帶，來源 @artemis.doll 提問串 37 則留言 https://www.threads.com/@artemis.doll/post/Deq8aDjD0tO ）：
- 小陳牛肉麵｜牛肉麵｜6
- 東加炸雞｜炸雞｜4
- 大肥媽潤餅｜潤餅｜3
- 聚鼎｜小吃｜2
- 香廚炒飯｜炒飯｜2
- 牛味牛肉麵｜牛肉麵｜1（有人認為比小陳好吃）
- 老王牛肉麵｜牛肉麵｜1
- 易鄉涼麵｜涼麵｜1
- 陳家涼麵｜涼麵/水餃｜1
- 老翔記麻辣燙｜麻辣燙｜1
- 玉里傳統小吃店｜乾拌麵｜1
- 品豐小食｜小吃｜1
- 阿諦海鮮麵疙瘩｜麵疙瘩｜1
- 施家麻油腰花｜滷肉飯｜1
- 燕山湯圓永春店｜湯圓｜1
- 道食樂｜韓式｜1
- 無敵水餃｜水餃｜1
- 永春油飯（店名未確認）｜油飯｜1（來源 @yuyanapaq.10，2724 讚 https://www.threads.com/@yuyanapaq.10/post/Dd7wYuAEs-d ）

台南市 善化區（來源 @bud_626 提問串 105 則留言 https://www.threads.com/@bud_626/post/Df3xtVZEwID ，及 @chopper_foodlife ）：
- 福順牛肉湯（順福牛肉湯）｜牛肉湯｜3
- 好口味廣東粥｜廣東粥｜3
- 洪城牛肉麵｜牛肉麵｜1
- 玉竹根｜小吃｜1
- 連長牛肉麵｜牛肉麵｜1
- 味道食堂｜食堂｜1（善化高中對面）
- 滿粵餐館｜粵菜/煲仔飯｜1
- 曾記熱炒｜熱炒｜1
- 芬菊健康餐廳｜健康餐｜2
- CFB餐酒館｜餐酒館｜2
- 錢樂日式涮涮鍋善化店｜火鍋｜1
- 海老大叔炸蝦本鋪｜炸蝦｜1（黃昏市場）
- 豚吉屋｜拉麵｜1（來源 @chopper_foodlife https://www.threads.com/@chopper_foodlife/post/DdytjE9lJ9S ）
- 麵家壹霖丸｜拉麵｜1
- 八方緣烤鴨潛艇堡｜烤鴨｜2
- 米點子｜甜點｜1
- 阿呆海鮮湯｜海鮮湯｜1

台南市 新市區（來源 @iamlunaho 提問串 63 則留言 https://www.threads.com/@iamlunaho/post/DdQEqBrE-x0 ）：
- 阿華意麵｜意麵｜1（鮮蝦餛飩乾麵）
- 古早味麵店｜板條｜1
- 新市椒點乾鍋｜乾鍋｜1
- 日日夜宵｜宵夜｜1
- 花躲田間｜餐廳｜1（好停車）
- 端出牛肉小紅堂南科店｜牛肉麵｜2（大順三路125號2樓）
- 遇山茶｜茶飲｜1
- 麻辣串串香｜串串｜1
