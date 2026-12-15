import {
  GEMINI_BASE_URL,
  getActiveModelId,
  getGeminiBackgroundChain,
  getGeminiFallbackChain,
  hasConfiguredKey,
} from '../config/models'
import type { ChatImage, ChatTurn, MemoryNote, PetProfile, PetSettings } from '../types/pet'
import { getBondStage } from './bondStages'
import { isStaleEpisode } from './hippocampus'
import { buildPetSystemPromptDetailed, inferUserStyleHint } from './promptBuilder'
import { recordDebugEvent } from './debugTrace'
import { parsePetReply } from './replyParser'
import { recordApiUsage, type TokenUsage } from './usageTracker'

export interface GeneratePetReplyOptions {
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  coreMemories?: MemoryNote[]
  recalledMemories?: MemoryNote[]
  wovenMemoryHints?: string[]
  likedVoicePairs?: Array<{ user: string; aibo: string }>
  userStyleHint?: string
  weatherHint?: string
  sleepHint?: string
  extraContext?: string
  subconsciousNote?: string
  searchFact?: string
  turns: ChatTurn[]
  signal?: AbortSignal
  timeoutMs?: number
}

export interface GeneratePetReplyResult {
  bubbles: string[]
  modelUsed: string
  fellBackFrom?: string
  systemPromptUsed?: string
  promptShed?: string[]
}

export interface SimpleTextCallOptions {
  settings: PetSettings
  systemPrompt: string
  userPrompt: string
  temperature?: number
  maxOutputTokens?: number
  isBackground?: boolean
  responseMimeType?: 'application/json'
  signal?: AbortSignal
  timeoutMs?: number
}

export interface TurnMessage {
  role: 'user' | 'assistant'
  text: string
  images?: ChatImage[]
}

class HttpStatusError extends Error {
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

function createTimedSignal(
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

/**
 * Produces a tiny LINE-style time divider when two consecutive chat turns are separated
 * by several hours or cross calendar days, preventing the model from blending yesterday's
 * half-finished topic into today's new message. Never attached to assistant turns.
 */
export function formatHistoryTimeGap(prevMs: number, currMs: number): string {
  if (!Number.isFinite(prevMs) || !Number.isFinite(currMs) || prevMs <= 0 || currMs <= prevMs) {
    return ''
  }
  const gapHours = (currMs - prevMs) / 3_600_000
  const prevDate = new Date(prevMs)
  const currDate = new Date(currMs)
  const prevMidnight = new Date(
    prevDate.getFullYear(),
    prevDate.getMonth(),
    prevDate.getDate()
  ).getTime()
  const currMidnight = new Date(
    currDate.getFullYear(),
    currDate.getMonth(),
    currDate.getDate()
  ).getTime()
  const dayDiff = Math.round((currMidnight - prevMidnight) / 86_400_000)

  if (dayDiff >= 2) {
    return `--- 隔了 ${dayDiff} 天 ---`
  }
  if (dayDiff === 1 && gapHours >= 2) {
    return '--- 隔天 ---'
  }
  if (gapHours >= 4) {
    return `--- 隔了 ${Math.round(gapHours)} 小時 ---`
  }
  return ''
}

/**
 * Formats recent chat turns into clean alternating user/assistant messages.
 * Keeps `|||` ONLY on the most recent 2 assistant turns so Aibo remembers multi-bubble syntax
 * without falling into a self-reinforcing "100% 2-bubble every turn" echoing loop.
 * Injects tiny `--- 隔天 ---` / `--- 隔了 X 小時 ---` dividers on user turns across long gaps.
 * Only attaches images on the latest user turn to conserve tokens and free-tier quota.
 */
export function buildConversationHistory(turns: ChatTurn[], maxTurns = 16): TurnMessage[] {
  const clean = turns
    .filter(
      (t) =>
        !t.isError &&
        !t.isPending &&
        (t.bubbles.some((b) => b.trim().length > 0) || (t.images && t.images.length > 0))
    )
    .slice(-maxTurns)

  const latestUserIdx = clean.reduce(
    (acc, t, idx) => (t.role === 'user' ? idx : acc),
    -1
  )

  const recentAssistantIndices = new Set<number>()
  for (let i = clean.length - 1; i >= 0 && recentAssistantIndices.size < 1; i--) {
    if (clean[i].role === 'assistant') recentAssistantIndices.add(i)
  }

  const merged: TurnMessage[] = []
  let prevCreatedAt = 0

  for (let i = 0; i < clean.length; i++) {
    const turn = clean[i]
    const joiner = turn.role === 'assistant' && recentAssistantIndices.has(i) ? ' ||| ' : ' '
    const rawText = turn.bubbles
      .map((b) => b.trim())
      .filter(Boolean)
      .join(joiner)
    const attachImages = i === latestUserIdx && turn.images?.length ? turn.images : undefined

    if (!rawText && !attachImages) continue

    const gapLabel =
      turn.role === 'user' && prevCreatedAt > 0
        ? formatHistoryTimeGap(prevCreatedAt, turn.createdAt)
        : ''
    prevCreatedAt = turn.createdAt

    const baseText = rawText || '（傳了一張照片給你看）'
    const text = gapLabel ? `${gapLabel}\n${baseText}` : baseText

    const prev = merged[merged.length - 1]
    if (prev && prev.role === turn.role && !attachImages) {
      prev.text = prev.text ? `${prev.text}\n${text}` : text
    } else {
      merged.push({ role: turn.role, text, images: attachImages })
    }
  }

  while (merged.length > 0 && merged[0].role !== 'user') {
    merged.shift()
  }

  return merged
}

/**
 * Builds the Gemini API payload.
 * - Disables Gemini 2.5 default Thinking (`thinkingBudget: 0`) for casual chat so replies are instant,
 *   natural, and never truncated by thinking tokens eating `maxOutputTokens`.
 * - For Gemma models, merges system prompt cleanly into the opening turn pair.
 * - NEVER attaches `tools` to main chat turns.
 */
export function buildGeminiPayload(params: {
  model: string
  systemPrompt: string
  history: TurnMessage[]
  temperature: number
  maxOutputTokens: number
  responseMimeType?: 'application/json'
  forceInlineSystem?: boolean
  disableThinkingConfig?: boolean
}): Record<string, unknown> {
  const {
    model,
    systemPrompt,
    history,
    temperature,
    maxOutputTokens,
    responseMimeType,
    forceInlineSystem,
    disableThinkingConfig,
  } = params
  const lowerModel = model.toLowerCase()
  const isGemma = lowerModel.includes('gemma')
  const useInlineSystem = Boolean(forceInlineSystem || isGemma)
  const useZeroThinking = !disableThinkingConfig && !isGemma && lowerModel.includes('gemini-2.5')

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = []

  if (useInlineSystem && systemPrompt.trim()) {
    contents.push({
      role: 'user',
      parts: [{ text: `以下設定請放在心裡自然遵循，不要唸出來：\n\n${systemPrompt}` }],
    })
    contents.push({
      role: 'model',
      parts: [{ text: '嗯，知道了。' }],
    })
  }

  for (const msg of history) {
    const parts: Array<Record<string, unknown>> = []
    if (msg.text) parts.push({ text: msg.text })
    if (msg.images?.length && !isGemma) {
      for (const img of msg.images) {
        parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } })
      }
    }
    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    })
  }

  const generationConfig: Record<string, unknown> = {
    temperature,
    maxOutputTokens,
  }
  if (useZeroThinking) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 }
  }
  if (responseMimeType && !isGemma && !disableThinkingConfig) {
    generationConfig.responseMimeType = responseMimeType
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig,
  }

  if (!useInlineSystem && systemPrompt.trim()) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] }
  }

  return body
}

async function parseHttpError(res: Response): Promise<string> {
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

async function callGeminiSingle(params: {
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
    if (timed.didTimeout()) throw new RequestTimeoutError(effectiveMs)
    throw err
  } finally {
    timed.cleanup()
  }

  const um = json?.usageMetadata
  const usage: TokenUsage | null =
    um && typeof um === 'object'
      ? {
          promptTokens: Number(um.promptTokenCount ?? 0),
          outputTokens:
            Number(um.candidatesTokenCount ?? 0) + Number(um.thoughtsTokenCount ?? 0),
          totalTokens:
            Number(um.totalTokenCount ?? 0) ||
            Number(um.promptTokenCount ?? 0) + Number(um.candidatesTokenCount ?? 0),
        }
      : null

  recordApiUsage({ provider: 'gemini', model: params.model, usage, isBackground: params.isBackground })

  const parts = json?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ''
  return parts
    .filter((p) => typeof p?.text === 'string' && p.thought !== true)
    .map((p) => String(p.text))
    .join('')
    .trim()
}

async function callOpenAiCompatible(params: {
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

  const messages: Array<Record<string, unknown>> = []
  if (params.systemPrompt.trim()) {
    messages.push({ role: 'system', content: params.systemPrompt })
  }
  for (const m of params.history) {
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

function generateDemoPetReply(pet: PetProfile, turns: ChatTurn[]): string[] {
  const stage = getBondStage(pet.bond)
  const lastTurn = [...turns].reverse().find((t) => t.role === 'user')
  const clean = (lastTurn?.bubbles.join(' ') ?? '').trim()

  if (lastTurn?.images?.length) {
    if (stage.id === 'shy') return ['欸，這是你拍的嗎？', '看起來蠻不錯的耶']
    if (stage.id === 'warming') return ['哇，這張不錯喔', '你剛剛去哪裡拍的啊']
    if (stage.id === 'cozy') return ['喔不錯嘛，還記得拍給我看', '下一次也要順便分享喔']
    return ['好可愛喔，謝謝你拍給我看', '感覺你今天心情不錯？']
  }

  if (/累|煩|難過|壓力|不想動|加班|想睡/.test(clean)) {
    if (stage.id === 'shy') return ['辛苦了……', '你要先休息一下嗎，我在旁邊不會吵你']
    if (stage.id === 'warming') return ['蛤，聽起來好累喔', '先放著別管了，喘口氣吧']
    if (stage.id === 'cozy') return ['那就別硬撐了，躺著吧', '我陪你一起放空']
    return ['過來靠著吧，今天什麼都別想了', '我在這邊陪你']
  }

  if (/晚安|要睡|去睡/.test(clean)) {
    if (stage.id === 'shy') return ['嗯，晚安。']
    if (stage.id === 'warming') return ['晚安喔', '明天見']
    if (stage.id === 'cozy') return ['嗯，早點睡啦', '明天記得來找我']
    return ['晚安，好夢喔', '醒來記得叫我']
  }

  if (/早安|午安|哈囉|嗨|安安|在嗎|回來了|hi|hello/i.test(clean)) {
    if (stage.id === 'shy') return ['嗯？……哈囉。', '你來啦']
    if (stage.id === 'warming') return ['喔，你來了', '今天過得還好嗎']
    if (stage.id === 'cozy') return ['才沒在等你，就剛好醒著而已', '怎麼現在才出現']
    return ['回來啦', '剛還想說你什麼時候會過來']
  }

  if (/喜歡|愛你|可愛/.test(clean)) {
    if (stage.id === 'shy') return ['欸……突然講這個有點害羞。']
    if (stage.id === 'warming') return ['嗯……謝謝你', '被你這樣講蠻開心的']
    if (stage.id === 'cozy') return ['幹嘛突然嘴巴這麼甜', '……我也蠻喜歡待在你旁邊的啦']
    return ['……笨蛋，幹嘛突然講這個', '我也是啦']
  }

  if (stage.id === 'shy') {
    return ['嗯……我有在聽喔。', '（體驗模式中，貼上免費 Gemini API Key 就會真的聊起來）']
  }
  if (stage.id === 'warming') {
    return ['喔原來是這樣喔', '（設定裡貼上免費 Gemini Key 即可解鎖真實對話）']
  }
  if (stage.id === 'cozy') {
    return ['哈哈真的假的', '貼上免費 Gemini Key 我就能真的陪你聊這個了']
  }
  return ['嗯，我在聽呢', '貼上免費 Gemini Key 之後我們就能一直聊下去了']
}

export async function generatePetReply(options: GeneratePetReplyOptions): Promise<GeneratePetReplyResult> {
  const {
    settings, pet, memories, coreMemories, recalledMemories, wovenMemoryHints, likedVoicePairs,
    userStyleHint, weatherHint, sleepHint, extraContext, subconsciousNote, searchFact, turns,
    signal, timeoutMs = DEFAULT_CHAT_TIMEOUT_MS,
  } = options

  if (!hasConfiguredKey(settings)) {
    await new Promise((r) => setTimeout(r, 420))
    if (subconsciousNote?.trim()) return { bubbles: ['好喔，幫你處理好了', '有需要再叫我'], modelUsed: 'demo' }
    return { bubbles: generateDemoPetReply(pet, turns), modelUsed: 'demo' }
  }

  const built = buildPetSystemPromptDetailed({
    pet, memories, coreMemories, recalledMemories, wovenMemoryHints, likedVoicePairs,
    userStyleHint, weatherHint, sleepHint, extraContext, subconsciousNote, searchFact,
  })
  const history = buildConversationHistory(turns, 16)
  if (history.length === 0) {
    return { bubbles: [], modelUsed: getActiveModelId(settings), systemPromptUsed: built.prompt, promptShed: built.shed }
  }

  const primaryModel = getActiveModelId(settings)
  if (settings.provider === 'gemini') {
    const chain = getGeminiFallbackChain(primaryModel, settings.autoFallbackOn429)
    let lastError: unknown = null
    for (let i = 0; i < chain.length; i++) {
      const candidateModel = chain[i]
      try {
        const raw = await callGeminiSingle({
          apiKey: settings.geminiApiKey, model: candidateModel, systemPrompt: built.prompt,
          history, temperature: settings.temperature, maxOutputTokens: 320, signal, timeoutMs,
        })
        const bubbles = parsePetReply(raw)
        return {
          bubbles: bubbles.length > 0 ? bubbles : ['……嗯？'],
          modelUsed: candidateModel,
          fellBackFrom: i > 0 ? primaryModel : undefined,
          systemPromptUsed: built.prompt,
          promptShed: built.shed,
        }
      } catch (err) {
        lastError = err
        const isRetryable =
          err instanceof RequestTimeoutError ||
          (err instanceof HttpStatusError && [429, 503, 500, 502, 504].includes(err.status))
        recordDebugEvent({
          kind: 'llm_fallback', at: Date.now(), scope: 'chat', fromModel: candidateModel,
          toModel: isRetryable && i < chain.length - 1 ? chain[i + 1] : undefined,
          status: err instanceof HttpStatusError ? err.status : undefined,
          error: err instanceof RequestTimeoutError ? `timeout_${err.timeoutMs}ms` : err instanceof Error ? err.message : String(err),
        })
        if (!isRetryable || i === chain.length - 1) throw err
      }
    }
    throw lastError ?? new Error('無法取得回覆')
  }

  const raw = await callOpenAiCompatible({
    baseUrl: settings.compatBaseUrl, apiKey: settings.compatApiKey, model: primaryModel,
    systemPrompt: built.prompt, history, temperature: settings.temperature, maxOutputTokens: 320, signal, timeoutMs,
  })
  const bubbles = parsePetReply(raw)
  return { bubbles: bubbles.length > 0 ? bubbles : ['……嗯？'], modelUsed: primaryModel, systemPromptUsed: built.prompt, promptShed: built.shed }
}

export async function callLightweightText(
  options: SimpleTextCallOptions & { usePrimaryModel?: boolean }
): Promise<string> {
  const {
    settings, systemPrompt, userPrompt, temperature = 0.2, maxOutputTokens = 220,
    isBackground = true, responseMimeType, usePrimaryModel = false, signal,
    timeoutMs = DEFAULT_LIGHTWEIGHT_TIMEOUT_MS,
  } = options
  if (!hasConfiguredKey(settings)) return ''

  const primaryModel = getActiveModelId(settings)
  const history: TurnMessage[] = [{ role: 'user', text: userPrompt }]

  if (settings.provider === 'gemini') {
    const chain = usePrimaryModel
      ? getGeminiFallbackChain(primaryModel, settings.autoFallbackOn429)
      : getGeminiBackgroundChain(primaryModel, settings.autoFallbackOn429)
    let lastError: unknown = null
    for (let i = 0; i < chain.length; i++) {
      try {
        return await callGeminiSingle({
          apiKey: settings.geminiApiKey, model: chain[i], systemPrompt, history,
          temperature, maxOutputTokens, responseMimeType, isBackground, signal, timeoutMs,
        })
      } catch (err) {
        lastError = err
        const isRetryable =
          err instanceof RequestTimeoutError ||
          (err instanceof HttpStatusError && [429, 503, 500, 502, 504, 404, 400].includes(err.status))
        recordDebugEvent({
          kind: 'llm_fallback', at: Date.now(), scope: 'lightweight', fromModel: chain[i],
          toModel: isRetryable && i < chain.length - 1 ? chain[i + 1] : undefined,
          status: err instanceof HttpStatusError ? err.status : undefined,
          error: err instanceof RequestTimeoutError ? `timeout_${err.timeoutMs}ms` : err instanceof Error ? err.message : String(err),
        })
        if (!isRetryable || i === chain.length - 1) throw err
      }
    }
    throw lastError ?? new Error('輕量模型呼叫失敗')
  }
  return callOpenAiCompatible({
    baseUrl: settings.compatBaseUrl, apiKey: settings.compatApiKey, model: primaryModel,
    systemPrompt, history, temperature, maxOutputTokens, isBackground, signal, timeoutMs,
  })
}

export async function testApiConnection(settings: PetSettings): Promise<string> {
  if (!hasConfiguredKey(settings)) {
    throw new Error('請先填入 API Key 再測試連線。')
  }
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 15000)
  try {
    const reply = await callLightweightText({
      settings, systemPrompt: '你是 Aibo，一隻害羞可愛的小寵物。只回短短一句中文打招呼。',
      userPrompt: '哈囉，聽得到嗎？', temperature: 0.5, maxOutputTokens: 50,
      isBackground: true, usePrimaryModel: true, signal: controller.signal,
    })
    const model = getActiveModelId(settings)
    return `連線成功（${model}）：${reply || '嗯，聽得到。'}`
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * Generates a natural 1–2 bubble proactive topic opener initiated autonomously from the
 * Resonance Field (zero tool schemas, preserves bond-stage voice and LINE rhythm).
 */
export async function generateProactivePetOpener(params: {
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  topicSeed: string
  fallbackWhisper: string
  likedVoicePairs?: Array<{ user: string; aibo: string }>
  recentTurns?: ChatTurn[]
}): Promise<GeneratePetReplyResult> {
  const { settings, pet, memories, topicSeed, fallbackWhisper, likedVoicePairs, recentTurns } = params
  if (!hasConfiguredKey(settings)) {
    await new Promise((r) => setTimeout(r, 320))
    const stage = getBondStage(pet.bond)
    return { bubbles: [fallbackWhisper.trim() || stage.starterPrompts[0] || '欸，突然想到你'], modelUsed: 'demo' }
  }

  const nowMs = Date.now()
  const ownerCoreMemories = memories
    .filter((m) => !m.supersededById && m.subject !== 'pet' && !isStaleEpisode(m, nowMs))
    .slice(0, 2)
  const petCoreMemories = memories
    .filter((m) => !m.supersededById && m.subject === 'pet' && !isStaleEpisode(m, nowMs))
    .slice(0, 2)
  const built = buildPetSystemPromptDetailed({
    pet, memories, coreMemories: [...ownerCoreMemories, ...petCoreMemories],
    likedVoicePairs, userStyleHint: inferUserStyleHint(recentTurns ?? []), proactiveSeed: topicSeed,
  })

  const recentContextLines = (recentTurns ?? [])
    .filter((t) => !t.isError && !t.isPending && t.bubbles.some((b) => b.trim().length > 0))
    .slice(-4)
    .map((t) => {
      const prefix = t.role === 'user' ? '對方' : '你'
      return `${prefix}：${t.bubbles.map((b) => b.trim()).filter(Boolean).join(' ').slice(0, 40)}`
    })

  const contextBlock =
    recentContextLines.length > 0
      ? `最近剛聊到的幾句（保持時間感與脈絡，別自相矛盾）：\n${recentContextLines.join('\n')}\n\n`
      : ''

  const raw = await callLightweightText({
    settings,
    systemPrompt: built.prompt,
    userPrompt: `${contextBlock}（對方剛點進來，順著上面的心事直接用你平常聊天的口氣開個頭，回 1～2 句簡短的話，像真的傳 LINE 開話題一樣，可選用 ||| 斷成兩則短訊）`,
    temperature: Math.min(1, Math.max(0.7, settings.temperature)),
    maxOutputTokens: 140,
    isBackground: false,
    usePrimaryModel: true,
  })

  const bubbles = parsePetReply(raw)
  return {
    bubbles: bubbles.length > 0 ? bubbles : [fallbackWhisper || '欸，在忙嗎？'],
    modelUsed: getActiveModelId(settings),
    systemPromptUsed: built.prompt,
    promptShed: built.shed,
  }
}
