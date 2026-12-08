import type {
  ChatTurn,
  MemoryCategory,
  MemoryKind,
  MemoryNote,
} from '../types/pet'
import { uid } from '../utils/id'
import {
  extractEntitiesLocal,
  getMemoryEntities,
  integrateMemoryIntoGraph,
} from './associativeMemory'
import { detectLocalOpenLoopDueAt } from './memoryObserver'
import { getMemorySubject } from './memoryPerspective'
import {
  cleanPetClause,
  inferPetCategory,
  inferPetKind,
  OWNER_ECHO_OR_SYSTEM_RE,
  PASSIVE_DEFLECTION_RE,
  PET_DESIRE_GOAL_RE,
  PET_PREFERENCE_RE,
  PET_PROMISE_RE,
  PET_VULNERABILITY_RE,
  PURE_QUESTION_RE,
  REACTIVE_ANAPHORA_RE,
  splitReplyClauses,
  WARM_USER_ENGAGE_RE,
} from './petSelfPatterns'
import {
  bigramCosineSimilarity,
  clamp,
  computeStabilityDays,
} from './textSimilarity'

export interface PetMemoryCandidate {
  text: string
  salience: number
  kind: MemoryKind
  category: MemoryCategory
  entities: string[]
  openLoopDueAt?: number
}

export interface PetMemoryIngestResult {
  memories: MemoryNote[]
  addedMemory?: MemoryNote
  reinforcedMemory?: MemoryNote
}

export interface PetMemoryRebuildResult {
  memories: MemoryNote[]
  addedCount: number
  reinforcedCount: number
}

/**
 * Pure-math (0 API) salience evaluator for Aibo's OWN utterances (`subject: 'pet'`).
 * Filters out owner-memory echoes, system chatter, and passive deflections ("我都好/發呆")
 * so only genuine preferences, cravings, wishes, emotional quirks, and promises are kept.
 */
export function evaluatePetUtteranceSalience(params: {
  replyText: string
  nextUserText?: string
  liked?: boolean
  existingPetMemories: MemoryNote[]
  nowMs?: number
}): PetMemoryCandidate | null {
  const { replyText, nextUserText = '', liked = false, existingPetMemories, nowMs = Date.now() } = params
  const clauses = splitReplyClauses(replyText)
  if (clauses.length === 0) return null

  let best: PetMemoryCandidate | null = null

  for (const rawClause of clauses) {
    if (OWNER_ECHO_OR_SYSTEM_RE.test(rawClause)) continue
    if (PASSIVE_DEFLECTION_RE.test(rawClause)) continue

    const hasPref = PET_PREFERENCE_RE.test(rawClause)
    const hasGoal = PET_DESIRE_GOAL_RE.test(rawClause)
    const hasVuln = PET_VULNERABILITY_RE.test(rawClause)
    const hasPromise = PET_PROMISE_RE.test(rawClause)

    if (REACTIVE_ANAPHORA_RE.test(rawClause) && !hasPref && !hasGoal) continue
    if (PURE_QUESTION_RE.test(rawClause) && !hasVuln) continue
    if (!hasPref && !hasGoal && !hasVuln && !hasPromise) continue

    const cleaned = cleanPetClause(rawClause)
    if (cleaned.length < 5 || PASSIVE_DEFLECTION_RE.test(cleaned)) continue

    let salience = 0.42
    if (hasPref) salience += 0.27
    if (hasGoal) salience += 0.27
    if (hasVuln) salience += 0.22
    if (hasPromise) salience += 0.2
    if (cleaned.length >= 8 && cleaned.length <= 28) salience += 0.06
    if (liked) salience += 0.22

    if (nextUserText.trim().length > 0) {
      const engaged =
        WARM_USER_ENGAGE_RE.test(nextUserText) ||
        bigramCosineSimilarity(cleaned, nextUserText) >= 0.22
      if (engaged) salience += 0.1
    }

    const openLoopDueAt = hasPromise ? detectLocalOpenLoopDueAt(cleaned, nowMs) : undefined
    if (openLoopDueAt) salience += 0.08

    let maxExistingSim = 0
    for (const m of existingPetMemories) {
      if (m.supersededById) continue
      const sim = bigramCosineSimilarity(cleaned, m.text)
      if (sim > maxExistingSim) maxExistingSim = sim
    }
    if (maxExistingSim < 0.35) salience += 0.05

    salience = clamp(Number(salience.toFixed(3)), 0, 1)
    if (salience < 0.62) continue

    const candidate: PetMemoryCandidate = {
      text: cleaned,
      salience,
      kind: inferPetKind(cleaned, Boolean(openLoopDueAt), liked),
      category: inferPetCategory(cleaned),
      entities: extractEntitiesLocal(cleaned, 5),
      openLoopDueAt,
    }

    if (!best || candidate.salience > best.salience) {
      best = candidate
    }
  }

  return best
}

function findMatchingPetCluster(
  candidate: PetMemoryCandidate,
  existingMemories: MemoryNote[]
): MemoryNote | null {
  let best: { mem: MemoryNote; score: number } | null = null

  for (const m of existingMemories) {
    if (m.supersededById) continue
    if (getMemorySubject(m) !== 'pet') continue

    const lexSim = bigramCosineSimilarity(candidate.text, m.text)
    const mEntities = getMemoryEntities(m)
    const sharedEnt = candidate.entities.filter((e) =>
      mEntities.some((me) => me === e || me.includes(e) || e.includes(me))
    )
    const entBoost = sharedEnt.length >= 2 ? 0.22 : sharedEnt.length === 1 ? 0.1 : 0
    const score = lexSim + entBoost

    if (score >= 0.56 && (!best || score > best.score)) {
      best = { mem: m, score }
    }
  }

  return best ? best.mem : null
}

/**
 * Ingests one assistant reply into Aibo's isolated `subject: 'pet'` memory block (0 API calls).
 */
export function ingestPetReplyMathMemory(params: {
  replyText: string
  nextUserText?: string
  liked?: boolean
  existingMemories: MemoryNote[]
  wishlist?: Array<{ text: string; done?: boolean }>
  nowMs?: number
  skipReinforceForIds?: Set<string>
}): PetMemoryIngestResult {
  const {
    replyText,
    nextUserText,
    liked = false,
    existingMemories,
    wishlist,
    nowMs = Date.now(),
    skipReinforceForIds,
  } = params
  const petOnly = existingMemories.filter((m) => getMemorySubject(m) === 'pet')
  const candidate = evaluatePetUtteranceSalience({
    replyText,
    nextUserText,
    liked,
    existingPetMemories: petOnly,
    nowMs,
  })
  if (!candidate) {
    return { memories: existingMemories }
  }

  if (candidate.category === 'goal' && wishlist && wishlist.length > 0 && !liked) {
    const dupWish = wishlist.some(
      (w) => !w.done && bigramCosineSimilarity(candidate.text, w.text) >= 0.55
    )
    if (dupWish) {
      return { memories: existingMemories }
    }
  }

  const clusterHit = findMatchingPetCluster(candidate, existingMemories)
  if (clusterHit) {
    const lastSeen = clusterHit.lastSeenAt ?? clusterHit.createdAt
    if (skipReinforceForIds?.has(clusterHit.id) && nowMs <= lastSeen) {
      return { memories: existingMemories }
    }
    if (!liked && Math.abs(nowMs - lastSeen) < 18 * 3_600_000) {
      return { memories: existingMemories }
    }
    const nextReinforcements = (clusterHit.reinforcements ?? 1) + 1
    const nextKind: MemoryKind =
      nextReinforcements >= 2 || clusterHit.kind === 'profile' ? 'profile' : candidate.kind
    const nextStability = computeStabilityDays(nextReinforcements, nextKind)
    const mergedEntities = Array.from(
      new Set([...(clusterHit.entities ?? []), ...candidate.entities])
    ).slice(0, 6)
    const promoteCore = liked || nextReinforcements >= 4

    const updated: MemoryNote = {
      ...clusterHit,
      subject: 'pet',
      text:
        candidate.text.length > clusterHit.text.length && candidate.text.length <= 34
          ? candidate.text
          : clusterHit.text,
      kind: nextKind,
      tier: promoteCore ? 'core' : clusterHit.tier,
      entities: mergedEntities,
      reinforcements: nextReinforcements,
      stabilityDays: nextStability,
      lastSeenAt: nowMs,
      salience: Math.max(clusterHit.salience ?? 0.65, candidate.salience),
      openLoopDueAt: candidate.openLoopDueAt ?? clusterHit.openLoopDueAt,
    }

    return {
      memories: existingMemories.map((m) => (m.id === clusterHit.id ? updated : m)),
      reinforcedMemory: updated,
    }
  }

  const newMem: MemoryNote = {
    id: uid('mem'),
    text: candidate.text,
    createdAt: nowMs,
    lastSeenAt: nowMs,
    source: 'auto',
    subject: 'pet',
    tier: liked && candidate.salience >= 0.8 ? 'core' : 'archival',
    kind: candidate.kind,
    category: candidate.category,
    entities: candidate.entities,
    reinforcements: 1,
    stabilityDays: computeStabilityDays(1, candidate.kind),
    salience: candidate.salience,
    ...(candidate.openLoopDueAt ? { openLoopDueAt: candidate.openLoopDueAt } : {}),
  }

  const updatedPetBlock = integrateMemoryIntoGraph({
    newMemory: newMem,
    existing: petOnly,
    nowMs,
  })
  const updatedPetById = new Map(updatedPetBlock.map((m) => [m.id, m]))
  const insertedNew = updatedPetBlock[0]
  const mergedMemories: MemoryNote[] = [
    insertedNew,
    ...existingMemories.map((m) => updatedPetById.get(m.id) ?? m),
  ]

  return {
    memories: mergedMemories,
    addedMemory: insertedNew,
  }
}

/**
 * Pure-math (0 API) historical scan over all past non-proactive assistant turns to build/reinforce
 * Aibo's `subject: 'pet'` memory block without affecting `owner` memories.
 */
export function rebuildPetMemoriesFromTurnsMath(params: {
  turns: ChatTurn[]
  existingMemories: MemoryNote[]
  wishlist?: Array<{ text: string; done?: boolean }>
}): PetMemoryRebuildResult {
  const { turns, existingMemories, wishlist } = params
  const assistantIndices: number[] = []
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i]
    if (t.role === 'assistant' && !t.isPending && !t.isError && !t.isProactive) {
      assistantIndices.push(i)
    }
  }
  if (assistantIndices.length === 0) {
    return { memories: existingMemories, addedCount: 0, reinforcedCount: 0 }
  }

  const earliestTs = Math.min(
    ...assistantIndices.map((idx) => turns[idx].createdAt || Number.MAX_SAFE_INTEGER)
  )

  const preserved: MemoryNote[] = []
  const prevWindowAutoPet: MemoryNote[] = []
  for (const m of existingMemories) {
    if (
      getMemorySubject(m) !== 'pet' ||
      m.source === 'manual' ||
      m.tier === 'core' ||
      m.supersededById ||
      m.createdAt < earliestTs - 60_000
    ) {
      preserved.push(m)
    } else {
      prevWindowAutoPet.push(m)
    }
  }

  const preservedPetBefore = new Map(
    preserved
      .filter((m) => getMemorySubject(m) === 'pet')
      .map((m) => [m.id, m.reinforcements ?? 1])
  )
  const skipReinforceForIds = new Set(preservedPetBefore.keys())

  let memories = [...preserved]
  let replayAdded = 0
  let replayReinforced = 0

  for (const i of assistantIndices) {
    const turn = turns[i]
    const replyText = turn.bubbles.join(' ||| ').trim()
    if (!replyText) continue

    let nextUserText = ''
    for (let j = i + 1; j < turns.length; j++) {
      if (turns[j].role === 'user') {
        nextUserText = turns[j].bubbles.join(' ').trim()
        break
      }
    }

    const res = ingestPetReplyMathMemory({
      replyText,
      nextUserText,
      liked: Boolean(turn.liked),
      existingMemories: memories,
      wishlist,
      nowMs: turn.createdAt || Date.now(),
      skipReinforceForIds,
    })
    memories = res.memories
    if (res.addedMemory) replayAdded++
    if (res.reinforcedMemory) replayReinforced++
  }

  const idRemap = new Map<string, string>()
  const usedPrevIds = new Set<string>()
  const restored = memories.map((m) => {
    if (getMemorySubject(m) !== 'pet' || skipReinforceForIds.has(m.id) || prevWindowAutoPet.length === 0) {
      return m
    }
    let bestPrev: MemoryNote | null = null
    let bestScore = 0
    for (const prev of prevWindowAutoPet) {
      if (usedPrevIds.has(prev.id)) continue
      const score = prev.text === m.text ? 1 : bigramCosineSimilarity(m.text, prev.text)
      if (score >= 0.72 && score > bestScore) {
        bestScore = score
        bestPrev = prev
      }
    }
    if (!bestPrev) return m
    usedPrevIds.add(bestPrev.id)
    if (bestPrev.text === m.text) {
      idRemap.set(m.id, bestPrev.id)
    }
    return {
      ...m,
      ...(bestPrev.text === m.text ? { id: bestPrev.id } : {}),
      ...(bestPrev.embedding ? { embedding: bestPrev.embedding, embeddingModel: bestPrev.embeddingModel } : {}),
      ...(typeof bestPrev.lastMentionedAt === 'number' ? { lastMentionedAt: bestPrev.lastMentionedAt } : {}),
      ...(typeof bestPrev.mentionCount === 'number' ? { mentionCount: bestPrev.mentionCount } : {}),
    }
  })

  const finalMemories =
    idRemap.size === 0
      ? restored
      : restored.map((m) =>
          getMemorySubject(m) === 'pet' && m.links && m.links.length > 0
            ? {
                ...m,
                links: m.links.map((l) => ({
                  ...l,
                  targetId: idRemap.get(l.targetId) ?? l.targetId,
                })),
              }
            : m
        )

  if (prevWindowAutoPet.length === 0) {
    return { memories: finalMemories, addedCount: replayAdded, reinforcedCount: replayReinforced }
  }

  let addedCount = 0
  let reinforcedCount = 0
  for (const m of finalMemories) {
    if (getMemorySubject(m) !== 'pet') continue
    if (preservedPetBefore.has(m.id)) {
      if ((m.reinforcements ?? 1) > (preservedPetBefore.get(m.id) ?? 1)) reinforcedCount++
      continue
    }
    const prev = prevWindowAutoPet.find(
      (p) => p.id === m.id || p.text === m.text || bigramCosineSimilarity(m.text, p.text) >= 0.72
    )
    if (!prev) {
      addedCount++
    } else if ((m.reinforcements ?? 1) > (prev.reinforcements ?? 1)) {
      reinforcedCount++
    }
  }

  return { memories: finalMemories, addedCount, reinforcedCount }
}

export {
  computePetInnerDesire,
  type PetDesireItem,
  type PetDesireSnapshot,
} from './petDesireEngine'
