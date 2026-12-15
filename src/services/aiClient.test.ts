import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  generatePetReply,
  RequestTimeoutError,
} from './aiClient'
import { loadDebugTrace, resetDebugTraceForTests } from './debugTrace'
import { createInitialPetState } from './storage'

function createAbortSensitiveHangFetch() {
  return vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      const sig = init?.signal
      if (sig?.aborted) {
        reject(new DOMException('The operation was aborted', 'AbortError'))
        return
      }
      sig?.addEventListener(
        'abort',
        () => reject(new DOMException('The operation was aborted', 'AbortError')),
        { once: true }
      )
    })
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  resetDebugTraceForTests()
})

describe('aiClient request timeouts and fallback', () => {
  it('falls back to secondary Gemini model when primary hangs past timeoutMs and records llm_fallback', async () => {
    const state = createInitialPetState(1_735_000_000_000)
    state.settings.provider = 'gemini'
    state.settings.geminiApiKey = 'AIzaSyTestKey123456'
    state.settings.geminiModel = 'gemini-2.5-flash'
    state.settings.autoFallbackOn429 = true

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('gemini-2.5-flash:')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('The operation was aborted', 'AbortError')),
            { once: true }
          )
        })
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '剛剛卡了一下，還好有接上' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await generatePetReply({
      settings: state.settings,
      pet: state.pet,
      memories: [],
      turns: [{ id: 'u1', role: 'user', bubbles: ['在嗎'], createdAt: 1 }],
      timeoutMs: 25,
    })

    expect(res.fellBackFrom).toBe('gemini-2.5-flash')
    expect(res.modelUsed).not.toBe('gemini-2.5-flash')
    expect(res.bubbles).toEqual(['剛剛卡了一下，還好有接上'])

    const fallbackEv = loadDebugTrace().events.find((e) => e.kind === 'llm_fallback')
    expect(fallbackEv).toMatchObject({
      kind: 'llm_fallback',
      scope: 'chat',
      fromModel: 'gemini-2.5-flash',
      error: 'timeout_25ms',
    })
  })

  it('rejects with RequestTimeoutError on single Gemini model without fallback', async () => {
    const state = createInitialPetState(1_735_000_000_000)
    state.settings.provider = 'gemini'
    state.settings.geminiApiKey = 'AIzaSyTestKey123456'
    state.settings.geminiModel = 'gemini-2.5-flash'
    state.settings.autoFallbackOn429 = false

    vi.stubGlobal('fetch', createAbortSensitiveHangFetch())

    try {
      await generatePetReply({
        settings: state.settings,
        pet: state.pet,
        memories: [],
        turns: [{ id: 'u1', role: 'user', bubbles: ['在嗎'], createdAt: 1 }],
        timeoutMs: 25,
      })
      expect.unreachable('should reject with RequestTimeoutError')
    } catch (err) {
      expect(err).toBeInstanceOf(RequestTimeoutError)
      expect((err as Error).message).toContain('逾時')
    }
  })

  it('rejects with RequestTimeoutError for hanging openai_compat request', async () => {
    const state = createInitialPetState(1_735_000_000_000)
    state.settings.provider = 'openai_compat'
    state.settings.compatApiKey = 'sk-compat-test'
    state.settings.compatModel = 'deepseek-chat'

    vi.stubGlobal('fetch', createAbortSensitiveHangFetch())

    await expect(
      generatePetReply({
        settings: state.settings,
        pet: state.pet,
        memories: [],
        turns: [{ id: 'u1', role: 'user', bubbles: ['在嗎'], createdAt: 1 }],
        timeoutMs: 25,
      })
    ).rejects.toBeInstanceOf(RequestTimeoutError)
  })

  it('does not retry fallback chain when aborted by caller externalSignal', async () => {
    const state = createInitialPetState(1_735_000_000_000)
    state.settings.provider = 'gemini'
    state.settings.geminiApiKey = 'AIzaSyTestKey123456'
    state.settings.geminiModel = 'gemini-2.5-flash'
    state.settings.autoFallbackOn429 = true

    const fetchMock = createAbortSensitiveHangFetch()
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    const promise = generatePetReply({
      settings: state.settings,
      pet: state.pet,
      memories: [],
      turns: [{ id: 'u1', role: 'user', bubbles: ['在嗎'], createdAt: 1 }],
      signal: controller.signal,
      timeoutMs: 5000,
    })

    setTimeout(() => controller.abort(), 10)
    await expect(promise).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
