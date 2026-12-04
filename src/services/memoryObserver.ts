import { hasConfiguredKey } from '../config/models'
import type { MemoryNote, PetSettings } from '../types/pet'
import { callLightweightText } from './aiClient'
import { embedTextForMemory } from './vectorMemory'

export interface ExtractedMemory {
  text: string
  embedding?: number[]
  embeddingModel?: string
}

export interface BackgroundObserveResult {
  newMemories: ExtractedMemory[]
  detectedOwnerName?: string
  bondDelta: number
}

const TRIVIAL_MSG_RE =
  /^(嗨|哈囉|早安|午安|晚安|安安|在嗎|嗯|喔|好|好的|哈哈|笑死|ok|okay|hi|hello|謝謝)[?？!！。~\s]*$/i

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim()
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1].trim() : cleaned
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    const parsed = JSON.parse(body.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export function isDuplicateMemory(candidate: string, existing: MemoryNote[]): boolean {
  const norm = candidate.replace(/\s+/g, '').toLowerCase()
  if (norm.length < 3) return true
  return existing.some((m) => {
    const old = m.text.replace(/\s+/g, '').toLowerCase()
    return old === norm || old.includes(norm) || norm.includes(old)
  })
}

function localDemoObserve(
  userText: string,
  existingMemories: MemoryNote[],
  currentOwnerName: string
): BackgroundObserveResult {
  const clean = userText.trim()
  const newMemories: ExtractedMemory[] = []
  let detectedOwnerName: string | undefined

  const nameMatch = clean.match(/(?:我叫|叫我|我是)([^\s，。！!？?]{1,6})/)
  if (nameMatch?.[1] && !currentOwnerName) {
    detectedOwnerName = nameMatch[1].trim()
  }

  const likeMatch = clean.match(/我(?:很|超|最)?喜歡([^，。！!？?]{2,16})/)
  if (likeMatch?.[1]) {
    const note = `喜歡${likeMatch[1].trim()}`
    if (!isDuplicateMemory(note, existingMemories)) newMemories.push({ text: note })
  }

  const dislikeMatch = clean.match(/我(?:很|超|最)?討厭([^，。！!？?]{2,16})/)
  if (dislikeMatch?.[1]) {
    const note = `不喜歡${dislikeMatch[1].trim()}`
    if (!isDuplicateMemory(note, existingMemories)) newMemories.push({ text: note })
  }

  const bondDelta = clean.length >= 12 ? 3 : 2
  return { newMemories, detectedOwnerName, bondDelta }
}

const QUESTION_PROMPT_RE = /[?？]|叫你|怎麼叫|名字|喜歡|吃什麼|喝什麼|做什麼|哪裡|工作/
const EXPLICIT_INTRO_RE = /^(?:我叫|叫我|我是)/

export function shouldObserveTurn(userText: string, previousPetPrompt = ''): boolean {
  const clean = userText.trim()
  if (!clean || TRIVIAL_MSG_RE.test(clean)) return false
  if (clean.length >= 5) return true
  if (clean.length >= 2 && (EXPLICIT_INTRO_RE.test(clean) || QUESTION_PROMPT_RE.test(previousPetPrompt))) {
    return true
  }
  return false
}

/**
 * Quiet background observer that runs AFTER the main reply is displayed.
 * Extracts durable personal facts AND computes 256-dim vector embeddings silently
 * so long-term memory recall scales effortlessly without bloating the chat prompt.
 */
export async function observeTurnInBackground(params: {
  settings: PetSettings
  userText: string
  petReply: string
  previousPetPrompt?: string
  existingMemories: MemoryNote[]
  currentOwnerName: string
}): Promise<BackgroundObserveResult> {
  const {
    settings,
    userText,
    petReply,
    previousPetPrompt = '',
    existingMemories,
    currentOwnerName,
  } = params
  const clean = userText.trim()

  if (!shouldObserveTurn(clean, previousPetPrompt)) {
    return { newMemories: [], bondDelta: 1 }
  }

  if (!settings.backgroundMemory || !hasConfiguredKey(settings)) {
    return localDemoObserve(clean, existingMemories, currentOwnerName)
  }

  const existingBlock =
    existingMemories.length > 0
      ? existingMemories
          .slice(0, 20)
          .map((m) => `- ${m.text}`)
          .join('\n')
      : '（空白）'

  const prevPromptLine = previousPetPrompt.trim()
    ? `Aibo 上一句問：${previousPetPrompt.trim().slice(0, 120)}\n`
    : ''

  const prompt = `從下面這輪對話中，抽出「使用者親口提到、值得長期記住的個人習慣、喜好或生活小事」。
只輸出一個合法 JSON：
{
  "ownerName": null 或 "對方親口告訴你的名字/暱稱（若沒提到填 null）",
  "memories": ["簡短白話一句，例如：喜歡喝無糖拿鐵、放假喜歡在家耍廢放空、最近工作常加班"],
  "warmth": 1 到 4 的整數（普通閒聊 1-2，真誠分享心情或關心寵物 3-4）
}
規則：
- 只要有提到喜好、作息、個性小習慣、工作或日常興趣都值得記；純打招呼或無具體個人資訊時 memories 填 []。
- 若 Aibo 上一句在問名字或喜好，請結合上一句脈絡解讀對方的簡短回答。
- 不要重複【已知記憶】裡已有的內容。
- 最多 2 條，每條 20 字以內，只寫客觀事實。

【已知記憶】
${existingBlock}

【這輪對話】
${prevPromptLine}對方說：${clean.slice(0, 320)}
Aibo 回：${petReply.slice(0, 180)}`

  try {
    const raw = await callLightweightText({
      settings,
      systemPrompt: '你是極簡記憶筆記員，只輸出合法 JSON，不輸出任何解釋。',
      userPrompt: prompt,
      temperature: 0.1,
      maxOutputTokens: 180,
      isBackground: true,
    })

    const parsed = extractJsonObject(raw)
    if (!parsed) return { newMemories: [], bondDelta: 2 }

    const rawMems = Array.isArray(parsed.memories) ? parsed.memories : []
    const newMemories: ExtractedMemory[] = []
    for (const item of rawMems) {
      if (typeof item !== 'string') continue
      const text = item.trim().slice(0, 40)
      if (!text || isDuplicateMemory(text, existingMemories)) continue
      const emb = await embedTextForMemory(text, settings, 'document')
      newMemories.push({
        text,
        embedding: emb?.vector,
        embeddingModel: emb?.model,
      })
      if (newMemories.length >= 2) break
    }

    const rawName = typeof parsed.ownerName === 'string' ? parsed.ownerName.trim() : ''
    const detectedOwnerName =
      rawName && rawName.length <= 8 && rawName !== currentOwnerName ? rawName : undefined

    const warmth = typeof parsed.warmth === 'number' ? Math.round(parsed.warmth) : 2
    const bondDelta = Math.max(1, Math.min(4, warmth))

    return { newMemories, detectedOwnerName, bondDelta }
  } catch {
    return { newMemories: [], bondDelta: 2 }
  }
}
