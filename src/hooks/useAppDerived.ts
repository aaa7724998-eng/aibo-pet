import { useMemo } from 'react'
import type { PetAppState } from '../types/pet'

/** Pure values derived from persisted pet state (unread counts, liked turns, last chat snippet). */
export function useAppDerived(state: Pick<PetAppState, 'diary' | 'outing' | 'turns'>) {
  const unreadDiaryCount = useMemo(
    () => state.diary.filter((d) => d.read === false).length,
    [state.diary]
  )
  const unreadPostcardCount = useMemo(
    () => state.outing.postcards.filter((c) => c.read === false).length,
    [state.outing.postcards]
  )
  const likedTurns = useMemo(
    () => state.turns.filter((t) => t.role === 'assistant' && t.liked && !t.isError),
    [state.turns]
  )
  const lastChatSnippet = useMemo(() => {
    for (let i = state.turns.length - 1; i >= 0; i--) {
      const turn = state.turns[i]
      if (turn.role === 'assistant' && !turn.isError && turn.bubbles.length > 0) {
        return turn.bubbles[turn.bubbles.length - 1]
      }
    }
    return undefined
  }, [state.turns])

  return {
    unreadDiaryCount,
    unreadPostcardCount,
    totalUnreadJournal: unreadDiaryCount + unreadPostcardCount,
    likedTurns,
    lastChatSnippet,
  }
}
