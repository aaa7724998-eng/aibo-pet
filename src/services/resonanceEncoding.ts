import type { DynamicFormVector, PetAppState, ResonanceState } from '../types/pet'
import { applyRhythmToAmbientForm, resolveEffectiveRhythm } from './lifeRhythm'
import { formatSleepDuration } from './sleepService'
import { clamp } from './textSimilarity'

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
export const DESIRE_REFRACTORY_MS = 48 * 3_600_000
export const PROACTIVE_FIRE_THRESHOLD = 0.54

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
  const socialPull = clamp(0.15 + Math.min(gapHours / 10, 0.72), 0.15, 0.92)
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

  if (
    hour >= 14 &&
    hasRecentHydrationActivity(state.hydration, nowMs) &&
    state.hydration.todayMl < (state.hydration.goalMl || 2000) * 0.35
  ) {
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
  const rhythm = resolveEffectiveRhythm(state.settings, state.turns, nowMs)
  const rhythmBase = applyRhythmToAmbientForm(base, rhythm, hour)
  return state.resonance?.emaForm && gapHours < 4
    ? blendEmaForm(state.resonance.emaForm, rhythmBase, 0.65)
    : rhythmBase
}

export function isAtomRefractory(
  atomId: string,
  resonance: ResonanceState | undefined,
  nowMs: number,
  refractoryMs = ATOM_REFRACTORY_MS
): boolean {
  const last = resonance?.proactiveHistory?.[atomId]
  return typeof last === 'number' && nowMs - last < refractoryMs
}

export function hasRecentHydrationActivity(
  hydration: PetAppState['hydration'],
  nowMs: number
): boolean {
  if (hydration.todayMl > 0 || (hydration.logs?.length ?? 0) > 0) return true
  for (const [dateKey, ml] of Object.entries(hydration.history ?? {})) {
    if (!(ml > 0)) continue
    const parts = dateKey.split('-').map(Number)
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) continue
    const ts = new Date(parts[0], parts[1] - 1, parts[2]).getTime()
    if (nowMs - ts >= 0 && nowMs - ts <= 3 * 86_400_000) return true
  }
  return false
}

export function buildTelemetryAtoms(state: PetAppState, nowMs: number): ResonanceAtom[] {
  const atoms: ResonanceAtom[] = []
  const resState = state.resonance
  const hour = new Date(nowMs).getHours()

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
  if (
    hour >= 14 &&
    hour <= 21 &&
    hasRecentHydrationActivity(state.hydration, nowMs) &&
    state.hydration.todayMl < waterGoal * 0.35
  ) {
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

  return atoms
}
