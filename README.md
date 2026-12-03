# Aibo Pet — 慢慢變熟的小寵物

一個專為 **「自然日常聊天」×「小貓感小寵物慢慢變熟」×「Google Gemini 免費額度」** 重新設計的全新專案。

## 為什麼這版對話會更自然？

這版刻意做了大量「減法」，拿掉過去讓 LLM 產生 AI 味與劇本感的結構：

1. **四階段親密度 × 階段專屬 Few-shot 語感範例**（`src/services/bondStages.ts`）：
   - `Lv.1 剛來到你身邊`：怕生、好奇、話短短的，不自來熟。
   - `Lv.2 慢慢認得你`：戒心放下，開始輕鬆聊日常與小嘀咕。
   - `Lv.3 開始黏人了`：把你當自己人，會微微嘴硬掩飾在乎。
   - `Lv.4 離不開你了`：默契滿分的小跟班，溫柔接住情緒、偶爾撒嬌。
   - 每個階段直接切換 5 組道地台灣日常短訊範例（Show, don't tell），取代數值條（`78/100`）與長篇導演指令。
2. **主對話零 Tool Calling、零強制 `[OS]`**：
   - 聊天請求完全不掛載 Function Calling 工具，避免 Gemini 切回「AI 助手模式」。
   - 記憶筆記與熟悉度累積改由背景靜默觀察員（`src/services/memoryObserver.ts`）在回覆後非同步處理，Live2D 表情則用本機零延遲推斷。
3. **LINE 感多泡泡分段送出**：
   - 模型可用 `|||` 拆成 1～3 則短訊，前端搭配自然打字停頓依序冒出，並拿掉 token 計數、內心戲折疊框等開發者雜訊。
4. **專為 Gemini 免費額度與 Gemma 4 調優**：
   - 預設推薦 `gemini-2.5-flash`（也可切換 `gemini-2.5-flash-lite` 或 `gemma-4-26b-a4b-it`，自動處理 Gemma 的 `systemInstruction` 相容回退）。

## 本地啟動

```bash
npm install
npm run dev
```

## 測試與建置

```bash
npm test
npm run lint
npm run build
```
