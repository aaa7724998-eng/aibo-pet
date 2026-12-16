import {
  getActiveModelId,
  getGeminiBackgroundChain,
  getGeminiFallbackChain,
  hasConfiguredKey,
} from '../config/models'
import type { ChatImage, PetSettings } from '../types/pet'
import type { TurnMessage } from './aiPayload'
import { callGeminiSingle, callOpenAiCompatible } from './aiTransport'

const VISION_CAPTION_SYSTEM_PROMPT =
  '用極簡台灣繁體中文客觀描述照片主角，最多 18 字，只輸出名詞片語，不要加句號或說明。'

/**
 * Normalizes a raw vision model caption into a concise <= 24-char noun phrase suitable for
 * injection into historical conversation context without inflating token usage.
 */
export function sanitizeImageCaption(raw: string): string {
  if (!raw) return ''
  const stripped = raw
    .replace(/[「」『』""''*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(?:這張(?:照片|圖片)(?:裡)?(?:是|有)?|照片內容|圖片描述|畫面(?:裡)?(?:是|有)?)\s*[:：]?\s*/u,
      ''
    )
    .replace(/[。！？!?，、；;…]+$/u, '')
    .trim()
    .slice(0, 24)
    .replace(/[。！？!?，、；;…]+$/u, '')
    .trim()

  return stripped.length >= 2 ? stripped : ''
}

/**
 * Generates a lightweight background visual summary (`<= 24` chars) right after a photo turn
 * so Aibo remembers what was in the photo on later turns/days without re-sending base64.
 * Never throws or blocks chat.
 */
export async function generateImageCaption(params: {
  settings: PetSettings
  images: ChatImage[]
  userText?: string
  timeoutMs?: number
}): Promise<string> {
  const { settings, images, userText, timeoutMs = 12_000 } = params
  if (!hasConfiguredKey(settings) || images.length === 0) return ''

  const promptText = userText?.trim()
    ? `主人傳這張照片時附帶說：「${userText.trim().slice(0, 40)}」`
    : '請用簡短名詞描述這張照片的重點。'
  const history: TurnMessage[] = [{ role: 'user', text: promptText, images: images.slice(0, 1) }]
  const active = getActiveModelId(settings)

  try {
    if (settings.provider === 'gemini') {
      const rawCandidates = [
        ...getGeminiBackgroundChain(active, settings.autoFallbackOn429),
        ...getGeminiFallbackChain(active, settings.autoFallbackOn429),
      ]
      const candidates = Array.from(new Set(rawCandidates)).filter(
        (m) => !m.toLowerCase().includes('gemma')
      )
      for (const model of candidates) {
        try {
          const raw = await callGeminiSingle({
            apiKey: settings.geminiApiKey,
            model,
            systemPrompt: VISION_CAPTION_SYSTEM_PROMPT,
            history,
            temperature: 0.2,
            maxOutputTokens: 48,
            isBackground: true,
            timeoutMs,
          })
          const clean = sanitizeImageCaption(raw)
          if (clean) return clean
        } catch {
          // try next vision-capable Gemini model
        }
      }
      return ''
    }

    const raw = await callOpenAiCompatible({
      baseUrl: settings.compatBaseUrl,
      apiKey: settings.compatApiKey,
      model: active,
      systemPrompt: VISION_CAPTION_SYSTEM_PROMPT,
      history,
      temperature: 0.2,
      maxOutputTokens: 48,
      isBackground: true,
      timeoutMs,
    })
    return sanitizeImageCaption(raw)
  } catch {
    return ''
  }
}
