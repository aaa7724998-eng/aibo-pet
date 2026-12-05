// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { PetAppState } from '../types/pet'
import { createInitialPetState } from '../services/storage'
import { usePetChat } from './usePetChat'

function setup() {
  const showToast = vi.fn()
  const hook = renderHook(() => {
    const [state, setState] = useState<PetAppState>(() => {
      const s = createInitialPetState(1_700_000_000_000)
      s.turns = [
        { id: 'u1', role: 'user', bubbles: ['嗨'], createdAt: 1 },
        { id: 'a1', role: 'assistant', bubbles: ['嗨嗨'], createdAt: 2 },
      ]
      return s
    })
    const stateRef = useRef(state)
    stateRef.current = state
    const chat = usePetChat({
      stateRef,
      setState,
      showToast,
      applyBondGain: vi.fn(),
      triggerLevelUpCelebration: vi.fn(),
    })
    return { state, chat }
  })
  return { hook, showToast }
}

describe('usePetChat: star / needs-fix marking', () => {
  it('toggles liked and shows a toast only when turning on', () => {
    const { hook, showToast } = setup()
    act(() => hook.result.current.chat.handleToggleLikeTurn('a1'))
    expect(hook.result.current.state.turns[1].liked).toBe(true)
    expect(showToast).toHaveBeenCalledTimes(1)
    act(() => hook.result.current.chat.handleToggleLikeTurn('a1'))
    expect(hook.result.current.state.turns[1].liked).toBe(false)
    expect(showToast).toHaveBeenCalledTimes(1)
  })

  it('liked and needsFix are mutually exclusive', () => {
    const { hook } = setup()
    act(() => hook.result.current.chat.handleToggleLikeTurn('a1'))
    act(() => hook.result.current.chat.handleToggleFixTurn('a1'))
    const t = hook.result.current.state.turns[1]
    expect(t.needsFix).toBe(true)
    expect(t.liked).toBe(false)
    act(() => hook.result.current.chat.handleToggleLikeTurn('a1'))
    const t2 = hook.result.current.state.turns[1]
    expect(t2.liked).toBe(true)
    expect(t2.needsFix).toBe(false)
  })

  it('ignores unknown turn ids', () => {
    const { hook } = setup()
    const before = hook.result.current.state
    act(() => hook.result.current.chat.handleToggleFixTurn('nope'))
    expect(hook.result.current.state).toBe(before)
  })
})
