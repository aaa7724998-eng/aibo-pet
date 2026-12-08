# Aibo Pet — 慢慢變熟的 Live2D 小寵物

一個專為 **「自然日常聊天」×「小貓感小寵物慢慢變熟」×「Google Gemini 免費額度」×「Android 深度陪伴」** 打造的跨平台 Web PWA / Android App（React 19 + TypeScript + Vite + Capacitor 8）。

---

## 核心特色

### 1. 自然度防火牆（Naturalness Firewall）
刻意對 LLM 對話做大量減法，消除常見的 AI 味與劇本感：
- **四階段親密度 × 專屬 Few-shot 語感**（`src/services/bondStages.ts`）：
  - `Lv.1 剛來到你身邊 (shy)`：怕生、好奇、話短短的，不自來熟。
  - `Lv.2 慢慢認得你 (warming)`：放下戒心，開始輕鬆聊日常與小嘀咕。
  - `Lv.3 開始黏人了 (cozy)`：把你當自己人，會微微嘴硬掩飾在乎。
  - `Lv.4 離不開你了 (bonded)`：默契滿分的小跟班，溫柔接住情緒、偶爾撒嬌。
- **有機語感學習**：在聊天訊息上按星號（★）收藏喜歡的回覆，最多取 2 組直接替換預設範例，讓語氣慢慢貼近你的偏好且絕不膨脹 Prompt。
- **主對話零 Tool Calling、零強制 `[OS]`**：
  - 搜尋（`searchSidecar.ts`）與長期記憶抽取（`memoryObserver.ts`）皆在旁路非同步執行。
  - 海馬迴記憶召回（`hippocampus.ts` + 256 維 Gemini Embedding）嚴格限制核心記憶 `<= 6`、語意／詞彙召回 `<= 3`。
- **LINE 感多泡泡分段送出**：支援 `|||` 分段為 1～3 則短訊，搭配自然打字停頓與 Live2D 嘴型同步 TTS。
- **為免費額度調優**：預設 `gemini-2.5-flash` 並關閉 Thinking（`thinkingBudget: 0`），支援 429 自動降級鏈（`gemini-2.5-flash` → `gemini-2.5-flash-lite` → `gemma-4-26b-a4b-it`）及 OpenAI 相容自訂端點。

### 2. 日常陪伴與小窩生活
- **Live2D 互動舞台**：摸頭、餵小點心（奶油餅乾／溫牛奶／草莓大福）、依天氣自動戴墨鏡／撐傘、隨時間變化的房間氛圍。
- **睡眠聖殿與 Health Connect**：沉浸式暗色陪睡模式、程式合成白噪音（雨聲／海浪／溫暖壁爐）、7 日睡眠評分圖表，並在 Android 上支援 **Health Connect 睡眠雙向讀寫**。
- **8 來源自動小手帳（Pet Diary）**：整合當日聊天、照片、摸頭、點心、五子棋、番茄鐘、睡眠、外出紀錄與你貼上的回信小紙條，支援睡前與隔日早晨自動補寫。
- **外出明信片與真實 GPS 周邊探索**：內建 24 個隨熟度解鎖的經典微景點，並可透過 Android 原生定位 + OpenStreetMap Overpass API 探索你身邊真實的公園、咖啡廳、書店與水岸（依熟度解鎖 `500m → 2km → 8km → 25km`），自動沖洗拍立得明信片並帶回紀念品。
- **日常照護與小遊戲**：喝水追蹤、番茄鐘專注陪伴、15×15 戰術五子棋 AI。

### 3. Android 原生深度整合
- **桌面懸浮小寵物**（`PetOverlayService.kt`）：支援 Live2D 動態懸浮窗與省電圓球模式，可在其他 App 上長按摸頭、餵點心，返回 App 自動回寫熟度與日記。
- **防過期每日通知 & 背景主動關心**（`PetDailyNotificationReceiver.kt`、`PetBackgroundWorker.kt`）：內建 75 分鐘過期防護與時段守門，避免 OEM 省電延遲導致錯亂提醒。
- **安全性強化**：Android 端透過 `AndroidKeyStore` AES-GCM 加密儲存 API Key（`PetSecretStore.kt`）；App 內自動更新器（`PetUpdaterPlugin.kt`）強制 HTTPS、官方 GitHub Repo 路徑白名單、逐跳 Redirect 檢查與 fail-closed SHA-256 校驗。

### 4. 微調資料匯出（選用）
在聊天訊息下按 ★（滿意）或 🛠（待精修）標記，於「設定 → 備份與還原」按 **匯出微調資料（Alpaca）**，即可得到 Unsloth QLoRA 可用的 JSON（`instruction / input / output / rating / stage`，多泡泡以 `|||` 保留 LINE 語感）。此功能只讀取標記，不影響主對話與 Prompt。

---

## 範圍守則（Scope Guard）

Aibo Pet 的核心是「**自然日常聊天 × 慢慢變熟**」。目前功能面已足夠寬，後續遵守：

1. **功能凍結**：新增功能需先說明如何強化「自然度」或「熟悉感」，否則不收。
2. **不破壞自然度防火牆**：主對話維持零 Tool Calling、零強制 `[OS]`，記憶召回維持上限。
3. **每個 PR 附測試**：services 以 vitest（node）測，元件／hooks 以 `// @vitest-environment jsdom` + Testing Library 測。
4. **單檔 <= 450 行**（由 `npm run check:guard` 自動把關，詳見 [AGENTS.md](./AGENTS.md) 與 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)）。
5. **重面板走動態載入**：Companion／Notebook／Settings／Sleep 皆為 `lazy`，閒置時預載。

---

## 專案架構

```text
src/
├── App.tsx                  # 輕量組裝與版面層
├── hooks/                   # 領域邏輯拆分（Store / MemoryActions / BackupAndHistory / NativeSync / Chat / Outing / Diary / Care / Pomodoro / Sleep）
├── components/              # Live2D 舞台、3 段滑動聊天抽屜、陪伴抽屜、小本本、陪睡聖殿、設定彈窗
├── services/                # AI Client、ChatOrchestrator、Prompt 防火牆、雙向隔離海馬迴、IndexedDB v3 分離儲存（storage/）、GPS/外出/日記/五子棋
├── styles/                  # 模組化 CSS（tokens / base / stage / chat / drawers / sleep-and-games / atmosphere-mobile / outing-and-diary）
└── utils/                   # 圖片壓縮、拍立得明信片 Canvas 繪製
android/app/src/main/java/com/aibopet/app/
├── PetStageRules.kt         # 與前端對齊的 4 階段親密度規則
├── PetSecretStore.kt        # AndroidKeyStore AES-GCM 金鑰加密儲存
├── PetBackgroundPlugin.kt   # Capacitor 薄入口（委派給 Location / TTS / Export Helpers）
├── PetBackgroundWorker.kt   # 背景 AI 主動關心推播 Worker
├── PetDailyNotificationReceiver.kt # 防過期精準排程通知
├── PetOverlayService.kt     # 桌面懸浮 Live2D / 圓球服務
├── PetHealthConnectPlugin.kt # Android Health Connect 睡眠雙向同步
└── PetUpdaterPlugin.kt      # 安全 App 內更新器（搭配 UpdateUrlValidator.kt）
```

---

## 本地開發、測試與建置

```bash
# 安裝依賴
npm ci

# 啟動開發伺服器
npm run dev

# 靜態檢查、架構守衛、單元測試與正式建置
npm run lint
npm run check:guard
npm test
npm run build
```

### Android APK 建置與原生單元測試

```bash
# 同步前端建置產物至 Android
npm run build
npx cap sync android

# 執行 Android Kotlin 單元測試
cd android
./gradlew testDebugUnitTest

# 編譯 Debug / Release APK
./gradlew assembleDebug
./gradlew assembleRelease
```

若在 GitHub Actions 自動發版正式簽章 Release APK，請在 Repository Secrets 設定：
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

未設定時 CI 會自動回退為 Debug APK 並發布至 `latest-apk` GitHub Release（含 `latest-version.json` 與 SHA-256 校驗碼）。

---

## 資料隱私與第三方資產說明

- **本機優先（BYOK）**：所有對話、記憶、睡眠與明信片皆僅儲存於使用者本機（IndexedDB v3：meta / chat_turns 分頁 / media Blob 分離儲存）；匯出 JSON 備份時會自動清除所有 API Key。
- **第三方資源與授權提醒**：
  - 本專案內含 Live2D Cubism SDK Core（`public/vendor/live2dcubismcore.min.js`）與模型資產（`public/models/ug/`）；若計畫將本專案用於商業發行或上架公開應用程式商店，請先確認並遵守 Live2D Cubism SDK 官方授權條款及模型原作者之使用規範。
  - 真實周邊探索使用 OpenStreetMap Overpass 公開資料（© OpenStreetMap contributors，ODbL）；即時天氣使用 Open-Meteo API。
