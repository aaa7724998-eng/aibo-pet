import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react'
import { generateProactivePetOpener } from '../services/aiClient'
import { applyProactiveBubblePatch } from '../services/chatOrchestrator'
import { recordProactiveTurnDebug } from '../services/debugTrace'
import { detectMentionedMemoryIds } from '../services/hippocampus'
import { extractLikedVoicePairs } from '../services/promptBuilder'
import { inferExpressionFromReply } from '../services/replyParser'
import { evaluateProactiveEmergence } from '../services/resonanceField'
import { upsertChatTurnAsync } from '../services/storage'
import type { ChatTurn, PetAppState } from '../types/pet'
import { uid } from '../utils/id'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

interface UseProactiveOpenerParams {
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  sendingLockRef: MutableRefObject<boolean>
  setIsReplying: Dispatch<SetStateAction<boolean>>
  voiceContextTurnsRef: MutableRefObject<ChatTurn[] | undefined>
}

/**
 * Initiates autonomous 1–2 bubble proactive topic openers when Aibo's Resonance Field emerges.
 * Extracted from usePetChat to keep each hook well below the 450-line size guard.
 */
export function useProactiveOpener({
  stateRef,
  setState,
  sendingLockRef,
  setIsReplying,
  voiceContextTurnsRef,
}: UseProactiveOpenerParams) {
  return useCallback(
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
        recordProactiveTurnDebug({
          turnId: assistantId, firedAtomIds: evalRes.firedAtomIds, pressure: evalRes.pressure, topicSeed: evalRes.topicSeed,
          latencyMs: Date.now() - startedAt, error: err instanceof Error ? err.message : String(err),
        })
        setState((prev) => ({ ...prev, turns: prev.turns.filter((t) => t.id !== assistantId) }))
        return false
      } finally {
        sendingLockRef.current = false
        setIsReplying(false)
      }
    },
    [sendingLockRef, setIsReplying, setState, stateRef, voiceContextTurnsRef]
  )
}
