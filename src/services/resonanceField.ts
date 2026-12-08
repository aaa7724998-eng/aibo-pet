import type { DynamicFormVector, PetAppState, ResonanceState } from '../types/pet'
import { extractEntitiesLocal } from './associativeMemory'
import { formatMemoryForPetPerspective, getMemorySubject } from './memoryPerspective'
import { computePetInnerDesire } from './petDesireEngine'
import { formatSleepDuration } from './sleepService'
import { cosineSimilarity } from './vectorMemory'

export type ResonanceAtomKind =
  | 'memory'
  | 'open_loop'
  | 'telemetry'
  | 'wish'
  | 'diary'
  | 'postcard'
  | 'desire'

export interface ResonanceAtom {
  id: string
  kind: ResonanceAtomKind
  label: string
  /** Natural Taiwanese snippet suitable for subtle narrative weaving */
  narrative: string
  form: DynamicFormVector
  embedding?: number[]
  entities: string[]
  /** Base salience 0..1 */
  salience: number
  /** Whether this atom is currently in refractory cooldown */
  inRefractory: boolean
}

export interface ScoredResonanceAtom {
  atom: ResonanceAtom
  score: number
  formScore: number
  semanticScore: number
}

export interface TurnResonanceResult {
  turnForm: DynamicFormVector
  topAtoms: ScoredResonanceAtom[]
  /** Natural <= 80 char whisper when unspoken life telemetry / memories resonate with user's vibe */
  implicitContextNote: string
  /** Small form-affinity boosts for tool routing (toolId -> 0..0.18) */
  toolFormBoosts: Record<string, number>
}

export interface ProactiveEmergenceResult {
  shouldFire: boolean
  blockedReason?: 'waiting_for_user_reply' | 'global_cooldown' | 'too_recent_chat' | 'below_threshold' | 'empty_field'
  pressure: number
  threshold: number
  ambientForm: DynamicFormVector
  topAtoms: ScoredResonanceAtom[]
  /** Natural inner-thought seed fed ONLY into Voice Cortex to speak a spontaneous opener */
  topicSeed: string
  /** Concise 1-liner for the Home Live2D stage whisper bubble */
  homeWhisper: string
  /** Compact <= 58-char seed synced to Android PetBackgroundWorker */
  nativeSeedText: string
  firedAtomIds: string[]
}

export const PROACTIVE_GLOBAL_COOLDOWN_MS = 3 * 3_600_000
export const MIN_IDLE_BEFORE_PROACTIVE_MS = 25 * 60_000
export const ATOM_REFRACTORY_MS = 16 * 3_600_000
export const PROACTIVE_FIRE_THRESHOLD = 0.54

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function neutralForm(): DynamicFormVector {
  return {
    energy: 0,
    mood: 0.1,
    careNeed: 0.15,
    focus: 0.1,
    curiosity: 0.25,
    socialPull: 0.2,
    urgency: 0.1,
    novelty: 0.6,
  }
}

function formToTuple(f: DynamicFormVector): number[] {
  return [
    f.energy,
    f.mood,
    f.careNeed,
    f.focus,
    f.curiosity,
    f.socialPull,
    f.urgency,
    f.novelty * 0.5,
  ]
}

export function computeFormCosine(a: DynamicFormVector, b: DynamicFormVector): number {
  const va = formToTuple(a)
  const vb = formToTuple(b)
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < va.length; i++) {
    dot += va[i] * vb[i]
    na += va[i] * va[i]
    nb += vb[i] * vb[i]
  }
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/**
 * Exponential moving average blending previous conversational form with the latest turn
 * so emotional inertia feels natural instead of snapping instantaneously.
 */
export function blendEmaForm(
  prev: DynamicFormVector | undefined,
  curr: DynamicFormVector,
  alpha = 0.6
): DynamicFormVector {
  if (!prev) return curr
  const w = clamp(alpha, 0.1, 0.95)
  const b = (k: keyof DynamicFormVector) => Number((prev[k] * (1 - w) + curr[k] * w).toFixed(3))
  return {
    energy: clamp(b('energy'), -1, 1),
    mood: clamp(b('mood'), -1, 1),
    careNeed: clamp(b('careNeed'), 0, 1),
    focus: clamp(b('focus'), 0, 1),
    curiosity: clamp(b('curiosity'), 0, 1),
    socialPull: clamp(b('socialPull'), 0, 1),
    urgency: clamp(b('urgency'), 0, 1),
    novelty: clamp(b('novelty'), -1, 1),
  }
}

/**
 * Deterministic 0ms encoder projecting any Taiwanese text into the 8-dim Dynamic Form space.
 */
export function encodeTextDynamicForm(text: string, nowMs = Date.now()): DynamicFormVector {
  const s = text.trim()
  const hour = new Date(nowMs).getHours()
  let energy = hour >= 23 || hour < 5 ? -0.35 : hour >= 7 && hour < 12 ? 0.25 : 0.05
  let mood = 0.1
  let careNeed = 0.1
  let focus = 0.1
  let curiosity = 0.2
  let socialPull = 0.2
  let urgency = 0.1

  if (/好累|累死|好睏|想睡|沒精神|撐不住|熬夜|失眠|爆肝|沒電|虛脫|不想動|好懶/.test(s)) {
    energy -= 0.72
    careNeed += 0.62
    mood -= 0.28
  }
  if (/精神很好|睡飽|早安|元氣|充滿電|神清氣爽/.test(s)) {
    energy += 0.58
    mood += 0.35
  }
  if (/好煩|煩死|壓力|崩潰|焦慮|難過|低落|委屈|生氣|氣死|討厭|憂鬱|心累|鬱悶|感冒|頭痛|胃痛|不舒服/.test(s)) {
    mood -= 0.72
    careNeed += 0.68
    energy -= 0.25
  }
  if (/開心|超爽|耶|太棒|哈哈|笑死|好讚|幸福|喜歡|期待|終於|成功|拿到|順利/.test(s)) {
    mood += 0.65
    curiosity += 0.22
  }
  if (/工作|上班|加班|寫程式|報告|讀書|念書|開會|專案|考試|專注|趕工|提案|簡報|面試/.test(s)) {
    focus += 0.72
    urgency += 0.25
  }
  if (/想去|出去玩|旅行|散步|看海|展覽|電影|咖啡|拉麵|美食|好吃|有趣|新發現|拍照|查一下/.test(s)) {
    curiosity += 0.68
    mood += 0.18
  }
  if (/想你|陪我|寂寞|無聊|你在嗎|聊聊天|抱抱|摸摸/.test(s)) {
    socialPull += 0.72
  }
  if (/明天|今晚|待會|馬上|快到|急|提醒|記得|下雨|變冷|降溫/.test(s)) {
    urgency += 0.55
  }

  return {
    energy: clamp(energy, -1, 1),
    mood: clamp(mood, -1, 1),
    careNeed: clamp(careNeed, 0, 1),
    focus: clamp(focus, 0, 1),
    curiosity: clamp(curiosity, 0, 1),
    socialPull: clamp(socialPull, 0, 1),
    urgency: clamp(urgency, 0, 1),
    novelty: 0.65,
  }
}

/**
 * Encodes the current ambient living state (time of day, silence gap, sleep, hydration,
 * weather, focus, and bond stage) into the unified 8-dim form Φ_now(t).
 */
export function encodeAmbientForm(state: PetAppState, nowMs = Date.now()): DynamicFormVector {
  const d = new Date(nowMs)
  const hour = d.getHours()
  const isWeekend = d.getDay() === 0 || d.getDay() === 6
  const lastChatAt = state.pet.lastChatAt ?? state.pet.lastInteractionAt
  const gapHours = Math.max(0, (nowMs - lastChatAt) / 3_600_000)

  let energy = hour >= 22 || hour < 5 ? -0.55 : hour >= 6 && hour < 11 ? 0.35 : 0.1
  let mood = isWeekend ? 0.28 : 0.05
  let careNeed = 0.15
  let focus = !isWeekend && hour >= 9 && hour <= 18 ? 0.45 : 0.1
  let curiosity = isWeekend || (hour >= 17 && hour <= 21) ? 0.5 : 0.25
  let socialPull = clamp(0.15 + Math.min(gapHours / 10, 0.72), 0.15, 0.92)
  let urgency = 0.15

  const latestSleep = state.sleep.sessions[0]
  if (latestSleep && nowMs - latestSleep.endTimeMs < 24 * 3_600_000) {
    if (latestSleep.durationMin < 360) {
      energy -= 0.45
      careNeed += 0.55
      urgency += 0.2
    } else if (latestSleep.durationMin >= 450) {
      energy += 0.25
      mood += 0.15
    }
  }

  if (hour >= 14 && state.hydration.todayMl < (state.hydration.goalMl || 2000) * 0.35) {
    careNeed += 0.35
  }

  const w = state.weather.current
  if (w && nowMs - w.updatedAt < 6 * 3_600_000) {
    if (w.condition === 'rainy' || w.condition === 'storm' || w.precipProbPct >= 60) {
      careNeed += 0.35
      mood -= 0.18
      urgency += 0.25
    }
    if (w.temperatureC <= 16) {
      careNeed += 0.3
      urgency += 0.2
    }
  }

  if (state.pomodoro.todaySessions >= 2) {
    focus += 0.25
    careNeed += 0.2
  }

  // Gently blend with recent conversational EMA so the field remembers recent emotional tone
  const base: DynamicFormVector = {
    energy: clamp(energy, -1, 1),
    mood: clamp(mood, -1, 1),
    careNeed: clamp(careNeed, 0, 1),
    focus: clamp(focus, 0, 1),
    curiosity: clamp(curiosity, 0, 1),
    socialPull: clamp(socialPull, 0, 1),
    urgency: clamp(urgency, 0, 1),
    novelty: 0.7,
  }
  return state.resonance?.emaForm && gapHours < 4
    ? blendEmaForm(state.resonance.emaForm, base, 0.65)
    : base
}

function isAtomRefractory(atomId: string, resonance: ResonanceState | undefined, nowMs: number): boolean {
  const last = resonance?.proactiveHistory?.[atomId]
  return typeof last === 'number' && nowMs - last < ATOM_REFRACTORY_MS
}

/**
 * Projects all active memories, open loops, live telemetry pulses, wishes, and recent outings
 * into ONE unified field of ResonanceAtoms sharing the same 256+8 representation.
 */
export function buildResonanceField(state: PetAppState, nowMs = Date.now()): ResonanceAtom[] {
  const atoms: ResonanceAtom[] = []
  const resState = state.resonance
  const hour = new Date(nowMs).getHours()

  // 1. Live Telemetry Pulses (only emitted when genuinely noteworthy)
  const latestSleep = state.sleep.sessions[0]
  if (latestSleep && nowMs - latestSleep.endTimeMs < 20 * 3_600_000 && latestSleep.durationMin < 360) {
    const id = `telemetry:sleep_short:${latestSleep.id}`
    const dur = formatSleepDuration(latestSleep.durationMin)
    const ref = isAtomRefractory(id, resState, nowMs)
    atoms.push({
      id,
      kind: 'telemetry',
      label: `昨晚只睡 ${dur}`,
      narrative: `昨晚只睡了 ${dur}，應該有點累`,
      form: {
        energy: -0.9,
        mood: -0.3,
        careNeed: 0.9,
        focus: 0.1,
        curiosity: 0.05,
        socialPull: 0.45,
        urgency: 0.65,
        novelty: ref ? -0.7 : 0.85,
      },
      entities: ['睡覺', '熬夜', '累'],
      salience: 0.88,
      inRefractory: ref,
    })
  }

  const w = state.weather.current
  if (w && nowMs - w.updatedAt < 6 * 3_600_000) {
    if (w.condition === 'rainy' || w.condition === 'storm' || w.precipProbPct >= 60) {
      const id = `telemetry:weather_rain:${w.city}:${new Date(nowMs).toDateString()}`
      const ref = isAtomRefractory(id, resState, nowMs)
      atoms.push({
        id,
        kind: 'telemetry',
        label: `${w.city}下雨（${Math.round(w.temperatureC)}°C）`,
        narrative: `${w.city}外面正在下雨（${Math.round(w.temperatureC)}°C），出門記得帶傘`,
        form: {
          energy: -0.25,
          mood: -0.25,
          careNeed: 0.78,
          focus: 0.15,
          curiosity: 0.2,
          socialPull: 0.5,
          urgency: 0.72,
          novelty: ref ? -0.7 : 0.8,
        },
        entities: [w.city, '下雨', '天氣', '雨傘'],
        salience: 0.82,
        inRefractory: ref,
      })
    } else if (w.temperatureC <= 16) {
      const id = `telemetry:weather_cold:${w.city}:${new Date(nowMs).toDateString()}`
      const ref = isAtomRefractory(id, resState, nowMs)
      atoms.push({
        id,
        kind: 'telemetry',
        label: `${w.city}偏冷 ${Math.round(w.temperatureC)}°C`,
        narrative: `${w.city}現在只有 ${Math.round(w.temperatureC)}°C 有點冷`,
        form: {
          energy: -0.2,
          mood: -0.1,
          careNeed: 0.75,
          focus: 0.1,
          curiosity: 0.25,
          socialPull: 0.55,
          urgency: 0.65,
          novelty: ref ? -0.7 : 0.75,
        },
        entities: [w.city, '變冷', '天氣', '外套'],
        salience: 0.78,
        inRefractory: ref,
      })
    }
  }

  const waterGoal = state.hydration.goalMl || 2000
  if (hour >= 14 && hour <= 21 && state.hydration.todayMl < waterGoal * 0.35) {
    const id = `telemetry:hydration_low:${state.hydration.dateKey}`
    const ref = isAtomRefractory(id, resState, nowMs)
    atoms.push({
      id,
      kind: 'telemetry',
      label: `今天只喝了 ${state.hydration.todayMl}ml 水`,
      narrative: `已經下午了但今天才喝了 ${state.hydration.todayMl}ml 水`,
      form: {
        energy: -0.2,
        mood: 0,
        careNeed: 0.82,
        focus: 0.35,
        curiosity: 0.1,
        socialPull: 0.4,
        urgency: 0.58,
        novelty: ref ? -0.7 : 0.7,
      },
      entities: ['喝水', '口渴'],
      salience: 0.72,
      inRefractory: ref,
    })
  }

  if (state.pomodoro.todaySessions >= 2) {
    const id = `telemetry:focus_proud:${state.pomodoro.dateKey}`
    const ref = isAtomRefractory(id, resState, nowMs)
    atoms.push({
      id,
      kind: 'telemetry',
      label: `今天已專注 ${state.pomodoro.todayMinutes} 分鐘`,
      narrative: `今天已經專注了 ${state.pomodoro.todaySessions} 次共 ${state.pomodoro.todayMinutes} 分鐘，很拼`,
      form: {
        energy: -0.3,
        mood: 0.45,
        careNeed: 0.55,
        focus: 0.85,
        curiosity: 0.2,
        socialPull: 0.45,
        urgency: 0.4,
        novelty: ref ? -0.7 : 0.72,
      },
      entities: ['專注', '番茄鐘', '休息'],
      salience: 0.7,
      inRefractory: ref,
    })
  }

  // 2. Open Loops & Long-Term Memories (perspective-aligned so proactive openers never flip pronouns)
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
        ? `你之前答應過快到時間的事「${perspectiveText}」`
        : `之前提過快到時間的事「${perspectiveText}」`
      : subject === 'pet'
        ? `你之前說過：${perspectiveText}`
        : perspectiveText

    const outOfTimeWindow =
      (/夕陽|黃昏|落日|日落/.test(m.text) && (hour >= 18 || hour < 5 || w?.isDay === false)) ||
      (/日出|晨跑/.test(m.text) && (hour >= 11 || hour < 4))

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

  // 3. Active Wishes (with time-of-day commonsense gating so night time never proposes watching sunset)
  for (const wish of state.wishlist.filter((wItem) => !wItem.done).slice(0, 8)) {
    const id = `wish:${wish.id}`
    const ref = isAtomRefractory(id, resState, nowMs)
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
      salience: outOfWindow ? 0.15 : 0.66,
      inRefractory: ref || outOfWindow,
    })
  }

  // 4. Recent Postcards (last 5)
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

  // 5. Pet Inner Agency & Craving Atom (lets Aibo spontaneously bring up what SHE wants!)
  const innerDesire = computePetInnerDesire(state, nowMs)
  const desireId = `desire:${innerDesire.primary.id}:${innerDesire.slotKey}`
  const desireRef = isAtomRefractory(desireId, resState, nowMs)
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

  const scored: ScoredResonanceAtom[] = atoms.map((atom) => {
    const rawFormCos = computeFormCosine(turnForm, atom.form)
    const formScore = Math.max(0, rawFormCos)
    let semanticScore = 0
    if (queryVector && atom.embedding && atom.embedding.length === queryVector.length) {
      const rawCos = cosineSimilarity(queryVector, atom.embedding)
      semanticScore = Math.max(0, Math.min(1, (rawCos - 0.62) / 0.24))
    }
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

  // Implicit Resonance Note: surfaces unspoken telemetry pulses (sleep/rain/water/focus)
  // when the user's affective form resonates strongly (even with zero explicit keywords!)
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
  if (implicitPulses.length > 0 && (turnForm.careNeed >= 0.5 || turnForm.energy <= -0.35 || turnForm.mood <= -0.3)) {
    const joined = implicitPulses.map((p) => p.atom.narrative).join('，加上')
    implicitContextNote = `你隱約感覺到他狀態跟這些有關：${joined}`.slice(0, 88)
  }

  // Form-based soft boosts for Semantic Tool Router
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
 * Autonomous Proactive Topic Emergence (Threshold Firing with 3 Cat Brakes):
 * Evaluates Φ_now(t) against the unified field to decide whether Aibo genuinely has
 * something resonant to bring up right now—and NEVER nags when the user hasn't replied.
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
        leadEntities.some((le) => le === e || (e.length >= 2 && le.includes(e)) || (le.length >= 2 && e.includes(le)))
      )
    const cluster = sharesEntityWithLead && second ? [lead, second] : [lead]
    const parts = cluster.map((c) => c.atom.narrative)
    const topicSeed = `你剛心裡突然想到：${parts.join('，剛好也想到')}。自然開個頭聊一句就好。`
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
      threshold: PROACTIVE_FIRE_THRESHOLD,
      ambientForm,
      topAtoms: [],
      ...seeds,
    }
  }

  // Brake 1: No-Nag Backoff — never double-text if user hasn't replied to the last proactive opener
  if (!force && (res?.unansweredProactiveCount ?? 0) >= 1) {
    return {
      shouldFire: false,
      blockedReason: 'waiting_for_user_reply',
      pressure,
      threshold: PROACTIVE_FIRE_THRESHOLD,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  // Brake 2: Global cooldown (3h between proactive openers)
  if (!force && typeof res?.lastProactiveAt === 'number' && nowMs - res.lastProactiveAt < PROACTIVE_GLOBAL_COOLDOWN_MS) {
    return {
      shouldFire: false,
      blockedReason: 'global_cooldown',
      pressure,
      threshold: PROACTIVE_FIRE_THRESHOLD,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  // Brake 3: Don't interrupt an active chat (wait >= 25m unless due open loop)
  const isUrgentLoop = lead.atom.kind === 'open_loop' && !lead.atom.inRefractory
  if (!force && !isUrgentLoop && idleMs < MIN_IDLE_BEFORE_PROACTIVE_MS) {
    return {
      shouldFire: false,
      blockedReason: 'too_recent_chat',
      pressure,
      threshold: PROACTIVE_FIRE_THRESHOLD,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  // Threshold Firing Check
  if (!force && (pressure < PROACTIVE_FIRE_THRESHOLD || lead.atom.inRefractory)) {
    return {
      shouldFire: false,
      blockedReason: 'below_threshold',
      pressure,
      threshold: PROACTIVE_FIRE_THRESHOLD,
      ambientForm,
      topAtoms,
      ...seeds,
    }
  }

  return {
    shouldFire: true,
    pressure,
    threshold: PROACTIVE_FIRE_THRESHOLD,
    ambientForm,
    topAtoms,
    ...seeds,
  }
}
