import type {
  ChatArchiveDigest, DiaryEntry, MemoryNote, MemoryRelationKind, PostcardItem, WishItem,
} from '../types/pet'
import { EARLIEST_ARCHIVE_QUERY_RE, findRelevantArchives } from './chatArchive'
import { isFallbackDiaryEntry } from './diaryFallback'
import {
  extractEntitiesLocal,
  getMemoryEntities,
  shareEntityOverlap,
} from './memoryGraphOps'
import { formatMemoryForPetPerspective } from './memoryPerspective'

export {
  countMemoryGraphLinks,
  extractEntitiesLocal,
  getMemoryEntities,
  integrateMemoryIntoGraph,
  upsertMemoryEdge,
} from './memoryGraphOps'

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

const OPEN_LOOP_EXPIRE_AFTER_DUE_MS = 48 * 3_600_000
const CROSS_MODAL_DIARY_WINDOW_MS = 14 * 86_400_000

const RELATION_MULTIPLIER: Record<MemoryRelationKind, number> = {
  causal: 1.22,
  cross_modal: 1.12,
  related: 1.0,
  supersedes: 0.2,
}

/**
 * Runs 2-Hop Spreading Activation over MemoryNote links + projects active Wishlist, Diary,
 * Postcards, and Archived Chat Digests as cross-modal associative neighbors.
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

  const hop1Nodes: Array<{ m: MemoryNote; energy: number }> = []
  for (const seed of seeds) {
    const seedEntities = getMemoryEntities(seed.m)
    for (const link of seed.m.links ?? []) {
      const mult = RELATION_MULTIPLIER[link.relation] ?? 1
      const energy = seed.score * link.weight * 0.58 * mult
      if (energy >= 0.22) {
        pushActivation(link.targetId, energy, seed.m, link.relation, link.note)
        const target = byId.get(link.targetId)
        if (target && !target.supersededById) hop1Nodes.push({ m: target, energy })
      }
    }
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

  const queryEntities = extractEntitiesLocal(queryText, 5)
  const activeEntities = Array.from(
    new Set([...queryEntities, ...seeds.flatMap((s) => getMemoryEntities(s.m))])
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
      if (isFallbackDiaryEntry(d)) continue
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
  }
  if (crossModal?.archives?.length) {
    const isEarliestAsk = EARLIEST_ARCHIVE_QUERY_RE.test(queryText)
    for (const a of findRelevantArchives(crossModal.archives, queryText, activeEntities, 1)) {
      if (isEarliestAsk && a.firstUserQuote) {
        const d = a.firstTurnAt ? new Date(a.firstTurnAt) : null
        const md = d ? `（${d.getMonth() + 1}/${d.getDate()}）` : ''
        crossModalHits.push({
          kind: 'archive',
          id: a.id,
          label: `最早${md}他第一句說的是「${a.firstUserQuote.slice(0, 26)}」`,
          score: 0.62,
        })
      } else {
        crossModalHits.push({
          kind: 'archive',
          id: a.id,
          label: `以前聊過的紀錄「${a.summary.slice(0, 32)}…」`,
          score: 0.4,
        })
      }
    }
  }
  crossModalHits.sort((a, b) => b.score - a.score)
  const topCrossModal = crossModalHits.slice(0, 1)

  const openLoopHit = pickDueOpenLoop(memories, cooledIds, nowMs)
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
