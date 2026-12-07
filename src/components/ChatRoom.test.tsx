// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialPetState } from '../services/storage'
import type { ChatTurn } from '../types/pet'
import { ChatRoom } from './ChatRoom'

afterEach(cleanup)

function renderRoom(turns: ChatTurn[], overrides: Record<string, unknown> = {}) {
  const pet = createInitialPetState(1_700_000_000_000).pet
  const props = {
    pet,
    turns,
    activeTrip: null,
    isReplying: false,
    isSearching: false,
    hasApiKey: true,
    ttsEnabled: false,
    speakingTurnId: null,
    onSend: vi.fn(),
    onSpeakTurn: vi.fn(),
    onStopSpeech: vi.fn(),
    onToggleLikeTurn: vi.fn(),
    onToggleFixTurn: vi.fn(),
    onUndoToolChip: vi.fn(),
    onBackHome: vi.fn(),
    onOpenSettings: vi.fn(),
    onQuickWater: vi.fn(),
    onQuickSleep: vi.fn(),
    onOpenOuting: vi.fn(),
    onOpenDiary: vi.fn(),
    ...overrides,
  }
  render(<ChatRoom {...props} />)
  return props
}

const turns: ChatTurn[] = [
  { id: 'u1', role: 'user', bubbles: ['今天好累'], createdAt: 1 },
  { id: 'a1', role: 'assistant', bubbles: ['辛苦了', '先坐一下'], createdAt: 2 },
]

describe('ChatRoom', () => {
  it('renders every bubble of a multi-bubble assistant turn', () => {
    renderRoom(turns)
    expect(screen.getByText('今天好累')).toBeTruthy()
    expect(screen.getByText('辛苦了')).toBeTruthy()
    expect(screen.getByText('先坐一下')).toBeTruthy()
  })

  it('star and wrench buttons call back with the turn id', () => {
    const props = renderRoom(turns)
    fireEvent.click(screen.getByLabelText('收藏這句自然語氣'))
    expect(props.onToggleLikeTurn).toHaveBeenCalledWith('a1')
    fireEvent.click(screen.getByLabelText('標記這句待精修'))
    expect(props.onToggleFixTurn).toHaveBeenCalledWith('a1')
  })

  it('reflects liked / needsFix state in aria labels', () => {
    renderRoom([turns[0], { ...turns[1], needsFix: true }])
    expect(screen.getByLabelText('取消待精修標記')).toBeTruthy()
  })

  it('does not offer rating buttons on error turns', () => {
    renderRoom([turns[0], { ...turns[1], isError: true }])
    expect(screen.queryByLabelText('收藏這句自然語氣')).toBeNull()
    expect(screen.queryByLabelText('標記這句待精修')).toBeNull()
  })

  it('renders Whisper Chips, toggles detail, and triggers 1-tap undo', () => {
    const props = renderRoom([
      turns[0],
      {
        ...turns[1],
        toolChips: [
          {
            id: 'chip_1',
            toolId: 'log_water',
            icon: '💧',
            label: '+350ml（今日 1150ml）',
            detail: '順手記錄溫開水 350ml',
            undoAction: { kind: 'undo_water' },
          },
        ],
      },
    ])

    const mainBtn = screen.getByText('+350ml（今日 1150ml）').closest('button')!
    expect(screen.queryByText('順手記錄溫開水 350ml')).toBeNull()
    fireEvent.click(mainBtn)
    expect(screen.getByText('順手記錄溫開水 350ml')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('撤銷 +350ml（今日 1150ml）'))
    expect(props.onUndoToolChip).toHaveBeenCalledWith('a1', 'chip_1')
  })
})
