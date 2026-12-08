# Aibo Pet Architecture Guide

This document defines the modular boundaries, dependency layers, and runtime invariants that keep Aibo Pet maintainable, fast, and natural in daily Taiwanese chat.

See [AGENTS.md](../AGENTS.md) for hard engineering rules and mandatory verification commands.

---

## 1. Layered Dependency Graph (Zero Circular Dependencies)

Modules flow strictly downward from UI to primitives:

1. **Types & Config** (`src/types/pet.ts`, `src/config/models.ts`, `src/utils/*`)
2. **Layer 1 Pure Primitives** (`src/services/textSimilarity.ts`, `src/services/memoryPerspective.ts`, `src/services/replyParser.ts`, `src/services/bondStages.ts`)
3. **Storage v3 Layer** (`src/services/storage/` -> facade `src/services/storage.ts`):
   - `defaults.ts` (constants, defaults, daily-log pruning, state migration defaults)
   - `mediaCodec.ts` (Blob/Base64 codec, turn & postcard dehydration/hydration)
   - `idbClient.ts` (IDB v3 handle, `turnsOpQueue`, media GC tracking)
   - `turnsStore.ts` (O(1) per-turn upserts, chronological & same-millisecond pagination, full-history liked-turn loading)
   - `backup.ts` (full backup JSON export/parse with API key stripping)
4. **Isolated Owner vs. Pet Memory & Resonance Pipeline**:
   - `associativeMemory.ts` (entity extraction & same-subject linking)
   - `mathMemorySalience.ts` & `mathMemoryEngine.ts` (owner memories only: `'owner'`)
   - `petSelfPatterns.ts` & `petSelfEngine.ts` (pet memories only: `'pet'`)
   - `memoryConsolidation.ts` (cross-subject link/supersede firewall + sleep consolidation)
   - `hippocampus.ts` (cooldown, echo suppression, semantic & lexical recall)
   - `resonanceEncoding.ts` & `resonanceField.ts` (8-dim ambient form & single-topic proactive emergence)
5. **Dual-Brain Chat & Subconscious Executive Pipeline**:
   - `tools/semanticRouter.ts` & `tools/builtinTools.ts` (conservative lexical + co-vector routing)
   - `tools/executiveSidecar.ts` (runs sidecar tools off the main chat payload)
   - `promptBuilder.ts` & `aiClient.ts` (Voice Cortex, Naturalness Firewall <= 960 chars, 1-assistant `|||` cadence anchor)
   - `chatOrchestrator.ts` (pure turn context prep, bubble/bond state transitions, feedback toggles)
6. **Hooks & Composition**:
   - `usePetStore.ts` = state hydration/save + `usePetMemoryActions.ts` + `usePetBackupAndHistory.ts`
   - `usePetChat.ts` -> delegates turn flow to `chatOrchestrator.ts`
   - `useSleepAndCare.ts` = care/weather/games + `usePomodoroCare.ts` + `useSleepCare.ts`
   - `useDiary.ts` -> reads full stored turns from `storage.ts`
7. **UI Components & App Shell** (`src/App.tsx`, `ChatRoom.tsx`, lazy drawers/modals).

---

## 2. Storage v3 Design (`meta` + `chat_turns` + `media` + `turnsOpQueue`)

- **Why split**: Embedding base64 images and 2,000 chat turns inside a single IDB JSON record stalls saves on mobile WebViews.
- **Object Stores** (`aibo_pet_db`, version 3):
  - `state` (`main_v2`): lightweight `PetAppState` metadata (`turns: []` when `chat_turns` is active).
  - `chat_turns` (`keyPath: 'id'`, index `by_createdAt`): up to `2,000` turns sorted by `createdAt`.
  - `media`: binary `Blob` entries referenced by `__idb_media__:<key>`.
- **Concurrency Invariant**: Every mutation to `chat_turns` (`upsertChatTurnAsync`, `syncChatTurnsStoreAsync`, `clearChatTurnsAsync`, `clearPetStorageAsync`) executes serially through `enqueueTurnsOp` in `idbClient.ts`. Never invoke `void syncChatTurnsStoreAsync(...)` (enforced by `npm run check:guard`).
- **Pagination Beyond 80 Turns**:
  - Initial load pulls the newest 80 turns (`INITIAL_LOADED_TURNS`) while keeping `historyVoiceTurns` (`loadLikedChatTurnsAsync`) so organic ★ voice learning preserves older starred examples.
  - `loadOlderChatTurnsAsync(beforeCreatedAt, limit, excludeIds)` uses an inclusive bound with `excludeIds` filtering so multiple turns sharing the same millisecond are never skipped.
  - Searching/filtering in `ChatRoom.tsx` automatically triggers `handleLoadAllTurnsForSearch`, and `useDiary.ts` / `exportPetBackupJsonAsync` load full stored turns.

---

## 3. Naturalness Firewall & Owner/Pet Isolation

- **Zero tools / `[OS]` in Voice Cortex**: `aiClient.ts` never attaches tool schemas. `executiveSidecar.ts` runs actions independently and passes short sensory whispers (`subconsciousNote`).
- **Positive prompting & strict trimming**: Non-search system prompts stay `<= 960` chars. Trimming drops background embellishments before explicit `extraContext` desires and never removes `subconsciousNote` or `searchFact`.
- **Owner vs. Pet isolation**: `'owner'` (`mathMemoryEngine`) and `'pet'` (`petSelfEngine`) memory blocks never merge, cross-link, or supersede one another across `associativeMemory.ts`, `memoryConsolidation.ts`, `resonanceField.ts`, and `promptBuilder.ts`.

---

## 4. Checklist for Adding Features Safely

1. Pick the single narrowest module layer; keep all new/edited `.ts`/`.tsx` files `<= 450` lines.
2. Add targeted unit or integration tests (`src/services/idbTestHelper.ts` for IndexedDB v3 paths, `goldenRegression.test.ts` for naturalness/memory invariants).
3. Run the required verification gate before committing:
   ```bash
   npm run lint && npm run check:guard && npm test && npm run build
   ```
