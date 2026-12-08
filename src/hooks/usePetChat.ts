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
import { assembleAmbientContext } from '../services/contextAssembler'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { detectMentionedMemoryIds, selectMemoriesForTurn } from '../services/hippocampus'
import { ingestTurnMathMemory } from '../services/mathMemoryEngine'
import { extractLocalOwnerName } from '../services/memoryObserver'
import { ingestPetReplyMathMemory } from '../services/petSelfEngine'
import {
  extractLikedVoicePairs,
  formatTouchHintForUser,
  inferUserStyleHint,
} from '../services/promptBuilder'
import { inferExpressionFromReply } from '../services/replyParser'
import { evaluateProactiveEmergence, resonateWithTurn } from '../services/resonanceField'
import { upsertChatTurnAsync } from '../services/storage'
import { runExecutiveSidecar } from '../services/tools/executiveSidecar'
import type { ToolActionHandlers } from '../services/tools/types'
import { speakPetText, stopPetSpeech, subscribeLipSync } from '../services/ttsService'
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
      setState((prev) => {
        const target = prev.turns.find((t) => t.id === turnId)
        if (!target) return prev
        const nextLiked = !target.liked
        const updatedTurn: ChatTurn = {
          ...target,
          liked: nextLiked,
          needsFix: nextLiked ? false : target.needsFix,
        }
        void upsertChatTurnAsync(updatedTurn)
        let nextMemories = prev.memories
        if (nextLiked && target.role === 'assistant' && !target.isError && !target.isPending) {
          const petRes = ingestPetReplyMathMemory({
            replyText: target.bubbles.join(' ||| '),
            liked: true,
            existingMemories: prev.memories,
            nowMs: Date.now(),
          })
          nextMemories = petRes.memories
          showToast(
            petRes.addedMemory
              ? `★ 已記住這句語氣，也收進她的記憶：${petRes.addedMemory.text}`
              : '★ 已記住這句自然語氣'
          )
        } else if (nextLiked) {
          showToast('★ 已記住這句自然語氣')
        }
        return {
          ...prev,
          memories: nextMemories,
          turns: prev.turns.map((t) => (t.id === turnId ? updatedTurn : t)),
        }
      })
    },
    [setState, showToast]
  )

  const handleToggleFixTurn = useCallback(
    (turnId: string) => {
      setState((prev) => {
        const target = prev.turns.find((t) => t.id === turnId)
        if (!target) return prev
        const nextFix = !target.needsFix
        const updatedTurn: ChatTurn = {
          ...target,
          needsFix: nextFix,
          liked: nextFix ? false : target.liked,
        }
        void upsertChatTurnAsync(updatedTurn)
        if (nextFix) showToast('🛠 已標記待精修（只用於匯出微調資料，不影響對話）')
        return {
          ...prev,
          turns: prev.turns.map((t) => (t.id === turnId ? updatedTurn : t)),
        }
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

      // Immediately capture explicit self-introductions (e.g. "對了 我叫做Cris") so name is never lost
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

      try {
        const recall = await selectMemoriesForTurn({
          memories: snap.memories,
          queryText: text,
          settings: snap.settings,
          recentTurns: snap.turns,
          crossModal: {
            wishlist: snap.wishlist,
            diary: snap.diary,
            postcards: snap.outing.postcards,
          },
          nowMs: now,
          coreLimit: 2,
          recalledLimit: 2,
          wantQueryVector: true,
        })

        const ambient = assembleAmbientContext({
          state: snap,
          userText: text,
          nowMs: now,
        })
        const likedVoicePairs = extractLikedVoicePairs(voiceContextTurnsRef.current ?? snap.turns, 2)
        const userStyleHint = inferUserStyleHint(turnsForModel)

        const resonanceHit = text
          ? resonateWithTurn({
              state: snap,
              userText: text,
              queryVector: recall.queryVector,
              nowMs: now,
            })
          : null

        const exec = text
          ? await runExecutiveSidecar({
              state: snap,
              userText: text,
              queryVector: recall.queryVector,
              toolFormBoosts: resonanceHit?.toolFormBoosts,
              forceSearch,
              nowMs: now,
              handlers: toolHandlersRef.current,
              onSlowToolStart: () => setIsSearching(true),
              onSlowToolEnd: () => setIsSearching(false),
            })
          : { sensoryNote: '', searchFact: '', chips: [], ranTools: [], usedExecutiveLlm: false }

        const combinedSubconsciousNote = [exec.sensoryNote, resonanceHit?.implicitContextNote]
          .map((s) => s?.trim())
          .filter(Boolean)
          .join('；')
          .slice(0, 140)

        const effectivePet = immediateNewName
          ? { ...snap.pet, ownerName: immediateNewName }
          : snap.pet
        const petForTurn =
          snap.outing.activeTrip && !snap.pet.pendingTouchHint
            ? {
                ...effectivePet,
                pendingTouchHint: `你正背小背包在「${snap.outing.activeTrip.spotName}」散步，邊走邊回對方`,
              }
            : effectivePet

        const replyRes = await generatePetReply({
          settings: snap.settings,
          pet: petForTurn,
          memories: snap.memories,
          coreMemories: recall.core,
          recalledMemories: recall.recalled,
          wovenMemoryHints: recall.wovenHints,
          likedVoicePairs,
          userStyleHint,
          weatherHint: exec.ranTools.includes('get_weather_detail') ? '' : ambient.weatherHint,
          sleepHint: ambient.sleepHint,
          extraContext: ambient.extraContext,
          subconsciousNote: combinedSubconsciousNote,
          searchFact: exec.searchFact,
          turns: turnsForModel,
        })

        if (replyRes.fellBackFrom) {
          showToast(`免費額度滿了，已暫時切換為 ${replyRes.modelUsed} 繼續陪你`)
        }

        const bubbles = replyRes.bubbles
        const fullReply = bubbles.join(' ')
        const expr = inferExpressionFromReply(fullReply, text)
        const resolvedOpenLoopId = recall.openLoopHit?.id ?? null

        for (let i = 0; i < bubbles.length; i++) {
          if (i > 0) {
            const delay = Math.min(950, Math.max(460, bubbles[i].length * 28))
            await sleep(delay)
          }
          const isLast = i === bubbles.length - 1
          const visibleBubbles = bubbles.slice(0, i + 1)
          const finishedAt = Date.now()

          if (isLast) {
            void upsertChatTurnAsync({
              id: assistantId,
              role: 'assistant',
              bubbles: visibleBubbles,
              createdAt: finishedAt,
              isPending: false,
              ...(exec.chips.length > 0 ? { toolChips: exec.chips } : {}),
            })
          }

          setState((prev) => {
            const mentionedIds = isLast
              ? new Set(detectMentionedMemoryIds(fullReply, prev.memories))
              : null
            const needMemPatch =
              isLast &&
              ((mentionedIds && mentionedIds.size > 0) || Boolean(resolvedOpenLoopId))

            return {
              ...prev,
              pet: {
                ...prev.pet,
                activeExpression: expr,
                ...(isLast
                  ? {
                      totalChats: prev.pet.totalChats + 1,
                      lastInteractionAt: finishedAt,
                      lastChatAt: finishedAt,
                    }
                  : {}),
              },
              ...(isLast
                ? {
                    resonance: {
                      ...(prev.resonance ?? {}),
                      ...(resonanceHit ? { emaForm: resonanceHit.turnForm } : {}),
                      unansweredProactiveCount: 0,
                    },
                  }
                : {}),
              ...(needMemPatch
                ? {
                    memories: prev.memories.map((m) => {
                      const touched = mentionedIds?.has(m.id)
                      const isResolvedLoop = resolvedOpenLoopId === m.id
                      if (!touched && !isResolvedLoop) return m
                      return {
                        ...m,
                        ...(touched
                          ? {
                              lastMentionedAt: finishedAt,
                              mentionCount: (m.mentionCount ?? 0) + 1,
                            }
                          : {}),
                        ...(isResolvedLoop ? { openLoopResolvedAt: finishedAt } : {}),
                      }
                    }),
                  }
                : {}),
              turns: prev.turns.map((t) =>
                t.id === assistantId
                  ? {
                      ...t,
                      bubbles: visibleBubbles,
                      isPending: !isLast,
                      createdAt: finishedAt,
                      ...(isLast && exec.chips.length > 0 ? { toolChips: exec.chips } : {}),
                    }
                  : t
              ),
            }
          })
        }

        const latestSettings = stateRef.current.settings
        if (latestSettings.ttsEnabled && latestSettings.ttsAutoSpeak && fullReply.trim()) {
          speakPetText(fullReply, {
            rate: latestSettings.ttsRate,
            pitch: latestSettings.ttsPitch,
            turnId: assistantId,
          })
        }

        if (text) {
          let newlySavedName: string | undefined
          let savedMemText: string | undefined
          let reinforcedMemText: string | undefined
          let petSelfAddedText: string | undefined
          const ingestedAt = Date.now()
          const latestSnap = stateRef.current
          const autoMemoryOn = latestSnap.settings.backgroundMemory !== false

          let bondDelta = text.length >= 24 ? 2 : 1
          let detectedOwnerName = immediateNewName
          let updatedMemories = latestSnap.memories

          if (autoMemoryOn) {
            const mathRes = ingestTurnMathMemory({
              userText: text,
              previousPetPrompt,
              queryVector: recall.queryVector,
              turns: latestSnap.turns,
              existingMemories: latestSnap.memories,
              currentOwnerName: immediateNewName || latestSnap.pet.ownerName,
              nowMs: ingestedAt,
            })

            const petSelfRes = ingestPetReplyMathMemory({
              replyText: bubbles.join(' ||| '),
              existingMemories: mathRes.memories,
              wishlist: latestSnap.wishlist,
              nowMs: ingestedAt,
            })

            bondDelta = mathRes.bondDelta
            detectedOwnerName = mathRes.detectedOwnerName || immediateNewName
            updatedMemories = petSelfRes.memories

            if (mathRes.addedMemory) savedMemText = mathRes.addedMemory.text
            else if (mathRes.reinforcedMemory && (mathRes.reinforcedMemory.reinforcements ?? 1) === 2) {
              reinforcedMemText = mathRes.reinforcedMemory.text
            }
            if (petSelfRes.addedMemory) petSelfAddedText = petSelfRes.addedMemory.text
          }

          setState((prev) => {
            const beforeStage = getBondStage(prev.pet.bond)
            const nextBond = prev.pet.bond + bondDelta
            const afterStage = getBondStage(nextBond)
            const leveledUp = afterStage.level > beforeStage.level
            if (leveledUp) {
              triggerLevelUpCelebration(prev.pet.name, afterStage.title)
            }
            if (detectedOwnerName && detectedOwnerName !== prev.pet.ownerName) {
              newlySavedName = detectedOwnerName
            }
            const logDayKey = getDateKeyForTimestamp(ingestedAt)
            return {
              ...prev,
              pet: {
                ...prev.pet,
                bond: nextBond,
                ownerName: detectedOwnerName || prev.pet.ownerName,
              },
              ...(autoMemoryOn ? { memories: updatedMemories } : {}),
              dailyLogs: leveledUp
                ? updateDailyLogMap(prev.dailyLogs, logDayKey, (cur) => ({
                    ...cur,
                    stageUpTo: afterStage.level as 2 | 3 | 4,
                  }))
                : prev.dailyLogs,
            }
          })

          if (newlySavedName) {
            showToast(`📝 ${snap.pet.name} 記住你的名字「${newlySavedName}」了`)
          } else if (savedMemText) {
            showToast(`📝 ${snap.pet.name} 悄悄記下：${savedMemText}`)
          } else if (reinforcedMemText) {
            showToast(`✨ ${snap.pet.name} 更牢記：${reinforcedMemText}`)
          } else if (petSelfAddedText) {
            showToast(`🐱 ${snap.pet.name} 記下自己的小念頭：${petSelfAddedText}`)
          }
        } else if (images.length > 0) {
          applyBondGain(2)
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : '好像斷線了，待會再試一次看看。'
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
      switch (chip.undoAction.kind) {
        case 'undo_water':
          u.onUndoWater?.()
          break
        case 'delete_wish':
          if (chip.undoAction.targetId) u.onDeleteWish?.(chip.undoAction.targetId)
          break
        case 'uncomplete_wish':
          if (chip.undoAction.targetId) u.onToggleWishDone?.(chip.undoAction.targetId)
          break
        case 'reset_pomodoro':
          u.onResetPomodoro?.()
          break
        case 'delete_memory':
          if (chip.undoAction.targetId) u.onDeleteMemory?.(chip.undoAction.targetId)
          break
      }

      setState((prev) => ({
        ...prev,
        turns: prev.turns.map((t) => {
          if (t.id !== turnId) return t
          const updatedTurn: ChatTurn = {
            ...t,
            toolChips: t.toolChips?.map((c) =>
              c.id === chipId ? { ...c, undone: true } : c
            ),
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
          {
            id: assistantId,
            role: 'assistant' as const,
            bubbles: [],
            createdAt: now,
            isPending: true,
            isProactive: true,
          },
        ],
      }))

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
              id: assistantId,
              role: 'assistant',
              bubbles: visible,
              createdAt: finishedAt,
              isPending: false,
              isProactive: true,
            })
          }
          setState((prev) => {
            const nextHistory = { ...(prev.resonance?.proactiveHistory ?? {}) }
            for (const aid of evalRes.firedAtomIds) nextHistory[aid] = finishedAt
            return {
              ...prev,
              pet: {
                ...prev.pet,
                activeExpression: expr,
              },
              ...(isLast
                ? {
                    resonance: {
                      ...(prev.resonance ?? {}),
                      lastProactiveAt: finishedAt,
                      proactiveHistory: nextHistory,
                      unansweredProactiveCount: (prev.resonance?.unansweredProactiveCount ?? 0) + 1,
                      lastProactiveSummary: evalRes.homeWhisper,
                    },
                  }
                : {}),
              turns: prev.turns.map((t) =>
                t.id === assistantId
                  ? { ...t, bubbles: visible, isPending: !isLast, createdAt: finishedAt, isProactive: true }
                  : t
              ),
            }
          })
        }
        return true
      } catch {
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
