import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialPetState } from './storage'
import { generateImageCaption, sanitizeImageCaption } from './visionCaption'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('sanitizeImageCaption', () => {
  it('strips quotes, leading fillers, trailing punctuation, and enforces 24-char cap', () => {
    expect(sanitizeImageCaption('「這張照片裡是一碗半熟蛋拉麵。」')).toBe('一碗半熟蛋拉麵')
    expect(sanitizeImageCaption('畫面裡有：橘貓趴在電腦鍵盤上面午睡！')).toBe('橘貓趴在電腦鍵盤上面午睡')
    expect(sanitizeImageCaption('照片內容：冰美式咖啡與可頌麵包，看起來很好吃又很香的下午茶')).toHaveLength(24)
    expect(sanitizeImageCaption('啊')).toBe('')
    expect(sanitizeImageCaption('   ')).toBe('')
  })
})

describe('generateImageCaption', () => {
  const sampleImg = {
    id: 'img-1',
    mimeType: 'image/jpeg',
    base64: 'AAAA',
    previewUrl: 'data:image/jpeg;base64,AAAA',
  }

  it('skips Gemma models for Gemini vision and sends inlineData on non-Gemma model', async () => {
    const state = createInitialPetState(1_735_000_000_000)
    state.settings.provider = 'gemini'
    state.settings.geminiApiKey = 'AIzaSyTestKey123456'
    state.settings.geminiModel = 'gemma-4-31b-it'
    state.settings.autoFallbackOn429 = true

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '「桌上放著一杯冰拿鐵。」' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const caption = await generateImageCaption({
      settings: state.settings,
      images: [sampleImg],
      userText: '你看這杯',
    })

    expect(caption).toBe('桌上放著一杯冰拿鐵')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const calledUrl = String(fetchMock.mock.calls[0][0])
    expect(calledUrl).not.toContain('gemma')
    const parsedBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      contents: Array<{ parts: Array<Record<string, unknown>> }>
    }
    expect(parsedBody.contents[0].parts.some((p) => 'inlineData' in p)).toBe(true)
  })

  it('falls back gracefully and returns empty string when API errors occur', async () => {
    const state = createInitialPetState(1_735_000_000_000)
    state.settings.provider = 'gemini'
    state.settings.geminiApiKey = 'AIzaSyTestKey123456'
    state.settings.geminiModel = 'gemini-2.5-flash'
    state.settings.autoFallbackOn429 = false

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))

    const caption = await generateImageCaption({
      settings: state.settings,
      images: [sampleImg],
    })
    expect(caption).toBe('')
  })
})
