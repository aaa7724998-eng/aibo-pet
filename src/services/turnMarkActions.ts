import type { ChatTurn, PetAppState } from '../types/pet'
import { ingestPetReplyMathMemory } from './petSelfEngine'

export function applyTurnLikeToggleState(
  prev: PetAppState,
  turnId: string,
  nowMs = Date.now()
): { nextState: PetAppState; updatedTurn?: ChatTurn; toastText?: string } {
  const target = prev.turns.find((t) => t.id === turnId)
  if (!target) return { nextState: prev }
  const nextLiked = !target.liked
  const updatedTurn: ChatTurn = {
    ...target,
    liked: nextLiked,
    needsFix: nextLiked ? false : target.needsFix,
  }
  let nextMemories = prev.memories
  let toastText: string | undefined
  if (nextLiked && target.role === 'assistant' && !target.isError && !target.isPending) {
    const petRes = ingestPetReplyMathMemory({
      replyText: target.bubbles.join(' ||| '),
      liked: true,
      existingMemories: prev.memories,
      nowMs,
    })
    nextMemories = petRes.memories
    toastText = petRes.addedMemory
      ? `★ 已記住這句語氣，也收進她的記憶：${petRes.addedMemory.text}`
      : '★ 已記住這句自然語氣'
  } else if (nextLiked) {
    toastText = '★ 已記住這句自然語氣'
  }
  return {
    nextState: {
      ...prev,
      memories: nextMemories,
      turns: prev.turns.map((t) => (t.id === turnId ? updatedTurn : t)),
    },
    updatedTurn,
    toastText,
  }
}

export function applyTurnFixToggleState(
  prev: PetAppState,
  turnId: string
): { nextState: PetAppState; updatedTurn?: ChatTurn; toastText?: string } {
  const target = prev.turns.find((t) => t.id === turnId)
  if (!target) return { nextState: prev }
  const nextFix = !target.needsFix
  const updatedTurn: ChatTurn = {
    ...target,
    needsFix: nextFix,
    liked: nextFix ? false : target.liked,
  }
  return {
    nextState: {
      ...prev,
      turns: prev.turns.map((t) => (t.id === turnId ? updatedTurn : t)),
    },
    updatedTurn,
    toastText: nextFix ? '🛠 已標記待精修（只用於匯出微調資料，不影響對話）' : undefined,
  }
}
