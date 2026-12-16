import { GEMINI_BASE_URL } from '../config/models'
import { buildGeminiPayload, type TurnMessage } from './aiPayload'
import {
  buildOpenAiMessages,
  createTimedSignal,
  DEFAULT_CHAT_TIMEOUT_MS,
  HttpStatusError,
  parseGeminiUsage,
  parseHttpError,
  RequestTimeoutError,
} from './aiTransport'
import { parsePetReply } from './replyParser'
import { recordApiUsage, type TokenUsage } from './usageTracker'

/**
 * Parses an incrementally accumulated SSE reply into clean preview bubbles without flashing
 * incomplete `[OS]` / `[THOUGHT]` blocks or trailing partial `|` / `||` / `|||` delimiters.
 */
export function parseStreamingReplyPreview(rawSoFar: string): string[] {
  if (!rawSoFar || !rawSoFar.trim()) return []
  const safePartial = rawSoFar
    .replace(/\[(OS|THOUGHT)\][\s\S]*?\[\/\1\]/gi, '')
    .replace(/\[(OS|THOUGHT)\][\s\S]*$/gi, '')
    .replace(/\s*\|+\s*$/, '')
    .trim()
  if (!safePartial) return []
  return parsePetReply(safePartial)
}

async function consumeSseDataLines(
  body: ReadableStream<Uint8Array>,
  onDataPayload: (payload: string) => void
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const flushLines = (finalFlush: boolean) => {
    const lines = buffer.split(/\r?\n/)
    buffer = finalFlush ? '' : (lines.pop() ?? '')
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const payload = trimmed.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      onDataPayload(payload)
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        flushLines(true)
        break
      }
      if (value) {
        buffer += decoder.decode(value, { stream: true })
        flushLines(false)
      }
    }
  } finally {
    reader.releaseLock()
  }
}

function isSseResponse(res: Response): res is Response & { body: ReadableStream<Uint8Array> } {
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  return ct.includes('text/event-stream') && Boolean(res.body)
}

export async function readGeminiSseStream(
  res: Response,
  onDelta?: (accumulated: string) => void
): Promise<{ text: string; usage: TokenUsage | null }> {
  let accumulated = ''
  let usage: TokenUsage | null = null

  if (isSseResponse(res)) {
    await consumeSseDataLines(res.body, (payload) => {
      try {
        const frame = JSON.parse(payload) as {
          candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }>
          usageMetadata?: Record<string, unknown>
        }
        const parsedUsage = parseGeminiUsage(frame.usageMetadata)
        if (parsedUsage) usage = parsedUsage
        const parts = frame.candidates?.[0]?.content?.parts
        if (!Array.isArray(parts)) return
        const chunkText = parts
          .filter((p) => typeof p?.text === 'string' && p.thought !== true)
          .map((p) => String(p.text))
          .join('')
        if (chunkText) {
          accumulated += chunkText
          onDelta?.(accumulated)
        }
      } catch {
        // ignore malformed partial SSE JSON frame
      }
    })
    return { text: accumulated.trim(), usage }
  }

  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }>
    usageMetadata?: Record<string, unknown>
  }
  usage = parseGeminiUsage(json?.usageMetadata)
  const parts = json?.candidates?.[0]?.content?.parts
  const text = Array.isArray(parts)
    ? parts
        .filter((p) => typeof p?.text === 'string' && p.thought !== true)
        .map((p) => String(p.text))
        .join('')
        .trim()
    : ''
  if (text) onDelta?.(text)
  return { text, usage }
}

export async function readOpenAiSseStream(
  res: Response,
  onDelta?: (accumulated: string) => void
): Promise<{ text: string; usage: TokenUsage | null }> {
  let accumulated = ''
  let usage: TokenUsage | null = null

  if (isSseResponse(res)) {
    await consumeSseDataLines(res.body, (payload) => {
      try {
        const frame = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>
          usage?: Record<string, unknown>
        }
        const u = frame.usage
        if (u && typeof u === 'object') {
          usage = {
            promptTokens: Number(u.prompt_tokens ?? 0),
            outputTokens: Number(u.completion_tokens ?? 0),
            totalTokens: Number(u.total_tokens ?? 0),
          }
        }
        const delta = frame.choices?.[0]?.delta?.content
        if (typeof delta === 'string' && delta.length > 0) {
          accumulated += delta
          onDelta?.(accumulated)
        }
      } catch {
        // ignore malformed SSE JSON frame
      }
    })
    return { text: accumulated.trim(), usage }
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
    usage?: Record<string, unknown>
  }
  const u = json?.usage
  if (u && typeof u === 'object') {
    usage = {
      promptTokens: Number(u.prompt_tokens ?? 0),
      outputTokens: Number(u.completion_tokens ?? 0),
      totalTokens: Number(u.total_tokens ?? 0),
    }
  }
  const text = String(json?.choices?.[0]?.message?.content ?? '').trim()
  if (text) onDelta?.(text)
  return { text, usage }
}

export async function callGeminiStream(params: {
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
  onDelta?: (accumulated: string) => void
}): Promise<string> {
  const endpoint = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(
    params.model
  )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(params.apiKey.trim())}`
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

  let result: { text: string; usage: TokenUsage | null }
  try {
    let res = await doPost(false, false)
    if (!res.ok && res.status === 400) res = await doPost(false, true)
    if (!res.ok && res.status === 400 && !params.model.toLowerCase().includes('gemma')) {
      res = await doPost(true, true)
    }
    if (!res.ok) throw new HttpStatusError(res.status, await parseHttpError(res))
    result = await readGeminiSseStream(res, params.onDelta)
  } catch (err) {
    if (timed.didTimeout()) throw new RequestTimeoutError(effectiveMs)
    throw err
  } finally {
    timed.cleanup()
  }

  recordApiUsage({
    provider: 'gemini',
    model: params.model,
    usage: result.usage,
    isBackground: params.isBackground,
  })
  return result.text
}

export async function callOpenAiCompatibleStream(params: {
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
  onDelta?: (accumulated: string) => void
}): Promise<string> {
  const cleanBase = params.baseUrl.trim().replace(/\/+$/, '') || 'https://api.deepseek.com/v1'
  const endpoint = `${cleanBase}/chat/completions`
  const effectiveMs = params.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS
  const timed = createTimedSignal(effectiveMs, params.signal)
  const messages = buildOpenAiMessages(params.systemPrompt, params.history)

  let result: { text: string; usage: TokenUsage | null }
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
        stream: true,
      }),
      signal: timed.signal,
    })
    if (!res.ok) throw new HttpStatusError(res.status, await parseHttpError(res))
    result = await readOpenAiSseStream(res, params.onDelta)
  } catch (err) {
    if (timed.didTimeout()) throw new RequestTimeoutError(effectiveMs)
    throw err
  } finally {
    timed.cleanup()
  }

  recordApiUsage({
    provider: 'openai_compat',
    model: params.model,
    isBackground: params.isBackground,
    usage: result.usage,
  })
  return result.text
}
