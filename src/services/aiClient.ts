import {
  getActiveModelId,
  getGeminiBackgroundChain,
  getGeminiFallbackChain,
  hasConfiguredKey,
} from '../config/models'
import type { ChatTurn, MemoryNote, PetProfile, PetSettings } from '../types/pet'
import {
  buildConversationHistory,
  generateDemoPetReply,
  type TurnMessage,
} from './aiPayload'
import {
  callGeminiStream,
  callOpenAiCompatibleStream,
  parseStreamingReplyPreview,
} from './aiStreaming'
import {
  callGeminiSingle,
  callOpenAiCompatible,
  DEFAULT_CHAT_TIMEOUT_MS,
  DEFAULT_LIGHTWEIGHT_TIMEOUT_MS,
  HttpStatusError,
  RequestTimeoutError,
} from './aiTransport'
import { getBondStage } from './bondStages'
import { recordDebugEvent } from './debugTrace'
import { isStaleEpisode } from './hippocampus'
import { resolveEffectiveRhythm } from './lifeRhythm'
import { buildPetSystemPromptDetailed, inferUserStyleHint } from './promptBuilder'
import { parsePetReply } from './replyParser'
import { dedupRepeatedVerbalTic } from './replyVarietyGuard'

export {
  buildConversationHistory,
  buildGeminiPayload,
  formatHistoryTimeGap,
  type TurnMessage,
} from './aiPayload'
export { parseStreamingReplyPreview } from './aiStreaming'
export {
  DEFAULT_CHAT_TIMEOUT_MS,
  DEFAULT_LIGHTWEIGHT_TIMEOUT_MS,
  RequestTimeoutError,
} from './aiTransport'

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
  onStreamBubbles?: (bubbles: string[]) => void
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

export async function generatePetReply(
  options: GeneratePetReplyOptions
): Promise<GeneratePetReplyResult> {
  const {
    settings,
    pet,
    memories,
    coreMemories,
    recalledMemories,
    wovenMemoryHints,
    likedVoicePairs,
    userStyleHint,
    weatherHint,
    sleepHint,
    extraContext,
    subconsciousNote,
    searchFact,
    turns,
    signal,
    timeoutMs = DEFAULT_CHAT_TIMEOUT_MS,
    onStreamBubbles,
  } = options

  if (!hasConfiguredKey(settings)) {
    await new Promise((r) => setTimeout(r, 420))
    if (subconsciousNote?.trim()) {
      return { bubbles: ['好喔，幫你處理好了', '有需要再叫我'], modelUsed: 'demo' }
    }
    return { bubbles: generateDemoPetReply(pet, turns), modelUsed: 'demo' }
  }

  const rhythm = resolveEffectiveRhythm(settings, turns)
  const built = buildPetSystemPromptDetailed({
    pet,
    memories,
    coreMemories,
    recalledMemories,
    wovenMemoryHints,
    likedVoicePairs,
    userStyleHint,
    weatherHint,
    sleepHint,
    extraContext,
    subconsciousNote,
    searchFact,
    rhythmHint: rhythm.contextTag,
    suppressWeekendTag: rhythm.suppressWeekendTag,
  })
  const history = buildConversationHistory(turns, 16)
  if (history.length === 0) {
    return {
      bubbles: [],
      modelUsed: getActiveModelId(settings),
      systemPromptUsed: built.prompt,
      promptShed: built.shed,
    }
  }

  const primaryModel = getActiveModelId(settings)
  if (settings.provider === 'gemini') {
    const chain = getGeminiFallbackChain(primaryModel, settings.autoFallbackOn429)
    let lastError: unknown = null
    for (let i = 0; i < chain.length; i++) {
      const candidateModel = chain[i]
      let hasEmittedStream = false
      let lastEmittedKey = ''
      const handleDelta = onStreamBubbles
        ? (acc: string) => {
            const preview = parseStreamingReplyPreview(acc)
            if (preview.length === 0) return
            const key = preview.join('\u0000')
            if (key === lastEmittedKey) return
            lastEmittedKey = key
            hasEmittedStream = true
            onStreamBubbles(preview)
          }
        : undefined
      try {
        const raw = handleDelta
          ? await callGeminiStream({
              apiKey: settings.geminiApiKey,
              model: candidateModel,
              systemPrompt: built.prompt,
              history,
              temperature: settings.temperature,
              maxOutputTokens: 320,
              signal,
              timeoutMs,
              onDelta: handleDelta,
            })
          : await callGeminiSingle({
              apiKey: settings.geminiApiKey,
              model: candidateModel,
              systemPrompt: built.prompt,
              history,
              temperature: settings.temperature,
              maxOutputTokens: 320,
              signal,
              timeoutMs,
            })
        const bubbles = dedupRepeatedVerbalTic(parsePetReply(raw), turns)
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
        const canRetry = isRetryable && !hasEmittedStream && i < chain.length - 1
        recordDebugEvent({
          kind: 'llm_fallback',
          at: Date.now(),
          scope: 'chat',
          fromModel: candidateModel,
          toModel: canRetry ? chain[i + 1] : undefined,
          status: err instanceof HttpStatusError ? err.status : undefined,
          error:
            err instanceof RequestTimeoutError
              ? `timeout_${err.timeoutMs}ms`
              : err instanceof Error
                ? err.message
                : String(err),
        })
        if (!canRetry) throw err
      }
    }
    throw lastError ?? new Error('無法取得回覆')
  }

  let lastEmittedKey = ''
  const handleCompatDelta = onStreamBubbles
    ? (acc: string) => {
        const preview = parseStreamingReplyPreview(acc)
        if (preview.length === 0) return
        const key = preview.join('\u0000')
        if (key === lastEmittedKey) return
        lastEmittedKey = key
        onStreamBubbles(preview)
      }
    : undefined

  const raw = handleCompatDelta
    ? await callOpenAiCompatibleStream({
        baseUrl: settings.compatBaseUrl,
        apiKey: settings.compatApiKey,
        model: primaryModel,
        systemPrompt: built.prompt,
        history,
        temperature: settings.temperature,
        maxOutputTokens: 320,
        signal,
        timeoutMs,
        onDelta: handleCompatDelta,
      })
    : await callOpenAiCompatible({
        baseUrl: settings.compatBaseUrl,
        apiKey: settings.compatApiKey,
        model: primaryModel,
        systemPrompt: built.prompt,
        history,
        temperature: settings.temperature,
        maxOutputTokens: 320,
        signal,
        timeoutMs,
      })
  const bubbles = dedupRepeatedVerbalTic(parsePetReply(raw), turns)
  return {
    bubbles: bubbles.length > 0 ? bubbles : ['……嗯？'],
    modelUsed: primaryModel,
    systemPromptUsed: built.prompt,
    promptShed: built.shed,
  }
}

export async function callLightweightText(
  options: SimpleTextCallOptions & { usePrimaryModel?: boolean }
): Promise<string> {
  const {
    settings,
    systemPrompt,
    userPrompt,
    temperature = 0.2,
    maxOutputTokens = 220,
    isBackground = true,
    responseMimeType,
    usePrimaryModel = false,
    signal,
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
          apiKey: settings.geminiApiKey,
          model: chain[i],
          systemPrompt,
          history,
          temperature,
          maxOutputTokens,
          responseMimeType,
          isBackground,
          signal,
          timeoutMs,
        })
      } catch (err) {
        lastError = err
        const isRetryable =
          err instanceof RequestTimeoutError ||
          (err instanceof HttpStatusError &&
            [429, 503, 500, 502, 504, 404, 400].includes(err.status))
        recordDebugEvent({
          kind: 'llm_fallback',
          at: Date.now(),
          scope: 'lightweight',
          fromModel: chain[i],
          toModel: isRetryable && i < chain.length - 1 ? chain[i + 1] : undefined,
          status: err instanceof HttpStatusError ? err.status : undefined,
          error:
            err instanceof RequestTimeoutError
              ? `timeout_${err.timeoutMs}ms`
              : err instanceof Error
                ? err.message
                : String(err),
        })
        if (!isRetryable || i === chain.length - 1) throw err
      }
    }
    throw lastError ?? new Error('輕量模型呼叫失敗')
  }
  return callOpenAiCompatible({
    baseUrl: settings.compatBaseUrl,
    apiKey: settings.compatApiKey,
    model: primaryModel,
    systemPrompt,
    history,
    temperature,
    maxOutputTokens,
    isBackground,
    signal,
    timeoutMs,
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
      settings,
      systemPrompt: '你是 Aibo，一隻害羞可愛的小寵物。只回短短一句中文打招呼。',
      userPrompt: '哈囉，聽得到嗎？',
      temperature: 0.5,
      maxOutputTokens: 50,
      isBackground: true,
      usePrimaryModel: true,
      signal: controller.signal,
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
  const { settings, pet, memories, topicSeed, fallbackWhisper, likedVoicePairs, recentTurns } =
    params
  if (!hasConfiguredKey(settings)) {
    await new Promise((r) => setTimeout(r, 320))
    const stage = getBondStage(pet.bond)
    return {
      bubbles: [fallbackWhisper.trim() || stage.starterPrompts[0] || '欸，突然想到你'],
      modelUsed: 'demo',
    }
  }

  const nowMs = Date.now()
  const ownerCoreMemories = memories
    .filter((m) => !m.supersededById && m.subject !== 'pet' && !isStaleEpisode(m, nowMs))
    .slice(0, 2)
  const petCoreMemories = memories
    .filter((m) => !m.supersededById && m.subject === 'pet' && !isStaleEpisode(m, nowMs))
    .slice(0, 2)
  const rhythm = resolveEffectiveRhythm(settings, recentTurns, nowMs)
  const built = buildPetSystemPromptDetailed({
    pet,
    memories,
    coreMemories: [...ownerCoreMemories, ...petCoreMemories],
    likedVoicePairs,
    userStyleHint: inferUserStyleHint(recentTurns ?? []),
    proactiveSeed: topicSeed,
    rhythmHint: rhythm.contextTag,
    suppressWeekendTag: rhythm.suppressWeekendTag,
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
    userPrompt: `${contextBlock}（對方剛點進來，順著上面的心事直接用你平常聊天的口氣開個頭，像真的傳 LINE 開話題一樣，平常直接回 1 句簡短自然的話就好，真的想補一句時才用 ||| 斷成兩則短訊）`,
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
