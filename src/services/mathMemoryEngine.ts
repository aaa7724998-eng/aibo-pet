import type { ChatTurn, MemoryKind, MemoryNote } from '../types/pet'
import { uid } from '../utils/id'
import { getMemoryEntities, upsertMemoryEdge } from './associativeMemory'
import {
  computeBondDeltaMath,
  evaluateUtteranceSalience,
  extractConceptAnchors,
  extractLocalOwnerName,
  mergeMatchedMetadata,
  updateCentroid,
  type MathIngestResult,
  type MathRebuildResult,
} from './mathMemorySalience'
import { getMemorySubject } from './memoryPerspective'
import { bigramCosineSimilarity, clamp, computeStabilityDays } from './textSimilarity'
import { buildVectorCalibration, computeSemanticSimilarity } from './vectorMemory'

export {
  anchorRelativeDateInMemory,
  bigramCosineSimilarity,
  computeMemoryRetention,
  computeStabilityDays,
} from './textSimilarity'
export {
  cleanUtteranceForMemory,
  evaluateUtteranceSalience,
  type MathCandidate,
  type MathIngestResult,
  type MathRebuildResult,
} from './mathMemorySalience'

const TEMPORAL_LINK_TAU_MS = 6 * 3_600_000
const DATED_MEMORY_RE = /\b\d{1,2}\/\d{1,2}\b|今天|明天|後天|昨晚|今晚/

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

  const vecCal = buildVectorCalibration(cloned.map((m) => m.embedding))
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

      const vecSim =
        a.embedding?.length && b.embedding?.length
          ? computeSemanticSimilarity(a.embedding, b.embedding, vecCal)
          : bigramCosineSimilarity(a.text, b.text)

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
      const hasSemanticBridge = vecSim >= 0.42 || shared.length > 0
      const hasSessionBridge =
        (dt <= 45 * 60_000 && (sameCategory || vecSim >= 0.24 || shared.length > 0)) ||
        (sameCategory && dt <= 24 * 3_600_000 && (vecSim >= 0.22 || shared.length > 0))
      if (weight >= 0.4 && (hasSemanticBridge || hasSessionBridge)) {
        const note = shared[0]
          ? `都跟「${shared[0]}」有關`
          : dt <= 45 * 60_000
            ? '同場對話聊到'
            : sameCategory
              ? '同類生活脈絡'
              : undefined
        a.links = upsertMemoryEdge(a.links, { targetId: b.id, relation: 'related', weight, note, updatedAt: nowMs })
        b.links = upsertMemoryEdge(b.links, { targetId: a.id, relation: 'related', weight, note, updatedAt: nowMs })
      }
    }
  }

  return cloned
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

  let bestIdx = -1
  let bestSim = 0
  let bestVecSim = 0

  const candHasDate = DATED_MEMORY_RE.test(cand.text)
  const vecCal = queryVector ? buildVectorCalibration(existingMemories.map((m) => m.embedding)) : null

  for (let i = 0; i < existingMemories.length; i++) {
    const m = existingMemories[i]
    if (m.supersededById || getMemorySubject(m) !== 'owner') continue
    const memHasDate = DATED_MEMORY_RE.test(m.text)
    const crossTemporalMismatch =
      (m.kind === 'profile' && cand.kind === 'episode') || (!memHasDate && candHasDate)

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

    const vecSim = queryVector ? computeSemanticSimilarity(queryVector, m.embedding, vecCal) : 0

    if (crossTemporalMismatch && bgSim < 0.48 && vecSim < 0.78) continue
    const effectiveEntBoost = crossTemporalMismatch ? 0 : entBoost
    const sim = Math.min(1, Math.max(vecSim, bgSim + effectiveEntBoost))
    if (sim > bestSim) {
      bestSim = sim
      bestVecSim = vecSim
      bestIdx = i
    }
  }

  const shouldReinforce = bestIdx >= 0 && (bestSim >= 0.5 || bestVecSim >= 0.62)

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
    const nextCategory =
      cand.kind === 'profile' && cand.category !== 'event' && target.category === 'event'
        ? cand.category
        : target.category ?? cand.category
    const mergedEntities = Array.from(new Set([...getMemoryEntities(target), ...cand.entities])).slice(0, 5)
    const targetHasDate = DATED_MEMORY_RE.test(target.text)
    const preserveTargetText =
      target.source === 'manual' ||
      (target.kind === 'profile' && cand.kind === 'episode') ||
      (candHasDate && !targetHasDate)
    const nextText = preserveTargetText
      ? target.text
      : cand.text.length > target.text.length && cand.salience >= (target.salience ?? 0.5)
        ? cand.text
        : target.text
    const hasExplicitMdDate = /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/.test(nextText)
    const nextKind: MemoryKind = hasExplicitMdDate
      ? 'episode'
      : cand.kind === 'profile' && !DATED_MEMORY_RE.test(nextText)
        ? 'profile'
        : nextReinforcements >= 2 && nextCategory !== 'event'
          ? 'profile'
          : target.kind ?? cand.kind
    const nextStability = computeStabilityDays(nextReinforcements, nextKind)

    const reinforced: MemoryNote = {
      ...target,
      subject: 'owner',
      text: nextText,
      kind: nextKind,
      category: nextCategory,
      entities: mergedEntities,
      reinforcements: nextReinforcements,
      stabilityDays: nextStability,
      lastSeenAt: nowMs,
      salience: Math.max(target.salience ?? 0.6, cand.salience),
      embedding:
        target.embedding?.length && bestVecSim < 0.72
          ? target.embedding
          : updateCentroid(target.embedding, queryVector, target.reinforcements ?? 1),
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
 * Replays all historical chat turns chronologically through the Pure-Math Memory Engine (0 API calls).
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
    return mergeMatchedMetadata(m, bestPrev)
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
