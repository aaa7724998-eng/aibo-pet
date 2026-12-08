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
import {
  bigramCosineSimilarity,
  computeStabilityDays,
} from './mathMemoryEngine'
import {
  detectLocalOpenLoopDueAt,
  inferMemoryCategory,
} from './memoryObserver'
import { getMemorySubject } from './memoryPerspective'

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

/** Clauses that merely echo owner facts, system telemetry, or assistant tool actions */
const OWNER_ECHO_OR_SYSTEM_RE =
  /^(?:我記得|還知道|記得你|你之前說|你說過|你平常|幫你查|幫你記|已經幫你|已記錄|提醒你|外面現在|目前氣溫|降雨率|導航|為你|系統|額度|網路|模型)|(?:我記得|還知道你|你剛剛說|你剛才|你之前提過|幫你查到|幫你搜到)/

/** Passive / servile deflections & routine polite fillers (NOT authentic pet desires) */
const PASSIVE_DEFLECTION_RE =
  /只要是你|我都好|都可以|隨便都可以|你決定就好|看你想|你開心就好|陪你是應該的|貼在你旁邊發呆|只想發呆|發呆就好|黏著你就好|你碗裡|那一口|沒關係啦?|不客氣|不用謝|幹嘛突然|晚安喔?|早安喔?|快去睡|快去吃|去休息|去整理行李|記得喝水|記得帶傘|辛苦了|加油喔?|好啊好啊|沒問題啦?$/

/** Context-less reactive openers that shouldn't beat or masquerade as standalone traits */
const REACTIVE_ANAPHORA_RE =
  /^(?:那就好|還好|太好了|沒事啦?|別擔心|真的嗎|咦)[，,、\s]/

/** Authentic first-person (or natural subject-dropped) self-preference / craving / desire / vulnerability / promise signals */
const PET_PREFERENCE_RE =
  /我(?:最|超|好|很|有點|特別|一直){0,2}(?:喜歡|愛吃|愛喝|愛|想吃|想喝|討厭|不敢|怕)|(?:^|[，,、\s])(?:突然|現在|特別|超|好|有點|一直|最){0,2}(?:想吃|想喝|愛吃|愛喝|最愛吃|最愛喝)(?![什麼啥哪])|我(?:要|選)(?!去睡|去忙|去休息|先去|先走|陪[你妳]|幫[你妳]|提醒|開始|看看|補回來|出去)[\u4e00-\u9fff]{2,12}|越[\u4e00-\u9fff]{1,2}越好/
const PET_DESIRE_GOAL_RE =
  /我(?:好想去|好想看|好想玩|想去|想看|想玩|想學|想試試|想跟[你妳]一起|最想|一直想|希望可以|偷偷想)|(?:^|[，,、\s])(?:突然|現在|好|超|有點|一直|特別){0,2}(?:想去|想看|想玩|想試試|想跟[你妳]一起)(?![什麼啥哪])/
const PET_VULNERABILITY_RE =
  /我會(?:睡不著|怕黑|害怕|寂寞|孤單|吃醋|害羞|緊張|想你)|一定要抱緊我|不然我會(?:睡不著|怕黑|害怕|寂寞|孤單|想你)|其實我(?:有點|超|很|一直|最)|偷偷告訴你/
const PET_PROMISE_RE =
  /(?:我|到時候|下次|明天|週末|晚點).{0,10}(?:一定會|保證|答應[你妳]|陪[你妳]去|陪[你妳]玩|叫[你妳]起床|等[你妳]回來|幫[你妳]留)/

/** Owner-centric questions or imperatives disguised as replies */
const PURE_QUESTION_RE =
  /(?:嗎|呢|什麼|怎麼|哪裡|哪個|好不好|對不對|要不要)[？?！!\s]*$/

const WARM_USER_ENGAGE_RE =
  /好啊|好喔|沒問題|一定|答應你|我也想|走啊|記住|約好|抱緊|可愛|哈哈|笑死|真的嗎|我也喜歡/

const PET_LEADING_FILLER_RE =
  /^(?:好啊好啊|想啊想啊|要啊要啊|太好了|好啊|對啊|嗯哼|欸|誒|對了|其實|話說|喔對了|哈哈+|嘻嘻+|嘿嘿+)[\s，,、。！!]+/

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function cleanPetClause(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(PET_LEADING_FILLER_RE, '')
    .replace(/[\s，,]*(?:哈哈+|呵呵+|啦|喔|呢|耶|吧|誒|欸)[！!？?。.…~～\s]*$/g, '')
    .replace(/[。.…~～！？!?]+$/g, '')
    .trim()
    .slice(0, 34)
}

function splitReplyClauses(replyText: string): string[] {
  return replyText
    .split(/(?:\|\|\||[。！？!?\n]+)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
}

function inferPetCategory(text: string): MemoryCategory {
  if (/討厭|不敢|怕黑|害怕/.test(text)) return 'dislike'
  if (PET_DESIRE_GOAL_RE.test(text)) return 'goal'
  if (PET_PREFERENCE_RE.test(text)) return 'preference'
  if (PET_VULNERABILITY_RE.test(text)) return 'habit'
  if (PET_PROMISE_RE.test(text)) return 'event'
  return inferMemoryCategory(text)
}

function inferPetKind(text: string, hasOpenLoop: boolean, liked = false): MemoryKind {
  if (hasOpenLoop || PET_PROMISE_RE.test(text)) return 'episode'
  if (PET_VULNERABILITY_RE.test(text) && !liked) return 'episode'
  if (PET_PREFERENCE_RE.test(text) || PET_DESIRE_GOAL_RE.test(text) || PET_VULNERABILITY_RE.test(text)) {
    return 'profile'
  }
  return 'episode'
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

    // Novelty nudge vs already stored pet memories (keeps exact duplicates from inflating)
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
 * Never touches, clusters with, or modifies `owner` memories.
 * Guards against same-day self-echo reinforcement loops and active wishlist duplicates.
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

  // Avoid duplicating an active wish that already lives in the wishlist bottle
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
    // Anti-echo guard: Aibo repeating her own memory within 18 hours (without user ★ starring)
    // must NOT self-reinforce into an echo chamber!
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
 * Idempotent across repeated runs: preserves manual/core/older memories intact and recomputes
 * in-window auto archival pet memories from scratch while retaining embeddings & mention counts.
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

  // Restore vector embeddings & mention cooldown metadata on matched rebuilt pet memories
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

