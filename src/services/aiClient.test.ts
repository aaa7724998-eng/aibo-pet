import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildConversationHistory,
  buildGeminiPayload,
  generatePetReply,
  parseStreamingReplyPreview,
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

function createSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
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

describe('aiClient SSE streaming', () => {
  it('trims partial pipe delimiters and unfinished [OS] blocks in parseStreamingReplyPreview', () => {
    expect(parseStreamingReplyPreview('好喔 |')).toEqual(['好喔'])
    expect(parseStreamingReplyPreview('好喔 ||')).toEqual(['好喔'])
    expect(parseStreamingReplyPreview('好喔 |||')).toEqual(['好喔'])
    expect(parseStreamingReplyPreview('好喔 ||| 真')).toEqual(['好喔', '真'])
    expect(parseStreamingReplyPreview('嗯嗯[OS]還沒寫完')).toEqual(['嗯嗯'])
    expect(parseStreamingReplyPreview('[OS]內部思考')).toEqual([])
  })

  it('streams Gemini SSE chunks into live multi-bubble updates while filtering thought parts', async () => {
    const state = createInitialPetState(1_735_000_000_000)
    state.settings.provider = 'gemini'
    state.settings.geminiApiKey = 'AIzaSyTestKey123456'
    state.settings.geminiModel = 'gemini-2.5-flash'

    const fetchMock = vi.fn().mockResolvedValue(
      createSseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"內部思考","thought":true},{"text":"辛苦啦"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":" ||"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":"| 先休息一下"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":8,"totalTokenCount":18}}\n\n',
      ])
    )
    vi.stubGlobal('fetch', fetchMock)

    const emitted: string[][] = []
    const res = await generatePetReply({
      settings: state.settings,
      pet: state.pet,
      memories: [],
      turns: [{ id: 'u1', role: 'user', bubbles: ['好累'], createdAt: 1 }],
      onStreamBubbles: (b) => emitted.push(b),
    })

    expect(String(fetchMock.mock.calls[0][0])).toContain(':streamGenerateContent?alt=sse')
    expect(emitted).toEqual([['辛苦啦'], ['辛苦啦', '先休息一下']])
    expect(res.bubbles).toEqual(['辛苦啦', '先休息一下'])
  })

  it('streams OpenAI-compatible SSE chunks and falls back across Gemini 429 before first token', async () => {
    const compatState = createInitialPetState(1_735_000_000_000)
    compatState.settings.provider = 'openai_compat'
    compatState.settings.compatApiKey = 'sk-test'
    compatState.settings.compatModel = 'deepseek-chat'

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        createSseResponse([
          'data: {"choices":[{"delta":{"content":"收到"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":" ||| 馬上去"}}]}\n\n',
          'data: [DONE]\n\n',
        ])
      )
    )

    const compatEmitted: string[][] = []
    const compatRes = await generatePetReply({
      settings: compatState.settings,
      pet: compatState.pet,
      memories: [],
      turns: [{ id: 'u1', role: 'user', bubbles: ['幫忙一下'], createdAt: 1 }],
      onStreamBubbles: (b) => compatEmitted.push(b),
    })
    expect(compatEmitted).toEqual([['收到'], ['收到', '馬上去']])
    expect(compatRes.bubbles).toEqual(['收到', '馬上去'])

    const geminiState = createInitialPetState(1_735_000_000_000)
    geminiState.settings.provider = 'gemini'
    geminiState.settings.geminiApiKey = 'AIzaSyTestKey123456'
    geminiState.settings.geminiModel = 'gemini-2.5-flash'
    geminiState.settings.autoFallbackOn429 = true

    const fallbackFetch = vi.fn((input: RequestInfo | URL) => {
      if (String(input).includes('gemini-2.5-flash:')) {
        return Promise.resolve(new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }))
      }
      return Promise.resolve(
        createSseResponse([
          'data: {"candidates":[{"content":{"parts":[{"text":"換個備用模型接你"}]}}]}\n\n',
        ])
      )
    })
    vi.stubGlobal('fetch', fallbackFetch)

    const geminiEmitted: string[][] = []
    const geminiRes = await generatePetReply({
      settings: geminiState.settings,
      pet: geminiState.pet,
      memories: [],
      turns: [{ id: 'u1', role: 'user', bubbles: ['在嗎'], createdAt: 1 }],
      onStreamBubbles: (b) => geminiEmitted.push(b),
    })
    expect(geminiRes.fellBackFrom).toBe('gemini-2.5-flash')
    expect(geminiEmitted).toEqual([['換個備用模型接你']])
    expect(geminiRes.bubbles).toEqual(['換個備用模型接你'])
  })
})

describe('buildConversationHistory multi-turn vision retention', () => {
  const sampleImg = {
    id: 'img-1',
    mimeType: 'image/jpeg',
    base64: 'AAAA',
    previewUrl: 'data:image/jpeg;base64,AAAA',
  }
  const newerImg = {
    id: 'img-2',
    mimeType: 'image/jpeg',
    base64: 'BBBB',
    previewUrl: 'data:image/jpeg;base64,BBBB',
  }

  it('retains the recent photo on a visual follow-up turn 17s later and emits inlineData in Gemini payload', () => {
    const t0 = 1_735_000_000_000
    const history = buildConversationHistory([
      { id: 'u1', role: 'user', bubbles: ['測試一下你看照片的能力'], images: [sampleImg], createdAt: t0 },
      { id: 'a1', role: 'assistant', bubbles: ['這個又不是甜的，你拍這個給我幹嘛'], createdAt: t0 + 3_000 },
      { id: 'u2', role: 'user', bubbles: ['你知道這是什麼嗎'], createdAt: t0 + 17_000 },
    ])

    expect(history[0].images).toEqual([sampleImg])
    expect(history[2].images).toBeUndefined()

    const body = buildGeminiPayload({
      model: 'gemini-2.5-flash',
      systemPrompt: '你是 Aibo',
      history,
      temperature: 0.85,
      maxOutputTokens: 320,
    })
    const contents = body.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    expect(contents[0].parts.some((p) => 'inlineData' in p)).toBe(true)
  })

  it('drops old photo when >5 min elapsed on non-deictic turn and marks older photo text concisely', () => {
    const t0 = 1_735_000_000_000
    const history = buildConversationHistory([
      { id: 'u1', role: 'user', bubbles: ['測試一下你看照片的能力'], images: [sampleImg], createdAt: t0 },
      { id: 'a1', role: 'assistant', bubbles: ['看到了'], createdAt: t0 + 3_000 },
      { id: 'u2', role: 'user', bubbles: ['晚安'], createdAt: t0 + 10 * 60_000 },
    ])

    expect(history[0].images).toBeUndefined()
    expect(history[0].text).toBe('測試一下你看照片的能力（當時傳了照片）')
  })

  it('attaches images only on the latest photo turn when multiple user turns carry photos', () => {
    const t0 = 1_735_000_000_000
    const history = buildConversationHistory([
      { id: 'u1', role: 'user', bubbles: ['第一張'], images: [sampleImg], createdAt: t0 },
      { id: 'a1', role: 'assistant', bubbles: ['收到'], createdAt: t0 + 3_000 },
      { id: 'u2', role: 'user', bubbles: ['第二張'], images: [newerImg], createdAt: t0 + 20_000 },
    ])

    expect(history[0].images).toBeUndefined()
    expect(history[0].text).toBe('第一張（當時傳了照片）')
    expect(history[2].images).toEqual([newerImg])
  })

  it('injects concise stored imageCaption into older photo turns once base64 drops', () => {
    const t0 = 1_735_000_000_000
    const history = buildConversationHistory([
      {
        id: 'u1',
        role: 'user',
        bubbles: ['午餐吃這樣'],
        images: [sampleImg],
        imageCaption: '一碗半熟蛋拉麵與冰紅茶',
        createdAt: t0,
      },
      { id: 'a1', role: 'assistant', bubbles: ['看起來超香'], createdAt: t0 + 3_000 },
      {
        id: 'u2',
        role: 'user',
        bubbles: [],
        images: [newerImg],
        imageCaption: '橘貓趴在電腦鍵盤上',
        createdAt: t0 + 10 * 60_000,
      },
      { id: 'a2', role: 'assistant', bubbles: ['貓咪來加班了'], createdAt: t0 + 10 * 60_000 + 2_000 },
      { id: 'u3', role: 'user', bubbles: ['晚上想去運動'], createdAt: t0 + 20 * 60_000 },
    ])

    expect(history[0].images).toBeUndefined()
    expect(history[0].text).toBe('午餐吃這樣（當時傳了照片：一碗半熟蛋拉麵與冰紅茶）')
    expect(history[2].images).toBeUndefined()
    expect(history[2].text).toBe('（傳了一張照片：橘貓趴在電腦鍵盤上）')
  })
})

