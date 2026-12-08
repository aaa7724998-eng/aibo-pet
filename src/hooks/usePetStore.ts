import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { extractEntitiesLocal, integrateMemoryIntoGraph } from '../services/associativeMemory'
import { exportBackupNativeOrWeb } from '../services/backgroundBridge'
import { getBondStage } from '../services/bondStages'
import { archiveOlderTurns } from '../services/chatArchive'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { rebuildMemoriesFromTurnsMath } from '../services/mathMemoryEngine'
import { runSleepConsolidation } from '../services/memoryConsolidation'
import { inferMemoryCategory, isDuplicateMemory } from '../services/memoryObserver'
import { hapticLight, hapticSuccess } from '../services/nativeBridge'
import { rebuildPetMemoriesFromTurnsMath } from '../services/petSelfEngine'
import {
  clearChatTurnsAsync,
  clearPetStorageAsync,
  createInitialPetState,
  exportPetBackupJsonAsync,
  INITIAL_LOADED_TURNS,
  loadAllChatTurnsAsync,
  loadLikedChatTurnsAsync,
  loadOlderChatTurnsAsync,
  loadPetStateSyncFallback,
  loadPetStateWithMetaAsync,
  MAX_STORED_TURNS,
  parsePetBackupJson,
  savePetStateAsync,
  syncChatTurnsStoreAsync,
} from '../services/storage'
import { warmUpToolPrototypes } from '../services/tools/semanticRouter'
import { exportAlpacaDataset } from '../services/trainingExport'
import { canEmbedWithGemini, embedTextForMemory } from '../services/vectorMemory'
import type {
  ChatTurn,
  MemoryCategory,
  MemoryNote,
  MemorySubject,
  PetAppState,
  PetSettings,
} from '../types/pet'
import { uid } from '../utils/id'

export type PetPatchInput =
  | Partial<PetAppState['pet']>
  | ((prevPet: PetAppState['pet']) => Partial<PetAppState['pet']>)

/**
 * Core root state store for Aibo Pet:
 * - Hydrates asynchronously from IndexedDB v3 (meta + paginated `chat_turns` + Blob `media`)
 * - Debounces meta persistence (600ms + idle) and flushes immediately on background/close
 * - Manages transient UI feedback (`whisper`, `toast`, `levelUpPulse`)
 * - Exposes shared `applyBondGain`, pagination, settings/memory/wishlist/backup/reset actions
 */
export function usePetStore() {
  const [state, setState] = useState<PetAppState>(() => loadPetStateSyncFallback())
  const [hydratedFromIdb, setHydratedFromIdb] = useState(false)
  const [olderTurnsCount, setOlderTurnsCount] = useState(0)
  const [isLoadingOlderTurns, setIsLoadingOlderTurns] = useState(false)
  const [historyVoiceTurns, setHistoryVoiceTurns] = useState<ChatTurn[]>([])
  const [whisper, setWhisper] = useState('')
  const [toast, setToast] = useState('')
  const [levelUpPulse, setLevelUpPulse] = useState(false)
  const [isBackfillingVectors, setIsBackfillingVectors] = useState(false)
  const [isConsolidatingMemories, setIsConsolidatingMemories] = useState(false)

  const stateRef = useRef(state)
  const whisperTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const voiceContextTurns = useMemo(() => {
    if (historyVoiceTurns.length === 0) return state.turns
    const byId = new Map<string, ChatTurn>()
    for (const turn of historyVoiceTurns) {
      if (turn?.id) byId.set(turn.id, turn)
    }
    for (const turn of state.turns) {
      if (turn?.id) byId.set(turn.id, turn)
    }
    return Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt)
  }, [historyVoiceTurns, state.turns])

  const showWhisper = useCallback((text: string) => {
    setWhisper(text)
    if (whisperTimerRef.current) window.clearTimeout(whisperTimerRef.current)
    whisperTimerRef.current = window.setTimeout(() => setWhisper(''), 4400)
  }, [])

  const showToast = useCallback((text: string) => {
    setToast(text)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200)
  }, [])

  const triggerLevelUpCelebration = useCallback(
    (petName: string, stageTitle: string) => {
      void hapticSuccess()
      setLevelUpPulse(true)
      window.setTimeout(() => setLevelUpPulse(false), 1800)
      showToast(`✨ ${petName} 跟你更熟了：${stageTitle}`)
    },
    [showToast]
  )

  useEffect(() => {
    let cancelled = false
    void loadPetStateWithMetaAsync().then(async ({ state: loaded, totalStoredTurns }) => {
      if (cancelled) return
      setState(loaded)
      const loadedNonPending = loaded.turns.filter((t) => !t.isPending).length
      const remaining = Math.max(0, totalStoredTurns - loadedNonPending)
      setOlderTurnsCount(remaining)
      if (remaining > 0) {
        try {
          const liked = await loadLikedChatTurnsAsync()
          if (!cancelled) setHistoryVoiceTurns(liked)
        } catch {
          // ignore secondary voice context load failure
        }
      } else {
        setHistoryVoiceTurns([])
      }
      setHydratedFromIdb(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    stateRef.current = state
    if (!hydratedFromIdb) return
    let idleId: number | null = null
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    const timer = window.setTimeout(() => {
      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(
          () => {
            void savePetStateAsync(stateRef.current)
          },
          { timeout: 1500 }
        )
      } else {
        void savePetStateAsync(stateRef.current)
      }
    }, 600)
    return () => {
      window.clearTimeout(timer)
      if (idleId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId)
      }
    }
  }, [state, hydratedFromIdb])

  // Flush pending meta state immediately when app backgrounds or tab/WebView closes
  useEffect(() => {
    if (!hydratedFromIdb) return
    const flushNow = () => {
      void savePetStateAsync(stateRef.current)
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow()
    }
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('pagehide', flushNow)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('pagehide', flushNow)
    }
  }, [hydratedFromIdb])

  const applyBondGain = useCallback(
    (delta: number, extraPatch?: PetPatchInput) => {
      if (delta <= 0 && !extraPatch) return
      setState((prev) => {
        const beforeStage = getBondStage(prev.pet.bond)
        const nextBond = Math.max(0, prev.pet.bond + delta)
        const afterStage = getBondStage(nextBond)
        const leveledUp = afterStage.level > beforeStage.level
        if (leveledUp) {
          triggerLevelUpCelebration(prev.pet.name, afterStage.title)
        }
        const resolvedPatch =
          typeof extraPatch === 'function' ? extraPatch(prev.pet) : (extraPatch ?? {})
        const todayKey = getDateKeyForTimestamp(Date.now())
        return {
          ...prev,
          pet: {
            ...prev.pet,
            ...resolvedPatch,
            bond: nextBond,
            lastInteractionAt: Date.now(),
          },
          dailyLogs: leveledUp
            ? updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
                ...cur,
                stageUpTo: afterStage.level as 2 | 3 | 4,
              }))
            : prev.dailyLogs,
        }
      })
    },
    [triggerLevelUpCelebration]
  )

  const handleUpdateSettings = useCallback((patch: Partial<PetSettings>) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }))
  }, [])

  // Warm up semantic tool router prototypes quietly after hydration (cached in localStorage)
  useEffect(() => {
    if (!hydratedFromIdb) return
    const timer = window.setTimeout(() => {
      void warmUpToolPrototypes(stateRef.current.settings)
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [hydratedFromIdb, state.settings.geminiApiKey])

  const handleAddMemory = useCallback(
    (rawText: string, category?: MemoryCategory, subject: 'owner' | 'pet' = 'owner') => {
      const text = rawText.trim()
      if (!text) return
      const memId = uid('mem')
      let added = false
      setState((prev) => {
        const sameBlock = prev.memories.filter((m) => (m.subject ?? 'owner') === subject)
        if (isDuplicateMemory(text, sameBlock)) return prev
        added = true
        const newMem: MemoryNote = {
          id: memId,
          text,
          createdAt: Date.now(),
          source: 'manual',
          subject,
          tier: 'core',
          category: category ?? inferMemoryCategory(text),
          entities: extractEntitiesLocal(text, 5),
        }
        return {
          ...prev,
          memories: integrateMemoryIntoGraph({
            newMemory: newMem,
            existing: prev.memories,
          }),
        }
      })
      void embedTextForMemory(text, stateRef.current.settings, 'document').then((emb) => {
        if (!emb) return
        setState((prev) => {
          if (!added && !prev.memories.some((m) => m.id === memId)) return prev
          const target = prev.memories.find((m) => m.id === memId)
          if (!target) return prev
          const others = prev.memories.filter((m) => m.id !== memId)
          return {
            ...prev,
            memories: integrateMemoryIntoGraph({
              newMemory: { ...target, embedding: emb.vector, embeddingModel: emb.model },
              existing: others,
            }),
          }
        })
      })
    },
    []
  )

  const handleAddReminderLoop = useCallback((rawText: string, dueAtMs: number): string | void => {
    const text = rawText.trim().slice(0, 36)
    if (!text) return
    const memId = uid('mem')
    setState((prev) => {
      const newMem: MemoryNote = {
        id: memId,
        text,
        createdAt: Date.now(),
        source: 'auto',
        subject: 'owner',
        tier: 'archival',
        kind: 'episode',
        category: 'event',
        entities: extractEntitiesLocal(text, 5),
        openLoopDueAt: dueAtMs,
      }
      return {
        ...prev,
        memories: integrateMemoryIntoGraph({
          newMemory: newMem,
          existing: prev.memories,
        }),
      }
    })
    return memId
  }, [])

  const handleConsolidateMemories = useCallback(
    async (force = false) => {
      if (isConsolidatingMemories) return
      setIsConsolidatingMemories(true)
      try {
        const res = await runSleepConsolidation({
          state: stateRef.current,
          force,
        })
        setState((prev) => ({
          ...prev,
          memories: res.memories,
          sleep: { ...prev.sleep, lastConsolidatedAt: res.consolidatedAt },
        }))
        if (force) {
          const bits: string[] = []
          if (res.newLinksAdded > 0) bits.push(`新增 ${res.newLinksAdded} 條聯想連結`)
          if (res.supersededCount > 0) bits.push(`歸檔 ${res.supersededCount} 條舊狀態`)
          if (res.resolvedExpiredLoops > 0) bits.push(`結案 ${res.resolvedExpiredLoops} 個過期懸念`)
          showToast(bits.length > 0 ? `🕸️ 海馬迴整理完成：${bits.join('、')}` : '🕸️ 海馬迴連結都已經是最整齊的狀態囉！')
        }
      } finally {
        setIsConsolidatingMemories(false)
      }
    },
    [isConsolidatingMemories, showToast]
  )

  const handleDeleteMemory = useCallback((id: string) => {
    setState((prev) => ({ ...prev, memories: prev.memories.filter((m) => m.id !== id) }))
  }, [])

  const handleToggleMemoryTier = useCallback(
    (id: string) => {
      void hapticLight()
      setState((prev) => ({
        ...prev,
        memories: prev.memories.map((m) => {
          if (m.id !== id) return m
          const isCore = m.tier === 'core' || (m.tier === undefined && m.source === 'manual')
          const nextTier = isCore ? 'archival' : 'core'
          showToast(nextTier === 'core' ? '📌 已釘選為核心記憶' : '🗄️ 已移至海馬迴封存')
          return { ...m, tier: nextTier }
        }),
      }))
    },
    [showToast]
  )

  const handleBackfillVectors = useCallback(async () => {
    if (isBackfillingVectors) return
    const snap = stateRef.current
    if (!canEmbedWithGemini(snap.settings)) {
      showToast('需要先設定 Gemini API Key 才能建立語義向量')
      return
    }
    const missing = snap.memories.filter(
      (m) => !Array.isArray(m.embedding) || m.embedding.length === 0
    )
    if (missing.length === 0) {
      showToast('全部記憶都已經建立好語義向量囉！')
      return
    }
    setIsBackfillingVectors(true)
    let updated = 0
    try {
      const patchMap = new Map<string, { vector: number[]; model: string }>()
      for (const m of missing) {
        const res = await embedTextForMemory(m.text, snap.settings, 'document')
        if (res) {
          patchMap.set(m.id, res)
          updated++
        }
      }
      if (patchMap.size > 0) {
        setState((prev) => ({
          ...prev,
          memories: prev.memories.map((m) => {
            const hit = patchMap.get(m.id)
            return hit ? { ...m, embedding: hit.vector, embeddingModel: hit.model } : m
          }),
        }))
      }
      showToast(`🧠 已為 ${updated}/${missing.length} 條記憶補建語義向量`)
    } finally {
      setIsBackfillingVectors(false)
    }
  }, [isBackfillingVectors, showToast])

  const handleExportMarkdown = useCallback(
    async (filename: string, content: string) => {
      try {
        const msg = await exportBackupNativeOrWeb(filename, content)
        showToast(msg)
      } catch (err) {
        showToast(err instanceof Error ? err.message : '匯出 Markdown 失敗')
      }
    },
    [showToast]
  )

  const handleCopyText = useCallback(
    async (text: string, successLabel: string) => {
      try {
        await navigator.clipboard.writeText(text)
        showToast(`📋 ${successLabel}`)
      } catch {
        showToast('此瀏覽器暫時無法自動複製')
      }
    },
    [showToast]
  )

  const handleAddWish = useCallback(
    (text: string, owner: 'aibo' | 'user'): string | void => {
      const clean = text.trim().slice(0, 50)
      if (!clean) return
      const wishId = uid('wish')
      void hapticLight()
      setState((prev) => ({
        ...prev,
        wishlist: [
          { id: wishId, text: clean, owner, done: false, createdAt: Date.now() },
          ...prev.wishlist,
        ].slice(0, 50),
      }))
      showToast('🌠 已放進願望瓶！')
      return wishId
    },
    [showToast]
  )

  const handleToggleWishDone = useCallback(
    (id: string) => {
      const target = stateRef.current.wishlist.find((w) => w.id === id)
      if (!target) return
      const nextDone = !target.done
      if (nextDone) {
        void hapticSuccess()
        showWhisper(`「${target.text}」實現了耶！好開心。`)
        showToast(`✨ 願望實現：${target.text}`)
      }
      const todayKey = getDateKeyForTimestamp(Date.now())
      setState((prev) => ({
        ...prev,
        wishlist: prev.wishlist.map((w) =>
          w.id === id
            ? { ...w, done: nextDone, completedAt: nextDone ? Date.now() : undefined }
            : w
        ),
        pet: nextDone
          ? { ...prev.pet, bond: prev.pet.bond + 2, activeExpression: '3clever' }
          : prev.pet,
        dailyLogs: nextDone
          ? updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
              ...cur,
              wishesDoneToday: [...(cur.wishesDoneToday ?? []), target.text].slice(-4),
            }))
          : prev.dailyLogs,
      }))
    },
    [showToast, showWhisper]
  )

  const handleDeleteWish = useCallback((id: string) => {
    setState((prev) => ({ ...prev, wishlist: prev.wishlist.filter((w) => w.id !== id) }))
  }, [])

  const handleLoadOlderTurns = useCallback(async (): Promise<number> => {
    if (isLoadingOlderTurns) return 0
    const currentTurns = stateRef.current.turns
    const oldest = currentTurns.find((t) => !t.isPending)
    if (!oldest) {
      setOlderTurnsCount(0)
      return 0
    }
    setIsLoadingOlderTurns(true)
    try {
      const excludeIds = new Set(currentTurns.map((t) => t.id))
      const { turns: older, hasMore } = await loadOlderChatTurnsAsync(
        oldest.createdAt,
        50,
        excludeIds
      )
      if (older.length === 0) {
        setOlderTurnsCount(0)
        return 0
      }
      setState((prev) => {
        const existingIds = new Set(prev.turns.map((t) => t.id))
        const uniqueOlder = older.filter((t) => !existingIds.has(t.id))
        if (uniqueOlder.length === 0) return prev
        return {
          ...prev,
          turns: [...uniqueOlder, ...prev.turns],
        }
      })
      setOlderTurnsCount((prev) => (hasMore ? Math.max(1, prev - older.length) : 0))
      return older.length
    } finally {
      setIsLoadingOlderTurns(false)
    }
  }, [isLoadingOlderTurns])

  const handleLoadAllTurnsForSearch = useCallback(async (): Promise<number> => {
    if (olderTurnsCount <= 0 || isLoadingOlderTurns) return 0
    setIsLoadingOlderTurns(true)
    try {
      const allTurns = await loadAllChatTurnsAsync()
      if (allTurns.length === 0) {
        setOlderTurnsCount(0)
        return 0
      }
      let loadedCount = 0
      setState((prev) => {
        const existingIds = new Set(prev.turns.map((t) => t.id))
        const missing = allTurns.filter((t) => !existingIds.has(t.id))
        if (missing.length === 0) return prev
        loadedCount = missing.length
        return {
          ...prev,
          turns: [...missing, ...prev.turns].sort((a, b) => a.createdAt - b.createdAt),
        }
      })
      setOlderTurnsCount(0)
      return loadedCount
    } finally {
      setIsLoadingOlderTurns(false)
    }
  }, [isLoadingOlderTurns, olderTurnsCount])

  const handleExportBackup = useCallback(async () => {
    try {
      const json = await exportPetBackupJsonAsync(stateRef.current)
      const filename = `aibo-pet-backup-${new Date().toISOString().slice(0, 10)}.json`
      const msg = await exportBackupNativeOrWeb(filename, json)
      showToast(msg)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出備份失敗')
    }
  }, [showToast])

  const handleExportTrainingData = useCallback(async () => {
    try {
      const snap = stateRef.current
      const storedTurns = await loadAllChatTurnsAsync()
      const allTurns = storedTurns.length >= snap.turns.length ? storedTurns : snap.turns
      const entries = exportAlpacaDataset(allTurns, snap.pet)
      if (entries.length === 0) {
        showToast('還沒有可匯出的對話')
        return
      }
      const json = JSON.stringify(entries, null, 2)
      const filename = `aibo-pet-train-${new Date().toISOString().slice(0, 10)}.json`
      const msg = await exportBackupNativeOrWeb(filename, json)
      showToast(`${msg}（${entries.length} 組）`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出微調資料失敗')
    }
  }, [showToast])

  const handleImportBackup = useCallback(
    async (rawText: string, onSuccess?: () => void) => {
      try {
        const restored = parsePetBackupJson(rawText, stateRef.current.settings)
        const cappedTurns = restored.turns.filter((t) => !t.isPending).slice(-MAX_STORED_TURNS)
        const visibleTurns = cappedTurns.slice(-INITIAL_LOADED_TURNS)
        const nextState: PetAppState = { ...restored, turns: visibleTurns }
        await syncChatTurnsStoreAsync(cappedTurns)
        await savePetStateAsync(nextState)
        setHistoryVoiceTurns(cappedTurns.filter((t) => t.liked))
        setState(nextState)
        setOlderTurnsCount(Math.max(0, cappedTurns.length - visibleTurns.length))
        onSuccess?.()
        showToast('已成功還原 Aibo 的記憶與熟悉度')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '匯入備份失敗')
      }
    },
    [showToast]
  )

  const handleRebuildMathMemories = useCallback(
    async (subject: MemorySubject = 'owner') => {
      const snap = stateRef.current
      const storedTurns = await loadAllChatTurnsAsync()
      const allTurns = storedTurns.length >= snap.turns.length ? storedTurns : snap.turns
      if (allTurns.length === 0) {
        showToast('目前還沒有聊天紀錄可以分析喔')
        return
      }
      if (subject === 'pet') {
        const res = rebuildPetMemoriesFromTurnsMath({
          turns: allTurns,
          existingMemories: snap.memories,
          wishlist: snap.wishlist,
        })
        setState((prev) => ({
          ...prev,
          memories: res.memories,
        }))
        if (res.addedCount === 0 && res.reinforcedCount === 0) {
          showToast(`🐱 ${snap.pet.name} 的記憶已經完整同步目前全部對話囉！`)
        } else {
          showToast(
            `🐱 已從 ${allTurns.length} 則對話算回 ${res.addedCount} 條她的記憶、強化 ${res.reinforcedCount} 條（0 API）`
          )
        }
        return
      }
      const res = rebuildMemoriesFromTurnsMath({
        turns: allTurns,
        existingMemories: snap.memories,
        currentOwnerName: snap.pet.ownerName,
      })
      setState((prev) => ({
        ...prev,
        memories: res.memories,
        pet: res.detectedOwnerName ? { ...prev.pet, ownerName: res.detectedOwnerName } : prev.pet,
      }))
      if (res.addedCount === 0 && res.reinforcedCount === 0) {
        showToast('🧮 海馬迴已經完整同步目前全部對話囉！')
      } else {
        showToast(
          `🧮 已用數學從 ${allTurns.length} 則對話算回 ${res.addedCount} 條記憶、強化 ${res.reinforcedCount} 條連結（0 API）`
        )
      }
    },
    [showToast]
  )

  /**
   * Unified friendly 1-click memory organizer for normal mode:
   * syncs owner & pet notes from local chat history and tidies memory connections (0 API).
   */
  const handleOrganizeMemories = useCallback(async () => {
    if (isConsolidatingMemories) return
    setIsConsolidatingMemories(true)
    try {
      const storedTurns = await loadAllChatTurnsAsync()
      const currentSnap = stateRef.current
      const allTurns =
        storedTurns.length >= currentSnap.turns.length ? storedTurns : currentSnap.turns

      let workingMemories = currentSnap.memories
      let detectedOwnerName = currentSnap.pet.ownerName
      let addedCount = 0

      if (allTurns.length > 0) {
        const ownerRes = rebuildMemoriesFromTurnsMath({
          turns: allTurns,
          existingMemories: workingMemories,
          currentOwnerName: detectedOwnerName,
        })
        workingMemories = ownerRes.memories
        addedCount += ownerRes.addedCount
        if (ownerRes.detectedOwnerName) detectedOwnerName = ownerRes.detectedOwnerName

        const petRes = rebuildPetMemoriesFromTurnsMath({
          turns: allTurns,
          existingMemories: workingMemories,
          wishlist: currentSnap.wishlist,
        })
        workingMemories = petRes.memories
        addedCount += petRes.addedCount
      }

      const consRes = await runSleepConsolidation({
        state: {
          ...currentSnap,
          memories: workingMemories,
          pet: { ...currentSnap.pet, ownerName: detectedOwnerName },
        },
        force: true,
        skipRemoteLlm: true,
      })

      setState((prev) => ({
        ...prev,
        memories: consRes.memories,
        pet: detectedOwnerName ? { ...prev.pet, ownerName: detectedOwnerName } : prev.pet,
        sleep: { ...prev.sleep, lastConsolidatedAt: consRes.consolidatedAt },
      }))

      const bits: string[] = []
      if (addedCount > 0) bits.push(`補記了 ${addedCount} 件小事`)
      if (consRes.supersededCount > 0) bits.push(`收好了 ${consRes.supersededCount} 條舊紀錄`)
      if (consRes.resolvedExpiredLoops > 0) bits.push(`劃掉了 ${consRes.resolvedExpiredLoops} 件過期提醒`)
      if (bits.length === 0 && consRes.newLinksAdded > 0) {
        bits.push(`理順了 ${consRes.newLinksAdded} 處小關聯`)
      }
      showToast(
        bits.length > 0
          ? `✨ 小本本整理好了：${bits.join('、')}`
          : '✨ 小本本已經是最整齊的狀態囉！'
      )
    } finally {
      setIsConsolidatingMemories(false)
    }
  }, [isConsolidatingMemories, showToast])

  const handleArchiveOldTurns = useCallback(
    async (keepRecent = 20) => {
      const storedTurns = await loadAllChatTurnsAsync()
      const currentSnap = stateRef.current
      const allTurns =
        storedTurns.length >= currentSnap.turns.length ? storedTurns : currentSnap.turns
      const res = archiveOlderTurns({
        turns: allTurns,
        memories: currentSnap.memories,
        keepRecent,
      })
      if (res.archivedCount === 0 || !res.digest) {
        showToast('目前對話還很精簡，暫時不需要封存喔')
        return 0
      }
      await syncChatTurnsStoreAsync(res.remainingTurns)
      setHistoryVoiceTurns(res.remainingTurns.filter((t) => t.liked))
      setOlderTurnsCount(0)
      setState((prev) => ({
        ...prev,
        turns: res.remainingTurns,
        memories: res.updatedMemories,
        chatArchives: [res.digest!, ...(prev.chatArchives ?? [])].slice(0, 30),
      }))
      const extra =
        res.extractedMemoriesCount > 0 ? `，另收錄 ${res.extractedMemoriesCount} 條記憶` : ''
      showToast(`🧹 已封存 ${res.archivedCount} 則舊對話為摘要（保留最近 ${keepRecent} 則與 ★ 收藏${extra}）`)
      return res.archivedCount
    },
    [showToast]
  )

  const handleClearChat = useCallback(
    async (onDone?: () => void) => {
      await clearChatTurnsAsync()
      setHistoryVoiceTurns([])
      setOlderTurnsCount(0)
      setState((prev) => ({ ...prev, turns: [] }))
      onDone?.()
      showToast('已清空聊天紀錄（保留記憶與小本本）')
    },
    [showToast]
  )

  const handleResetAll = useCallback(
    async (onResetExtra?: (fresh: PetAppState) => void) => {
      await clearPetStorageAsync()
      setHistoryVoiceTurns([])
      setOlderTurnsCount(0)
      const fresh = createInitialPetState()
      fresh.settings = { ...stateRef.current.settings }
      setState(fresh)
      onResetExtra?.(fresh)
      showToast('已回到初見那一天，重新認識吧')
    },
    [showToast]
  )

  return {
    state,
    setState,
    stateRef,
    hydratedFromIdb,
    olderTurnsCount,
    isLoadingOlderTurns,
    voiceContextTurns,
    whisper,
    toast,
    levelUpPulse,
    isBackfillingVectors,
    isConsolidatingMemories,
    showWhisper,
    showToast,
    triggerLevelUpCelebration,
    applyBondGain,
    handleUpdateSettings,
    handleAddMemory,
    handleAddReminderLoop,
    handleConsolidateMemories,
    handleOrganizeMemories,
    handleDeleteMemory,
    handleToggleMemoryTier,
    handleBackfillVectors,
    handleExportMarkdown,
    handleCopyText,
    handleAddWish,
    handleToggleWishDone,
    handleDeleteWish,
    handleLoadOlderTurns,
    handleLoadAllTurnsForSearch,
    handleExportBackup,
    handleExportTrainingData,
    handleImportBackup,
    handleRebuildMathMemories,
    handleArchiveOldTurns,
    handleClearChat,
    handleResetAll,
  }
}
