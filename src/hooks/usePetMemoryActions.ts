import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useState,
} from 'react'
import { extractEntitiesLocal, integrateMemoryIntoGraph } from '../services/associativeMemory'
import { exportBackupNativeOrWeb } from '../services/backgroundBridge'
import { applyCappedBondProgress } from '../services/bondProgression'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { recordDebugEvent } from '../services/debugTrace'
import { rebuildMemoriesFromTurnsMath } from '../services/mathMemoryEngine'
import { runSleepConsolidation, shouldRunSleepConsolidation } from '../services/memoryConsolidation'
import { inferMemoryCategory, isDuplicateMemory } from '../services/memoryObserver'
import { hapticLight, hapticSuccess } from '../services/nativeBridge'
import { rebuildPetMemoriesFromTurnsMath } from '../services/petSelfEngine'
import { loadAllChatTurnsAsync } from '../services/storage'
import { canEmbedWithGemini, embedTextForMemory } from '../services/vectorMemory'
import type { MemoryCategory, MemoryNote, MemorySubject, PetAppState } from '../types/pet'
import { uid } from '../utils/id'

interface UsePetMemoryActionsParams {
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  showToast: (text: string) => void
  showWhisper: (text: string) => void
}

export function usePetMemoryActions({
  stateRef,
  setState,
  showToast,
  showWhisper,
}: UsePetMemoryActionsParams) {
  const [isBackfillingVectors, setIsBackfillingVectors] = useState(false)
  const [isConsolidatingMemories, setIsConsolidatingMemories] = useState(false)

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
    [setState, stateRef]
  )

  const handleAddReminderLoop = useCallback(
    (rawText: string, dueAtMs: number): string | void => {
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
    },
    [setState]
  )

  const handleConsolidateMemories = useCallback(
    async (
      force = false,
      trigger: 'auto_daily' | 'sleep' | 'manual' = force ? 'manual' : 'sleep'
    ) => {
      if (isConsolidatingMemories) return
      if (!force && !shouldRunSleepConsolidation(stateRef.current)) return
      setIsConsolidatingMemories(true)
      try {
        const res = await runSleepConsolidation({ state: stateRef.current, force, trigger })
        setState((prev) => ({
          ...prev,
          memories: res.memories,
          sleep: { ...prev.sleep, lastConsolidatedAt: res.consolidatedAt },
        }))
        if (force) {
          const bits: string[] = []
          if (res.refinedCount > 0) bits.push(`精煉 ${res.refinedCount} 條記憶`)
          if (res.droppedCount > 0) bits.push(`清掉 ${res.droppedCount} 條雜訊`)
          if (res.newLinksAdded > 0) bits.push(`新增 ${res.newLinksAdded} 條聯想連結`)
          if (res.supersededCount > 0) bits.push(`歸檔 ${res.supersededCount} 條舊狀態`)
          if (res.resolvedExpiredLoops > 0) bits.push(`結案 ${res.resolvedExpiredLoops} 個過期懸念`)
          showToast(bits.length > 0 ? `🕸️ 海馬迴整理完成：${bits.join('、')}` : '🕸️ 海馬迴連結都已經是最整齊的狀態囉！')
        }
      } finally {
        setIsConsolidatingMemories(false)
      }
    },
    [isConsolidatingMemories, setState, showToast, stateRef]
  )

  const handleDeleteMemory = useCallback(
    (id: string) => {
      setState((prev) => ({ ...prev, memories: prev.memories.filter((m) => m.id !== id) }))
    },
    [setState]
  )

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
    [setState, showToast]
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
  }, [isBackfillingVectors, setState, showToast, stateRef])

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
    [setState, showToast]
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
      const nowMs = Date.now()
      const todayKey = getDateKeyForTimestamp(nowMs)
      setState((prev) => {
        const bondRes = nextDone
          ? applyCappedBondProgress({ pet: prev.pet, dailyLogs: prev.dailyLogs, rawDelta: 2, nowMs })
          : null
        return {
          ...prev,
          wishlist: prev.wishlist.map((w) =>
            w.id === id ? { ...w, done: nextDone, completedAt: nextDone ? nowMs : undefined } : w
          ),
          pet: bondRes ? { ...prev.pet, bond: bondRes.nextBond, activeExpression: '3clever' } : prev.pet,
          dailyLogs: bondRes
            ? updateDailyLogMap(bondRes.nextDailyLogs, todayKey, (cur) => ({
                ...cur,
                wishesDoneToday: [...(cur.wishesDoneToday ?? []), target.text].slice(-4),
              }))
            : prev.dailyLogs,
        }
      })
    },
    [setState, showToast, showWhisper, stateRef]
  )

  const handleDeleteWish = useCallback(
    (id: string) => {
      setState((prev) => ({ ...prev, wishlist: prev.wishlist.filter((w) => w.id !== id) }))
    },
    [setState]
  )

  const handleRebuildMathMemories = useCallback(
    async (subject: MemorySubject = 'owner') => {
      const storedTurns = await loadAllChatTurnsAsync()
      const snap = stateRef.current
      const allTurns = storedTurns.length >= snap.turns.length ? storedTurns : snap.turns
      if (allTurns.length === 0) {
        showToast('目前還沒有聊天紀錄可以分析喔')
        return
      }
      const ruleVer = snap.memoryRuleVersion ?? 0
      if (subject === 'pet') {
        const res = rebuildPetMemoriesFromTurnsMath({
          turns: allTurns,
          existingMemories: snap.memories,
          wishlist: snap.wishlist,
        })
        setState((prev) => ({ ...prev, memories: res.memories }))
        recordDebugEvent({
          kind: 'memory_migration', at: Date.now(), trigger: 'manual_rebuild',
          fromRuleVersion: ruleVer, toRuleVersion: ruleVer,
          addedCount: res.addedCount, reinforcedCount: res.reinforcedCount, upgradedCount: 0, totalAfter: res.memories.length,
        })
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
      recordDebugEvent({
        kind: 'memory_migration', at: Date.now(), trigger: 'manual_rebuild',
        fromRuleVersion: ruleVer, toRuleVersion: ruleVer,
        addedCount: res.addedCount, reinforcedCount: res.reinforcedCount, upgradedCount: 0, totalAfter: res.memories.length,
      })
      if (res.addedCount === 0 && res.reinforcedCount === 0) {
        showToast('🧮 海馬迴已經完整同步目前全部對話囉！')
      } else {
        showToast(
          `🧮 已用數學從 ${allTurns.length} 則對話算回 ${res.addedCount} 條記憶、強化 ${res.reinforcedCount} 條連結（0 API）`
        )
      }
    },
    [setState, showToast, stateRef]
  )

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
      let reinforcedCount = 0

      if (allTurns.length > 0) {
        const ownerRes = rebuildMemoriesFromTurnsMath({
          turns: allTurns,
          existingMemories: workingMemories,
          currentOwnerName: detectedOwnerName,
        })
        workingMemories = ownerRes.memories
        addedCount += ownerRes.addedCount; reinforcedCount += ownerRes.reinforcedCount
        if (ownerRes.detectedOwnerName) detectedOwnerName = ownerRes.detectedOwnerName

        const petRes = rebuildPetMemoriesFromTurnsMath({
          turns: allTurns,
          existingMemories: workingMemories,
          wishlist: currentSnap.wishlist,
        })
        workingMemories = petRes.memories
        addedCount += petRes.addedCount; reinforcedCount += petRes.reinforcedCount
      }

      const consRes = await runSleepConsolidation({
        state: {
          ...currentSnap,
          memories: workingMemories,
          pet: { ...currentSnap.pet, ownerName: detectedOwnerName },
        },
        force: true,
        skipRemoteLlm: false,
        trigger: 'manual',
      })

      setState((prev) => ({
        ...prev,
        memories: consRes.memories,
        pet: detectedOwnerName ? { ...prev.pet, ownerName: detectedOwnerName } : prev.pet,
        sleep: { ...prev.sleep, lastConsolidatedAt: consRes.consolidatedAt },
      }))
      const ruleVer = currentSnap.memoryRuleVersion ?? 0
      recordDebugEvent({
        kind: 'memory_migration', at: Date.now(), trigger: 'manual_organize',
        fromRuleVersion: ruleVer, toRuleVersion: ruleVer,
        addedCount, reinforcedCount, upgradedCount: consRes.supersededCount + consRes.resolvedExpiredLoops, totalAfter: consRes.memories.length,
      })

      const bits: string[] = []
      if (addedCount > 0) bits.push(`補記了 ${addedCount} 件小事`)
      if (consRes.refinedCount > 0) bits.push(`精煉了 ${consRes.refinedCount} 條記憶`)
      if (consRes.droppedCount > 0) bits.push(`清掉 ${consRes.droppedCount} 條雜訊`)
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
  }, [isConsolidatingMemories, setState, showToast, stateRef])

  return {
    isBackfillingVectors,
    isConsolidatingMemories,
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
    handleRebuildMathMemories,
  }
}
