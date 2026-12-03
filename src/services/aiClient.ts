import { GEMINI_BASE_URL, getActiveModelId, hasConfiguredKey } from '../config/models'
import type { ChatTurn, MemoryNote, PetProfile, PetSettings } from '../types/pet'
import { getBondStage } from './bondStages'
import { buildPetSystemPrompt } from './promptBuilder'
import { parsePetReply } from './replyParser'

export interface GeneratePetReplyOptions {
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  turns: ChatTurn[]
  signal?: AbortSignal
}

export interface SimpleTextCallOptions {
  settings: PetSettings
  systemPrompt: string
  userPrompt: string
  temperature?: number
  maxOutputTokens?: number
  signal?: AbortSignal
}

interface TurnMessage {
  role: 'user' | 'assistant'
  text: string
}

/**
 * Formats recent chat turns into clean alternating user/assistant messages.
 * Preserves `|||` across multi-bubble assistant turns so history matches few-shot cadence 100%.
 */
export function buildConversationHistory(turns: ChatTurn[], maxTurns = 16): TurnMessage[] {
  const clean = turns
    .filter((t) => !t.isError && !t.isPending && t.bubbles.some((b) => b.trim().length > 0))
    .slice(-maxTurns)

  const merged: TurnMessage[] = []
  for (const turn of clean) {
    const text = turn.bubbles
      .map((b) => b.trim())
      .filter(Boolean)
      .join(' ||| ')
    if (!text) continue
    const prev = merged[merged.length - 1]
    if (prev && prev.role === turn.role) {
      prev.text = `${prev.text}\n${text}`
    } else {
      merged.push({ role: turn.role, text })
    }
  }

  // Gemini requires contents to start with a user turn
  while (merged.length > 0 && merged[0].role !== 'user') {
    merged.shift()
  }

  return merged
}

/**
 * Builds the Gemini API payload.
 * For Gemma models (which may reject `systemInstruction`), merges the system prompt cleanly
 * into the opening user/model turn pair so Gemma 4 works reliably out of the box.
 */
export function buildGeminiPayload(params: {
  model: string
  systemPrompt: string
  history: TurnMessage[]
  temperature: number
  maxOutputTokens: number
  forceInlineSystem?: boolean
}): Record<string, unknown> {
  const { model, systemPrompt, history, temperature, maxOutputTokens, forceInlineSystem } = params
  const useInlineSystem = forceInlineSystem || model.toLowerCase().includes('gemma')

  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = []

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
    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.text }],
    })
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens,
    },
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
    // ignore json parse failure
  }
  if (status === 401 || status === 403) {
    return 'API Key 無效或權限不足，請在設定裡重新確認。'
  }
  if (status === 429) {
    return '今天這個模型的免費額度暫時滿了，可以在設定切換 Gemini Flash-Lite 或 Gemma 4 繼續聊。'
  }
  return `連線失敗 (HTTP ${status})`
}

async function callGemini(params: {
  apiKey: string
  model: string
  systemPrompt: string
  history: TurnMessage[]
  temperature: number
  maxOutputTokens: number
  signal?: AbortSignal
}): Promise<string> {
  const endpoint = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent?key=${encodeURIComponent(params.apiKey.trim())}`

  const doPost = (forceInlineSystem: boolean) =>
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
          forceInlineSystem,
        })
      ),
      signal: params.signal,
    })

  let res = await doPost(false)

  // Automatic graceful fallback if a model rejects systemInstruction
  if (!res.ok && res.status === 400 && !params.model.toLowerCase().includes('gemma')) {
    res = await doPost(true)
  }

  if (!res.ok) {
    throw new Error(await parseHttpError(res))
  }

  const json = await res.json()
  const parts = json?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ''

  const text = parts
    .filter((p: Record<string, unknown>) => typeof p?.text === 'string' && p.thought !== true)
    .map((p: Record<string, unknown>) => String(p.text))
    .join('')

  return text.trim()
}

async function callOpenAiCompatible(params: {
  baseUrl: string
  apiKey: string
  model: string
  systemPrompt: string
  history: TurnMessage[]
  temperature: number
  maxOutputTokens: number
  signal?: AbortSignal
}): Promise<string> {
  const cleanBase = params.baseUrl.trim().replace(/\/+$/, '') || 'https://api.deepseek.com/v1'
  const endpoint = `${cleanBase}/chat/completions`

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = []
  if (params.systemPrompt.trim()) {
    messages.push({ role: 'system', content: params.systemPrompt })
  }
  for (const m of params.history) {
    messages.push({ role: m.role, content: m.text })
  }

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
    signal: params.signal,
  })

  if (!res.ok) {
    throw new Error(await parseHttpError(res))
  }

  const json = await res.json()
  return String(json?.choices?.[0]?.message?.content ?? '').trim()
}

function generateDemoPetReply(pet: PetProfile, turns: ChatTurn[]): string[] {
  const stage = getBondStage(pet.bond)
  const lastUser = [...turns].reverse().find((t) => t.role === 'user')?.bubbles.join(' ') ?? ''
  const clean = lastUser.trim()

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

  if (/吃|餓|午餐|晚餐|早餐|宵夜/.test(clean)) {
    if (stage.id === 'shy') return ['你還沒吃嗎？', '記得吃點熱的喔']
    if (stage.id === 'warming') return ['想吃什麼？', '感覺喝個熱湯或吃點簡單的就不錯']
    if (stage.id === 'cozy') return ['快去吃啦，不要又拖到很晚', '吃什麼記得跟我說']
    return ['不准餓肚子喔', '去買點好吃的，我也想看你吃什麼']
  }

  if (stage.id === 'shy') {
    return ['嗯……我有在聽喔。', '（體驗模式中，貼上免費 Gemini API Key 就會真的聊起來）']
  }
  if (stage.id === 'warming') {
    return ['喔原來是這樣喔', '然後呢？（設定裡貼上免費 Gemini Key 即可解鎖真實對話）']
  }
  if (stage.id === 'cozy') {
    return ['哈哈真的假的', '貼上免費 Gemini Key 我就能真的陪你聊這個了']
  }
  return ['嗯，我在聽呢', '貼上免費 Gemini Key 之後我們就能一直聊下去了']
}

export async function generatePetReply(options: GeneratePetReplyOptions): Promise<string[]> {
  const { settings, pet, memories, turns, signal } = options

  if (!hasConfiguredKey(settings)) {
    await new Promise((r) => setTimeout(r, 420))
    return generateDemoPetReply(pet, turns)
  }

  const systemPrompt = buildPetSystemPrompt({ pet, memories })
  const history = buildConversationHistory(turns, 16)
  if (history.length === 0) return []

  const model = getActiveModelId(settings)
  const raw =
    settings.provider === 'gemini'
      ? await callGemini({
          apiKey: settings.geminiApiKey,
          model,
          systemPrompt,
          history,
          temperature: settings.temperature,
          maxOutputTokens: 260,
          signal,
        })
      : await callOpenAiCompatible({
          baseUrl: settings.compatBaseUrl,
          apiKey: settings.compatApiKey,
          model,
          systemPrompt,
          history,
          temperature: settings.temperature,
          maxOutputTokens: 260,
          signal,
        })

  const bubbles = parsePetReply(raw)
  return bubbles.length > 0 ? bubbles : ['……嗯？']
}

export async function callLightweightText(options: SimpleTextCallOptions): Promise<string> {
  const { settings, systemPrompt, userPrompt, temperature = 0.2, maxOutputTokens = 240, signal } =
    options
  if (!hasConfiguredKey(settings)) return ''

  const model = getActiveModelId(settings)
  const history: TurnMessage[] = [{ role: 'user', text: userPrompt }]

  if (settings.provider === 'gemini') {
    return callGemini({
      apiKey: settings.geminiApiKey,
      model,
      systemPrompt,
      history,
      temperature,
      maxOutputTokens,
      signal,
    })
  }
  return callOpenAiCompatible({
    baseUrl: settings.compatBaseUrl,
    apiKey: settings.compatApiKey,
    model,
    systemPrompt,
    history,
    temperature,
    maxOutputTokens,
    signal,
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
      maxOutputTokens: 40,
      signal: controller.signal,
    })
    const model = getActiveModelId(settings)
    return `連線成功（${model}）：${reply || '嗯，聽得到。'}`
  } finally {
    window.clearTimeout(timer)
  }
}
