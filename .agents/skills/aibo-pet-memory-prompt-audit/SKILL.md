---
name: aibo-pet-memory-prompt-audit
description: >-
  Use when modifying aibo-pet memory engines (memories[].subject), prompt assembly
  (promptBuilder.ts, aiClient.ts, petDesireEngine.ts, resonanceField.ts), sidecar
  tools (executiveSidecar.ts), or IndexedDB v3 turn storage (storage/).
---

# Aibo Pet Memory, Prompt & Storage Audit

Run the targeted audits below whenever changing memory isolation, prompt generation, sidecar tool routing, or IndexedDB turn persistence.

## 1. Naturalness Firewall Audit

- **`src/services/aiClient.ts`**: Verify main chat payloads attach **zero** tool schemas and **zero** `[OS]` roleplay tags. Tool execution must stay isolated inside `src/services/tools/executiveSidecar.ts`.
- **`src/services/promptBuilder.ts`, `src/services/petDesireEngine.ts`, `src/services/resonanceField.ts`**: Verify zero negative meta-instructions (`別說都好`, `別只說發呆`, `別硬背`, `別像報告`, `別只說隨便`); express desires and memories as positive inner feelings.
- **Prompt budget & shedding**: Verify non-search system prompts stay `<= 960` chars, trimming sheds `woven` -> `petSelf` -> extra `coreOwner` **before** `extraContext`, and `subconsciousNote` / `searchFact` are never stripped.
- **Proactive openers**: Verify `generateProactivePetOpener` receives `recentTurns`, stays on **1** coherent topic (never stitches unrelated atoms with `而且又聯想到`), and avoids duplicating `pendingTouchHint`.
- **Tool triggers**: Verify `src/services/tools/semanticRouter.ts` and `executiveSidecar.ts` do not trigger `get_weather_detail` or `web_search` on casual remarks (e.g. `這天氣要冷不冷要熱不熱`).

## 2. Owner vs. Pet Isolation Audit (`memories[].subject`)

When modifying `memories[].subject` (`'owner' | 'pet'`) or memory schemas, inspect every consumer:
- `src/services/memoryPerspective.ts` (`getMemorySubject`, `partitionMemoriesBySubject`, `formatMemoryForPetPerspective`)
- `src/services/mathMemoryEngine.ts` (owner memories only — never touch `'pet'`)
- `src/services/petSelfEngine.ts` (pet memories only — never touch `'owner'`)
- `src/services/associativeMemory.ts` (never link or supersede across `'owner'` and `'pet'`)
- `src/services/memoryConsolidation.ts` (prune cross-subject links; reject cross-subject `supersedes`)
- `src/services/hippocampus.ts` (cooldown & recall)
- `src/services/resonanceField.ts` (perspective alignment & atom labels)
- `src/services/promptBuilder.ts` (separate owner vs. pet sections)

## 3. IndexedDB v3 Storage Audit (`turns` & `src/services/storage/`)

When modifying `turns` or `src/services/storage/*`, inspect every consumer:
- `src/services/storage.ts` & `src/services/storage/*`: verify `enqueueTurnsOp` serialization (never `void syncChatTurnsStoreAsync(...)`), awaited v2->v3 migration, inclusive same-timestamp pagination, and full-history liked-turn loading.
- `src/hooks/usePetStore.ts` (`olderTurnsCount`, backup export/import, `allLikedTurns`)
- `src/hooks/usePetChat.ts` (`upsertChatTurnAsync`, `extractLikedVoicePairs`)
- `src/hooks/useAppDerived.ts` & `src/hooks/useDiary.ts` (must not lose turns older than the initial 80-turn window)
- `src/components/ChatRoom.tsx` (search/filter triggers full-history load when paginated)

## 4. Targeted Regression & Full Verification

Run the targeted memory/prompt/storage suite first:
```bash
npx vitest run \
  src/services/goldenRegression.test.ts \
  src/services/memoryPerspective.test.ts \
  src/services/mathMemoryEngine.test.ts \
  src/services/petSelfEngine.test.ts \
  src/services/memoryConsolidation.test.ts \
  src/services/associativeMemory.test.ts \
  src/services/resonanceField.test.ts \
  src/services/aiClient.test.ts \
  src/services/tools/executiveSidecar.test.ts \
  src/services/storage.integration.test.ts
```

Then run the full verification gate:
```bash
npm run lint && npm run check:guard && npm test && npm run build
```
