import type { PetAppState, ResonanceState } from '../types/pet'
import { extractEntitiesLocal } from './associativeMemory'
import { resolveEffectiveRhythm } from './lifeRhythm'
import { formatMemoryForPetPerspective, getMemorySubject } from './memoryPerspective'
import { computePetInnerDesire } from './petDesireEngine'
import {
  DESIRE_REFRACTORY_MS,
  MIN_IDLE_BEFORE_PROACTIVE_MS,
  PROACTIVE_FIRE_THRESHOLD,
  PROACTIVE_GLOBAL_COOLDOWN_MS,
  blendEmaForm,
  buildTelemetryAtoms,
  computeFormCosine,
  encodeAmbientForm,
  encodeTextDynamicForm,
  isAtomRefractory,
  type ProactiveEmergenceResult,
  type ResonanceAtom,
  type ScoredResonanceAtom,
  type TurnResonanceResult,
} from './resonanceEncoding'
import { clamp } from './textSimilarity'
import { buildVectorCalibration, computeSemanticSimilarity } from './vectorMemory'
import { computeWishSalience, isWishInBackoff } from './wishCycle'

export {
  ATOM_REFRACTORY_MS,
  DESIRE_REFRACTORY_MS,
  MIN_IDLE_BEFORE_PROACTIVE_MS,
  PROACTIVE_FIRE_THRESHOLD,
  PROACTIVE_GLOBAL_COOLDOWN_MS,
  blendEmaForm,
  computeFormCosine,
  encodeAmbientForm,
  encodeTextDynamicForm,
  neutralForm,
  type ProactiveEmergenceResult,
  type ResonanceAtom,
  type ResonanceAtomKind,
  type ScoredResonanceAtom,
  type TurnResonanceResult,
} from './resonanceEncoding'

function isDesireOrLinkedRefractory(
  desireBaseId: string,
  resState: ResonanceState | undefined,
  nowMs: number,
  wishlist?: PetAppState['wishlist']
): boolean {
  if (isAtomRefractory(desireBaseId, resState, nowMs, DESIRE_REFRACTORY_MS)) return true
  const history = resState?.proactiveHistory
  if (history) {
    const legacyPrefix = `${desireBaseId}:`
    for (const [key, ts] of Object.entries(history)) {
      if (key.startsWith(legacyPrefix) && typeof ts === 'number' && nowMs - ts < DESIRE_REFRACTORY_MS) {
        return true
      }
    }
  }
  if (desireBaseId.startsWith('desire:wish_urge_')) {
    const wishId = desireBaseId.slice('desire:wish_urge_'.length)
    const matchingWish = wishlist?.find((w) => w.id === wishId)
    if (matchingWish) {
      return isWishInBackoff(matchingWish, resState, nowMs)
    }
    if (isAtomRefractory(`wish:${wishId}`, resState, nowMs, DESIRE_REFRACTORY_MS)) return true
  }
  if (desireBaseId.startsWith('desire:food_mem_')) {
    const memId = desireBaseId.slice('desire:food_mem_'.length)
    if (isAtomRefractory(`memory:${memId}`, resState, nowMs, DESIRE_REFRACTORY_MS)) return true
  }
  if (desireBaseId.startsWith('desire:goal_mem_')) {
    const memId = desireBaseId.slice('desire:goal_mem_'.length)
    if (isAtomRefractory(`memory:${memId}`, resState, nowMs, DESIRE_REFRACTORY_MS)) return true
  }
  return false
}

/**
 * Projects all active memories, open loops, live telemetry pulses, wishes, and recent outings
 * into ONE unified field of ResonanceAtoms sharing the same 256+8 representation.
 */
export function buildResonanceField(state: PetAppState, nowMs = Date.now()): ResonanceAtom[] {
  const atoms: ResonanceAtom[] = [...buildTelemetryAtoms(state, nowMs)]
  const resState = state.resonance
  const hour = new Date(nowMs).getHours()
  const w = state.weather.current

  const petName = state.pet.name.trim() || 'Aibo'
  const ownerTag = state.pet.ownerName.trim() ? `對方（${state.pet.ownerName.trim()}）` : '對方'
  const perspectiveOpts = { ownerName: state.pet.ownerName }
  for (const m of state.memories) {
    if (m.supersededById) continue
    const isDueLoop =
      typeof m.openLoopDueAt === 'number' &&
      !m.openLoopResolvedAt &&
      m.openLoopDueAt <= nowMs &&
      nowMs - m.openLoopDueAt <= 48 * 3_600_000

    const id = `${isDueLoop ? 'open_loop' : 'memory'}:${m.id}`
    const ref = isAtomRefractory(id, resState, nowMs)
    const recentlyMentioned =
      typeof m.lastMentionedAt === 'number' && nowMs - m.lastMentionedAt < 4 * 3_600_000

    const f = encodeTextDynamicForm(m.text, nowMs)
    if (isDueLoop) {
      f.urgency = 0.96
      f.socialPull = Math.max(f.socialPull, 0.8)
    }
    f.novelty = ref || recentlyMentioned ? -0.75 : clamp(0.85 - (m.mentionCount ?? 0) * 0.08, 0.25, 0.9)

    const subject = getMemorySubject(m)
    const perspectiveText = formatMemoryForPetPerspective(m, perspectiveOpts)
    const narrative = isDueLoop
      ? subject === 'pet'
        ? `你（${petName}自己）之前答應過${ownerTag}、快到時間的事：「${perspectiveText}」`
        : `${ownerTag}之前提過、快到時間的事：${perspectiveText}`
      : subject === 'pet'
        ? `你（${petName}自己）曾說過自己的喜好或念頭：「${perspectiveText}」`
        : perspectiveText

    const outOfTimeWindow =
      (/夕陽|黃昏|落日|日落/.test(m.text) && (hour >= 18 || hour < 5 || w?.isDay === false)) ||
      (/日出|晨跑|一早|早起|早上|剛醒|醒來|起床|早餐/.test(m.text) && (hour >= 11 || hour < 4)) ||
      (/看星星|夜景|夜市|宵夜/.test(m.text) && (w?.isDay === true || (hour >= 6 && hour < 17)))

    atoms.push({
      id,
      kind: isDueLoop ? 'open_loop' : 'memory',
      label: subject === 'pet' ? `我曾說：${m.text.slice(0, 20)}` : m.text.slice(0, 24),
      narrative,
      form: f,
      embedding: m.embedding,
      entities: m.entities && m.entities.length > 0 ? m.entities : extractEntitiesLocal(m.text, 4),
      salience: outOfTimeWindow ? 0.15 : isDueLoop ? 0.96 : m.source === 'manual' ? 0.76 : 0.64,
      inRefractory: ref || recentlyMentioned || outOfTimeWindow,
    })
  }

  for (const wish of state.wishlist.filter((wItem) => !wItem.done).slice(0, 8)) {
    const id = `wish:${wish.id}`
    const ref = isWishInBackoff(wish, resState, nowMs)
    const isSunsetOutOfWindow =
      /夕陽|黃昏|落日|日落/.test(wish.text) && (hour >= 18 || hour < 5 || w?.isDay === false)
    const isMorningOutOfWindow = /日出|晨跑|早餐/.test(wish.text) && (hour >= 11 || hour < 4)
    const isNightOutOfWindow =
      /看星星|夜景|夜市|宵夜/.test(wish.text) && (w?.isDay === true || (hour >= 6 && hour < 17))
    const outOfWindow = isSunsetOutOfWindow || isMorningOutOfWindow || isNightOutOfWindow

    const f = encodeTextDynamicForm(wish.text, nowMs)
    f.curiosity = Math.max(f.curiosity, 0.68)
    f.socialPull = Math.max(f.socialPull, 0.55)
    f.novelty = ref || outOfWindow ? -0.75 : 0.72
    atoms.push({
      id,
      kind: 'wish',
      label: `願望：${wish.text.slice(0, 20)}`,
      narrative: `願望瓶裡寫著「${wish.text}」`,
      form: f,
      entities: extractEntitiesLocal(wish.text, 4),
      salience: computeWishSalience(wish, outOfWindow),
      inRefractory: ref || outOfWindow,
    })
  }

  for (const card of state.outing.postcards.slice(0, 5)) {
    if (nowMs - card.createdAt > 14 * 86_400_000) continue
    const id = `postcard:${card.id}`
    const ref = isAtomRefractory(id, resState, nowMs)
    const f = encodeTextDynamicForm(`${card.placeLabel} ${card.caption}`, nowMs)
    f.curiosity = Math.max(f.curiosity, 0.72)
    f.mood = Math.max(f.mood, 0.35)
    f.novelty = ref ? -0.75 : 0.65
    atoms.push({
      id,
      kind: 'postcard',
      label: `去過「${card.placeLabel}」`,
      narrative: `前陣子去「${card.placeLabel}」拍的明信片`,
      form: f,
      entities: extractEntitiesLocal(card.placeLabel, 3),
      salience: 0.58,
      inRefractory: ref,
    })
  }

  const innerDesire = computePetInnerDesire(state, nowMs)
  const desireId = `desire:${innerDesire.primary.id}`
  const desireRef = isDesireOrLinkedRefractory(desireId, resState, nowMs, state.wishlist)
  const desireForm = encodeTextDynamicForm(innerDesire.primary.title, nowMs)
  desireForm.curiosity = Math.max(desireForm.curiosity, 0.66)
  desireForm.socialPull = Math.max(desireForm.socialPull, 0.62)
  desireForm.mood = Math.max(desireForm.mood, 0.25)
  desireForm.novelty = desireRef ? -0.75 : 0.74
  atoms.push({
    id: desireId,
    kind: 'desire',
    label: `${innerDesire.primary.emoji} ${innerDesire.primary.title}`,
    narrative: innerDesire.primary.proactiveNarrative,
    form: desireForm,
    entities: innerDesire.primary.entities,
    salience: innerDesire.primary.salience,
    inRefractory: desireRef,
  })

  return atoms
}

/**
 * Passive Turn Resonance:
 * Encodes the user's message into the unified 256+8 form (with EMA emotional inertia)
 * and resonates across all live telemetry, memories, wishes, and tools in < 1ms.
 */
export function resonateWithTurn(params: {
  state: PetAppState
  userText: string
  queryVector?: number[] | null
  nowMs?: number
}): TurnResonanceResult {
  const { state, userText, queryVector = null, nowMs = Date.now() } = params
  const instantForm = encodeTextDynamicForm(userText, nowMs)
  const turnForm = blendEmaForm(state.resonance?.emaForm, instantForm, 0.65)
  const atoms = buildResonanceField(state, nowMs)
  const vecCal = buildVectorCalibration(atoms.map((a) => a.embedding))

  const scored: ScoredResonanceAtom[] = atoms.map((atom) => {
    const rawFormCos = computeFormCosine(turnForm, atom.form)
    const formScore = Math.max(0, rawFormCos)
    const semanticScore = queryVector ? computeSemanticSimilarity(queryVector, atom.embedding, vecCal) : 0
    const noveltyFactor = atom.inRefractory ? 0.35 : 1
    const combined =
      (semanticScore > 0
        ? semanticScore * 0.62 + formScore * 0.38
        : formScore * 0.78 + atom.salience * 0.22) * noveltyFactor
    return {
      atom,
      score: Number(clamp(combined, 0, 1).toFixed(3)),
      formScore: Number(formScore.toFixed(3)),
      semanticScore: Number(semanticScore.toFixed(3)),
    }
  })

  scored.sort((a, b) => b.score - a.score)
  const topAtoms = scored.slice(0, 4)

  const implicitPulses = topAtoms
    .filter(
      (s) =>
        s.atom.kind === 'telemetry' &&
        !s.atom.inRefractory &&
        s.formScore >= 0.68 &&
        s.score >= 0.64
    )
    .slice(0, 2)

  let implicitContextNote = ''
  if (
    implicitPulses.length > 0 &&
    (turnForm.careNeed >= 0.5 || turnForm.energy <= -0.35 || turnForm.mood <= -0.3)
  ) {
    const joined = implicitPulses.map((p) => p.atom.narrative).join('，加上')
    implicitContextNote = `你隱約感覺到他狀態跟這些有關：${joined}`.slice(0, 88)
  }

  const toolFormBoosts: Record<string, number> = {}
  if (turnForm.focus >= 0.65) toolFormBoosts.start_pomodoro = 0.1
  if (turnForm.careNeed >= 0.65 && turnForm.energy <= -0.3) toolFormBoosts.query_life_history = 0.08
  if (turnForm.curiosity >= 0.65) toolFormBoosts.add_wish = 0.08
  if (turnForm.urgency >= 0.6) toolFormBoosts.set_reminder_loop = 0.1

  return {
    turnForm,
    topAtoms,
    implicitContextNote,
    toolFormBoosts,
  }
}

/**
 * Autonomous Proactive Topic Emergence (Threshold Firing with 3 Cat Brakes).
 */
export function evaluateProactiveEmergence(params: {
  state: PetAppState
  nowMs?: number
  force?: boolean
}): ProactiveEmergenceResult {
  const { state, nowMs = Date.now(), force = false } = params
  const ambientForm = encodeAmbientForm(state, nowMs)
  const atoms = buildResonanceField(state, nowMs)
  const res = state.resonance
  const rhythm = resolveEffectiveRhythm(state.settings, state.turns, nowMs)
  const effectiveThreshold = Number(
    clamp(PROACTIVE_FIRE_THRESHOLD + rhythm.proactiveThresholdDelta, 0.45, 0.85).toFixed(3)
  )

  const scored: ScoredResonanceAtom[] = atoms
    .map((atom) => {
      const formScore = Math.max(0, computeFormCosine(ambientForm, atom.form))
      const noveltyMult = atom.inRefractory ? 0.18 : 0.7 + Math.max(0, atom.form.novelty) * 0.3
      const urgencyBonus = atom.kind === 'open_loop' ? 0.22 : atom.kind === 'telemetry' ? 0.08 : 0
      const score = clamp(formScore * 0.68 + atom.salience * 0.24 + urgencyBonus, 0, 1) * noveltyMult
      return {
        atom,
        score: Number(score.toFixed(3)),
        formScore: Number(formScore.toFixed(3)),
        semanticScore: 0,
      }
    })
    .sort((a, b) => b.score - a.score)

  const topAtoms = scored.slice(0, 4)
  const freshTop = topAtoms.filter((s) => !s.atom.inRefractory)
  const lead = freshTop[0] ?? topAtoms[0]
  const second = freshTop[1]

  const lastChatAt = state.pet.lastChatAt ?? state.pet.lastInteractionAt
  const idleMs = Math.max(0, nowMs - lastChatAt)
  const gapBonus = Math.min(0.14, (idleMs / (8 * 3_600_000)) * 0.14)
  const clusterBoost = second && second.score >= 0.45 ? 0.06 : 0
  const pressure = lead ? Number(clamp(lead.score + gapBonus + clusterBoost, 0, 1).toFixed(3)) : 0

  const buildSeeds = () => {
    if (!lead) {
      return { topicSeed: '', homeWhisper: '', nativeSeedText: '', firedAtomIds: [] as string[] }
    }
    const leadEntities = lead.atom.entities ?? []
    const sharesEntityWithLead =
      Boolean(second) &&
      (second?.score ?? 0) >= 0.55 &&
      (second?.atom.entities ?? []).some((e) =>
        leadEntities.some(
          (le) => le === e || (e.length >= 2 && le.includes(e)) || (le.length >= 2 && e.includes(le))
        )
      )
    const cluster = sharesEntityWithLead && second ? [lead, second] : [lead]
    const parts = cluster.map((c) => c.atom.narrative)
    const topicSeed = `${parts.join('，順帶也聯想到')}。用你平常最自然的語氣順口開個話題就好。`
    const homeWhisper =
      lead.atom.kind === 'open_loop'
        ? `對了，${lead.atom.label}還順利嗎？`
        : lead.atom.kind === 'telemetry'
          ? `${lead.atom.label}，要記得照顧自己喔`
          : lead.atom.kind === 'desire'
            ? `欸，我現在有點${lead.atom.label.replace(/^[^\u4e00-\u9fff]+/, '')}…`
            : `剛剛突然想到「${lead.atom.label}」…`
    const nativeSeedText = parts.join('；').slice(0, 58)
    return {
      topicSeed,
      homeWhisper: homeWhisper.slice(0, 36),
      nativeSeedText,
      firedAtomIds: cluster.map((c) => c.atom.id),
    }
  }

  const seeds = buildSeeds()

  if (!lead) {
    return {
      shouldFire: false,
      blockedReason: 'empty_field',
      pressure: 0,
      threshold: effectiveThreshold,
      ambientForm,
      topAtoms: [],
      ...seeds,
    }
  }

  if (!force && (res?.unansweredProactiveCount ?? 0) >= 1) {
    return {
      shouldFire: false,
      blockedReason: 'waiting_for_user_reply',
      pressure,
      threshold: effectiveThreshold,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  if (!force && typeof res?.lastProactiveAt === 'number' && nowMs - res.lastProactiveAt < PROACTIVE_GLOBAL_COOLDOWN_MS) {
    return {
      shouldFire: false,
      blockedReason: 'global_cooldown',
      pressure,
      threshold: effectiveThreshold,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  const isUrgentLoop = lead.atom.kind === 'open_loop' && !lead.atom.inRefractory
  if (!force && !isUrgentLoop && idleMs < MIN_IDLE_BEFORE_PROACTIVE_MS) {
    return {
      shouldFire: false,
      blockedReason: 'too_recent_chat',
      pressure,
      threshold: effectiveThreshold,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  if (!force && (pressure < effectiveThreshold || lead.atom.inRefractory)) {
    return {
      shouldFire: false,
      blockedReason: 'below_threshold',
      pressure,
      threshold: effectiveThreshold,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  return {
    shouldFire: true,
    pressure,
    threshold: effectiveThreshold,
    ambientForm,
    topAtoms,
    ...seeds,
  }
}
