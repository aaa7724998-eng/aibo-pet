import { GEMINI_BASE_URL } from '../config/models'
import { buildGeminiPayload, type TurnMessage } from './aiPayload'
import { recordApiFailure, recordApiUsage, type TokenUsage } from './usageTracker'

export class HttpStatusError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const DEFAULT_CHAT_TIMEOUT_MS = 18_000
export const DEFAULT_LIGHTWEIGHT_TIMEOUT_MS = 15_000

export class RequestTimeoutError extends Error {
  readonly timeoutMs: number
  constructor(timeoutMs: number) {
    super('回覆逾時了，剛剛連線好像卡住，再傳一次看看喔。')
    this.name = 'RequestTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

export function createTimedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = globalThis.setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, timeoutMs)
  const onExtAbort = () => ctrl.abort()
  if (externalSignal) {
    if (externalSignal.aborted) ctrl.abort()
    else externalSignal.addEventListener('abort', onExtAbort, { once: true })
  }
  return {
    signal: ctrl.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onExtAbort)
    },
  }
}

export async function parseHttpError(res: Response): Promise<string> {
  const status = res.status
  try {
    const text = await res.text()
    const json = JSON.parse(text)
    const msg =
      json?.error?.message ||
      json?.message ||
      (typeof json?.error === 'string' ? json.error : '')
    if (msg) return `連線失敗 (${status})：${msg}`
  } catch {
    // ignore
  }
  if (status === 401 || status === 403) {
    return 'API Key 無效或權限不足，請在設定裡重新確認。'
  }
  if (status === 429) {
    return '今天這個模型的免費額度暫時滿了，可以在設定切換 Gemini Flash-Lite 或 Gemma 4 繼續聊。'
  }
  return `連線失敗 (HTTP ${status})`
}

export function parseGeminiUsage(um: Record<string, unknown> | undefined): TokenUsage | null {
  if (!um || typeof um !== 'object') return null
  return {
    promptTokens: Number(um.promptTokenCount ?? 0),
    outputTokens:
      Number(um.candidatesTokenCount ?? 0) + Number(um.thoughtsTokenCount ?? 0),
    totalTokens:
      Number(um.totalTokenCount ?? 0) ||
      Number(um.promptTokenCount ?? 0) + Number(um.candidatesTokenCount ?? 0),
  }
}

export function buildOpenAiMessages(
  systemPrompt: string,
  history: TurnMessage[]
): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = []
  if (systemPrompt.trim()) {
    messages.push({ role: 'system', content: systemPrompt })
  }
  for (const m of history) {
    if (m.images?.length) {
      const content: Array<Record<string, unknown>> = []
      if (m.text) content.push({ type: 'text', text: m.text })
      for (const img of m.images) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
        })
      }
      messages.push({ role: m.role, content })
    } else {
      messages.push({ role: m.role, content: m.text })
    }
  }
  return messages
}

export async function callGeminiSingle(params: {
  apiKey: string
  model: string
  systemPrompt: string
  history: TurnMessage[]
  temperature: number
  maxOutputTokens: number
  responseMimeType?: 'application/json'
  isBackground?: boolean
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<string> {
  const endpoint = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent?key=${encodeURIComponent(params.apiKey.trim())}`
  const effectiveMs = params.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS
  const timed = createTimedSignal(effectiveMs, params.signal)

  const doPost = (forceInlineSystem: boolean, disableThinkingConfig: boolean) =>
    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        buildGeminiPayload({
          model: params.model,
          systemPrompt: params.systemPrompt,
          history: params.history,
          temperature: params.temperature,
          maxOutputTokens: params.maxOutputTokens,
          responseMimeType: params.responseMimeType,
          forceInlineSystem,
          disableThinkingConfig,
        })
      ),
      signal: timed.signal,
    })

  let json: {
    candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }>
    usageMetadata?: Record<string, unknown>
  }
  try {
    let res = await doPost(false, false)
    if (!res.ok && res.status === 400) res = await doPost(false, true)
    if (!res.ok && res.status === 400 && !params.model.toLowerCase().includes('gemma')) {
      res = await doPost(true, true)
    }
    if (!res.ok) throw new HttpStatusError(res.status, await parseHttpError(res))
    json = (await res.json()) as typeof json
  } catch (err) {
    if (params.isBackground) {
      recordApiFailure({ provider: 'gemini', model: params.model, isBackground: true })
    }
    if (timed.didTimeout()) throw new RequestTimeoutError(effectiveMs)
    throw err
  } finally {
    timed.cleanup()
  }

  const usage = parseGeminiUsage(json?.usageMetadata)
  recordApiUsage({ provider: 'gemini', model: params.model, usage, isBackground: params.isBackground })

  const parts = json?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ''
  return parts
    .filter((p) => typeof p?.text === 'string' && p.thought !== true)
    .map((p) => String(p.text))
    .join('')
    .trim()
}

export async function callOpenAiCompatible(params: {
  baseUrl: string
  apiKey: string
  model: string
  systemPrompt: string
  history: TurnMessage[]
  temperature: number
  maxOutputTokens: number
  isBackground?: boolean
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<string> {
  const cleanBase = params.baseUrl.trim().replace(/\/+$/, '') || 'https://api.deepseek.com/v1'
  const endpoint = `${cleanBase}/chat/completions`
  const effectiveMs = params.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS
  const timed = createTimedSignal(effectiveMs, params.signal)
  const messages = buildOpenAiMessages(params.systemPrompt, params.history)

  let json: {
    choices?: Array<{ message?: { content?: string } }>
    usage?: Record<string, unknown>
  }
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: params.model,
        messages,
        temperature: params.temperature,
        max_tokens: params.maxOutputTokens,
      }),
      signal: timed.signal,
    })
    if (!res.ok) throw new HttpStatusError(res.status, await parseHttpError(res))
    json = (await res.json()) as typeof json
  } catch (err) {
    if (params.isBackground) {
      recordApiFailure({ provider: 'openai_compat', model: params.model, isBackground: true })
    }
    if (timed.didTimeout()) throw new RequestTimeoutError(effectiveMs)
    throw err
  } finally {
    timed.cleanup()
  }

  const u = json?.usage
  recordApiUsage({
    provider: 'openai_compat',
    model: params.model,
    isBackground: params.isBackground,
    usage:
      u && typeof u === 'object'
        ? {
            promptTokens: Number(u.prompt_tokens ?? 0),
            outputTokens: Number(u.completion_tokens ?? 0),
            totalTokens: Number(u.total_tokens ?? 0),
          }
        : null,
  })

  return String(json?.choices?.[0]?.message?.content ?? '').trim()
}
