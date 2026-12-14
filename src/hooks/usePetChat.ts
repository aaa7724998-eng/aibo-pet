import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { generatePetReply, generateProactivePetOpener } from '../services/aiClient'
import { getBondStage } from '../services/bondStages'
import {
  applyAssistantBubblePatch,
  applyPostReplyBondAndMemoryPatch,
  applyProactiveBubblePatch,
  applyTurnFixToggleState,
  applyTurnLikeToggleState,
  computePostReplyMemoryIngest,
  prepareTurnContext,
} from '../services/chatOrchestrator'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { recordChatTurnDebug, recordProactiveTurnDebug } from '../services/debugTrace'
import { detectMentionedMemoryIds } from '../services/hippocampus'
import { extractLocalOwnerName } from '../services/memoryObserver'
import { extractLikedVoicePairs, formatTouchHintForUser } from '../services/promptBuilder'
import { inferExpressionFromReply } from '../services/replyParser'
import { evaluateProactiveEmergence } from '../services/resonanceField'
import { upsertChatTurnAsync } from '../services/storage'
import type { ToolActionHandlers } from '../services/tools/types'
import { speakPetText, stopPetSpeech, subscribeLipSync } from '../services/ttsService'
import { canEmbedWithGemini, embedTextForMemory } from '../services/vectorMemory'
import type { ChatImage, ChatTurn, PetAppState } from '../types/pet'
import { uid } from '../utils/id'
import type { PetPatchInput } from './usePetStore'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export interface ToolChipUndoHandlers {
  onUndoWater?: () => void
  onDeleteWish?: (wishId: string) => void
  onToggleWishDone?: (wishId: string) => void
  onResetPomodoro?: () => void
  onDeleteMemory?: (memId: string) => void
}

interface UsePetChatParams {
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  showToast: (text: string) => void
  applyBondGain: (delta: number, extraPatch?: PetPatchInput) => void
  triggerLevelUpCelebration: (petName: string, stageTitle: string) => void
  voiceContextTurns?: ChatTurn[]
  toolHandlers?: ToolActionHandlers
  undoHandlers?: ToolChipUndoHandlers
}

/**
 * Manages chat turns, Dual-Brain subconscious executive sidecar, associative hippocampus recall,
 * multi-bubble pacing, background memory graph observer, organic voice starring, and TTS lip-sync.
 */
export function usePetChat({
  stateRef,
  setState,
  showToast,
  applyBondGain,
  triggerLevelUpCelebration,
  voiceContextTurns,
  toolHandlers,
  undoHandlers,
}: UsePetChatParams) {
  const [isReplying, setIsReplying] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null)
  const sendingLockRef = useRef(false)
  const toolHandlersRef = useRef<ToolActionHandlers>(toolHandlers ?? {})
  const undoHandlersRef = useRef<ToolChipUndoHandlers>(undoHandlers ?? {})
  const voiceContextTurnsRef = useRef<ChatTurn[] | undefined>(voiceContextTurns)

  useEffect(() => {
    toolHandlersRef.current = toolHandlers ?? {}
    undoHandlersRef.current = undoHandlers ?? {}
  }, [toolHandlers, undoHandlers])

  useEffect(() => {
    voiceContextTurnsRef.current = voiceContextTurns
  }, [voiceContextTurns])

  useEffect(() => {
    return subscribeLipSync((_mouth, speaking, turnId) => {
      setSpeakingTurnId(speaking ? turnId : null)
    })
  }, [])

  useEffect(() => {
    return () => {
      stopPetSpeech()
    }
  }, [])

  const handleToggleLikeTurn = useCallback(
    (turnId: string) => {
      const nowMs = Date.now()
      setState((prev) => {
        const res = applyTurnLikeToggleState(prev, turnId, nowMs)
        if (res.updatedTurn) void upsertChatTurnAsync(res.updatedTurn)
        if (res.toastText) showToast(res.toastText)
        return res.nextState
      })
    },
    [setState, showToast]
  )

  const handleToggleFixTurn = useCallback(
    (turnId: string) => {
      setState((prev) => {
        const res = applyTurnFixToggleState(prev, turnId)
        if (res.updatedTurn) void upsertChatTurnAsync(res.updatedTurn)
        if (res.toastText) showToast(res.toastText)
        return res.nextState
      })
    },
    [setState, showToast]
  )

  const handleSpeakTurn = useCallback(
    (turnId: string, text: string) => {
      const s = stateRef.current.settings
      const ok = speakPetText(text, { rate: s.ttsRate, pitch: s.ttsPitch, turnId })
      if (!ok) showToast('這個裝置暫時無法朗讀語音')
    },
    [showToast, stateRef]
  )

  const handleSend = useCallback(
    async (rawText: string, images: ChatImage[], forceSearch: boolean) => {
      const text = rawText.trim()
      if ((!text && images.length === 0) || sendingLockRef.current) return
      sendingLockRef.current = true

      const snap = stateRef.current
      const now = Date.now()
      const touchHint = snap.pet.pendingTouchHint
      const previousAssistantTurn = [...snap.turns]
        .reverse()
        .find((t) => t.role === 'assistant' && !t.isError && !t.isPending && t.bubbles.length > 0)
      const previousPetPrompt = previousAssistantTurn?.bubbles.join(' ') ?? ''

      const immediateName = extractLocalOwnerName(text)
      const immediateNewName =
        immediateName && immediateName !== snap.pet.ownerName ? immediateName : undefined

      const userTurn: ChatTurn = {
        id: uid('u'),
        role: 'user',
        bubbles: text ? [text] : [],
        images: images.length > 0 ? images : undefined,
        createdAt: now,
        actionNote: touchHint ? formatTouchHintForUser(touchHint, snap.pet.name) : undefined,
      }

      const assistantId = uid('a')
      const assistantPlaceholder: ChatTurn = {
        id: assistantId,
        role: 'assistant',
        bubbles: [],
        createdAt: now + 1,
        isPending: true,
      }

      const turnsForModel = [...snap.turns, userTurn]
      const todayKey = getDateKeyForTimestamp(now)
      void upsertChatTurnAsync(userTurn)
      setState((prev) => ({
        ...prev,
        pet: {
          ...prev.pet,
          ...(immediateNewName ? { ownerName: immediateNewName } : {}),
          pendingTouchHint: null,
          lastInteractionAt: now,
          lastChatAt: now,
        },
        turns: [...prev.turns, userTurn, assistantPlaceholder],
        dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
          ...cur,
          chatCount: cur.chatCount + 1,
          photosShared: cur.photosShared + images.length,
        })),
      }))
      if (immediateNewName) {
        showToast(`📝 ${snap.pet.name} 記住你的名字「${immediateNewName}」了`)
      }
      setIsReplying(true)
      const turnStartedAt = Date.now()
      let lastRecall: Parameters<typeof recordChatTurnDebug>[0]['recall'] | null = null
      let lastExec: Parameters<typeof recordChatTurnDebug>[0]['exec']

      try {
        const { recall, resonanceHit, exec, replyParams } = await prepareTurnContext({
          snap,
          text,
          turnsForModel,
          voiceContextTurns: voiceContextTurnsRef.current,
          immediateNewName,
          forceSearch,
          now,
          handlers: toolHandlersRef.current,
          onSlowToolStart: () => setIsSearching(true),
          onSlowToolEnd: () => setIsSearching(false),
        })
        lastRecall = recall; lastExec = exec

        const replyRes = await generatePetReply(replyParams)
        if (replyRes.fellBackFrom) {
          showToast(`免費額度滿了，已暫時切換為 ${replyRes.modelUsed} 繼續陪你`)
        }

        const bubbles = replyRes.bubbles
        const fullReply = bubbles.join(' ')
        const expr = inferExpressionFromReply(fullReply, text)
        const resolvedOpenLoopId = recall.openLoopHit?.id ?? null

        for (let i = 0; i < bubbles.length - 1; i++) {
          if (i > 0) await sleep(Math.min(950, Math.max(460, bubbles[i].length * 28)))
          const stepAt = Date.now()
          const stepParams = {
            assistantId, visibleBubbles: bubbles.slice(0, i + 1), fullReply, expr,
            finishedAt: stepAt, isLast: false, resolvedOpenLoopId, resonanceHit, chips: exec.chips,
          }
          setState((prev) => applyAssistantBubblePatch(prev, stepParams))
        }

        if (bubbles.length > 1) {
          await sleep(Math.min(950, Math.max(460, bubbles[bubbles.length - 1].length * 28)))
        }
        const finishedAt = Date.now()
        void upsertChatTurnAsync({
          id: assistantId, role: 'assistant', bubbles, createdAt: finishedAt,
          isPending: false, ...(exec.chips.length > 0 ? { toolChips: exec.chips } : {}),
        })

        const finalBubbleParams = {
          assistantId, visibleBubbles: bubbles, fullReply, expr,
          finishedAt, isLast: true, resolvedOpenLoopId, resonanceHit, chips: exec.chips,
        }
        const postBubbleSnap = applyAssistantBubblePatch(stateRef.current, finalBubbleParams)
        const ingest = text
          ? computePostReplyMemoryIngest({
              latestSnap: postBubbleSnap, userText: text, previousPetPrompt,
              queryVector: recall.queryVector, replyBubbles: bubbles, immediateNewName, ingestedAt: finishedAt,
            })
          : null

        const beforeStage = getBondStage(postBubbleSnap.pet.bond)
        const afterStage = ingest ? getBondStage(postBubbleSnap.pet.bond + ingest.bondDelta) : beforeStage
        const leveledUp = Boolean(ingest && afterStage.level > beforeStage.level)
        const newlySavedName =
          ingest?.detectedOwnerName && ingest.detectedOwnerName !== postBubbleSnap.pet.ownerName
            ? ingest.detectedOwnerName
            : undefined

        setState((prev) => {
          const afterBubble = applyAssistantBubblePatch(prev, finalBubbleParams)
          return ingest
            ? applyPostReplyBondAndMemoryPatch(afterBubble, {
                ingest,
                stageUpLevel: leveledUp ? afterStage.level : null,
                logDayKey: getDateKeyForTimestamp(finishedAt),
              })
            : afterBubble
        })
        recordChatTurnDebug({
          turnId: assistantId, userText: text, recall, exec, res: replyRes, ingestSummary: ingest?.ingestSummary,
          mentionedIds: detectMentionedMemoryIds(fullReply, stateRef.current.memories), latencyMs: Date.now() - turnStartedAt,
        })

        if (leveledUp) {
          triggerLevelUpCelebration(postBubbleSnap.pet.name, afterStage.title)
        }
        const latestSettings = stateRef.current.settings
        if (latestSettings.ttsEnabled && latestSettings.ttsAutoSpeak && fullReply.trim()) {
          speakPetText(fullReply, {
            rate: latestSettings.ttsRate,
            pitch: latestSettings.ttsPitch,
            turnId: assistantId,
          })
        }

        if (ingest) {
          if (newlySavedName) {
            showToast(`📝 ${snap.pet.name} 記住你的名字「${newlySavedName}」了`)
          } else if (ingest.savedMemText) {
            showToast(`📝 ${snap.pet.name} 悄悄記下：${ingest.savedMemText}`)
          } else if (ingest.reinforcedMemText) {
            showToast(`✨ ${snap.pet.name} 更牢記：${ingest.reinforcedMemText}`)
          } else if (ingest.petSelfAddedText) {
            showToast(`🐱 ${snap.pet.name} 記下自己的小念頭：${ingest.petSelfAddedText}`)
          }

          if (ingest.newMemoriesToEmbed.length > 0 && canEmbedWithGemini(latestSettings)) {
            for (const mem of ingest.newMemoriesToEmbed) {
              void embedTextForMemory(mem.text, latestSettings, 'document')
                .then((res) => {
                  if (!res) return
                  setState((prev) => ({
                    ...prev,
                    memories: prev.memories.map((m) =>
                      m.id === mem.id ? { ...m, embedding: res.vector, embeddingModel: res.model } : m
                    ),
                  }))
                })
                .catch(() => {})
            }
          }
        } else if (images.length > 0) {
          applyBondGain(2)
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : '好像斷線了，待會再試一次看看。'
        recordChatTurnDebug({ turnId: assistantId, userText: text, recall: lastRecall ?? { core: [], recalled: [], wovenHints: [], queryVector: undefined, recallIntent: null }, exec: lastExec, latencyMs: Date.now() - turnStartedAt, error: errMsg })
        setState((prev) => ({
          ...prev,
          turns: prev.turns.map((t) =>
            t.id === assistantId
              ? { ...t, bubbles: [errMsg], isPending: false, isError: true }
              : t
          ),
        }))
      } finally {
        sendingLockRef.current = false
        setIsSearching(false)
        setIsReplying(false)
      }
    },
    [applyBondGain, setState, showToast, stateRef, triggerLevelUpCelebration]
  )

  const handleUndoToolChip = useCallback(
    (turnId: string, chipId: string) => {
      const turn = stateRef.current.turns.find((t) => t.id === turnId)
      const chip = turn?.toolChips?.find((c) => c.id === chipId)
      if (!chip || chip.undone || !chip.undoAction) return

      const u = undoHandlersRef.current
      if (chip.undoAction.kind === 'undo_water') u.onUndoWater?.()
      else if (chip.undoAction.kind === 'delete_wish' && chip.undoAction.targetId) u.onDeleteWish?.(chip.undoAction.targetId)
      else if (chip.undoAction.kind === 'uncomplete_wish' && chip.undoAction.targetId) u.onToggleWishDone?.(chip.undoAction.targetId)
      else if (chip.undoAction.kind === 'reset_pomodoro') u.onResetPomodoro?.()
      else if (chip.undoAction.kind === 'delete_memory' && chip.undoAction.targetId) u.onDeleteMemory?.(chip.undoAction.targetId)

      setState((prev) => ({
        ...prev,
        turns: prev.turns.map((t) => {
          if (t.id !== turnId) return t
          const updatedTurn: ChatTurn = {
            ...t,
            toolChips: t.toolChips?.map((c) => (c.id === chipId ? { ...c, undone: true } : c)),
          }
          void upsertChatTurnAsync(updatedTurn)
          return updatedTurn
        }),
      }))
      showToast('↩️ 已撤銷剛剛的順手動作')
    },
    [setState, showToast, stateRef]
  )

  const tryProactiveOpener = useCallback(
    async (force = false): Promise<boolean> => {
      if (sendingLockRef.current) return false
      const snap = stateRef.current
      const now = Date.now()
      const evalRes = evaluateProactiveEmergence({ state: snap, nowMs: now, force })
      if (!evalRes.shouldFire || !evalRes.topicSeed) return false

      sendingLockRef.current = true
      const assistantId = uid('msg')
      setIsReplying(true)
      setState((prev) => ({
        ...prev,
        turns: [
          ...prev.turns,
          { id: assistantId, role: 'assistant' as const, bubbles: [], createdAt: now, isPending: true, isProactive: true },
        ],
      }))

      const startedAt = Date.now()
      try {
        const res = await generateProactivePetOpener({
          settings: snap.settings,
          pet: { ...snap.pet, pendingTouchHint: null },
          memories: snap.memories,
          topicSeed: evalRes.topicSeed,
          fallbackWhisper: evalRes.homeWhisper,
          likedVoicePairs: extractLikedVoicePairs(voiceContextTurnsRef.current ?? snap.turns, 2),
          recentTurns: snap.turns,
        })
        const bubbles = res.bubbles
        const expr = inferExpressionFromReply(bubbles.join(' '), '')
        for (let i = 0; i < bubbles.length; i++) {
          if (i > 0) await sleep(Math.min(850, Math.max(420, bubbles[i].length * 26)))
          const isLast = i === bubbles.length - 1
          const visible = bubbles.slice(0, i + 1)
          const finishedAt = Date.now()
          if (isLast) {
            void upsertChatTurnAsync({
              id: assistantId, role: 'assistant', bubbles: visible, createdAt: finishedAt, isPending: false, isProactive: true,
            })
          }
          setState((prev) =>
            applyProactiveBubblePatch(prev, {
              assistantId, visibleBubbles: visible, expr, finishedAt, isLast,
              firedAtomIds: evalRes.firedAtomIds, homeWhisper: evalRes.homeWhisper,
            })
          )
        }
        recordProactiveTurnDebug({
          turnId: assistantId, firedAtomIds: evalRes.firedAtomIds, pressure: evalRes.pressure, topicSeed: evalRes.topicSeed,
          modelUsed: res.modelUsed, systemPromptUsed: res.systemPromptUsed, promptShed: res.promptShed,
          mentionedIds: detectMentionedMemoryIds(bubbles.join(' '), snap.memories), latencyMs: Date.now() - startedAt,
        })
        return true
      } catch (err) {
        recordProactiveTurnDebug({ turnId: assistantId, firedAtomIds: evalRes.firedAtomIds, pressure: evalRes.pressure, topicSeed: evalRes.topicSeed, latencyMs: Date.now() - startedAt, error: err instanceof Error ? err.message : String(err) })
        setState((prev) => ({ ...prev, turns: prev.turns.filter((t) => t.id !== assistantId) }))
        return false
      } finally {
        sendingLockRef.current = false
        setIsReplying(false)
      }
    },
    [setState, stateRef]
  )

  return {
    isReplying,
    isSearching,
    speakingTurnId,
    handleSend,
    handleSpeakTurn,
    handleToggleLikeTurn,
    handleToggleFixTurn,
    handleUndoToolChip,
    tryProactiveOpener,
    stopPetSpeech,
  }
}
