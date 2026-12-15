import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getBondStage } from '../services/bondStages'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { hapticSuccess } from '../services/nativeBridge'
import {
  CURRENT_MEMORY_RULE_VERSION,
  loadAllChatTurnsAsync,
  loadLikedChatTurnsAsync,
  loadPetStateSyncFallback,
  loadPetStateWithMetaAsync,
  savePetStateAsync,
} from '../services/storage'
import { shouldRunSleepConsolidation } from '../services/memoryConsolidation'
import { upgradeMemoriesForRuleVersion } from '../services/memoryUpgrade'
import { warmUpToolPrototypes } from '../services/tools/semanticRouter'
import { canEmbedWithGemini, embedTextForMemory } from '../services/vectorMemory'
import type { ChatTurn, PetAppState, PetSettings } from '../types/pet'
import { usePetBackupAndHistory } from './usePetBackupAndHistory'
import { usePetMemoryActions } from './usePetMemoryActions'

export type PetPatchInput =
  | Partial<PetAppState['pet']>
  | ((prevPet: PetAppState['pet']) => Partial<PetAppState['pet']>)

/**
 * Core root state store for Aibo Pet:
 * - Hydrates asynchronously from IndexedDB v3 (meta + paginated `chat_turns` + Blob `media`)
 * - Debounces meta persistence (600ms + idle) and flushes immediately on background/close
 * - Manages transient UI feedback (`whisper`, `toast`, `levelUpPulse`)
 * - Composes memory/wish actions (`usePetMemoryActions`) and history/backup (`usePetBackupAndHistory`)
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
      let finalState = loaded
      if ((loaded.memoryRuleVersion ?? 0) < CURRENT_MEMORY_RULE_VERSION) {
        const allTurns =
          totalStoredTurns > loaded.turns.length ? await loadAllChatTurnsAsync() : loaded.turns
        const up = upgradeMemoriesForRuleVersion({ state: loaded, allTurns })
        finalState = {
          ...loaded,
          memories: up.memories,
          memoryRuleVersion: CURRENT_MEMORY_RULE_VERSION,
          ...(up.detectedOwnerName !== undefined
            ? { pet: { ...loaded.pet, ownerName: up.detectedOwnerName } }
            : {}),
        }
        void savePetStateAsync(finalState)
      }
      if (cancelled) return
      setState(finalState)
      const loadedNonPending = finalState.turns.filter((t) => !t.isPending).length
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

  const attemptedEmbedKeysRef = useRef<Set<string>>(new Set())
  const lastAutoDailyAttemptRef = useRef(0)
  const missingVecCount = useMemo(
    () =>
      state.memories.filter((m) => !m.supersededById && (!m.embedding || m.embedding.length === 0))
        .length,
    [state.memories]
  )

  useEffect(() => {
    if (!hydratedFromIdb) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      const settings = stateRef.current.settings
      void warmUpToolPrototypes(settings)
      if (!canEmbedWithGemini(settings)) return
      const keyTag = settings.geminiApiKey.trim().slice(-6)
      const missing = stateRef.current.memories
        .filter(
          (m) =>
            !m.supersededById &&
            (!m.embedding || m.embedding.length === 0) &&
            !attemptedEmbedKeysRef.current.has(`${keyTag}:${m.id}`)
        )
        .slice(0, 6)
      if (missing.length === 0) return
      void (async () => {
        for (const mem of missing) {
          if (cancelled) return
          attemptedEmbedKeysRef.current.add(`${keyTag}:${mem.id}`)
          const res = await embedTextForMemory(mem.text, settings, 'document')
          if (!res || cancelled) continue
          setState((prev) => ({
            ...prev,
            memories: prev.memories.map((m) =>
              m.id === mem.id ? { ...m, embedding: res.vector, embeddingModel: res.model } : m
            ),
          }))
        }
      })()
    }, 2500)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hydratedFromIdb, state.settings.geminiApiKey, missingVecCount])

  const memoryActions = usePetMemoryActions({
    stateRef,
    setState,
    showToast,
    showWhisper,
  })

  const { handleConsolidateMemories } = memoryActions
  useEffect(() => {
    if (!hydratedFromIdb) return
    const maybeRunDaily = () => {
      const now = Date.now()
      if (now - lastAutoDailyAttemptRef.current < 10 * 60_000) return
      if (stateRef.current.memories.length < 4 || !shouldRunSleepConsolidation(stateRef.current, now)) {
        return
      }
      lastAutoDailyAttemptRef.current = now
      void handleConsolidateMemories(false, 'auto_daily')
    }
    const timer = window.setTimeout(maybeRunDaily, 4500)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') maybeRunDaily()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [hydratedFromIdb, handleConsolidateMemories])

  const backupAndHistory = usePetBackupAndHistory({
    stateRef,
    setState,
    olderTurnsCount,
    setOlderTurnsCount,
    isLoadingOlderTurns,
    setIsLoadingOlderTurns,
    setHistoryVoiceTurns,
    showToast,
  })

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
    showWhisper,
    showToast,
    triggerLevelUpCelebration,
    applyBondGain,
    handleUpdateSettings,
    ...memoryActions,
    ...backupAndHistory,
  }
}
