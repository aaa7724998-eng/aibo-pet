import type {
  ChatTurn,
  DynamicFormVector,
  LifeRhythmMode,
  PetSettings,
  ShiftDutyState,
} from '../types/pet'
import { clamp } from './textSimilarity'

export interface DailyNotificationItem {
  id: number
  hour: number
  minute: number
  title: string
  body: string
}

export const LIFE_RHYTHM_META: Record<
  LifeRhythmMode,
  { label: string; description: string }
> = {
  standard: {
    label: '日常作息（預設）',
    description: '依循早晚與平日／週末節奏互動與提醒',
  },
  shift_standby: {
    label: '輪班／備勤模式',
    description: '貼合 24 小時備勤、排休與日間補眠，不硬套週末作息與睡前催促',
  },
  night_owl: {
    label: '夜貓彈性作息',
    description: '深夜精神仍在、早上不隨意打擾補眠的陪伴節奏',
  },
}

export const SHIFT_DUTY_META: Record<ShiftDutyState, string> = {
  auto: '自動感應',
  on_duty: '🚨 備勤中',
  off_duty: '🌿 排休中',
}

export interface EffectiveRhythm {
  mode: LifeRhythmMode
  duty: 'standard' | 'on_duty' | 'off_duty' | 'standby_neutral' | 'night_owl'
  isRestDay: boolean
  suppressWeekendTag: boolean
  proactiveThresholdDelta: number
  contextTag: string
  badgeLabel: string
}

const ON_DUTY_RE = /備勤|值班|上哨|輪值|出勤|留守|待命|接班/g
const OFF_DUTY_RE = /退勤|下班了|排休|補眠|放假了|輪休|休假/g
const DUTY_WINDOW_MS = 18 * 3_600_000

function detectLatestDutySignal(text: string): 'on_duty' | 'off_duty' | null {
  let lastOnIdx = -1
  let lastOffIdx = -1
  for (const m of text.matchAll(ON_DUTY_RE)) {
    lastOnIdx = m.index ?? lastOnIdx
  }
  for (const m of text.matchAll(OFF_DUTY_RE)) {
    lastOffIdx = m.index ?? lastOffIdx
  }
  if (lastOnIdx === -1 && lastOffIdx === -1) return null
  return lastOffIdx > lastOnIdx ? 'off_duty' : 'on_duty'
}

export function resolveEffectiveRhythm(
  settings?: Partial<PetSettings>,
  recentTurns?: ChatTurn[],
  nowMs = Date.now()
): EffectiveRhythm {
  const mode: LifeRhythmMode = settings?.lifeRhythm ?? 'standard'
  const d = new Date(nowMs)
  const day = d.getDay()
  const hour = d.getHours()
  const isWeekend = day === 0 || day === 6

  if (mode === 'standard') {
    return {
      mode: 'standard',
      duty: 'standard',
      isRestDay: isWeekend,
      suppressWeekendTag: false,
      proactiveThresholdDelta: 0,
      contextTag: '',
      badgeLabel: '',
    }
  }

  if (mode === 'shift_standby') {
    const manualDuty = settings?.shiftDutyState ?? 'auto'
    let resolvedDuty: 'on_duty' | 'off_duty' | 'standby_neutral' = 'standby_neutral'

    if (manualDuty === 'on_duty' || manualDuty === 'off_duty') {
      resolvedDuty = manualDuty
    } else if (recentTurns && recentTurns.length > 0) {
      for (let i = recentTurns.length - 1; i >= 0; i--) {
        const turn = recentTurns[i]
        if (turn.role !== 'user' || turn.isError || turn.isPending) continue
        if (nowMs - turn.createdAt > DUTY_WINDOW_MS || turn.createdAt > nowMs + 60_000) continue
        const signal = detectLatestDutySignal(turn.bubbles.join(' '))
        if (signal) {
          resolvedDuty = signal
          break
        }
      }
    }

    if (resolvedDuty === 'on_duty') {
      return {
        mode: 'shift_standby',
        duty: 'on_duty',
        isRestDay: false,
        suppressWeekendTag: true,
        proactiveThresholdDelta: 0.08,
        contextTag: '（對方目前輪班備勤中）',
        badgeLabel: '🚨 輪班備勤 · 值班待命中（放輕打擾）',
      }
    }
    if (resolvedDuty === 'off_duty') {
      return {
        mode: 'shift_standby',
        duty: 'off_duty',
        isRestDay: true,
        suppressWeekendTag: true,
        proactiveThresholdDelta: 0,
        contextTag: '（對方目前排休補眠中）',
        badgeLabel: '🌿 輪班備勤 · 排休補眠中',
      }
    }
    return {
      mode: 'shift_standby',
      duty: 'standby_neutral',
      isRestDay: false,
      suppressWeekendTag: true,
      proactiveThresholdDelta: 0.03,
      contextTag: '（對方是輪班備勤作息）',
      badgeLabel: '🕒 輪班備勤作息（自動感應中）',
    }
  }

  return {
    mode: 'night_owl',
    duty: 'night_owl',
    isRestDay: isWeekend,
    suppressWeekendTag: false,
    proactiveThresholdDelta: hour >= 5 && hour < 11 ? 0.08 : 0,
    contextTag: '（對方習慣夜貓作息）',
    badgeLabel: '🦉 夜貓彈性作息',
  }
}

export function applyRhythmToAmbientForm(
  base: DynamicFormVector,
  rhythm: EffectiveRhythm,
  hour: number
): DynamicFormVector {
  if (rhythm.mode === 'standard') return base

  if (rhythm.duty === 'on_duty') {
    return {
      ...base,
      energy: clamp(hour >= 22 || hour < 5 ? -0.18 : 0.08, -1, 1),
      focus: clamp(Math.max(base.focus, 0.55), 0, 1),
      careNeed: clamp(base.careNeed + 0.22, 0, 1),
    }
  }
  if (rhythm.duty === 'off_duty') {
    return {
      ...base,
      mood: clamp(Math.max(base.mood, 0.28), -1, 1),
      focus: 0.1,
      curiosity: clamp(Math.max(base.curiosity, 0.45), 0, 1),
    }
  }
  if (rhythm.duty === 'standby_neutral') {
    return {
      ...base,
      focus: 0.25,
      energy: clamp(hour >= 22 || hour < 5 ? -0.2 : 0.1, -1, 1),
    }
  }

  // night_owl
  if (hour >= 22 || hour < 3) {
    return {
      ...base,
      energy: 0.15,
      curiosity: clamp(Math.max(base.curiosity, 0.45), 0, 1),
    }
  }
  if (hour >= 5 && hour < 11) {
    return {
      ...base,
      energy: -0.45,
      focus: 0.05,
    }
  }
  return base
}

export function buildRhythmDailyNotificationCopy(
  petName: string,
  bond: number,
  rhythmMode: LifeRhythmMode = 'standard',
  dutyState: ShiftDutyState = 'auto',
  fallbackBuilder: (name: string, b: number) => DailyNotificationItem[]
): DailyNotificationItem[] {
  if (rhythmMode === 'standard') {
    return fallbackBuilder(petName, bond)
  }

  const name = petName.trim() || 'Aibo'

  if (rhythmMode === 'shift_standby') {
    const midBody =
      dutyState === 'off_duty'
        ? '排休日慢慢睡到飽，醒來記得喝口水再吃東西喔。'
        : '不管現在值勤還是休息，有空檔記得吃點東西、喝口水。'
    const eveBody =
      dutyState === 'on_duty'
        ? '值勤中辛苦啦，有空的話隨時跟我說一聲就好。'
        : dutyState === 'off_duty'
          ? '排休這天過得還舒服嗎？想聊天隨時都在。'
          : '今天是備勤還是排休呢？忙完再過來找我晃晃。'
    return [
      { id: 8101, hour: 12, minute: 15, title: `${name}`, body: midBody },
      { id: 8102, hour: 19, minute: 30, title: `${name} 在角落看看你`, body: eveBody },
      {
        id: 8103,
        hour: 22,
        minute: 45,
        title: `🌙 ${name}`,
        body: '還在備勤的話辛苦了，有空檔記得歇一下；排休的話就好好躺平喔。',
      },
    ]
  }

  // night_owl
  return [
    { id: 8101, hour: 14, minute: 0, title: `${name}`, body: '醒了嗎？下午記得先吃點東西、喝口水。' },
    { id: 8102, hour: 21, minute: 30, title: `${name} 敲了你一下`, body: '晚上精神剛剛好，今晚打算忙什麼還是先放空？' },
    { id: 8103, hour: 0, minute: 30, title: `🦉 ${name}`, body: '夜貓時段陪著你，想休息的時候隨時喊我開陪睡喔。' },
  ]
}
