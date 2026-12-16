import type { ChatImage, ChatTurn, PetProfile } from '../types/pet'
import { getBondStage } from './bondStages'

export interface TurnMessage {
  role: 'user' | 'assistant'
  text: string
  images?: ChatImage[]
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

const RECENT_VISION_FOLLOWUP_WINDOW_MS = 5 * 60_000
const VISUAL_DEICTIC_RE =
  /這個|這是|這張|這隻|這台|這顆|這碗|這杯|這瓶|這間|照片|圖片|上面|裡面|長怎樣|那是什麼|看起來/

/**
 * Formats recent chat turns into clean alternating user/assistant messages.
 * Keeps `|||` ONLY on the most recent 1 assistant turn so Aibo remembers multi-bubble syntax
 * without falling into a self-reinforcing "100% 2-bubble every turn" echoing loop.
 * Injects tiny `--- 隔天 ---` / `--- 隔了 X 小時 ---` dividers on user turns across long gaps.
 * Attaches images on the latest user turn—or retains the immediately preceding user photo on
 * recent (< 5 min) / visual-deictic follow-ups—to preserve multi-turn vision context cheaply.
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

  let attachedImageUserIdx = -1
  if (latestUserIdx >= 0) {
    if (clean[latestUserIdx].images?.length) {
      attachedImageUserIdx = latestUserIdx
    } else {
      const latestUserText = clean[latestUserIdx].bubbles.join(' ').trim()
      const scanFloor = Math.max(0, latestUserIdx - 4)
      for (let idx = latestUserIdx - 1; idx >= scanFloor; idx--) {
        const candidate = clean[idx]
        if (candidate.role !== 'user' || !candidate.images?.length) continue
        const elapsedMs = clean[latestUserIdx].createdAt - candidate.createdAt
        if (
          (elapsedMs >= 0 && elapsedMs <= RECENT_VISION_FOLLOWUP_WINDOW_MS) ||
          VISUAL_DEICTIC_RE.test(latestUserText)
        ) {
          attachedImageUserIdx = idx
        }
        break
      }
    }
  }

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
    const hasOwnImages = Boolean(turn.images?.length)
    const attachImages = i === attachedImageUserIdx && hasOwnImages ? turn.images : undefined

    if (!rawText && !attachImages) continue

    const gapLabel =
      turn.role === 'user' && prevCreatedAt > 0
        ? formatHistoryTimeGap(prevCreatedAt, turn.createdAt)
        : ''
    prevCreatedAt = turn.createdAt

    const baseText =
      hasOwnImages && !attachImages
        ? rawText
          ? `${rawText}（當時傳了照片）`
          : '（傳了一張照片給你看）'
        : rawText || '（傳了一張照片給你看）'
    const text = gapLabel ? `${gapLabel}\n${baseText}` : baseText

    const prev = merged[merged.length - 1]
    if (prev && prev.role === turn.role && !attachImages && !prev.images?.length) {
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

export function generateDemoPetReply(pet: PetProfile, turns: ChatTurn[]): string[] {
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
