# Changelog

## 0.5.3
### Fixed
- **捕捉自創口味選擇與過濾無主詞應答句（`petSelfEngine.ts`）**：補齊「我要黑巧克力的，越苦越好」這類自由挑選偏好的提取規則，同時擋掉「那就好，不然我會心疼」這類依賴上文的應答反應句並提高喜好／願望權重，讓雙泡泡回覆優先收進真正代表她個性的那一句（如「我最喜歡一早醒來這樣靜靜跟你說話了」）。
- **清除主動開話題自我回音與重複點心提示（`petSelfEngine.ts`、`usePetChat.ts`）**：`rebuildPetMemoriesFromTurnsMath` 略過 `isProactive` 主動開話題泡泡避免自我強化，且主動開話題送出後會立即消耗已使用的 `pendingTouchHint`，不再在下一輪聊天重複跳出「剛剛拿了溫牛奶」。
- **強化「我的記憶」口語清潔、食物脈絡融合與過濾對寵更新話術（`mathMemoryEngine.ts`、`memoryObserver.ts`）**：過濾「我更新了你的自我回憶」「你要不要看看附近有什麼好吃的」，並將「好怪喔 不甜我都吃不了」自動結合上下文記為「`巧克力不甜我都吃不了`（🚫 地雷）」。
- **重建記憶改為完全冪等・不再虛胖 `×N`（`mathMemoryEngine.ts`、`petSelfEngine.ts`）**：兩側的「從對話重建記憶」重按幾次都只精準反映當前對話，不再每按一次就疊加倍增 `×2 → ×4 → ×8`，同時完整保留早於對話視窗的舊記憶、手動／核心記憶與跨區塊完全隔離。

## 0.5.2
### Changed
- **去菜單化・湧現式感官念頭引擎（`petDesireEngine.ts`、`petSelfEngine.ts`、`MemoryTab.tsx`）**：
  - 徹底移除內建固定菜名與固定活動清單，改為依即時溫度／天氣與時段產生純感官味覺傾向（例如「冰涼爽口、不想太油膩」「熱呼呼、喝得到暖湯」）與心情能量衝動，交由模型當下自由發想具體想吃或想做的事。
  - 強化自我記憶演化迴路：她自由發想說出的無主詞口語偏好（如「突然超想吃越式生春捲」「好想喝綠豆沙牛奶」）會自動收入「🐱 Aibo 的記憶」，並在未來時段自然回流成為她獨一無二的真實口味記憶；小本本小念頭卡片同步標示來源為「味覺傾向／記憶嘴饞」與「心情衝動／願望惦記／記憶心願」。

## 0.5.1
### Fixed
- **緊急修復啟動白屏 Bug（`petDesireEngine.ts`）**：修復 `computePetInnerDesire` 使用有號右移 `petSeed >> 1` 在高字元雜湊（台灣時區特定 3 小時時段，如 `2026-12-08-s4`）產生負索引導致啟動首幀拋出 `TypeError` 白屏的問題，全面改用無號安全索引 `pickBySeed` 並補齊全年 2,920 個時段回歸測試。
- **消除循環依賴與新增根層 `AppErrorBoundary`（`main.tsx`、`AppErrorBoundary.tsx`、`contextAssembler.ts`、`resonanceField.ts`）**：移除 `petDesireEngine.ts` 循環引用，並為 App 加上溫和的錯誤邊界復原畫面，避免未來任何非預期異常造成純白屏。

## 0.5.0
### Added
- **解放「🐱 她自己的記憶」區塊（`petSelfEngine.ts`、`usePetChat.ts`、`MemoryTab.tsx`）**：
  - 純數學（0 額外 API）自動從 Aibo 自己的回覆中提取她的喜好、嘴饞、小心願、撒嬌習慣與對你的承諾，並以 `subject: 'pet'` 嚴格隔離於「🧑 我的記憶」之外。
  - 內建反回聲（過濾重複你的記憶／系統查資料）與反敷衍守門員（過濾「只要是你點的我都好／只想發呆」），支援赫布強化（`×N`）、艾賓浩斯記憶穩定度、點 `☆` 收藏同步強化，以及小本本內手動新增與 **「🧮 從對話重建她的記憶」** 歷史回溯按鈕。
- **「她自己想要什麼」內在念頭引擎（`computePetInnerDesire`、`contextAssembler.ts`、`resonanceField.ts`）**：
  - 依時段、即時天氣、她的自我記憶與願望瓶，以純數學在每 3 小時視窗內穩定生成她此刻的 **「嘴饞小念頭」** 與 **「想做的小事」**。
  - 當你問「你想吃什麼」「你有沒有想要幹嘛」時，她會大方說出自己此刻真的想吃的東西或想做的事，不再只被動回「只要是你點的我都好／發呆」；同時注入心智共振場（`💭 小念頭`）作為主動開話題靈感，並於小本本「🐱 Aibo 的記憶」頂部顯示 **「✨ 她此刻的小念頭」** 卡片。

### Fixed
- **修復主動開話題的主詞翻轉殘留 Bug（`resonanceField.ts`）**：`buildResonanceField` 建立記憶共振原子時改經由 `formatMemoryForPetPerspective` 轉換視角，徹底杜絕主動開話題時把你說的「我會帶你一起去」反轉成「她要帶你去」。

## 0.4.6
### Added
- **純手機免手錶睡眠階段偵測（`PetSleepSensorService.kt`、`sleepSensorBridge.ts`、`sleepActigraphy.ts`）**：
  - 進入「🌙 晚安陪睡模式」時自動啟動 Android 低耗電前景感測服務（硬體 FIFO 5 秒批次取樣加速度計，鎖屏不中斷；網頁版亦支援 `DeviceMotion`）。
  - 醒來時以純數學 Cole-Kripke 平滑濾波＋90 分鐘生理週期模型，依翻身節律自動估算 **深眠、REM、淺眠與清醒比例** 並畫出彩色階段條（標示為 `手機翻身估算`）。
  - 內建硬桌面防呆：若手機整晚放在無震動床頭櫃，會誠實提示「放床墊角邊可測翻身」而不憑空捏造假數據。

## 0.4.5
### Changed
- **去遊戲化・保留底層自然默契過渡**：
  - 移除首頁 `Lv.X` 標籤與熟度進度條（改為純粹的「相伴第 N 天」）、聊天室與小本本標題的 `Lv.X` 字樣，並移除小本本「4 階段熟悉度路線與手動切換卡」，讓心智共振雷達與雙區塊海馬迴記憶成為視覺主角。
  - 全面解除散步系統的等級鎖：GPS 探索半徑（500m / 2km / 8km / 25km）與 24 個散步地點皆可自由使用。
  - 清除下棋、拍立得、桌面互動同步與小手帳中的「熟度 +N／Lv.X」手遊式數值文案；底層仍默默保留從初識到默契相伴的自然語氣過渡並 100% 相容既有備份。

## 0.4.4
### Added
- **雙區塊記憶架構（`MemorySubject: 'owner' | 'pet'`、`memoryPerspective.ts`、`MemoryTab.tsx`）**：
  - 小本本海馬迴拆成 **「🧑 我的記憶（我說過的話）」** 與 **「🐱 {petName} 的記憶（她說過的話・預留區塊）」** 兩大獨立區塊；目前優先專注記錄與重建使用者說過的話，未來可直接啟用她的獨立記憶區塊而互不干擾。
  - Markdown 匯出同步依「我的記憶」與「她的記憶」分區輸出。

### Fixed
- **徹底修復記憶主詞搞反問題（`memoryPerspective.ts`、`promptBuilder.ts`、`associativeMemory.ts`）**：
  - 送給模型的每一條記憶與 2-Hop 聯想皆先經過純數學視角轉換（`formatMemoryForPetPerspective`）：使用者說的「我喜歡宅在家裡」「我幫你更新了」會自動轉成她視角的「他喜歡宅在家裡」「他幫你更新了」（同時保護「我們」不被誤換），既有舊備份裡的記憶也立即生效、不再把你的喜好當成她自己的。

## 0.4.3
### Fixed
- **消除維基百科亂配雜訊（`searchSidecar.ts`）**：當 Gemini 免費層 Google Search Grounding 回傳 HTTP 429／額度受限時，不再把「現在查查看吧」「今天天氣怎麼樣」這類口語整句丟給維基百科全文搜尋（徹底杜絕出現網劇／演唱會無關條目）；改為先嘗試免費 Android 原生 **Google News 繁中 RSS**，維基百科僅允許明確百科詞條且標題重疊驗證通過，若額度受限則誠實顯示 `⚠️ Google 聯網額度受限（429）` 狀態膠囊。
- **在地天氣改走 Open-Meteo 真實即時資料（`builtinTools.ts`）**：像「那你查查今天天氣怎麼樣」直接命中 `get_weather_detail` 並優先讀取即時 GPS 天氣，不再被一般搜尋劫持。
- **補齊「現在查查看吧」上下文接續與鄉鎮免費圖資擴搜（`nearbyNavTool.ts`、`navigationService.ts`）**：剛聊過「哪裡有吃的」接著說「現在查查看吧」會自動銜接查附近店家；OpenStreetMap Overpass 鄉鎮半徑自動由 2.5km 放寬至 6.5km 並搭配免費 Nominatim 備援，即使無圖資也提供一鍵開啟 Google Maps 搜附近美食膠囊。

## 0.4.2
### Added
- **附近真實店家搜尋與一鍵 Google Maps 導航（`services/navigationService.ts`、`find_nearby_and_navigate`、`WhisperChipRow.tsx`、`PetBackgroundPlugin.kt`）**：
  - 結合 Android/Web 真實 GPS、OpenStreetMap Overpass 餐飲店家與 Gemini Google Search Grounding 同步查詢附近真實店名、方位與距離，並在回覆泡泡下方產生 **`🔎` 查詢細節** 與 **`🧭` 一鍵導航** 微動作膠囊。
  - 支援直接說「帶我去〇〇／導航到〇〇」及接續追問「帶我去那家／在哪裡啊」（自動銜接最近建議店家）。
  - Android 端實作原生 `openNavigation`（優先呼叫 `google.navigation:` 直啟 Google Maps 導航、依序退回 `geo:` 與網頁路線），若已開啟懸浮視窗權限會自動喚起 Aibo 桌面懸浮窗當語音副駕。

### Fixed
- **修復潛意識工具腦 404 Bug（`executiveSidecar.ts`）**：補回 `planViaGeminiFunctionCalling` 缺少的 `/v1beta` 路徑並擴充 `5xx`／網路異常備援鏈，讓自動呼叫工具與即時聯網真正生效。
- 補齊 `web_search` 的「查查／幫我找／搜尋一下」等自然口語觸發詞，並提升 Google Grounding 查詢逾時與字數上限。
- 收緊純數學記憶引擎（`mathMemoryEngine.ts`）的對寵問句／指令過濾，避免「又給你大更新了 感覺怎麼樣」「查查這附近有什麼吃的」等問句誤入使用者記憶。

## 0.4.1
### Added
- **純數學記憶形成引擎（`services/mathMemoryEngine.ts`）**：完全不經 LLM（0 額外呼叫、0 503/429 失憶），透過 TF-IDF 資訊熵＋陳述方向門控＋線上向量質心聚類與赫布強化（×2/×3 自動固化）＋艾賓浩斯遺忘曲線（`computeMemoryRetention`）＋餘弦/實體/同場時段自動連邊形成記憶。
- 小本本新增 **「🧮 從對話重建記憶」** 按鈕（0 API 掃描既有全部歷史對話算回遺失的回憶與連結）與 `×N` 強化標記。

### Fixed
- 修復手機打字時 `.app-dock` 導覽列蓋住聊天輸入框的問題（修正選擇器、點擊輸入框即隱藏 Dock 並即時同步 `--app-vh`）。
- 修復 Gemini `503` 高峰過載未觸發備援模型降級的問題。
- 修正睡滿 7.5 小時以上的睡眠提示語氣，標明「睡得很飽」。

## 0.4.0
### Added
- **統一心智共振場（`services/resonanceField.ts`）**：以 256 維語義 ＋ 8 維生活動能形態（含 EMA 情緒慣性）統一編碼記憶、懸念、願望與即時生理／天氣脈搏，即使沒提關鍵字也能跨資料共鳴。
- **主動開話題引擎（`evaluateProactiveEmergence` + `generateProactivePetOpener`）**：進聊天室、首頁低語與 Android 背景推播（`PetBackgroundWorker.kt`）都能依門檻放電自然主動開頭，並內建三道防洗版煞車（未回鎖定、3 小時冷卻、16 小時話題不應期）。
- **小本本「心智共振雷達」（`ResonanceCard.tsx`）**：即時顯示 8 維形態、浮現張力、發亮念頭，並提供一鍵實測主動開話題。
- **長對話管理（`chatArchive.ts`、`ChatHistoryTools.tsx`）**：視窗化漸進載入（預設最新 28 則＋無跳動載入更早對話）、關鍵字與分類篩選（★收藏／📷照片／✨主動說）、一鍵「整理舊對話」壓縮封存摘要並保留收藏與記憶。

### Fixed
- **修復打字／開鍵盤／上傳照片時聊天室往上跳動**（`useChatScrollPin.ts`、`chat.css`、`redesign-v2.css`）：移除造成高度跳動的 `content-visibility: auto` 與自動 `scroll-behavior: smooth`，加上 `overflow-anchor: none`、`visualViewport` 鍵盤偵測（開啟鍵盤時收起底部 Dock 84px 留白）、`ResizeObserver` 與圖片 `onLoad` 釘底。

## 0.3.0
### Added
- **雙腦解耦工具引擎（`services/tools/*`）**：
  - 共向量語義工具路由器（`semanticRouter.ts`）：複用海馬迴查詢向量，~80% 純閒聊零延遲/零額外呼叫，動作回合動態挑選 Top-4 工具。
  - 潛意識執行腦（`executiveSidecar.ts`）＋ 敘事蒸餾層：以 `flash-lite` 原生 Function Calling 執行 8 個內建工具（聯網搜尋、記喝水、番茄鐘、願望瓶、完成願望、生活回顧、懸念提醒、城市天氣），將結果蒸餾成第一人稱自然感受句送進聲帶模型，主對話零 Tool Schema 污染。
  - 執行期外掛註冊 API（`registerCustomTool`）與聊天泡泡下方可展開／一鍵撤銷的「微動作膠囊（Whisper Chips）」。
- **跨模態聯想海馬迴 v2（`associativeMemory.ts`、`memoryConsolidation.ts`）**：
  - 2-Hop 擴散激活（`related` / `causal` / `supersedes` / `cross_modal`），自動串聯記憶、願望瓶、手帳與明信片，並以「記憶編織」輸出 ≤ 2 句自然聯想。
  - 狀態更新自動標記歷史降權（`supersededById`）與未來事件懸念追蹤（Open Loops）。
  - 睡眠期記憶重整（Sleep Consolidation）：陪睡自動觸發（每日上限 1 次 `flash-lite`）並於小本本提供手動「整理海馬迴連結」按鈕與連結統計。
- 測試：`associativeMemory.test.ts`、`executiveSidecar.test.ts` 與 `ChatRoom` 微動作膠囊 UI 測試（總計 11 檔 70 項）。

## 0.2.0
### Added
- 微調資料匯出：訊息可標記 ★滿意／🛠待精修，設定頁可匯出 Alpaca JSON（`services/trainingExport.ts`）。
- 前端測試：`trainingExport`、`usePetChat`（標記互斥）、`ChatRoom`（jsdom + Testing Library）。
- README「範圍守則」。

### Changed
- `CompanionDrawer`、`NotebookDrawer` 依分頁拆成 `components/companion/*`、`components/notebook/*`。
- `outingService.ts` 的 24 個景點資料抽到 `outingSpots.ts`。
- Companion／Notebook／Settings／SleepSanctuary 改為 `React.lazy` 並於瀏覽器閒置時預載，縮小首包。

## 0.1.0 and earlier
- 初始功能：四階段親密度、自然度防火牆、海馬迴記憶、睡眠聖殿、外出明信片、GPS 探索、日記、Android 原生整合。
