# Changelog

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
