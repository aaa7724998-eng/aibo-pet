import type { ChatTurn, MemoryCategory, MemoryKind, MemoryLink, MemoryNote } from '../types/pet'
import { uid } from '../utils/id'
import { extractEntitiesLocal, getMemoryEntities } from './associativeMemory'
import {
  detectLocalOpenLoopDueAt,
  extractLocalOwnerName,
  inferMemoryCategory,
} from './memoryObserver'
import { getMemorySubject } from './memoryPerspective'
import { cosineSimilarity } from './vectorMemory'

const DAY_MS = 86_400_000
const TEMPORAL_LINK_TAU_MS = 6 * 3_600_000
const MAX_GRAPH_LINKS = 6

const TRIVIAL_UTTERANCE_RE =
  /^(?:早安|早啊|早|午安|晚安|安安|哈+|呵+|嘿+|嗨+|哈囉|好啊|好喔|好的|好|嗯+|對啊|對喔|對|是啊|沒錯|真的嗎|真的|謝謝你?|感謝|抱歉啦?|對不起|睡了|拜拜|掰掰|喔+|欸+|誒+|沒關係|還好|不知道|隨便|收的好好的|太好了|沒事)[！!？?。.…~～\s]*$/

/** Questions or requests aimed at the pet or system status (not self-disclosures about the user) */
const PET_DIRECTED_Q_RE =
  /^(?:那)?(?:你|妳|Aibo|小寵物).{0,26}(?:嗎|呢|什麼|怎麼|哪裡|哪個|誰|幾點|怎樣|願望|指指看|功能)[啊呀呢嗎啦誒欸？?\s]*$|^(?:那)?(?:你|妳|幫我)?(?:查查|查一下|幫我查|上網查|搜尋|找一下)|(?:感覺|覺得)怎麼樣[啊呀呢嗎？?\s]*$|^(?:又|剛)?(?:給你|幫你|讓你)(?:大?更新|許個願望|看|吃|升級)|(?:要不要|可以|幫我)(?:看看|查查|試試|找找).{0,18}$|^我(?:又|剛)?(?:幫你|給你)?更新了(?:你的(?:自我回憶|記憶|搜尋|功能)|.*(?:查得到|能力))|(?:外面|今天|現在)(?:感覺|天氣|做了)?(?:怎麼樣|什麼|好不好)[啊呀呢嗎？?\s]*$|^(?:在哪裡|怎麼去|帶我去|幫我導航|導航去|導航到)|模型出問題|連不上|當機|報錯|503|429/i

/** Ephemeral turn-closing / immediate bedtime / clock-passing logistics (not durable memories) */
const EPHEMERAL_LOGISTICS_RE =
  /^(?:(?:就)?快要?睡覺了|準備睡覺了|還沒[\s，,]*再等等|這個時間該睡了|我先去睡|晚點聊|等一下再說|我還在慢慢感受|打字打錯|很早嗎|現在也不早了|又可以.*了嗎?|今天過一半了(?:[\s，,]*(?:明天要上班了?))?|一天(?:又)?快過完了|時間過好快|明天要上班了?)$/

const DATED_PLAN_RE = /(?:大後天|後天|明天|明早|今晚|這一次|這次)/

const STRONG_DISCLOSURE_RE =
  /喜歡|最愛|愛喝|愛吃|討厭|不喜歡|吃不了|喝不了|不甜|太苦|過敏|不敢|怕|習慣|早起|熬夜|失眠|睡不著|放假|耍廢|懶散|鄉下|住在|工作|上班|加班|工程師|學生|寫程式|開發|更新|意識|貓|狗|家人|朋友|目標|想學|減糖|減肥|運動|跑步|咖啡|茶|拉麵|火鍋|巧克力|甜點|頭痛|胃痛|感冒|面試|簡報|考試|出國|旅行/

const DURABLE_PROFILE_RE =
  /喜歡|最愛|討厭|不喜歡|吃不了|喝不了|不甜|太苦|過敏|怕|習慣|早起|放假|耍廢|懶散|鄉下|住在|工作|工程師|學生|開發|更新|意識|貓|狗|家人|目標|減糖|運動|巧克力|甜點/

export interface MathCandidate {
  text: string
  salience: number
  kind: MemoryKind
  category: MemoryCategory
  entities: string[]
  openLoopDueAt?: number
}

export interface MathIngestResult {
  memories: MemoryNote[]
  addedMemory?: MemoryNote
  reinforcedMemory?: MemoryNote
  detectedOwnerName?: string
  bondDelta: number
}

export interface MathRebuildResult {
  memories: MemoryNote[]
  addedCount: number
  reinforcedCount: number
  detectedOwnerName?: string
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function formatMonthDay(ms: number): string {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/**
 * Anchors relative future date words (明天/明早/後天/大後天) to concrete M/D calendar dates
 * so a memory created on 12/8 never misleads Aibo into thinking it's still "tomorrow" days later.
 */
export function anchorRelativeDateInMemory(text: string, nowMs: number): string {
  if (!/(?:大後天|後天|明天|明早)/.test(text)) return text
  return text
    .replace(/大後天/g, formatMonthDay(nowMs + 3 * DAY_MS))
    .replace(/後天/g, formatMonthDay(nowMs + 2 * DAY_MS))
    .replace(/明早/g, `${formatMonthDay(nowMs + DAY_MS)}早上`)
    .replace(/明天/g, formatMonthDay(nowMs + DAY_MS))
    .slice(0, 34)
}

function extractBigrams(text: string): string[] {
  const clean = text.toLowerCase().replace(/[^\u4e00-\u9fffa-z0-9]/g, '')
  const out: string[] = []
  for (const m of clean.matchAll(/[a-z0-9]{2,}/g)) {
    out.push(m[0])
  }
  for (const seg of clean.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = seg[0]
    if (run.length === 1) {
      out.push(run)
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        out.push(run.slice(i, i + 2))
      }
    }
  }
  return out
}

export function bigramCosineSimilarity(a: string, b: string): number {
  const ba = extractBigrams(a)
  const bb = extractBigrams(b)
  if (ba.length === 0 || bb.length === 0) return 0
  const fa = new Map<string, number>()
  const fb = new Map<string, number>()
  for (const x of ba) fa.set(x, (fa.get(x) ?? 0) + 1)
  for (const x of bb) fb.set(x, (fb.get(x) ?? 0) + 1)
  let dot = 0
  let na = 0
  let nb = 0
  for (const [k, v] of fa.entries()) {
    na += v * v
    const bv = fb.get(k)
    if (bv) dot += v * bv
  }
  for (const v of fb.values()) nb += v * v
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/**
 * Computes Ebbinghaus retention R(t) = exp(-dt / stabilityDays).
 * Reinforced memories grow exponentially in stability (5d -> 21d -> 60d -> 180d).
 */
export function computeStabilityDays(reinforcements: number, kind: MemoryKind): number {
  const r = Math.max(1, reinforcements)
  if (r >= 4) return 180
  if (r === 3) return 90
  if (r === 2) return 45
  return kind === 'profile' ? 21 : 6
}

export function computeMemoryRetention(memory: MemoryNote, nowMs = Date.now()): number {
  if (memory.source === 'manual' || memory.tier === 'core') return 1
  const last = memory.lastSeenAt ?? memory.createdAt
  const elapsedDays = Math.max(0, (nowMs - last) / DAY_MS)
  const stability =
    memory.stabilityDays ??
    computeStabilityDays(memory.reinforcements ?? 1, memory.kind ?? 'profile')
  return Number(Math.exp(-elapsedDays / Math.max(1, stability)).toFixed(3))
}

const CONCEPT_ANCHOR_RE =
  /早起|熬夜|失眠|睡不著|放假|週末|耍廢|懶散|鄉下|樹跟田|更新|開發|意識|額度|咖啡|拿鐵|珍奶|拉麵|火鍋|運動|跑步|減糖|減肥|工作|加班|面試|簡報|考試|旅行|出國|看海|頭痛|胃痛|感冒|貓|狗|畫畫|音樂|遊戲|寫程式/g

function extractConceptAnchors(text: string): string[] {
  const hits = text.match(CONCEPT_ANCHOR_RE) ?? []
  return Array.from(new Set(hits))
}

/**
 * Removes conversational filler particles & typo side-remarks without calling an LLM,
 * preserving the owner's authentic wording.
 */
export function cleanUtteranceForMemory(raw: string): string {
  let s = raw
    .replace(/\s+/g, ' ')
    .replace(
      /^(?:沒有啊|沒啊|沒有啦|對了|其實|然後|那個|欸|誒|嗯+|哈哈+|喔+|是啊|好啦|就是|好怪喔?|好誇張喔?|真假|真的假的|太扯了?|不會吧|我也不知道[誒欸啊]?|不知道[誒欸啊]?)[\s，,、。！!]+/g,
      ''
    )
    .replace(/[\s，,]*打字打錯(?:哈哈)?$/g, '')
    .replace(/[\s，,]*(?:哈哈+|呵呵+|啦|啊|喔|呢|耶|吧|誒|欸)[！!？?。.…~～\s]*$/g, '')
    .replace(/[。.…~～]+$/g, '')
    .trim()

  s = s.replace(/[\s，,]*(?:你覺得呢|你呢|對吧|是不是)$/, '').trim()
  return s.slice(0, 34)
}

function buildCorpusDf(turns: ChatTurn[], memories: MemoryNote[]): { df: Map<string, number>; totalDocs: number } {
  const df = new Map<string, number>()
  let totalDocs = 1
  for (const t of turns) {
    if (t.role !== 'user' || t.isPending) continue
    totalDocs++
    const uniq = new Set(extractBigrams(t.bubbles.join(' ')))
    for (const bg of uniq) df.set(bg, (df.get(bg) ?? 0) + 1)
  }
  for (const m of memories) {
    totalDocs++
    const uniq = new Set(extractBigrams(m.text))
    for (const bg of uniq) df.set(bg, (df.get(bg) ?? 0) + 1)
  }
  return { df, totalDocs }
}

function isTruncatedFragment(text: string): boolean {
  if (/(?:但|可是|不過|因為|所以|如果|然後|而且)[\u4e00-\u9fff]?$/.test(text)) return true
  return false
}

/**
 * Pure-Math Salience Scorer (0 LLM calls, < 1ms):
 * Combines corpus TF-IDF information entropy, self-disclosure signal, Q->A context fusion,
 * and direction gating (filters pet-directed questions, greetings, and ephemeral logistics).
 */
export function evaluateUtteranceSalience(params: {
  userText: string
  previousPetPrompt?: string
  turns: ChatTurn[]
  memories: MemoryNote[]
  nowMs?: number
}): MathCandidate | null {
  const { userText, previousPetPrompt = '', turns, memories, nowMs = Date.now() } = params
  const raw = userText.trim()
  if (!raw || TRIVIAL_UTTERANCE_RE.test(raw)) return null
  if (PET_DIRECTED_Q_RE.test(raw)) return null
  if (EPHEMERAL_LOGISTICS_RE.test(raw)) return null
  // Reject yes/no questions directed at the pet ("我成功實現你的願望了嗎", "這樣好看嗎")
  if (/(?:嗎|呢)[？?\s]*$/.test(raw)) return null

  // Pure owner name intro is handled by deterministic name extractor, not memory list
  if (/^(?:對了[\s，,]*)?(?:我叫做?|叫我|我的名字是)[\s：:]*[^\s，。！!？?]{1,10}[喔啊啦呀]?$/.test(raw)) {
    return null
  }

  let cleaned = cleanUtteranceForMemory(raw)
  if (!cleaned || TRIVIAL_UTTERANCE_RE.test(cleaned)) return null
  if (PET_DIRECTED_Q_RE.test(cleaned) || EPHEMERAL_LOGISTICS_RE.test(cleaned)) return null
  if (isTruncatedFragment(cleaned)) return null

  // Short-utterance guard: allow 3-char strong states like "睡不著", otherwise require >= 5 chars
  const isStrongShort = /^(?:睡不著|好失眠|偏頭痛|胃好痛|感冒了|好焦慮)$/.test(cleaned)
  if (!isStrongShort && cleaned.length < 5) return null

  // Ephemeral single-day holiday remark ("放假的一天 真開心", "明天也放假") without habit/plan detail
  if (/^(?:放假的一天|今天放假|明天也?放假)(?:[\s，,]*真開心)?$/.test(cleaned)) return null

  // If answering a pet question about plans/habits (e.g. "那你打算做什麼？" -> "整天在家耍廢"),
  // gently fuse salient context noun (like "放假") if missing.
  const isAnsweringPetQ = /[？?嗎什麼怎麼]/.test(previousPetPrompt)
  if (isAnsweringPetQ && cleaned.length <= 10 && /做什麼|幹嘛/.test(previousPetPrompt)) {
    const prevUser = [...turns]
      .reverse()
      .find((t) => t.role === 'user' && t.bubbles.join(' ').trim() !== raw)
    const prevTxt = prevUser?.bubbles.join(' ') ?? ''
    if (/放假|週末|假日/.test(prevTxt) && !/放假|週末|假日/.test(cleaned)) {
      cleaned = `放假${cleaned}`
    }
  }

  // Context fusion for food/taste reactions (e.g. "黑巧克力" -> "不甜我都吃不了" => "巧克力不甜我都吃不了")
  if (cleaned.length <= 12 && /不甜|太苦|太辣|吃不了|喝不了|不敢吃|不敢喝/.test(cleaned)) {
    const FOOD_CONTEXT_RE =
      /(黑?巧克力|咖啡|抹茶|奶茶|拉麵|火鍋|香菜|芋頭|榴槤|海鮮|牛奶|起司)/
    let foodMatch = previousPetPrompt.match(FOOD_CONTEXT_RE)?.[1]
    if (!foodMatch) {
      const prevUser = [...turns]
        .reverse()
        .find((t) => t.role === 'user' && t.bubbles.join(' ').trim() !== raw)
      foodMatch = prevUser?.bubbles.join(' ').match(FOOD_CONTEXT_RE)?.[1]
    }
    if (foodMatch) {
      const baseFood = foodMatch.replace(/^黑/, '')
      if (!cleaned.includes(baseFood)) {
        cleaned = `${baseFood}${cleaned}`.slice(0, 34)
      }
    }
  }

  // Reject bare questions directed at pet even after cleaning
  if (/[？?]$/.test(raw) && !STRONG_DISCLOSURE_RE.test(cleaned)) return null
  if (/^(?:你|妳)/.test(cleaned) && !/(?:幫你|讓你|陪你|更新你)/.test(cleaned)) return null

  const { df, totalDocs } = buildCorpusDf(turns, memories)
  const bgs = Array.from(new Set(extractBigrams(cleaned)))
  if (bgs.length === 0) return null

  const idfSum = bgs.reduce((acc, b) => acc + Math.log((totalDocs + 1) / ((df.get(b) ?? 0) + 1)) + 1, 0)
  const avgIdf = idfSum / bgs.length
  const maxPossibleIdf = Math.log(totalDocs + 1) + 1
  const idfNorm = clamp(avgIdf / Math.max(1.8, maxPossibleIdf), 0, 1)

  const hasStrongDisclosure = STRONG_DISCLOSURE_RE.test(cleaned)
  const hasSelfPronoun = /(?:我|這裡|家|自己|每天|平常|最近|放假|明天|後天|這週|下週)/.test(cleaned)
  const anchors = extractConceptAnchors(cleaned)
  const entities = Array.from(new Set([...anchors, ...extractEntitiesLocal(cleaned, 5)])).slice(0, 5)

  const disclosureScore = hasStrongDisclosure ? 1 : hasSelfPronoun ? 0.55 : 0.15
  const entityScore = clamp(entities.length / 3, 0, 1)
  const lenScore = isStrongShort ? 0.85 : clamp((cleaned.length - 3) / 14, 0, 1)
  const answerBoost = isAnsweringPetQ && hasStrongDisclosure ? 0.12 : 0

  const salience = Number(
    clamp(
      idfNorm * 0.34 + disclosureScore * 0.36 + entityScore * 0.16 + lenScore * 0.14 + answerBoost,
      0,
      1
    ).toFixed(3)
  )

  if (salience < 0.56 || (!hasStrongDisclosure && entities.length < 2)) {
    return null
  }

  const isDatedPlan = DATED_PLAN_RE.test(cleaned)
  const anchoredText = anchorRelativeDateInMemory(cleaned, nowMs)

  let category: MemoryCategory = inferMemoryCategory(cleaned)
  if (isDatedPlan && category === 'identity') {
    // e.g. "我明天又要去北港工作了" is a time-bound event, not permanent identity
    category = 'event'
  } else if (category === 'event') {
    if (/鄉下|住在/.test(cleaned)) category = 'identity'
    else if (/早起|耍廢|懶散|熬夜|失眠|睡不著/.test(cleaned)) category = 'habit'
    else if (/更新|開發|意識/.test(cleaned)) category = 'goal'
  }
  const openLoopDueAt = detectLocalOpenLoopDueAt(raw, nowMs)
  const kind: MemoryKind =
    isDatedPlan || openLoopDueAt || /睡不著|失眠|這兩天/.test(cleaned)
      ? 'episode'
      : DURABLE_PROFILE_RE.test(cleaned)
        ? 'profile'
        : 'episode'

  return {
    text: anchoredText,
    salience,
    kind,
    category,
    entities,
    openLoopDueAt,
  }
}

function normalizeVector(vec: number[]): number[] {
  let norm = 0
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i]
  const denom = Math.sqrt(norm)
  if (denom === 0) return vec
  return vec.map((x) => Number((x / denom).toFixed(6)))
}

function updateCentroid(prev: number[] | undefined, next: number[] | null | undefined, prevCount: number): number[] | undefined {
  if (!next || next.length === 0) return prev
  if (!prev || prev.length !== next.length) return next
  const n = Math.max(1, prevCount)
  const merged = prev.map((v, idx) => (v * n + next[idx]) / (n + 1))
  return normalizeVector(merged)
}

function upsertGraphEdge(links: MemoryLink[] | undefined, edge: MemoryLink): MemoryLink[] {
  const list = [...(links ?? [])]
  const idx = list.findIndex((l) => l.targetId === edge.targetId)
  if (idx >= 0) {
    const prev = list[idx]
    list[idx] = {
      targetId: edge.targetId,
      relation:
        prev.relation === 'causal' || prev.relation === 'supersedes'
          ? prev.relation
          : edge.relation,
      weight: Math.max(prev.weight, edge.weight),
      note: edge.note || prev.note,
      updatedAt: edge.updatedAt,
    }
  } else {
    list.push(edge)
  }
  return list
    .sort((a, b) => b.weight - a.weight || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, MAX_GRAPH_LINKS)
}

/**
 * Pure-Math Graph Topology Builder (0 LLM calls):
 * Connects memories via w_ij = 0.50*vecSim + 0.30*entityOverlap + 0.20*exp(-dt/6h).
 */
export function linkMathMemoryGraph(memories: MemoryNote[], nowMs = Date.now()): MemoryNote[] {
  const cloned = memories.map((m) =>
    getMemorySubject(m) === 'pet'
      ? m
      : {
          ...m,
          entities: getMemoryEntities(m),
          links: m.links ? [...m.links] : [],
        }
  )

  for (let i = 0; i < cloned.length; i++) {
    const a = cloned[i]
    if (a.supersededById || getMemorySubject(a) !== 'owner') continue
    const entsA = a.entities ?? []
    const tA = a.lastSeenAt ?? a.createdAt

    for (let j = i + 1; j < cloned.length; j++) {
      const b = cloned[j]
      if (b.supersededById || getMemorySubject(b) !== 'owner') continue
      const entsB = b.entities ?? []
      const tB = b.lastSeenAt ?? b.createdAt

      let vecSim = 0
      if (a.embedding && b.embedding && a.embedding.length === b.embedding.length) {
        const rawCos = cosineSimilarity(a.embedding, b.embedding)
        vecSim = clamp((rawCos - 0.62) / 0.26, 0, 1)
      } else {
        vecSim = bigramCosineSimilarity(a.text, b.text)
      }

      const shared = entsA.filter((ea) =>
        entsB.some(
          (eb) =>
            ea.toLowerCase() === eb.toLowerCase() ||
            (ea.length >= 2 && eb.toLowerCase().includes(ea.toLowerCase())) ||
            (eb.length >= 2 && ea.toLowerCase().includes(eb.toLowerCase()))
        )
      )
      const unionSize = Math.max(1, entsA.length + entsB.length - shared.length)
      const entityOverlap = shared.length > 0 ? clamp(0.45 + (shared.length / unionSize) * 0.55, 0, 1) : 0

      const dt = Math.abs(tA - tB)
      const temporalSim = Math.exp(-dt / TEMPORAL_LINK_TAU_MS)
      const sameCategory = Boolean(a.category && b.category && a.category === b.category)
      const catBoost = sameCategory ? 0.16 : 0
      const sessionBoost = dt <= 45 * 60_000 ? 0.24 : 0

      const weight = Number(
        clamp(
          vecSim * 0.46 + entityOverlap * 0.3 + temporalSim * 0.18 + catBoost + sessionBoost,
          0,
          0.95
        ).toFixed(2)
      )
      // Connect when semantically/entity linked, OR same conversation session, OR same category within 24h
      const hasSemanticBridge = vecSim >= 0.25 || shared.length > 0
      const hasSessionBridge = dt <= 45 * 60_000 || (sameCategory && dt <= 24 * 3_600_000)
      if (weight >= 0.4 && (hasSemanticBridge || hasSessionBridge)) {
        const note = shared[0]
          ? `都跟「${shared[0]}」有關`
          : dt <= 45 * 60_000
            ? '同場對話聊到'
            : sameCategory
              ? '同類生活脈絡'
              : undefined
        a.links = upsertGraphEdge(a.links, {
          targetId: b.id,
          relation: 'related',
          weight,
          note,
          updatedAt: nowMs,
        })
        b.links = upsertGraphEdge(b.links, {
          targetId: a.id,
          relation: 'related',
          weight,
          note,
          updatedAt: nowMs,
        })
      }
    }
  }

  return cloned
}

function computeBondDeltaMath(userText: string, hasCandidate: boolean): number {
  const clean = userText.trim()
  if (TRIVIAL_UTTERANCE_RE.test(clean)) return 1
  if (hasCandidate && clean.length >= 14) return 3
  if (hasCandidate || clean.length >= 8) return 2
  return 1
}

/**
 * Pure-Math Online Memory Formation (0 LLM calls, 100% deterministic):
 * Evaluates salience -> clusters against existing memories (256-dim centroid + bigram) ->
 * reinforces matching cluster via Hebbian stability growth OR admits a new memory -> updates graph links.
 */
export function ingestTurnMathMemory(params: {
  userText: string
  previousPetPrompt?: string
  queryVector?: number[] | null
  embeddingModel?: string
  turns: ChatTurn[]
  existingMemories: MemoryNote[]
  currentOwnerName: string
  nowMs?: number
  skipReinforceForIds?: Set<string>
}): MathIngestResult {
  const {
    userText,
    previousPetPrompt = '',
    queryVector = null,
    embeddingModel,
    turns,
    existingMemories,
    currentOwnerName,
    nowMs = Date.now(),
    skipReinforceForIds,
  } = params

  const localName = extractLocalOwnerName(userText)
  const detectedOwnerName =
    localName && localName !== currentOwnerName ? localName : undefined

  const cand = evaluateUtteranceSalience({
    userText,
    previousPetPrompt,
    turns,
    memories: existingMemories,
    nowMs,
  })

  const bondDelta = computeBondDeltaMath(userText, Boolean(cand))
  if (!cand) {
    return {
      memories: existingMemories,
      detectedOwnerName,
      bondDelta,
    }
  }

  // Find closest existing memory cluster via hybrid vector + bigram + shared-entity similarity
  let bestIdx = -1
  let bestSim = 0
  let bestVecSim = 0

  for (let i = 0; i < existingMemories.length; i++) {
    const m = existingMemories[i]
    if (m.supersededById || getMemorySubject(m) !== 'owner') continue

    const bgSim = bigramCosineSimilarity(cand.text, m.text)
    const mEnts = getMemoryEntities(m)
    const sharedEnts = cand.entities.filter((e) =>
      mEnts.some((me) => me.toLowerCase() === e.toLowerCase() || (e.length >= 2 && me.includes(e)))
    )
    const candAnchors = extractConceptAnchors(cand.text)
    const memAnchors = extractConceptAnchors(m.text)
    const sharedAnchors = candAnchors.filter((a) => memAnchors.includes(a))
    const entBoost =
      sharedAnchors.length >= 1
        ? 0.42 + (sharedAnchors.length > 1 ? 0.12 : 0)
        : sharedEnts.length >= 2
          ? 0.32
          : sharedEnts.length === 1
            ? 0.2
            : 0

    let vecSim = 0
    if (queryVector && m.embedding && m.embedding.length === queryVector.length) {
      const rawCos = cosineSimilarity(queryVector, m.embedding)
      vecSim = clamp((rawCos - 0.6) / 0.28, 0, 1)
    }

    const sim = Math.min(1, Math.max(vecSim, bgSim + entBoost))
    if (sim > bestSim) {
      bestSim = sim
      bestVecSim = vecSim
      bestIdx = i
    }
  }

  // Cluster merge / Hebbian reinforcement threshold
  const shouldReinforce =
    bestIdx >= 0 && (bestSim >= 0.5 || bestVecSim >= 0.62)

  if (shouldReinforce) {
    const target = existingMemories[bestIdx]
    if (
      skipReinforceForIds?.has(target.id) &&
      nowMs <= (target.lastSeenAt ?? target.createdAt)
    ) {
      return {
        memories: existingMemories,
        detectedOwnerName,
        bondDelta,
      }
    }
    const nextReinforcements = (target.reinforcements ?? 1) + 1
    // Automatic Hebbian consolidation: reinforced >= 2 promotes to durable profile
    const nextKind: MemoryKind =
      nextReinforcements >= 2 && target.category !== 'event' ? 'profile' : target.kind ?? cand.kind
    const nextStability = computeStabilityDays(nextReinforcements, nextKind)
    const mergedEntities = Array.from(new Set([...getMemoryEntities(target), ...cand.entities])).slice(0, 5)
    // Pick richer representative text unless original was manual (never overwrite manual notes!)
    const nextText =
      target.source === 'manual'
        ? target.text
        : cand.text.length > target.text.length && cand.salience >= (target.salience ?? 0.5)
          ? cand.text
          : target.text

    const reinforced: MemoryNote = {
      ...target,
      subject: 'owner',
      text: nextText,
      kind: nextKind,
      entities: mergedEntities,
      reinforcements: nextReinforcements,
      stabilityDays: nextStability,
      lastSeenAt: nowMs,
      salience: Math.max(target.salience ?? 0.6, cand.salience),
      embedding: updateCentroid(target.embedding, queryVector, target.reinforcements ?? 1),
      embeddingModel: target.embeddingModel ?? embeddingModel,
      openLoopDueAt: cand.openLoopDueAt ?? target.openLoopDueAt,
    }

    const nextList = existingMemories.map((m, idx) => (idx === bestIdx ? reinforced : m))
    const linked = linkMathMemoryGraph(nextList, nowMs)
    return {
      memories: linked,
      reinforcedMemory: linked[bestIdx],
      detectedOwnerName,
      bondDelta,
    }
  }

  // Novel cluster: admit new memory note deterministically
  const newNote: MemoryNote = {
    id: uid('mem'),
    text: cand.text,
    createdAt: nowMs,
    lastSeenAt: nowMs,
    source: 'auto',
    subject: 'owner',
    tier: 'archival',
    kind: cand.kind,
    category: cand.category,
    entities: cand.entities,
    reinforcements: 1,
    stabilityDays: computeStabilityDays(1, cand.kind),
    salience: cand.salience,
    openLoopDueAt: cand.openLoopDueAt,
    ...(queryVector ? { embedding: queryVector, embeddingModel } : {}),
  }

  const linked = linkMathMemoryGraph([newNote, ...existingMemories], nowMs)
  return {
    memories: linked,
    addedMemory: linked[0],
    detectedOwnerName,
    bondDelta,
  }
}

/**
 * Replays all historical chat turns chronologically through the Pure-Math Memory Engine (0 API calls)
 * to recover missed memories, compute Hebbian reinforcements, and build the associative graph.
 * Idempotent across repeated runs: preserves pet/manual/core/older memories intact and recomputes
 * in-window auto archival owner memories cleanly while retaining embeddings & mention counts.
 */
export function rebuildMemoriesFromTurnsMath(params: {
  turns: ChatTurn[]
  existingMemories: MemoryNote[]
  currentOwnerName: string
}): MathRebuildResult {
  const { turns, existingMemories, currentOwnerName } = params
  const userIndices: number[] = []
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i]
    if (t.role === 'user' && !t.isPending && t.bubbles.join(' ').trim()) {
      userIndices.push(i)
    }
  }
  if (userIndices.length === 0) {
    return { memories: existingMemories, addedCount: 0, reinforcedCount: 0 }
  }

  const earliestTs = Math.min(
    ...userIndices.map((idx) => turns[idx].createdAt || Number.MAX_SAFE_INTEGER)
  )

  const preserved: MemoryNote[] = []
  const prevWindowAutoOwner: MemoryNote[] = []
  for (const m of existingMemories) {
    if (
      getMemorySubject(m) !== 'owner' ||
      m.source === 'manual' ||
      m.tier === 'core' ||
      m.supersededById ||
      m.createdAt < earliestTs - 60_000
    ) {
      preserved.push(m)
    } else {
      prevWindowAutoOwner.push(m)
    }
  }

  const preservedOwnerBefore = new Map(
    preserved
      .filter((m) => getMemorySubject(m) === 'owner')
      .map((m) => [m.id, m.reinforcements ?? 1])
  )
  const skipReinforceForIds = new Set(preservedOwnerBefore.keys())

  let memories = [...preserved]
  let ownerName = currentOwnerName
  let replayAdded = 0
  let replayReinforced = 0

  for (const i of userIndices) {
    const t = turns[i]
    const userText = t.bubbles.join(' ').trim()
    const prevTurn = i > 0 ? turns[i - 1] : null
    const previousPetPrompt =
      prevTurn && prevTurn.role === 'assistant' ? prevTurn.bubbles.join(' ') : ''

    const res = ingestTurnMathMemory({
      userText,
      previousPetPrompt,
      turns,
      existingMemories: memories,
      currentOwnerName: ownerName,
      nowMs: t.createdAt,
      skipReinforceForIds,
    })
    memories = res.memories
    if (res.detectedOwnerName) ownerName = res.detectedOwnerName
    if (res.addedMemory) replayAdded++
    if (res.reinforcedMemory) replayReinforced++
  }

  const usedPrevIds = new Set<string>()
  const restored = memories.map((m) => {
    if (
      getMemorySubject(m) !== 'owner' ||
      skipReinforceForIds.has(m.id) ||
      prevWindowAutoOwner.length === 0
    ) {
      return m
    }
    let bestPrev: MemoryNote | null = null
    let bestScore = 0
    for (const prev of prevWindowAutoOwner) {
      if (usedPrevIds.has(prev.id)) continue
      const score = prev.text === m.text ? 1 : bigramCosineSimilarity(m.text, prev.text)
      if (score >= 0.72 && score > bestScore) {
        bestScore = score
        bestPrev = prev
      }
    }
    if (!bestPrev) return m
    usedPrevIds.add(bestPrev.id)
    return {
      ...m,
      links: [],
      ...(bestPrev.text === m.text ? { id: bestPrev.id } : {}),
      ...(bestPrev.embedding ? { embedding: bestPrev.embedding, embeddingModel: bestPrev.embeddingModel } : {}),
      ...(typeof bestPrev.lastMentionedAt === 'number' ? { lastMentionedAt: bestPrev.lastMentionedAt } : {}),
      ...(typeof bestPrev.mentionCount === 'number' ? { mentionCount: bestPrev.mentionCount } : {}),
      ...(bestPrev.openLoopResolvedAt ? { openLoopResolvedAt: bestPrev.openLoopResolvedAt } : {}),
    }
  }).map((m) =>
    getMemorySubject(m) === 'owner' && !skipReinforceForIds.has(m.id) && prevWindowAutoOwner.length > 0
      ? { ...m, links: [] }
      : m
  )

  const linked = linkMathMemoryGraph(restored, Date.now())

  if (prevWindowAutoOwner.length === 0) {
    return {
      memories: linked,
      addedCount: replayAdded,
      reinforcedCount: replayReinforced,
      detectedOwnerName: ownerName !== currentOwnerName ? ownerName : undefined,
    }
  }

  let addedCount = 0
  let reinforcedCount = 0
  for (const m of linked) {
    if (getMemorySubject(m) !== 'owner') continue
    if (preservedOwnerBefore.has(m.id)) {
      if ((m.reinforcements ?? 1) > (preservedOwnerBefore.get(m.id) ?? 1)) reinforcedCount++
      continue
    }
    const prev = prevWindowAutoOwner.find(
      (p) => p.id === m.id || p.text === m.text || bigramCosineSimilarity(m.text, p.text) >= 0.72
    )
    if (!prev) {
      addedCount++
    } else if ((m.reinforcements ?? 1) > (prev.reinforcements ?? 1)) {
      reinforcedCount++
    }
  }

  return {
    memories: linked,
    addedCount,
    reinforcedCount,
    detectedOwnerName: ownerName !== currentOwnerName ? ownerName : undefined,
  }
}
