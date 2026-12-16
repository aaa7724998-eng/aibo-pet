// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

  it('hides engineering wrench button by default while keeping star button active', () => {
    const props = renderRoom(turns)
    fireEvent.click(screen.getByLabelText('收藏這句自然語氣'))
    expect(props.onToggleLikeTurn).toHaveBeenCalledWith('a1')
    expect(screen.queryByLabelText('標記這句待精修')).toBeNull()
  })

  it('shows wrench button in developerMode and reflects needsFix state in aria labels', () => {
    const props = renderRoom(turns, { developerMode: true })
    fireEvent.click(screen.getByLabelText('標記這句待精修'))
    expect(props.onToggleFixTurn).toHaveBeenCalledWith('a1')

    cleanup()
    renderRoom([turns[0], { ...turns[1], needsFix: true }], { developerMode: true })
    expect(screen.getByLabelText('取消待精修標記')).toBeTruthy()
  })

  it('does not offer rating buttons on error turns', () => {
    renderRoom([turns[0], { ...turns[1], isError: true }], { developerMode: true })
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

  it('windows long chat history to latest 28 turns and triggers IndexedDB older-turn pagination', () => {
    const manyTurns: ChatTurn[] = Array.from({ length: 40 }, (_, i) => ({
      id: `turn_${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      bubbles: [`訊息編號_${i}`],
      createdAt: 1_700_000_000_000 + i * 1000,
    }))
    const onLoadOlderTurns = vi.fn()
    renderRoom(manyTurns, { olderTurnsCount: 50, onLoadOlderTurns })

    expect(screen.getByText('訊息編號_39')).toBeTruthy()
    expect(screen.queryByText('訊息編號_0')).toBeNull()
    // 12 in-memory hidden + 50 stored in IDB = 62 total older turns
    fireEvent.click(screen.getByText(/載入更早的對話（還有 62 則）/))
    expect(screen.getByText('訊息編號_0')).toBeTruthy()
    expect(onLoadOlderTurns).not.toHaveBeenCalled()

    // Now that all in-memory turns are visible, next click fetches from IndexedDB v3
    fireEvent.click(screen.getByText(/載入更早的對話（還有 50 則）/))
    expect(onLoadOlderTurns).toHaveBeenCalledTimes(1)
  })

  it('filters turns via search bar and renders proactive badge', () => {
    const onArchiveOldTurns = vi.fn()
    const list: ChatTurn[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `m_${i}`,
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        bubbles: [`普通閒聊_${i}`],
        createdAt: 1_700_000_000_000 + i * 1000,
      })),
      {
        id: 'pro_1',
        role: 'assistant',
        bubbles: ['外面降溫了要不要吃火鍋'],
        createdAt: 1_700_000_050_000,
        isProactive: true,
      },
    ]
    renderRoom(list, { onArchiveOldTurns })
    expect(screen.getByText('✨ 突然想到你')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('搜尋與整理聊天紀錄'))
    fireEvent.change(screen.getByLabelText('搜尋聊天紀錄'), { target: { value: '火鍋' } })
    expect(screen.getByText('外面降溫了要不要吃火鍋')).toBeTruthy()
    expect(screen.queryByText('普通閒聊_23')).toBeNull()

    fireEvent.click(screen.getByText(/整理舊對話/))
    expect(onArchiveOldTurns).toHaveBeenCalledTimes(1)
  })

  it('stars an assistant turn on double-click while ignoring user and error bubbles', () => {
    const props = renderRoom(turns)
    fireEvent.doubleClick(screen.getByText('辛苦了'))
    expect(props.onToggleLikeTurn).toHaveBeenCalledTimes(1)
    expect(props.onToggleLikeTurn).toHaveBeenCalledWith('a1')

    fireEvent.doubleClick(screen.getByText('今天好累'))
    expect(props.onToggleLikeTurn).toHaveBeenCalledTimes(1)

    cleanup()
    const errorProps = renderRoom([turns[0], { ...turns[1], isError: true }])
    fireEvent.doubleClick(screen.getByText('辛苦了'))
    expect(errorProps.onToggleLikeTurn).not.toHaveBeenCalled()
  })

  it('populates and sends message via single-tap voice input when Web Speech API is supported', () => {
    interface MockRec {
      lang: string
      continuous: boolean
      interimResults: boolean
      onstart: (() => void) | null
      onresult: ((ev: unknown) => void) | null
      onend: (() => void) | null
      onerror: ((ev: unknown) => void) | null
      start: () => void
      stop: () => void
      abort: () => void
    }
    const instances: MockRec[] = []
    function MockRecFactory() {
      const rec: MockRec = {
        lang: '',
        continuous: false,
        interimResults: false,
        onstart: null,
        onresult: null,
        onend: null,
        onerror: null,
        start() {
          rec.onstart?.()
        },
        stop() {
          rec.onend?.()
        },
        abort() {},
      }
      instances.push(rec)
      return rec
    }
    const w = window as Window & { webkitSpeechRecognition?: unknown }
    w.webkitSpeechRecognition = MockRecFactory
    try {
      const props = renderRoom(turns)
      fireEvent.click(screen.getByLabelText('語音輸入'))
      expect(screen.getByText(/正在聽你說話/)).toBeTruthy()
      act(() => {
        instances[0]?.onresult?.({
          resultIndex: 0,
          results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript: '今天好想吃拉麵' } } },
        })
      })
      fireEvent.click(screen.getByLabelText('傳送訊息'))
      expect(props.onSend).toHaveBeenCalledWith('今天好想吃拉麵', [], false)
    } finally {
      delete w.webkitSpeechRecognition
    }
  })
})
