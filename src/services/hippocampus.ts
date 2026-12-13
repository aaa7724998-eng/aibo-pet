import type { ChatTurn, MemoryNote, PetSettings } from '../types/pet'
import { type CrossModalSources, runAssociativeSpread } from './associativeMemory'
import {
  computeLexicalScore,
  computeTimeAffinityBonus,
  detectMemoryRecallIntent,
  FOOD_MEMORY_RE,
  type MemoryRecallIntent,
} from './hippocampusLexical'
import { bigramCosineSimilarity, computeMemoryRetention } from './mathMemoryEngine'
import { getMemorySubject } from './memoryPerspective'
import { canEmbedWithGemini, cosineSimilarity, embedTextForMemory } from './vectorMemory'

export {
  computeLexicalScore,
  computeTimeAffinityBonus,
  detectMemoryRecallIntent,
  type MemoryRecallIntent,
}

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

function isPinnedCore(memory: MemoryNote): boolean {
  return memory.tier === 'core' || memory.source === 'manual'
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

  if (allAssistantTexts.slice(-6).some((txt) => computeLexicalScore(txt, memory.text) >= 0.4)) {
    return true
  }
  if (memory.subject === 'pet') {
    return allAssistantTexts
      .slice(-10)
      .some(
        (txt) =>
          bigramCosineSimilarity(txt, memory.text) >= 0.5 ||
          computeLexicalScore(txt, memory.text) >= 0.36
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

function isPastAnchoredDate(text: string, createdAt: number, nowMs: number): boolean {
  const m = text.match(/(?<!\d)(\d{1,2})\/(\d{1,2})(?!\d)/)
  if (!m) return false
  const mo = Number(m[1])
  const da = Number(m[2])
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return false
  let year = new Date(createdAt).getFullYear()
  if (new Date(year, mo - 1, da).getTime() < createdAt - 60 * 86_400_000) {
    year += 1
  }
  const eventEndMs = new Date(year, mo - 1, da, 23, 59, 59, 999).getTime()
  return nowMs - eventEndMs >= 2 * 86_400_000
}

function isStaleEpisode(memory: MemoryNote, nowMs: number): boolean {
  if (memory.source === 'manual' || memory.tier === 'core') {
    return memory.kind === 'episode' && nowMs - memory.createdAt > EPISODE_FRESH_MS
  }
  return (
    (memory.kind === 'episode' && nowMs - memory.createdAt > EPISODE_FRESH_MS) ||
    (memory.category === 'event' && nowMs - memory.createdAt > EPISODE_FRESH_MS) ||
    isPastAnchoredDate(memory.text, memory.createdAt, nowMs)
  )
}

function isNewChatSession(recentTurns: ChatTurn[], nowMs: number): boolean {
  const lastAssistant = [...recentTurns]
    .reverse()
    .find((t) => t.role === 'assistant' && !t.isError && !t.isPending)
  if (!lastAssistant) return true
  return nowMs - lastAssistant.createdAt >= SESSION_GAP_MS
}

const PREF_MEMORY_RE = /喜歡|最愛|愛吃|愛喝|討厭|不喜歡|不吃|喝不了|吃不了|不甜|過敏|不敢|怕/
const HABIT_MEMORY_RE =
  /習慣|早起|熬夜|睡覺|睡|作息|放假|假日|在家|宅|追劇|運動|跑步|散步|看書|彈|畫|學/
const IDENTITY_MEMORY_RE = /住在|鄉下|家|工作|上班|加班|工程師|學生|開發|生日|星座|名字|叫/

function scoreRecallCandidate(
  item: { m: MemoryNote; baseScore: number; staleEpisode: boolean },
  intent: MemoryRecallIntent
): number {
  const text = item.m.text
  const hasDate = /\b\d{1,2}\/\d{1,2}\b|今天|明天|後天|昨晚|今晚/.test(text)
  let score = item.baseScore * 0.5
  if (intent.foodFocus && FOOD_MEMORY_RE.test(text)) score += 0.9
  if (intent.preferenceFocus && PREF_MEMORY_RE.test(text)) score += 0.45
  if (intent.habitFocus && HABIT_MEMORY_RE.test(text)) score += 0.45
  if (intent.identityFocus && IDENTITY_MEMORY_RE.test(text)) score += 0.45
  if (isPinnedCore(item.m)) score += 0.25
  if (item.m.kind === 'profile' && !hasDate) {
    score += 0.24
  } else if (
    item.m.kind === 'profile' ||
    PREF_MEMORY_RE.test(text) ||
    HABIT_MEMORY_RE.test(text) ||
    IDENTITY_MEMORY_RE.test(text)
  ) {
    score += 0.18
  }
  if (hasDate && (intent.broad || intent.preferenceFocus || intent.habitFocus)) {
    score -= 0.28
  }
  if (item.staleEpisode) score -= 0.2
  score += Math.min(0.24, Math.max(0, (item.m.reinforcements ?? 1) - 1) * 0.08)
  return score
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
  const recallIntent = detectMemoryRecallIntent(cleanQuery)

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

  if (recallIntent) {
    const activeRanked = evaluated
      .filter((item) => !item.superseded)
      .map((item) => ({
        m: item.m,
        subject: getMemorySubject(item.m),
        recallScore: scoreRecallCandidate(item, recallIntent),
      }))
      .sort(
        (a, b) =>
          b.recallScore - a.recallScore ||
          (b.m.reinforcements ?? 1) - (a.m.reinforcements ?? 1) ||
          b.m.createdAt - a.m.createdAt
      )

    let recallSelection: MemoryNote[]
    if (recallIntent.scope === 'all') {
      const ownerHits = activeRanked.filter((x) => x.subject === 'owner').slice(0, 4).map((x) => x.m)
      const petHits = activeRanked.filter((x) => x.subject === 'pet').slice(0, 2).map((x) => x.m)
      recallSelection = [...ownerHits, ...petHits]
    } else {
      const cap = recallIntent.scope === 'pet' ? Math.max(recalledLimit, 4) : Math.max(recalledLimit, 5)
      recallSelection = activeRanked
        .filter((x) => x.subject === recallIntent.scope)
        .slice(0, cap)
        .map((x) => x.m)
    }

    return {
      core: [],
      recalled: recallSelection,
      wovenHints: [],
      openLoopHit: null,
      queryVector: queryVec,
    }
  }

  // 1. Active topic/context recall
  const recalled = evaluated
    .filter((item) => {
      if (item.superseded) {
        // Superseded historical facts stay quiet unless explicitly asked about in detail
        return item.lexical >= 0.65 || item.semantic >= 0.68
      }
      if (item.cooled) {
        // Cooldown breakthrough only when the user explicitly brings up a strongly related topic
        return item.lexical >= 0.5 || item.semantic >= 0.54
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
      const aPinned = isPinnedCore(a.m) ? 1 : 0
      const bPinned = isPinnedCore(b.m) ? 1 : 0
      if (aPinned !== bPinned) return bPinned - aPinned
      const aLast = a.m.lastMentionedAt ?? 0
      const bLast = b.m.lastMentionedAt ?? 0
      if (aLast !== bLast) return aLast - bLast
      if (a.timeAffinity !== b.timeAffinity) return b.timeAffinity - a.timeAffinity
      return (a.m.mentionCount ?? 0) - (b.m.mentionCount ?? 0) || b.m.createdAt - a.m.createdAt
    })
    .map((item) => item.m)

  const hasUncooledCore = eligibleBackground.some((m) => isPinnedCore(m))
  let backgroundCap = 0
  if (sessionOpening) {
    backgroundCap = Math.min(hasUncooledCore ? 3 : memories.length >= 4 ? 2 : 1, coreLimit)
  } else {
    backgroundCap = Math.min(
      hasUncooledCore
        ? recalled.length === 0
          ? 2
          : 1
        : memories.length >= 4 && recalled.length === 0
          ? 2
          : 0,
      coreLimit
    )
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
