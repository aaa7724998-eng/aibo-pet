// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as aiClient from '../services/aiClient'
import { loadDebugTrace, resetDebugTraceForTests } from '../services/debugTrace'
import * as storage from '../services/storage'
import { createInitialPetState } from '../services/storage'
import * as executiveSidecar from '../services/tools/executiveSidecar'
import * as vectorMemory from '../services/vectorMemory'
import type { PetAppState } from '../types/pet'
import { usePetChat } from './usePetChat'

afterEach(() => {
  vi.restoreAllMocks()
  resetDebugTraceForTests()
})

function setup(configure?: (s: PetAppState) => void) {
  const showToast = vi.fn()
  const hook = renderHook(() => {
    const [state, setState] = useState<PetAppState>(() => {
      const s = createInitialPetState(1_700_000_000_000)
      s.turns = [
        { id: 'u1', role: 'user', bubbles: ['嗨'], createdAt: 1 },
        { id: 'a1', role: 'assistant', bubbles: ['嗨嗨'], createdAt: 2 },
      ]
      configure?.(s)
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

describe('usePetChat: handleSend integration', () => {
  it('persists both user and assistant turns via upsertChatTurnAsync and suppresses weatherHint when get_weather_detail ran', async () => {
    const upsertSpy = vi.spyOn(storage, 'upsertChatTurnAsync').mockResolvedValue()
    vi.spyOn(executiveSidecar, 'runExecutiveSidecar').mockResolvedValue({
      ranTools: ['get_weather_detail'],
      sensoryNote: '台北明天多雲陣雨，帶把傘比較安心。',
      searchFact: '',
      chips: [],
      usedExecutiveLlm: false,
    })
    const replySpy = vi.spyOn(aiClient, 'generatePetReply').mockResolvedValue({
      bubbles: ['明天台北可能會飄雨喔'],
      modelUsed: 'gemini-2.5-flash',
    })

    const { hook } = setup((s) => {
      s.weather.current = {
        city: '台北',
        temperatureC: 20,
        condition: 'rainy',
        conditionLabel: '下雨',
        emoji: '🌧️',
        isDay: true,
        precipProbPct: 80,
        updatedAt: Date.now(),
      }
    })

    await act(async () => {
      await hook.result.current.chat.handleSend('明天台北會下雨嗎？', [], false)
    })

    expect(replySpy).toHaveBeenCalledTimes(1)
    expect(replySpy.mock.calls[0][0].weatherHint).toBe('')
    expect(upsertSpy).toHaveBeenCalledTimes(2)
    expect(upsertSpy.mock.calls[0][0].role).toBe('user')
    expect(upsertSpy.mock.calls[1][0].role).toBe('assistant')
    expect(upsertSpy.mock.calls[1][0].isPending).toBe(false)
    expect(hook.result.current.state.turns.at(-1)?.bubbles).toEqual(['明天台北可能會飄雨喔'])
    expect(hook.result.current.chat.isReplying).toBe(false)
  })

  it('releases busy lock and appends an error turn when generatePetReply throws', async () => {
    vi.spyOn(storage, 'upsertChatTurnAsync').mockResolvedValue()
    vi.spyOn(executiveSidecar, 'runExecutiveSidecar').mockResolvedValue({
      ranTools: [],
      sensoryNote: '',
      searchFact: '',
      chips: [],
      usedExecutiveLlm: false,
    })
    const replySpy = vi
      .spyOn(aiClient, 'generatePetReply')
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce({
        bubbles: ['剛剛訊號飄走了一下，現在沒事了'],
        modelUsed: 'gemini-2.5-flash',
      })

    const { hook } = setup()
    await act(async () => {
      await hook.result.current.chat.handleSend('哈囉', [], false)
    })

    const last = hook.result.current.state.turns.at(-1)
    expect(last?.isError).toBe(true)
    expect(last?.bubbles[0]).toContain('network timeout')
    expect(hook.result.current.chat.isReplying).toBe(false)

    await act(async () => {
      await hook.result.current.chat.handleSend('再試一次', [], false)
    })

    expect(replySpy).toHaveBeenCalledTimes(2)
    expect(hook.result.current.state.turns.at(-1)?.bubbles).toEqual(['剛剛訊號飄走了一下，現在沒事了'])
    expect(hook.result.current.chat.isReplying).toBe(false)
  })

  it('auto-embeds newly saved memories in background when Gemini key is present', async () => {
    vi.spyOn(storage, 'upsertChatTurnAsync').mockResolvedValue()
    vi.spyOn(executiveSidecar, 'runExecutiveSidecar').mockResolvedValue({
      ranTools: [],
      sensoryNote: '',
      searchFact: '',
      chips: [],
      usedExecutiveLlm: false,
    })
    vi.spyOn(aiClient, 'generatePetReply').mockResolvedValue({
      bubbles: ['了解，香菜真的挑人吃！'],
      modelUsed: 'gemini-2.5-flash',
    })
    const embedSpy = vi
      .spyOn(vectorMemory, 'embedTextForMemory')
      .mockImplementation(async (_text, _settings, taskType) => ({
        vector: taskType === 'query' ? [0.9, 0.1] : [0.25, 0.75],
        model: 'models/gemini-embedding-001',
      }))

    const { hook } = setup((s) => {
      s.settings.geminiApiKey = 'AIza-test-key'
    })

    await act(async () => {
      await hook.result.current.chat.handleSend('我不吃香菜', [], false)
    })
    await act(async () => {
      await Promise.resolve()
    })

    expect(embedSpy.mock.calls.some((call) => call[0] === '我不吃香菜' && call[2] === 'document')).toBe(
      true
    )
    const saved = hook.result.current.state.memories.find((m) => m.text === '我不吃香菜')
    expect(saved?.embedding).toEqual([0.25, 0.75])
    expect(saved?.embeddingModel).toBe('models/gemini-embedding-001')
  })

  it('preserves mentionCount and lastMentionedAt after post-reply memory ingest runs', async () => {
    vi.spyOn(storage, 'upsertChatTurnAsync').mockResolvedValue()
    vi.spyOn(executiveSidecar, 'runExecutiveSidecar').mockResolvedValue({
      ranTools: [],
      sensoryNote: '',
      searchFact: '',
      chips: [],
      usedExecutiveLlm: false,
    })
    vi.spyOn(aiClient, 'generatePetReply').mockResolvedValue({
      bubbles: ['當然是麵啊', '我超想吃麻醬涼麵配冰青茶的'],
      modelUsed: 'gemini-2.5-flash',
    })

    const { hook } = setup((s) => {
      s.memories = [
        {
          id: 'mem-noodle',
          subject: 'pet',
          kind: 'profile',
          category: 'preference',
          text: '我想吃麻醬涼麵配冰青茶',
          source: 'auto',
          tier: 'archival',
          createdAt: 1_700_000_000_000 - 86_400_000,
          mentionCount: 0,
        },
      ]
    })

    await act(async () => {
      await hook.result.current.chat.handleSend('那你喜歡吃飯還是麵', [], false)
    })

    const mem = hook.result.current.state.memories.find((m) => m.id === 'mem-noodle')
    expect(mem?.mentionCount).toBe(1)
    expect(typeof mem?.lastMentionedAt).toBe('number')
    expect(mem!.lastMentionedAt).toBeGreaterThan(0)
  })

  it('records chat_turn debug event and prompt snapshot after handleSend completes', async () => {
    resetDebugTraceForTests()
    vi.spyOn(storage, 'upsertChatTurnAsync').mockResolvedValue()
    vi.spyOn(executiveSidecar, 'runExecutiveSidecar').mockResolvedValue({
      ranTools: [],
      sensoryNote: '',
      searchFact: '',
      chips: [],
      usedExecutiveLlm: false,
    })
    vi.spyOn(aiClient, 'generatePetReply').mockResolvedValue({
      bubbles: ['麻醬涼麵真的很讚耶'],
      modelUsed: 'gemini-2.5-flash',
      systemPromptUsed: 'SYSTEM PROMPT PREVIEW FOR DEBUG',
      promptShed: ['woven'],
    })

    const { hook } = setup((s) => {
      s.memories = [
        {
          id: 'mem-noodle-2',
          subject: 'pet',
          kind: 'profile',
          category: 'preference',
          text: '我想吃麻醬涼麵',
          source: 'auto',
          tier: 'archival',
          createdAt: 1_700_000_000_000 - 86_400_000,
        },
      ]
    })

    await act(async () => {
      await hook.result.current.chat.handleSend('聊一下麻醬涼麵', [], false)
    })

    const trace = loadDebugTrace()
    const chatEv = trace.events.find((e) => e.kind === 'chat_turn')
    expect(chatEv).toMatchObject({
      kind: 'chat_turn',
      modelUsed: 'gemini-2.5-flash',
      promptChars: 'SYSTEM PROMPT PREVIEW FOR DEBUG'.length,
      promptShed: ['woven'],
      mentionedIds: ['mem-noodle-2'],
    })
    expect(trace.recentPrompts).toHaveLength(1)
    expect(trace.recentPrompts[0]).toMatchObject({
      kind: 'chat',
      modelUsed: 'gemini-2.5-flash',
      shed: ['woven'],
      systemPrompt: 'SYSTEM PROMPT PREVIEW FOR DEBUG',
    })
  })

  it('streams intermediate bubbles into the pending assistant turn before resolving', async () => {
    vi.spyOn(storage, 'upsertChatTurnAsync').mockResolvedValue()
    vi.spyOn(executiveSidecar, 'runExecutiveSidecar').mockResolvedValue({
      ranTools: [],
      sensoryNote: '',
      searchFact: '',
      chips: [],
      usedExecutiveLlm: false,
    })

    let resolveReply!: (v: aiClient.GeneratePetReplyResult) => void
    let capturedOnStream: ((b: string[]) => void) | undefined
    vi.spyOn(aiClient, 'generatePetReply').mockImplementation((opts) => {
      capturedOnStream = opts.onStreamBubbles
      return new Promise<aiClient.GeneratePetReplyResult>((resolve) => {
        resolveReply = resolve
      })
    })

    const { hook } = setup()
    let sendPromise!: Promise<void>
    await act(async () => {
      sendPromise = hook.result.current.chat.handleSend('今天好累', [], false)
      await Promise.resolve()
    })

    expect(capturedOnStream).toBeTypeOf('function')
    act(() => {
      capturedOnStream?.(['辛苦了'])
    })
    expect(hook.result.current.state.turns.at(-1)).toMatchObject({
      role: 'assistant',
      bubbles: ['辛苦了'],
      isPending: true,
    })

    await act(async () => {
      resolveReply({
        bubbles: ['辛苦了', '早點休息喔'],
        modelUsed: 'gemini-2.5-flash',
      })
      await sendPromise
    })

    expect(hook.result.current.state.turns.at(-1)).toMatchObject({
      role: 'assistant',
      bubbles: ['辛苦了', '早點休息喔'],
      isPending: false,
    })
  })
})
