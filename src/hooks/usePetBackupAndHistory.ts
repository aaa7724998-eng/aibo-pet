import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
} from 'react'
import { hasConfiguredKey } from '../config/models'
import { exportBackupNativeOrWeb } from '../services/backgroundBridge'
import { archiveOlderTurns, enrichArchiveDigestWithLlm } from '../services/chatArchive'
import { upgradeMemoriesForRuleVersion } from '../services/memoryUpgrade'
import {
  CURRENT_MEMORY_RULE_VERSION,
  clearChatTurnsAsync,
  clearPetStorageAsync,
  createInitialPetState,
  exportPetBackupJsonAsync,
  INITIAL_LOADED_TURNS,
  loadAllChatTurnsAsync,
  loadOlderChatTurnsAsync,
  MAX_STORED_TURNS,
  parsePetBackupJson,
  savePetStateAsync,
  syncChatTurnsStoreAsync,
} from '../services/storage'
import { exportAlpacaDataset } from '../services/trainingExport'
import type { ChatTurn, PetAppState } from '../types/pet'

interface UsePetBackupAndHistoryParams {
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  olderTurnsCount: number
  setOlderTurnsCount: Dispatch<SetStateAction<number>>
  isLoadingOlderTurns: boolean
  setIsLoadingOlderTurns: Dispatch<SetStateAction<boolean>>
  setHistoryVoiceTurns: Dispatch<SetStateAction<ChatTurn[]>>
  showToast: (text: string) => void
}

export function usePetBackupAndHistory({
  stateRef,
  setState,
  olderTurnsCount,
  setOlderTurnsCount,
  isLoadingOlderTurns,
  setIsLoadingOlderTurns,
  setHistoryVoiceTurns,
  showToast,
}: UsePetBackupAndHistoryParams) {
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
  }, [isLoadingOlderTurns, setIsLoadingOlderTurns, setOlderTurnsCount, setState, stateRef])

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
  }, [isLoadingOlderTurns, olderTurnsCount, setIsLoadingOlderTurns, setOlderTurnsCount, setState])

  const handleExportBackup = useCallback(async () => {
    try {
      const json = await exportPetBackupJsonAsync(stateRef.current)
      const filename = `aibo-pet-backup-${new Date().toISOString().slice(0, 10)}.json`
      const msg = await exportBackupNativeOrWeb(filename, json)
      showToast(msg)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出備份失敗')
    }
  }, [showToast, stateRef])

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
  }, [showToast, stateRef])

  const handleImportBackup = useCallback(
    async (rawText: string, onSuccess?: () => void) => {
      try {
        const restored = parsePetBackupJson(rawText, stateRef.current.settings)
        const cappedTurns = restored.turns.filter((t) => !t.isPending).slice(-MAX_STORED_TURNS)
        const visibleTurns = cappedTurns.slice(-INITIAL_LOADED_TURNS)
        let nextState: PetAppState = { ...restored, turns: visibleTurns }
        if ((restored.memoryRuleVersion ?? 0) < CURRENT_MEMORY_RULE_VERSION) {
          const up = upgradeMemoriesForRuleVersion({ state: restored, allTurns: cappedTurns })
          nextState = {
            ...nextState,
            memories: up.memories,
            memoryRuleVersion: CURRENT_MEMORY_RULE_VERSION,
            ...(up.detectedOwnerName !== undefined
              ? { pet: { ...nextState.pet, ownerName: up.detectedOwnerName } }
              : {}),
          }
        }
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
    [setHistoryVoiceTurns, setOlderTurnsCount, setState, showToast, stateRef]
  )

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
      const savedDigest = res.digest
      await syncChatTurnsStoreAsync(res.remainingTurns)
      setHistoryVoiceTurns(res.remainingTurns.filter((t) => t.liked))
      setOlderTurnsCount(0)
      setState((prev) => ({
        ...prev,
        turns: res.remainingTurns,
        memories: res.updatedMemories,
        chatArchives: [savedDigest, ...(prev.chatArchives ?? [])].slice(0, 30),
      }))
      if (hasConfiguredKey(currentSnap.settings) && res.archivedTurns.length > 0) {
        void enrichArchiveDigestWithLlm({
          digest: savedDigest,
          archivedTurns: res.archivedTurns,
          settings: currentSnap.settings,
          petName: currentSnap.pet.name,
        }).then((enriched) => {
          if (enriched.summarySource !== 'llm') return
          setState((prev) => ({
            ...prev,
            chatArchives: (prev.chatArchives ?? []).map((a) =>
              a.id === savedDigest.id
                ? { ...a, summary: enriched.summary, summarySource: 'llm' }
                : a
            ),
          }))
        })
      }
      const extra =
        res.extractedMemoriesCount > 0 ? `，另收錄 ${res.extractedMemoriesCount} 條記憶` : ''
      showToast(
        `🧹 已封存 ${res.archivedCount} 則舊對話為摘要（保留最近 ${keepRecent} 則與 ★ 收藏${extra}）`
      )
      return res.archivedCount
    },
    [setHistoryVoiceTurns, setOlderTurnsCount, setState, showToast, stateRef]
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
    [setHistoryVoiceTurns, setOlderTurnsCount, setState, showToast]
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
    [setHistoryVoiceTurns, setOlderTurnsCount, setState, showToast, stateRef]
  )

  return {
    handleLoadOlderTurns,
    handleLoadAllTurnsForSearch,
    handleExportBackup,
    handleExportTrainingData,
    handleImportBackup,
    handleArchiveOldTurns,
    handleClearChat,
    handleResetAll,
  }
}
