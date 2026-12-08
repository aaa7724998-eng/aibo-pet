import type { ChatTurn, MemoryNote, PetSettings } from '../types/pet'
import { type CrossModalSources, runAssociativeSpread } from './associativeMemory'
import { bigramCosineSimilarity, computeMemoryRetention } from './mathMemoryEngine'
import { canEmbedWithGemini, cosineSimilarity, embedTextForMemory } from './vectorMemory'

export interface HippocampusSelection {
  core: MemoryNote[]
  recalled: MemoryNote[]
  /** 0-2 natural Taiwanese associative whispers woven from 2-hop / cross-modal / open-loop hits */
  wovenHints?: string[]
  /** Optional due Open Loop surfaced on this turn so chat can mark it resolved once asked */
  openLoopHit?: MemoryNote | null
  /** Reused by Semantic Tool Router to avoid a second embedding API call */
  queryVector?: number[] | null
}

export const MEMORY_COOLDOWN_MS = 4 * 3_600_000
export const EPISODE_FRESH_MS = 7 * 86_400_000
const SESSION_GAP_MS = 4 * 3_600_000

const FILLER_BIGRAMS = new Set([
  '什麼',
  '怎麼',
  '這個',
  '那個',
  '一下',
  '可以',
  '現在',
  '真的',
  '沒有',
  '不是',
  '就是',
  '覺得',
  '感覺',
  '今天',
  '昨天',
  '明天',
  '剛剛',
  '已經',
  '東西',
  '事情',
  '地方',
  '時間',
  '我們',
  '你們',
  '他們',
  '自己',
  '對方',
  '時候',
  '時光',
  '這樣',
  '那樣',
  '這邊',
  '那邊',
  '這裡',
  '那裡',
  '好像',
  '應該',
  '可能',
  '其實',
  '然後',
  '因為',
  '所以',
  '但是',
  '可是',
  '不過',
  '而且',
  '還是',
  '如果',
  '的話',
  '一個',
  '一點',
  '一些',
  '一起',
  '一直',
  '知道',
  '不會',
  '不能',
  '不要',
  '喜歡',
  '最愛',
  '很愛',
  '討厭',
  '平常',
  '習慣',
  '常常',
  '經常',
  '最近',
  '每天',
  '偶爾',
  '比較',
  '有點',
  '非常',
  '特別',
  '想要',
  '希望',
  '準備',
  '打算',
  '很多',
  '不錯',
  '很好',
  '還好',
])

function extractTokens(text: string): Set<string> {
  const clean = text.toLowerCase().trim()
  const tokens = new Set<string>()
  if (!clean) return tokens

  for (const m of clean.matchAll(/[a-z0-9]{2,}/g)) {
    tokens.add(m[0])
  }
  for (const seg of clean.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = seg[0]
    if (run.length === 1) {
      tokens.add(run)
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        const bg = run.slice(i, i + 2)
        if (!FILLER_BIGRAMS.has(bg)) tokens.add(bg)
      }
    }
  }
  return tokens
}

export function computeLexicalScore(query: string, memoryText: string): number {
  const q = extractTokens(query)
  const m = extractTokens(memoryText)
  if (q.size === 0 || m.size === 0) return 0
  let overlap = 0
  let substantiveOverlap = 0
  for (const tok of q) {
    if (m.has(tok)) {
      overlap++
      if (tok.length >= 2) substantiveOverlap++
    }
  }
  if (overlap === 0) return 0
  const minSize = Math.min(q.size, m.size)
  const ratioScore =
    (overlap / Math.max(1, minSize)) * 0.72 + ((2 * overlap) / (q.size + m.size)) * 0.28
  // A single shared non-filler 2-char Chinese word or English token (e.g. "早起", "拉麵")
  // is a genuine topical match even in longer natural sentences with many overlapping bigrams.
  const hitFloor = substantiveOverlap >= 2 ? 0.72 : substantiveOverlap === 1 ? 0.56 : 0
  return Math.min(1, Math.max(ratioScore, hitFloor))
}

/**
 * Small zero-cost contextual boost when a memory naturally aligns with the current time of day
 * or day of week (e.g., morning/bedtime routines, weekday work, weekend leisure).
 */
export function computeTimeAffinityBonus(memoryText: string, now: Date): number {
  const hour = now.getHours()
  const day = now.getDay() // 0 = Sun, 6 = Sat
  const isWeekend = day === 0 || day === 6

  if ((hour >= 5 && hour < 10) || hour >= 21 || hour < 2) {
    if (/早起|早上|起床|作息|睡覺|熬夜|晚睡|咖啡|早餐/.test(memoryText)) return 0.1
  }
  if (!isWeekend && hour >= 17 && hour <= 22) {
    if (/上班|加班|下班|工作|晚餐|通勤/.test(memoryText)) return 0.1
  }
  if (isWeekend) {
    if (/放假|假日|連假|耍廢|休假|週末|出門/.test(memoryText)) return 0.1
  }
  return 0
}

/**
 * Checks whether a memory is currently in short-term cooldown because Aibo already mentioned it
 * within the last 4 hours or within her last 6 replies.
 */
export function isMemoryRecentlyMentioned(
  memory: MemoryNote,
  recentTurns: ChatTurn[],
  nowMs: number
): boolean {
  if (typeof memory.lastMentionedAt === 'number' && nowMs - memory.lastMentionedAt < MEMORY_COOLDOWN_MS) {
    return true
  }
  const allAssistantTexts = recentTurns
    .filter((t) => t.role === 'assistant' && !t.isError && !t.isPending && t.bubbles.length > 0)
    .map((t) => t.bubbles.join(' '))

  if (allAssistantTexts.slice(-6).some((txt) => computeLexicalScore(txt, memory.text) >= 0.36)) {
    return true
  }
  if (memory.subject === 'pet') {
    return allAssistantTexts
      .slice(-10)
      .some(
        (txt) =>
          bigramCosineSimilarity(txt, memory.text) >= 0.5 ||
          computeLexicalScore(txt, memory.text) >= 0.32
      )
  }
  return false
}

/**
 * Detects which memories Aibo actually brought up in her latest reply so their cooldown timestamp
 * (`lastMentionedAt`) and `mentionCount` can be updated locally with zero API calls.
 */
export function detectMentionedMemoryIds(replyText: string, memories: MemoryNote[]): string[] {
  const clean = replyText.trim()
  if (clean.length < 2 || memories.length === 0) return []
  return memories
    .filter((m) => computeLexicalScore(clean, m.text) >= 0.36)
    .map((m) => m.id)
}

function isStaleEpisode(memory: MemoryNote, nowMs: number): boolean {
  return memory.kind === 'episode' && nowMs - memory.createdAt > EPISODE_FRESH_MS
}

function isNewChatSession(recentTurns: ChatTurn[], nowMs: number): boolean {
  const lastAssistant = [...recentTurns]
    .reverse()
    .find((t) => t.role === 'assistant' && !t.isError && !t.isPending)
  if (!lastAssistant) return true
  return nowMs - lastAssistant.createdAt >= SESSION_GAP_MS
}

/**
 * Naturalness-safe Hippocampus recall (Supply-Side Gating, zero negative prompt commands):
 * - When `recentTurns` is omitted (stateless / legacy callers), selects up to `coreLimit` core
 *   memories plus up to `recalledLimit` relevant archival memories.
 * - When `recentTurns` is provided (live chat), applies human-like activation & cooldown:
 *   1. Recently mentioned memories (within 4h or last 6 replies) stay quiet unless the user
 *      explicitly brings up a strongly related topic (breakthrough).
 *   2. Stale short-term episodes (> 7 days) stop surfacing passively unless explicitly mentioned.
 *   3. Relevant memories surface via lexical + semantic vector + time-of-day affinity.
 *   4. On session openings (>= 4h gap), gently surfaces 1–2 least-recently-mentioned background
 *      memories (serendipity) without parroting mid-session.
 */
const PURE_PHATIC_RE =
  /^(?:早安|午安|晚安|早|嗨+|哈囉|哈摟|安安|你好|妳好|hi+|hey+|hello|嗯+|恩+|喔+|哦+|啊+|好喔?|好的|好呀|好啊|對啊|對呀|是喔|是哦|真的喔|哈哈+|笑死|了解|收到|謝謝|謝啦|感恩|掰掰|拜拜|ok+|okay|ya+|yup|nope)[～~！!。．.、，,\s呀啊啦喔哦嘛耶咧]*$/i

/**
 * Ultra-conservative check for pure phatic greetings / acknowledgments that carry zero
 * semantic tool intent or archival query signal. Skipping remote embedding ONLY for these
 * trims ~400-900ms latency without ever reducing semantic tool routing accuracy on real intents.
 */
export function isPurePhaticUtterance(text: string): boolean {
  const clean = text.trim()
  if (!clean || clean.length > 10) return false
  return PURE_PHATIC_RE.test(clean)
}

export async function selectMemoriesForTurn(params: {
  memories: MemoryNote[]
  queryText: string
  settings: PetSettings
  recentTurns?: ChatTurn[]
  crossModal?: CrossModalSources
  nowMs?: number
  coreLimit?: number
  recalledLimit?: number
  skipRemoteEmbedding?: boolean
  /** When true, computes the 256-dim queryVector even if memories lack embeddings (for co-vector tool routing) */
  wantQueryVector?: boolean
}): Promise<HippocampusSelection> {
  const {
    memories,
    queryText,
    settings,
    recentTurns,
    crossModal,
    nowMs = Date.now(),
    coreLimit = 6,
    recalledLimit = 3,
    skipRemoteEmbedding = false,
    wantQueryVector = false,
  } = params

  const cleanQuery = queryText.trim()
  const isPhatic = isPurePhaticUtterance(cleanQuery)
  const shouldEmbedForRouter =
    !skipRemoteEmbedding &&
    !isPhatic &&
    wantQueryVector &&
    cleanQuery.length >= 2 &&
    canEmbedWithGemini(settings)

  if (!memories || memories.length === 0) {
    let queryVec: number[] | null = null
    if (shouldEmbedForRouter) {
      const res = await embedTextForMemory(cleanQuery, settings, 'query', 1600)
      if (res) queryVec = res.vector
    }
    const crossOnly = crossModal
      ? runAssociativeSpread({
          memories: [],
          seedScores: new Map(),
          cooledIds: new Set(),
          staleEpisodeIds: new Set(),
          queryText: cleanQuery,
          crossModal,
          nowMs,
        })
      : null
    return {
      core: [],
      recalled: [],
      wovenHints: crossOnly?.wovenHints ?? [],
      openLoopHit: null,
      queryVector: queryVec,
    }
  }

  // Legacy / stateless mode when recentTurns is not provided
  if (!recentTurns) {
    const activeMemories = memories.filter((m) => !m.supersededById)
    const explicitCore = activeMemories.filter((m) => m.tier === 'core' || m.source === 'manual')
    const core: MemoryNote[] = []
    const seen = new Set<string>()

    for (const m of [...explicitCore, ...activeMemories]) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      core.push(m)
      if (core.length >= coreLimit) break
    }

    const archival = activeMemories.filter((m) => !seen.has(m.id))
    if (archival.length === 0 || cleanQuery.length < 2) {
      return { core, recalled: [], wovenHints: [], openLoopHit: null, queryVector: null }
    }

    const hasEmbeddings = archival.some((m) => Array.isArray(m.embedding) && m.embedding.length > 0)
    let queryVec: number[] | null = null
    if (!skipRemoteEmbedding && !isPhatic && (hasEmbeddings || wantQueryVector) && canEmbedWithGemini(settings)) {
      const res = await embedTextForMemory(cleanQuery, settings, 'query', 1600)
      if (res) queryVec = res.vector
    }

    const scored = archival
      .map((m) => {
        const lexical = computeLexicalScore(cleanQuery, m.text)
        let semantic = 0
        if (queryVec && m.embedding && m.embedding.length === queryVec.length) {
          const rawCos = cosineSimilarity(queryVec, m.embedding)
          semantic = Math.max(0, Math.min(1, (rawCos - 0.62) / 0.24))
        }
        const score = Math.max(lexical, semantic)
        return { m, score, lexical, semantic }
      })
      .filter((item) => item.lexical >= 0.34 || item.semantic >= 0.28)
      .sort((a, b) => b.score - a.score || b.m.createdAt - a.m.createdAt)
      .slice(0, recalledLimit)
      .map((item) => item.m)

    return { core, recalled: scored, wovenHints: [], openLoopHit: null, queryVector: queryVec }
  }

  // Live conversational mode: supply-side gating + 2-hop associative spreading + cross-modal recall
  const nowDate = new Date(nowMs)
  const sessionOpening = isNewChatSession(recentTurns, nowMs)

  const hasEmbeddings = memories.some((m) => Array.isArray(m.embedding) && m.embedding.length > 0)
  let queryVec: number[] | null = null
  if (
    !skipRemoteEmbedding &&
    !isPhatic &&
    cleanQuery.length >= 2 &&
    (hasEmbeddings || wantQueryVector) &&
    canEmbedWithGemini(settings)
  ) {
    const res = await embedTextForMemory(cleanQuery, settings, 'query', 1600)
    if (res) queryVec = res.vector
  }

  const seedScores = new Map<string, number>()
  const cooledIds = new Set<string>()
  const staleEpisodeIds = new Set<string>()

  const evaluated = memories.map((m) => {
    const cooled = isMemoryRecentlyMentioned(m, recentTurns, nowMs)
    const staleEpisode = isStaleEpisode(m, nowMs)
    const superseded = Boolean(m.supersededById)
    if (cooled) cooledIds.add(m.id)
    if (staleEpisode) staleEpisodeIds.add(m.id)

    const lexical = cleanQuery.length >= 2 ? computeLexicalScore(cleanQuery, m.text) : 0
    let semantic = 0
    if (queryVec && m.embedding && m.embedding.length === queryVec.length) {
      const rawCos = cosineSimilarity(queryVec, m.embedding)
      // Calibrated for gemini-embedding-001 (unrelated pairs hover ~0.50-0.58)
      semantic = Math.max(0, Math.min(1, (rawCos - 0.62) / 0.24))
    }
    const baseScore = Math.max(lexical, semantic)
    const timeAffinity = computeTimeAffinityBonus(m.text, nowDate)
    const timeBonus = baseScore > 0 ? timeAffinity : 0
    const retention = computeMemoryRetention(m, nowMs)
    const retentionFactor = 0.55 + retention * 0.45
    const score = Math.min(1, (baseScore + timeBonus) * retentionFactor)
    if (!superseded) seedScores.set(m.id, score)
    return { m, cooled, staleEpisode, superseded, lexical, semantic, baseScore, timeAffinity, retention, score }
  })

  // 1. Active topic/context recall
  const recalled = evaluated
    .filter((item) => {
      if (item.superseded) {
        // Superseded historical facts stay quiet unless explicitly asked about in detail
        return item.lexical >= 0.65 || item.semantic >= 0.68
      }
      if (item.cooled) {
        // Cooldown breakthrough only when the user explicitly brings up a strongly related topic
        return item.lexical >= 0.55 || item.semantic >= 0.58
      }
      if (item.staleEpisode) {
        // Older short-term episodes only surface when explicitly referenced
        return item.lexical >= 0.45 || item.semantic >= 0.48
      }
      return item.lexical >= 0.34 || item.semantic >= 0.28 || (item.baseScore >= 0.24 && item.score >= 0.34)
    })
    .sort((a, b) => b.score - a.score || b.m.createdAt - a.m.createdAt)
    .slice(0, recalledLimit)
    .map((item) => item.m)

  const recalledIds = new Set(recalled.map((m) => m.id))

  // 2. 2-Hop Associative Spreading Activation + Cross-modal (Wishlist/Diary/Postcards) + Open Loops
  const associative = runAssociativeSpread({
    memories,
    seedScores,
    cooledIds,
    staleEpisodeIds,
    queryText: cleanQuery,
    crossModal,
    nowMs,
    maxSpreadHits: 2,
  })

  // 3. Gentle background core (never includes cooled, stale, or superseded memories)
  const eligibleBackground = evaluated
    .filter(
      (item) =>
        !recalledIds.has(item.m.id) &&
        !item.cooled &&
        !item.staleEpisode &&
        !item.superseded &&
        !associative.spreadHits.some((sh) => sh.memory.id === item.m.id)
    )
    .sort((a, b) => {
      const aPinned = a.m.source === 'manual' ? 1 : 0
      const bPinned = b.m.source === 'manual' ? 1 : 0
      if (aPinned !== bPinned) return bPinned - aPinned
      const aLast = a.m.lastMentionedAt ?? 0
      const bLast = b.m.lastMentionedAt ?? 0
      if (aLast !== bLast) return aLast - bLast
      if (a.timeAffinity !== b.timeAffinity) return b.timeAffinity - a.timeAffinity
      return (a.m.mentionCount ?? 0) - (b.m.mentionCount ?? 0) || b.m.createdAt - a.m.createdAt
    })
    .map((item) => item.m)

  const hasUncooledManual = eligibleBackground.some((m) => m.source === 'manual')
  let backgroundCap = 0
  if (sessionOpening) {
    if (recalled.length === 0) {
      backgroundCap = Math.min(hasUncooledManual ? 2 : 1, coreLimit)
    } else if (hasUncooledManual) {
      backgroundCap = Math.min(1, coreLimit)
    }
  } else {
    if (hasUncooledManual || (memories.length >= 4 && recalled.length === 0)) {
      backgroundCap = Math.min(1, coreLimit)
    }
  }

  const core = eligibleBackground.slice(0, backgroundCap)

  return {
    core,
    recalled,
    wovenHints: associative.wovenHints,
    openLoopHit: associative.openLoopHit,
    queryVector: queryVec,
  }
}
