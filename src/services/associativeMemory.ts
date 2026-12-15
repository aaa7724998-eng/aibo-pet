import type {
  ChatArchiveDigest, DiaryEntry, MemoryLink, MemoryNote, MemoryRelationKind, PostcardItem, WishItem,
} from '../types/pet'
import { findRelevantArchives } from './chatArchive'
import { formatMemoryForPetPerspective, getMemorySubject } from './memoryPerspective'
import { buildVectorCalibration, computeSemanticSimilarity } from './vectorMemory'

export interface CrossModalSources {
  wishlist?: WishItem[]
  diary?: DiaryEntry[]
  postcards?: PostcardItem[]
  archives?: ChatArchiveDigest[]
}

export interface CrossModalHit {
  kind: 'wish' | 'diary' | 'postcard' | 'archive'
  id: string
  label: string
  score: number
  viaMemoryId?: string
}

export interface SpreadMemoryHit {
  memory: MemoryNote
  seedScore: number
  spreadScore: number
  totalScore: number
  viaMemory?: MemoryNote
  viaRelation?: MemoryRelationKind
  viaNote?: string
}

export interface AssociativeWeaveResult {
  spreadHits: SpreadMemoryHit[]
  crossModalHits: CrossModalHit[]
  wovenHints: string[]
  openLoopHit: MemoryNote | null
}

const STOP_WORDS = new Set([
  '喜歡',
  '最愛',
  '很愛',
  '討厭',
  '不喜歡',
  '平常',
  '習慣',
  '常常',
  '經常',
  '最近',
  '今天',
  '昨天',
  '明天',
  '後天',
  '這週',
  '上週',
  '下週',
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
  '覺得',
  '感覺',
  '因為',
  '所以',
  '但是',
  '可是',
  '然後',
  '如果',
  '自己',
  '對方',
  '時候',
  '東西',
  '事情',
  '地方',
  '一起',
  '一直',
  '不會',
  '不能',
  '不要',
  '一個',
  '一點',
  '一些',
  '正在',
  '已經',
  '剛剛',
  '好像',
  '應該',
  '可能',
  '其實',
  '我最',
  '你最',
  '這時候',
  '點久耶',
  '那你',
  '你說話',
  '一早',
  '這一次',
  '我明天',
  '我只',
  '你一起',
  '那一口',
  '晚上',
  '早上',
  '下午',
  '過一半',
  '越苦越好',
  '吃不了',
  '喝不了',
])

const MAX_LINKS_PER_MEMORY = 6
const OPEN_LOOP_EXPIRE_AFTER_DUE_MS = 48 * 3_600_000
const CROSS_MODAL_DIARY_WINDOW_MS = 14 * 86_400_000

const RELATION_MULTIPLIER: Record<MemoryRelationKind, number> = {
  causal: 1.22,
  cross_modal: 1.12,
  related: 1.0,
  supersedes: 0.2,
}

/**
 * Lightweight deterministic entity/concept extractor (0 API calls) so both manual and auto
 * memories immediately participate in multi-hop linking even offline.
 */
export function extractEntitiesLocal(text: string, maxCount = 5): string[] {
  const clean = text.trim()
  if (!clean) return []
  const found: string[] = []
  const seen = new Set<string>()

  const push = (raw: string) => {
    const t = raw.trim()
    if (t.length < 2 || t.length > 14) return
    if (STOP_WORDS.has(t)) return
    const key = t.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    found.push(t)
  }

  // Quoted terms first (e.g. 「珍奶」「淡水」)
  for (const m of clean.matchAll(/[「『"']([^「『」』"']{2,12})[」』"']/g)) {
    if (m[1]) push(m[1])
  }

  // English / alphanumeric terms (e.g. TypeScript, React, Gemini)
  for (const m of clean.matchAll(/[A-Za-z][A-Za-z0-9._-]{1,14}/g)) {
    push(m[0])
  }

  // Meaningful Chinese noun chunks split by common verbs/particles/negations
  const stripped = clean
    .replace(/[「『」』"'，。、！？!?,.\s：:；;（）()]/g, '|')
    .replace(
      /(?:不喜歡|喜歡|討厭|習慣|準備|打算|想要|希望|最近|常常|每天|正在|已經|覺得|因為|所以|而且|還有|會去|要去|想去|愛喝|愛吃|不吃|不甜|不苦|不要|不想|不會|不能|沒辦法|吃不了|喝不了|越苦越好|一定|才能|然後|不然|怕|在|的|了|嗎|呢|吧|喔|啊|啦|是|有|會|想|去|吃|喝|看|做|寫|跟|和|與|把|被|給|到|對|很|超|太|真|都|也|又|還)/g,
      '|'
    )

  for (const seg of stripped.split('|')) {
    const s = seg
      .trim()
      .replace(/^[我你妳他她它這那]+/, '')
      .replace(/[我你妳他她它呢吧啦喔啊呀嗎]+$/, '')
    if (s.length >= 2 && s.length <= 8 && /^[\u4e00-\u9fff]+$/.test(s)) {
      push(s)
    } else if (s.length > 8 && /^[\u4e00-\u9fff]+$/.test(s)) {
      push(s.slice(0, 4))
      push(s.slice(-4))
    }
    if (found.length >= maxCount) break
  }

  return found.slice(0, maxCount)
}

export function getMemoryEntities(memory: MemoryNote): string[] {
  if (Array.isArray(memory.entities) && memory.entities.length > 0) {
    return memory.entities.slice(0, 5)
  }
  return extractEntitiesLocal(memory.text, 5)
}

function shareEntityOverlap(a: string[], b: string[]): string[] {
  if (a.length === 0 || b.length === 0) return []
  const bLower = b.map((x) => x.toLowerCase())
  const shared: string[] = []
  for (const item of a) {
    const il = item.toLowerCase()
    if (bLower.some((bl) => bl === il || (il.length >= 2 && bl.includes(il)) || (bl.length >= 2 && il.includes(bl)))) {
      shared.push(item)
    }
  }
  return shared
}

function upsertLink(links: MemoryLink[] | undefined, next: MemoryLink): MemoryLink[] {
  const list = [...(links ?? [])]
  const idx = list.findIndex((l) => l.targetId === next.targetId)
  if (idx >= 0) {
    const prev = list[idx]
    // Upgrade relation if causal/supersedes, keep stronger weight
    const keepRelation =
      next.relation === 'causal' || next.relation === 'supersedes'
        ? next.relation
        : prev.relation
    list[idx] = {
      targetId: next.targetId,
      relation: keepRelation,
      weight: Math.max(prev.weight, next.weight),
      note: next.note || prev.note,
      updatedAt: next.updatedAt ?? Date.now(),
    }
  } else {
    list.push(next)
  }
  return list
    .sort((a, b) => b.weight - a.weight || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, MAX_LINKS_PER_MEMORY)
}

/**
 * Automatically connects a newly added memory to related existing memories via shared entities,
 * vector similarity, and optional explicit causal / supersedes edges.
 * Returns the updated full memories array (immutable).
 */
export function integrateMemoryIntoGraph(params: {
  newMemory: MemoryNote
  existing: MemoryNote[]
  causalTargetText?: string
  supersedesText?: string
  nowMs?: number
}): MemoryNote[] {
  const { newMemory, existing, causalTargetText, supersedesText, nowMs = Date.now() } = params
  const enrichedNew: MemoryNote = {
    ...newMemory,
    entities: getMemoryEntities(newMemory),
    links: [...(newMemory.links ?? [])],
  }

  const newEntities = enrichedNew.entities ?? []
  const newSubject = getMemorySubject(enrichedNew)
  const updatedExisting = existing.map((m) => ({ ...m, links: m.links ? [...m.links] : undefined }))
  const vecCal = buildVectorCalibration([enrichedNew.embedding, ...updatedExisting.map((m) => m.embedding)])

  for (let i = 0; i < updatedExisting.length; i++) {
    const other = updatedExisting[i]
    if (other.id === enrichedNew.id) continue
    if (getMemorySubject(other) !== newSubject) continue

    const otherEntities = getMemoryEntities(other)
    const shared = shareEntityOverlap(newEntities, otherEntities)
    const semSim = computeSemanticSimilarity(enrichedNew.embedding, other.embedding, vecCal)

    // Check explicit supersedes match
    const matchesSupersedes = Boolean(
      supersedesText &&
        supersedesText.trim().length >= 2 &&
        (other.text.includes(supersedesText.trim()) ||
          supersedesText.trim().includes(other.text.slice(0, 8)))
    )

    // Check explicit causal match
    const matchesCausal = Boolean(
      causalTargetText &&
        causalTargetText.trim().length >= 2 &&
        (other.text.includes(causalTargetText.trim()) ||
          causalTargetText.trim().includes(other.text.slice(0, 8)))
    )

    if (matchesSupersedes) {
      other.supersededById = enrichedNew.id
      enrichedNew.links = upsertLink(enrichedNew.links, {
        targetId: other.id,
        relation: 'supersedes',
        weight: 0.9,
        note: '狀態更新',
        updatedAt: nowMs,
      })
      continue
    }

    if (matchesCausal) {
      const linkNote = shared[0] ? `跟「${shared[0]}」有關` : undefined
      enrichedNew.links = upsertLink(enrichedNew.links, {
        targetId: other.id,
        relation: 'causal',
        weight: 0.88,
        note: linkNote,
        updatedAt: nowMs,
      })
      other.links = upsertLink(other.links, {
        targetId: enrichedNew.id,
        relation: 'causal',
        weight: 0.85,
        note: linkNote,
        updatedAt: nowMs,
      })
      continue
    }

    const entityScore = shared.length >= 2 ? 0.82 : shared.length === 1 ? 0.62 : 0
    const weight = Math.max(entityScore, semSim >= 0.42 ? Number(semSim.toFixed(2)) : 0)

    if (weight >= 0.52) {
      const note = shared[0] ? `都提到「${shared[0]}」` : undefined
      enrichedNew.links = upsertLink(enrichedNew.links, {
        targetId: other.id,
        relation: 'related',
        weight,
        note,
        updatedAt: nowMs,
      })
      other.links = upsertLink(other.links, {
        targetId: enrichedNew.id,
        relation: 'related',
        weight,
        note,
        updatedAt: nowMs,
      })
    }
  }

  return [enrichedNew, ...updatedExisting]
}

/**
 * Runs 2-Hop Spreading Activation over MemoryNote links + projects active Wishlist, Diary,
 * and Postcard items as cross-modal associative neighbors.
 * Respects cooldowns and demotes superseded memories so naturalness never degrades.
 */
export function runAssociativeSpread(params: {
  memories: MemoryNote[]
  seedScores: Map<string, number>
  cooledIds: Set<string>
  staleEpisodeIds: Set<string>
  queryText: string
  crossModal?: CrossModalSources
  nowMs?: number
  maxSpreadHits?: number
}): AssociativeWeaveResult {
  const {
    memories,
    seedScores,
    cooledIds,
    staleEpisodeIds,
    queryText,
    crossModal,
    nowMs = Date.now(),
    maxSpreadHits = 2,
  } = params

  const byId = new Map<string, MemoryNote>()
  for (const m of memories) byId.set(m.id, m)

  // Pick top 3 seed nodes that genuinely fired
  const seeds = memories
    .map((m) => ({ m, score: seedScores.get(m.id) ?? 0 }))
    .filter((x) => x.score >= 0.32 && !x.m.supersededById)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)

  const spreadMap = new Map<
    string,
    {
      score: number
      viaMemory: MemoryNote
      viaRelation: MemoryRelationKind
      viaNote?: string
    }
  >()

  const pushActivation = (
    targetId: string,
    incoming: number,
    viaMemory: MemoryNote,
    viaRelation: MemoryRelationKind,
    viaNote?: string
  ) => {
    const target = byId.get(targetId)
    if (!target || target.supersededById) return
    if (cooledIds.has(targetId) || staleEpisodeIds.has(targetId)) return
    const prev = spreadMap.get(targetId)
    if (!prev || incoming > prev.score) {
      spreadMap.set(targetId, {
        score: Math.min(1, incoming),
        viaMemory,
        viaRelation,
        viaNote,
      })
    }
  }

  // Hop 1 (decay 0.58)
  const hop1Nodes: Array<{ m: MemoryNote; energy: number }> = []
  for (const seed of seeds) {
    const seedEntities = getMemoryEntities(seed.m)
    // Explicit links
    for (const link of seed.m.links ?? []) {
      const mult = RELATION_MULTIPLIER[link.relation] ?? 1
      const energy = seed.score * link.weight * 0.58 * mult
      if (energy >= 0.22) {
        pushActivation(link.targetId, energy, seed.m, link.relation, link.note)
        const target = byId.get(link.targetId)
        if (target && !target.supersededById) hop1Nodes.push({ m: target, energy })
      }
    }
    // Implicit shared-entity bridge (covers legacy memories without stored links)
    if (seedEntities.length > 0) {
      for (const other of memories) {
        if (other.id === seed.m.id || other.supersededById) continue
        const shared = shareEntityOverlap(seedEntities, getMemoryEntities(other))
        if (shared.length === 0) continue
        const energy = seed.score * (shared.length >= 2 ? 0.52 : 0.44)
        if (energy >= 0.24) {
          pushActivation(other.id, energy, seed.m, 'related', `都跟「${shared[0]}」有關`)
          hop1Nodes.push({ m: other, energy })
        }
      }
    }
  }

  // Hop 2 (decay 0.52 of hop-1 energy -> ~0.30 of seed)
  for (const h1 of hop1Nodes.slice(0, 6)) {
    for (const link of h1.m.links ?? []) {
      if (seedScores.get(link.targetId) && (seedScores.get(link.targetId) ?? 0) >= 0.32) continue
      const mult = RELATION_MULTIPLIER[link.relation] ?? 1
      const energy = h1.energy * link.weight * 0.52 * mult
      if (energy >= 0.2) {
        pushActivation(link.targetId, energy, h1.m, link.relation, link.note)
      }
    }
  }

  const seedIdSet = new Set(seeds.map((s) => s.m.id))
  const spreadHits: SpreadMemoryHit[] = []
  for (const [id, info] of spreadMap.entries()) {
    if (seedIdSet.has(id)) continue
    const m = byId.get(id)
    if (!m) continue
    const base = seedScores.get(id) ?? 0
    spreadHits.push({
      memory: m,
      seedScore: base,
      spreadScore: info.score,
      totalScore: Math.min(1, Math.max(base, info.score)),
      viaMemory: info.viaMemory,
      viaRelation: info.viaRelation,
      viaNote: info.viaNote,
    })
  }
  spreadHits.sort((a, b) => b.spreadScore - a.spreadScore || b.memory.createdAt - a.memory.createdAt)
  const topSpreadHits = spreadHits.slice(0, maxSpreadHits)

  // Cross-modal associative recall: connect active entities from query + seeds to Wishlist, Diary, Postcards
  const queryEntities = extractEntitiesLocal(queryText, 5)
  const activeEntities = Array.from(
    new Set([
      ...queryEntities,
      ...seeds.flatMap((s) => getMemoryEntities(s.m)),
    ])
  )

  const crossModalHits: CrossModalHit[] = []
  if (crossModal && activeEntities.length > 0) {
    for (const w of crossModal.wishlist ?? []) {
      if (w.done) continue
      const shared = shareEntityOverlap(activeEntities, extractEntitiesLocal(w.text, 4))
      if (shared.length > 0) {
        crossModalHits.push({
          kind: 'wish',
          id: w.id,
          label: `願望瓶裡還留著「${w.text}」`,
          score: 0.5 + shared.length * 0.15,
        })
      }
    }
    for (const d of (crossModal.diary ?? []).slice(0, 10)) {
      if (nowMs - d.createdAt > CROSS_MODAL_DIARY_WINDOW_MS) continue
      if (d.generatedBy === 'fallback' || /^今天跟他聊到「/.test(d.content)) continue
      const shared = shareEntityOverlap(activeEntities, extractEntitiesLocal(d.content, 5))
      if (shared.length > 0) {
        const snippet = d.content.replace(/\s+/g, ' ').slice(0, 26)
        crossModalHits.push({
          kind: 'diary',
          id: d.id,
          label: `前幾天手帳曾寫過「${snippet}…」`,
          score: 0.42 + shared.length * 0.14,
        })
      }
    }
    for (const p of (crossModal.postcards ?? []).slice(0, 10)) {
      const combined = `${p.placeLabel} ${p.caption}`
      const shared = shareEntityOverlap(activeEntities, extractEntitiesLocal(combined, 4))
      if (shared.length > 0) {
        crossModalHits.push({
          kind: 'postcard',
          id: p.id,
          label: `之前去「${p.placeLabel}」的明信片`,
          score: 0.44 + shared.length * 0.14,
        })
      }
    }
    for (const a of findRelevantArchives(crossModal.archives, '', activeEntities, 1)) {
      crossModalHits.push({ kind: 'archive', id: a.id, label: `以前聊過的紀錄「${a.summary.slice(0, 32)}…」`, score: 0.4 })
    }
  }
  crossModalHits.sort((a, b) => b.score - a.score)
  const topCrossModal = crossModalHits.slice(0, 1)

  // Check for at most 1 due Open Loop (unresolved event that has arrived within last 48h)
  const openLoopHit = pickDueOpenLoop(memories, cooledIds, nowMs)

  // Weave activated chains into <= 2 ultra-natural short Taiwanese associative whispers
  const wovenHints = weaveAssociativeHints({
    spreadHits: topSpreadHits,
    crossModalHits: topCrossModal,
    openLoopHit,
  })

  return {
    spreadHits: topSpreadHits,
    crossModalHits: topCrossModal,
    wovenHints,
    openLoopHit,
  }
}

export function pickDueOpenLoop(
  memories: MemoryNote[],
  cooledIds: Set<string>,
  nowMs = Date.now()
): MemoryNote | null {
  const candidates = memories
    .filter((m) => {
      if (m.supersededById || m.openLoopResolvedAt) return false
      if (typeof m.openLoopDueAt !== 'number') return false
      if (cooledIds.has(m.id)) return false
      return m.openLoopDueAt <= nowMs && nowMs - m.openLoopDueAt <= OPEN_LOOP_EXPIRE_AFTER_DUE_MS
    })
    .sort((a, b) => (b.openLoopDueAt ?? 0) - (a.openLoopDueAt ?? 0))
  return candidates[0] ?? null
}

function weaveAssociativeHints(params: {
  spreadHits: SpreadMemoryHit[]
  crossModalHits: CrossModalHit[]
  openLoopHit: MemoryNote | null
}): string[] {
  const { spreadHits, crossModalHits, openLoopHit } = params
  const hints: string[] = []

  if (spreadHits.length > 0) {
    const primary = spreadHits[0]
    const relWord = primary.viaRelation === 'causal' ? '之前還連帶發生過' : '順著想起'
    const primaryText = formatMemoryForPetPerspective(primary.memory)
    const viaText = primary.viaMemory
      ? formatMemoryForPetPerspective(primary.viaMemory).slice(0, 18)
      : ''
    const base = viaText
      ? `從「${viaText}」${relWord}：${primaryText}`
      : `順著聊到這裡，你剛好聯想到：${primaryText}`
    const extra = crossModalHits[0] ? `（而且${crossModalHits[0].label}）` : ''
    const combined = `${base}${extra}`
    hints.push(combined.length <= 88 ? combined : base.slice(0, 88))
  } else if (crossModalHits.length > 0) {
    hints.push(`聊到這個，你剛好想到${crossModalHits[0].label}`.slice(0, 72))
  }

  if (openLoopHit && hints.length < 2) {
    const loopText = formatMemoryForPetPerspective(openLoopHit)
    hints.push(`你心裡一直惦記著他之前提過「${loopText}」，時間差不多到了可以順口關心一下`.slice(0, 78))
  }

  return hints.slice(0, 2)
}

/**
 * Counts unique undirected links across all memories for Notebook UI telemetry.
 */
export function countMemoryGraphLinks(memories: MemoryNote[]): number {
  const seen = new Set<string>()
  for (const m of memories) {
    for (const l of m.links ?? []) {
      const pair = m.id < l.targetId ? `${m.id}:${l.targetId}` : `${l.targetId}:${m.id}`
      seen.add(pair)
    }
  }
  return seen.size
}
