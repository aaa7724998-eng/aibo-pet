# AGENTS.md — Engineering Rules for Aibo Pet

This repository is a personal Live2D companion PWA & Capacitor 8 Android app whose core promise is **natural Taiwanese casual chat ("自然日常聊天") + organic bonding ("慢慢變熟")**. Every code change MUST preserve conversational naturalness, data integrity, and small-module discipline.

---

## 1. Commit & Scope Discipline
- **Single-purpose commits only**: Each task or commit edits **one subsystem** or fixes **one class of bug**. Never bundle storage rewrites, UI hiding, and prompt engineering into a single commit.
- **Zero unrequested UI hiding**: Never hide existing user-facing Notebook, Memory, or Resonance features behind `developerMode`. Only engineering-only tools (`PromptViewerSection`, Alpaca fine-tuning export, `🛠 待精修` turn button) belong behind `developerMode`.
- **No silent behavioral changes**: When touching shared state or prompts, add or update targeted unit/regression tests in the same commit.
- **Never commit user backups or secrets**: Never stage `*.json` backup exports, API keys, or personal logs.

---

## 2. Naturalness Firewall Invariants (Red Lines)
1. **Zero tools / zero `[OS]` on main chat**: Main chat payloads in `aiClient.ts` MUST NOT attach tool schemas or `[OS]` roleplay tags. Tool execution runs strictly in `executiveSidecar.ts` and feeds short natural sensory whispers into `promptBuilder.ts`.
2. **Zero negative meta-instructions**: Do NOT pile negative rules into system prompts or desire hints (never add phrases like `別說都好`, `別只說發呆`, `別硬背`, `別像報告`, `別只說隨便`). Express desires and memories as positive, natural inner feelings.
3. **Strict prompt budget & shedding order**: Non-search system prompts MUST stay `<= 960` chars. When trimming, shed optional background embellishments (`woven` -> `petSelf` -> extra `coreOwner`) BEFORE `extraContext` (which carries explicit food/activity desires when asked). NEVER strip `subconsciousNote` or `searchFact`.
4. **Coherent proactive openers**: `generateProactivePetOpener` MUST receive recent chat context (`recentTurns`), focus on **1** coherent topic (never stitch 2 unrelated resonance atoms with `而且又聯想到`), and avoid duplicating `pendingTouchHint`.
5. **Conservative tool triggers**: Casual remarks (e.g. `這天氣要冷不冷要熱不熱`) MUST NOT trigger `get_weather_detail` or `web_search`.

---

## 3. `PetAppState` Cross-Module Consumer Checklists
Before modifying either of these core data structures, inspect **every** listed consumer:

- **`memories[].subject` (`'owner' | 'pet'`)**:
  - `src/services/memoryPerspective.ts` (`getMemorySubject`, `partitionMemoriesBySubject`, `formatMemoryForPetPerspective`)
  - `src/services/mathMemoryEngine.ts` (never touch `'pet'` memories)
  - `src/services/petSelfEngine.ts` (never touch `'owner'` memories)
  - `src/services/associativeMemory.ts` (never link/supersede across `owner` and `pet`)
  - `src/services/memoryConsolidation.ts` (prune cross-subject links; reject cross-subject `supersedes`)
  - `src/services/hippocampus.ts` (cooldown & recall)
  - `src/services/resonanceField.ts` (perspective alignment & atom labels)
  - `src/services/promptBuilder.ts` (separate owner vs pet sections)

- **`turns` storage & IndexedDB v3 pagination**:
  - `src/services/storage.ts` (and `src/services/storage/*` modules: serialized write queue, v2->v3 awaited migration, inclusive same-timestamp pagination, full-history liked-turn loading)
  - `src/hooks/usePetStore.ts` (`olderTurnsCount`, backup export/import, `allLikedTurns`)
  - `src/hooks/usePetChat.ts` (`upsertChatTurnAsync`, `extractLikedVoicePairs`)
  - `src/hooks/useAppDerived.ts` & `src/hooks/useDiary.ts` (must not lose turns older than the initial 80-turn window)
  - `src/components/ChatRoom.tsx` (search/filter triggers full-history load when paginated)

---

## 4. File-Size & Verification Discipline
- **File size limit**: Non-test TypeScript source files (`src/**/*.{ts,tsx}`) MUST stay `<= 450` lines (enforced by `npm run check:guard`). Legacy files on the ratchet allowlist in `scripts/check-guard.mjs` must never grow and should be split rather than expanded.
- **Required verification before finishing ANY edit**:
  ```bash
  npm run lint && npm run check:guard && npm test && npm run build
  ```
- **When changing Android native code (`android/`)**: also run `npx cap sync android` and `./gradlew testDebugUnitTest` (when JDK/Gradle cache is available).
