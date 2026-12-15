import type { DiaryEntry, MemoryCategory, MemoryNote } from '../types/pet'
import { buildVectorCalibration, computeSemanticSimilarity } from './vectorMemory'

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

const INVALID_OWNER_NAME_RE =
  /^(?:什麼|啥|誰|哪|怎|幾|名字|叫什麼|叫啥|你|妳|他|她|我|不要|不是|不叫|沒|外送)|(?:什麼|啥|嗎|呢|哪位|哪個|誰|多少|怎麼|幾號|幾歲|在哪|來著)/

const NAME_RECALL_QUESTION_RE =
  /(?:記(?:不記)?得|知道|猜猜|猜一下|忘了|忘記|考考[你妳]|問[你妳])\s*(?:我叫|我的名字).{0,8}(?:什麼|啥|誰|哪|嗎|[？?])|(?:我叫|我的名字(?:是|叫)?)\s*(?:什麼|啥|誰|哪位)/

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
  if (INVALID_OWNER_NAME_RE.test(stripped)) return undefined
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
  if (NAME_RECALL_QUESTION_RE.test(clean)) return undefined
  for (const re of NAME_INTRO_PATTERNS) {
    const m = clean.match(re)
    if (m?.[1]) {
      const candidate = sanitizeOwnerName(m[1])
      if (candidate) return candidate
    }
  }
  return undefined
}

export function isDuplicateMemory(
  candidate: string,
  existing: MemoryNote[],
  candidateEmbedding?: number[]
): boolean {
  const norm = candidate.replace(/\s+/g, '').toLowerCase()
  if (norm.length < 3) return true
  const vecCal = candidateEmbedding ? buildVectorCalibration(existing.map((m) => m.embedding)) : null
  return existing.some((m) => {
    const old = m.text.replace(/\s+/g, '').toLowerCase()
    if (old === norm || old.includes(norm) || norm.includes(old)) return true
    if (candidateEmbedding && computeSemanticSimilarity(candidateEmbedding, m.embedding, vecCal) >= 0.82) {
      return true
    }
    return false
  })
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
