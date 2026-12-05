# Changelog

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
