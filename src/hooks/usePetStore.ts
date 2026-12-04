import { useCallback, useEffect, useRef, useState } from 'react'
import { exportBackupNativeOrWeb } from '../services/backgroundBridge'
import { getBondStage } from '../services/bondStages'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { isDuplicateMemory } from '../services/memoryObserver'
import { hapticSuccess } from '../services/nativeBridge'
import {
  clearPetStorageAsync,
  createInitialPetState,
  exportPetBackupJson,
  loadPetStateAsync,
  loadPetStateSyncFallback,
  parsePetBackupJson,
  savePetStateAsync,
} from '../services/storage'
import { embedTextForMemory } from '../services/vectorMemory'
import type { PetAppState, PetSettings } from '../types/pet'
import { uid } from '../utils/id'

export type PetPatchInput =
  | Partial<PetAppState['pet']>
  | ((prevPet: PetAppState['pet']) => Partial<PetAppState['pet']>)

/**
 * Core root state store for Aibo Pet:
 * - Hydrates asynchronously from IndexedDB v2 (with sync localStorage fallback)
 * - Debounces persistence (250ms) into IndexedDB
 * - Manages transient UI feedback (`whisper`, `toast`, `levelUpPulse`)
 * - Exposes shared `applyBondGain`, settings/memory/backup/reset actions
 */
export function usePetStore() {
  const [state, setState] = useState<PetAppState>(() => loadPetStateSyncFallback())
  const [hydratedFromIdb, setHydratedFromIdb] = useState(false)
  const [whisper, setWhisper] = useState('')
  const [toast, setToast] = useState('')
  const [levelUpPulse, setLevelUpPulse] = useState(false)

  const stateRef = useRef(state)
  const whisperTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)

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
    void loadPetStateAsync().then((loaded) => {
      if (cancelled) return
      setState(loaded)
      setHydratedFromIdb(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    stateRef.current = state
    if (!hydratedFromIdb) return
    const timer = window.setTimeout(() => {
      void savePetStateAsync(stateRef.current)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [state, hydratedFromIdb])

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

  const handleAddMemory = useCallback((rawText: string) => {
    const text = rawText.trim()
    if (!text) return
    const memId = uid('mem')
    let added = false
    setState((prev) => {
      if (isDuplicateMemory(text, prev.memories)) return prev
      added = true
      return {
        ...prev,
        memories: [
          { id: memId, text, createdAt: Date.now(), source: 'manual', tier: 'core' },
          ...prev.memories,
        ],
      }
    })
    // Compute 256-dim semantic embedding silently so manual memories also stay recallable in archival tier
    void embedTextForMemory(text, stateRef.current.settings, 'document').then((emb) => {
      if (!emb) return
      setState((prev) => {
        if (!added && !prev.memories.some((m) => m.id === memId)) return prev
        return {
          ...prev,
          memories: prev.memories.map((m) =>
            m.id === memId ? { ...m, embedding: emb.vector, embeddingModel: emb.model } : m
          ),
        }
      })
    })
  }, [])

  const handleDeleteMemory = useCallback((id: string) => {
    setState((prev) => ({ ...prev, memories: prev.memories.filter((m) => m.id !== id) }))
  }, [])

  const handleExportBackup = useCallback(async () => {
    try {
      const json = exportPetBackupJson(stateRef.current)
      const filename = `aibo-pet-backup-${new Date().toISOString().slice(0, 10)}.json`
      const msg = await exportBackupNativeOrWeb(filename, json)
      showToast(msg)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出備份失敗')
    }
  }, [showToast])

  const handleImportBackup = useCallback(
    (rawText: string, onSuccess?: () => void) => {
      try {
        const restored = parsePetBackupJson(rawText, stateRef.current.settings)
        setState(restored)
        onSuccess?.()
        showToast('已成功還原 Aibo 的記憶與熟悉度')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '匯入備份失敗')
      }
    },
    [showToast]
  )

  const handleClearChat = useCallback(
    (onDone?: () => void) => {
      setState((prev) => ({ ...prev, turns: [] }))
      onDone?.()
      showToast('已清空聊天紀錄（保留熟度與小本本）')
    },
    [showToast]
  )

  const handleResetAll = useCallback(
    (onResetExtra?: (fresh: PetAppState) => void) => {
      void clearPetStorageAsync()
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
    whisper,
    toast,
    levelUpPulse,
    showWhisper,
    showToast,
    triggerLevelUpCelebration,
    applyBondGain,
    handleUpdateSettings,
    handleAddMemory,
    handleDeleteMemory,
    handleExportBackup,
    handleImportBackup,
    handleClearChat,
    handleResetAll,
  }
}
