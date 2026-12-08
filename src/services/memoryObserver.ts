import { hasConfiguredKey } from '../config/models'
import type { DiaryEntry, MemoryCategory, MemoryKind, MemoryNote, PetSettings } from '../types/pet'
import { callLightweightText } from './aiClient'
import { extractEntitiesLocal } from './associativeMemory'
import { cosineSimilarity, embedTextForMemory } from './vectorMemory'

export interface ExtractedMemory {
  text: string
  kind?: MemoryKind
  category?: MemoryCategory
  embedding?: number[]
  embeddingModel?: string
  entities?: string[]
  supersedesText?: string
  causalTargetText?: string
  openLoopDueAt?: number
}

export interface BackgroundObserveResult {
  newMemories: ExtractedMemory[]
  detectedOwnerName?: string
  bondDelta: number
}

export const MEMORY_CATEGORY_META: Record<
  MemoryCategory,
  { label: string; emoji: string }
> = {
  identity: { label: '身份', emoji: '🪪' },
  preference: { label: '喜好', emoji: '💛' },
  habit: { label: '習慣', emoji: '🕰️' },
  goal: { label: '目標', emoji: '🎯' },
  event: { label: '近況', emoji: '📅' },
  dislike: { label: '地雷', emoji: '🚫' },
}

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'identity',
  'preference',
  'habit',
  'goal',
  'event',
  'dislike',
])

export function inferMemoryCategory(text: string): MemoryCategory {
  if (/不喜歡|討厭|過敏|不敢|怕|地雷|不吃|吃不了|喝不了|受不了|不能吃|不敢喝/.test(text)) {
    return 'dislike'
  }
  if (/喜歡|最愛|愛用|愛喝|愛吃|偏好/.test(text)) return 'preference'
  if (/習慣|每天|常常|都會|固定|作息|熬夜/.test(text)) return 'habit'
  if (/目標|想要|計畫|準備|正在學|考|減肥/.test(text)) return 'goal'
  if (/工作|工程師|學生|住在|生日|職業|貓|狗|家人/.test(text)) return 'identity'
  return 'event'
}

export function buildMemoriesMarkdown(
  petName: string,
  memories: MemoryNote[],
  diary: DiaryEntry[]
): string {
  const ownerMems = memories.filter((m) => (m.subject ?? 'owner') !== 'pet')
  const petMems = memories.filter((m) => m.subject === 'pet')
  const lines: string[] = [
    `# ${petName} 的小本本備份`,
    `匯出時間：${new Date().toLocaleString('zh-TW')}`,
    '',
    `## 我的記憶・我說過的話（共 ${ownerMems.length} 條）`,
    '',
  ]
  const core = ownerMems.filter((m) => m.tier === 'core' || m.source === 'manual')
  const archival = ownerMems.filter((m) => !core.includes(m))

  if (core.length > 0) {
    lines.push('### 核心記憶')
    for (const m of core) {
      const cat = MEMORY_CATEGORY_META[m.category ?? inferMemoryCategory(m.text)]
      lines.push(`- [${cat.label}] ${m.text}`)
    }
    lines.push('')
  }
  if (archival.length > 0) {
    lines.push('### 海馬迴封存')
    for (const m of archival) {
      const cat = MEMORY_CATEGORY_META[m.category ?? inferMemoryCategory(m.text)]
      lines.push(`- [${cat.label}] ${m.text}`)
    }
    lines.push('')
  }
  if (petMems.length > 0) {
    lines.push(`## ${petName} 的記憶・她說過的話（共 ${petMems.length} 條）`, '')
    for (const m of petMems) {
      const cat = MEMORY_CATEGORY_META[m.category ?? inferMemoryCategory(m.text)]
      lines.push(`- [${cat.label}] ${m.text}`)
    }
    lines.push('')
  }
  if (diary.length > 0) {
    lines.push(`## 角落小手帳（共 ${diary.length} 篇）`, '')
    for (const d of diary) {
      const dateLabel = d.dateKey ?? new Date(d.createdAt).toLocaleDateString('zh-TW')
      lines.push(`### ${dateLabel} ${d.moodEmoji} ${d.stageTitle}`)
      lines.push(d.content)
      if (d.userReply) lines.push(`> 你的回信紙條：${d.userReply}`)
      lines.push('')
    }
  }
  return lines.join('\n')
}

const TRIVIAL_MSG_RE =
  /^(嗨|哈囉|早安|午安|晚安|安安|在嗎|嗯|喔|好|好的|哈哈|笑死|ok|okay|hi|hello|謝謝)[?？!！。~\s]*$/i

const INVALID_OWNER_NAMES = new Set([
  'null',
  'undefined',
  'none',
  '無',
  '沒有',
  '空白',
  '你',
  '我',
  '他',
  '她',
  '對方',
  '使用者',
  '主人',
  'aibo',
])

const NAME_INTRO_PATTERNS = [
  /(?:我叫做|我叫|叫我|我的名字(?:是|叫)|你可以叫我|可以叫我|喊我)\s*([A-Za-z0-9_\u4e00-\u9fff·.-]{1,16})/,
]

export function sanitizeOwnerName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const stripped = raw
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^["'「」『』\s]+|["'「」『』\s]+$/g, '')
    .replace(/(?:就好|喔|哦|啦|啊|吧|耶|呢)$/g, '')
    .trim()
  if (!stripped || stripped.length > 16) return undefined
  if (INVALID_OWNER_NAMES.has(stripped.toLowerCase())) return undefined
  return stripped
}

/**
 * High-precision deterministic name extractor for explicit self-introductions
 * (e.g. "對了 我叫做Cris", "叫我阿哲就好", "我的名字是 Alex").
 * Acts both as an immediate sync extractor and as a safety net if the background LLM misses it.
 */
export function extractLocalOwnerName(userText: string): string | undefined {
  const clean = userText.trim()
  if (!clean) return undefined
  for (const re of NAME_INTRO_PATTERNS) {
    const m = clean.match(re)
    if (m?.[1]) {
      const candidate = sanitizeOwnerName(m[1])
      if (candidate) return candidate
    }
  }
  return undefined
}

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

export function isDuplicateMemory(
  candidate: string,
  existing: MemoryNote[],
  candidateEmbedding?: number[]
): boolean {
  const norm = candidate.replace(/\s+/g, '').toLowerCase()
  if (norm.length < 3) return true
  return existing.some((m) => {
    const old = m.text.replace(/\s+/g, '').toLowerCase()
    if (old === norm || old.includes(norm) || norm.includes(old)) return true
    if (
      candidateEmbedding &&
      m.embedding &&
      m.embedding.length === candidateEmbedding.length &&
      cosineSimilarity(candidateEmbedding, m.embedding) >= 0.86
    ) {
      return true
    }
    return false
  })
}

function localDemoObserve(
  userText: string,
  existingMemories: MemoryNote[],
  currentOwnerName: string
): BackgroundObserveResult {
  const clean = userText.trim()
  const newMemories: ExtractedMemory[] = []
  const localName = extractLocalOwnerName(clean)
  const detectedOwnerName =
    localName && localName !== currentOwnerName ? localName : undefined

  const likeMatch = clean.match(/我(?:很|超|最)?喜歡([^，。！!？?]{2,16})/)
  if (likeMatch?.[1]) {
    const note = `喜歡${likeMatch[1].trim()}`
    if (!isDuplicateMemory(note, existingMemories)) {
      newMemories.push({ text: note, category: 'preference' })
    }
  }

  const dislikeMatch = clean.match(/我(?:很|超|最)?討厭([^，。！!？?]{2,16})/)
  if (dislikeMatch?.[1]) {
    const note = `不喜歡${dislikeMatch[1].trim()}`
    if (!isDuplicateMemory(note, existingMemories)) {
      newMemories.push({ text: note, category: 'dislike' })
    }
  }

  const bondDelta = clean.length >= 12 ? 3 : 2
  return { newMemories, detectedOwnerName, bondDelta }
}

const QUESTION_PROMPT_RE = /[?？]|叫你|怎麼叫|名字|喜歡|吃什麼|喝什麼|做什麼|哪裡|工作/
const EXPLICIT_INTRO_RE = /(?:我叫做|我叫|叫我|我是|我的名字)/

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
 * Detects an upcoming personal event mentioned in natural text (e.g. "明天要面試", "後天簡報")
 * and returns a gentle follow-up timestamp.
 */
export function detectLocalOpenLoopDueAt(text: string, nowMs = Date.now()): number | undefined {
  const clean = text.trim()
  if (!/(?:面試|簡報|考試|報告|看醫生|手術|比賽|出發|出國|旅行|約會|上台|開會|提案|體檢)/.test(clean)) {
    return undefined
  }
  if (/明天/.test(clean)) return nowMs + 24 * 3_600_000
  if (/後天/.test(clean)) return nowMs + 48 * 3_600_000
  if (/大後天/.test(clean)) return nowMs + 72 * 3_600_000
  if (/下週|下禮拜|週末/.test(clean)) return nowMs + 72 * 3_600_000
  if (/今晚|今天晚上|等一下|待會/.test(clean)) return nowMs + 6 * 3_600_000
  return undefined
}

/**
 * Quiet background observer that runs AFTER the main reply is displayed.
 * Combines deterministic name extraction + Gemini JSON-mode extraction + 256-dim embeddings
 * (with semantic deduplication, entity linking, and open-loop detection) so names and durable habits are never lost.
 */
export async function observeTurnInBackground(params: {
  settings: PetSettings
  userText: string
  petReply: string
  previousPetPrompt?: string
  recentContext?: string
  existingMemories: MemoryNote[]
  currentOwnerName: string
}): Promise<BackgroundObserveResult> {
  const {
    settings,
    userText,
    petReply,
    previousPetPrompt = '',
    recentContext = '',
    existingMemories,
    currentOwnerName,
  } = params
  const clean = userText.trim()

  const localName = extractLocalOwnerName(clean)
  const localDetectedName =
    localName && localName !== currentOwnerName ? localName : undefined

  if (!shouldObserveTurn(clean, previousPetPrompt)) {
    return { newMemories: [], detectedOwnerName: localDetectedName, bondDelta: 1 }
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

  const contextBlock = recentContext.trim()
    ? `\n【前幾句脈絡（僅供理解代名詞，不要重複記錄已記過的事）】\n${recentContext.trim().slice(0, 260)}\n`
    : previousPetPrompt.trim()
      ? `\nAibo 上一句問：${previousPetPrompt.trim().slice(0, 120)}\n`
      : ''

  const prompt = `你是 Aibo 的長期記憶筆記員。請從下方這輪對話抽出「關於對方的名字/暱稱」以及「值得記住的個人資訊與關聯」。
只輸出一個合法 JSON 物件：
{
  "ownerName": null 或 "對方親口告訴你的名字或暱稱（沒提到就填 null）",
  "memories": [
    {
      "text": "簡短白話一句，20字以內",
      "kind": "profile 或 episode",
      "category": "identity|preference|habit|goal|event|dislike",
      "entities": ["1到3個核心關鍵詞"],
      "supersedesText": null 或 "若這條更新/推翻了某條已知記憶，填入該舊記憶片段",
      "causalTargetText": null 或 "若跟某條已知記憶有因果/情緒關聯，填入該舊記憶片段",
      "openLoopInHours": null 或 數字（若是未來幾天內值得順口關心的事，例如明天面試填 24）
    }
  ],
  "warmth": 1 到 4 的整數（普通閒聊 1-2，真誠分享生活或關心寵物 3-4）
}
分類說明：
- "profile"：長期喜好、居住環境、性格習慣、身分、作息或與 Aibo 的互動關係（例如：喜歡早起、放假喜歡在家耍廢、住在鄉下附近都是田、會親手幫 Aibo 開發和更新功能）
- "episode"：近期狀態、睡眠狀況或短期事件（例如：這兩天連假、半夜失眠睡不著、最近在趕專案、明天要面試）
規則：
- 名字放進 ownerName（不要重複放進 memories）。
- 純打招呼（「早安」「好喔」「哈哈」）時 memories 填 []；但只要對方有透露生活環境、習慣、心情原因、作息、或在做的事，就請確實記下 1 條。
- 不要重複【已知記憶】裡已經有的意思（除非狀態改變需要用 supersedesText 更新）。
- 最多 2 條，每條 20 字以內，只寫客觀白話。

【已知記憶】
${existingBlock}
${contextBlock}
【這輪對話】
對方說：${clean.slice(0, 320)}
Aibo 回：${petReply.slice(0, 180)}`

  try {
    const raw = await callLightweightText({
      settings,
      systemPrompt: '你是精準的 JSON 記憶筆記員，只輸出合法 JSON，不輸出任何多餘文字。',
      userPrompt: prompt,
      temperature: 0.1,
      maxOutputTokens: 380,
      responseMimeType: 'application/json',
      isBackground: true,
    })

    const parsed = extractJsonObject(raw)
    if (!parsed) {
      return { newMemories: [], detectedOwnerName: localDetectedName, bondDelta: 2 }
    }

    const nowMs = Date.now()
    const rawMems = Array.isArray(parsed.memories) ? parsed.memories : []
    const newMemories: ExtractedMemory[] = []
    for (const item of rawMems) {
      let rawText = ''
      let kind: MemoryKind = 'profile'
      let cat: MemoryCategory | undefined
      let entities: string[] | undefined
      let supersedesText: string | undefined
      let causalTargetText: string | undefined
      let openLoopDueAt: number | undefined

      if (typeof item === 'string') {
        rawText = item
      } else if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).text === 'string') {
        const obj = item as Record<string, unknown>
        rawText = String(obj.text)
        kind = obj.kind === 'episode' ? 'episode' : 'profile'
        if (typeof obj.category === 'string' && VALID_CATEGORIES.has(obj.category as MemoryCategory)) {
          cat = obj.category as MemoryCategory
        }
        if (Array.isArray(obj.entities)) {
          const cleanEnts = obj.entities
            .filter((e): e is string => typeof e === 'string')
            .map((e) => e.trim().slice(0, 14))
            .filter((e) => e.length >= 2)
            .slice(0, 5)
          if (cleanEnts.length > 0) entities = cleanEnts
        }
        if (typeof obj.supersedesText === 'string' && obj.supersedesText.trim().length >= 2) {
          supersedesText = obj.supersedesText.trim().slice(0, 36)
        }
        if (typeof obj.causalTargetText === 'string' && obj.causalTargetText.trim().length >= 2) {
          causalTargetText = obj.causalTargetText.trim().slice(0, 36)
        }
        if (typeof obj.openLoopInHours === 'number' && Number.isFinite(obj.openLoopInHours)) {
          const hrs = Math.max(2, Math.min(240, obj.openLoopInHours))
          openLoopDueAt = nowMs + hrs * 3_600_000
        }
      } else {
        continue
      }
      const text = rawText.trim().slice(0, 40)
      if (!text || (!supersedesText && isDuplicateMemory(text, existingMemories))) continue
      const emb = await embedTextForMemory(text, settings, 'document')
      if (!supersedesText && isDuplicateMemory(text, existingMemories, emb?.vector)) continue
      const mergedEntities = entities && entities.length > 0 ? entities : extractEntitiesLocal(text, 5)
      newMemories.push({
        text,
        kind,
        category: cat ?? inferMemoryCategory(text),
        embedding: emb?.vector,
        embeddingModel: emb?.model,
        entities: mergedEntities,
        supersedesText,
        causalTargetText,
        openLoopDueAt: openLoopDueAt ?? detectLocalOpenLoopDueAt(`${clean} ${text}`, nowMs),
      })
      if (newMemories.length >= 2) break
    }

    const llmName = sanitizeOwnerName(parsed.ownerName)
    const pickedName = localName || llmName
    const detectedOwnerName =
      pickedName && pickedName !== currentOwnerName ? pickedName : undefined

    const warmth = typeof parsed.warmth === 'number' ? Math.round(parsed.warmth) : 2
    const bondDelta = Math.max(1, Math.min(4, warmth))

    return { newMemories, detectedOwnerName, bondDelta }
  } catch {
    return { newMemories: [], detectedOwnerName: localDetectedName, bondDelta: 2 }
  }
}
