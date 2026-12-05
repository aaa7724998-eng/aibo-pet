import type { ExpressionId, HydrationState, PomodoroState } from '../types/pet'
import { uid } from '../utils/id'
import { getBondStage } from './bondStages'
import { getLocalDateKey } from './storage'

export const DRINK_PRESETS = [
  { id: 'sip', emoji: '💧', label: '一口水', ml: 150 },
  { id: 'cup', emoji: '🥤', label: '一杯開水', ml: 250 },
  { id: 'tea', emoji: '🍵', label: '溫茶', ml: 350 },
  { id: 'bottle', emoji: '🍶', label: '大水壺', ml: 500 },
] as const

export const WATER_GOAL_PRESETS = [1500, 2000, 2500, 3000] as const

export const POMO_TASK_PRESETS = ['寫程式', '讀書', '整理資料', '放空創作'] as const

function getPrevDateKey(now: Date): string {
  const d = new Date(now)
  d.setDate(d.getDate() - 1)
  return getLocalDateKey(d)
}

function pruneHistory(history: Record<string, number>): Record<string, number> {
  const keys = Object.keys(history)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort()
    .slice(-14)
  const out: Record<string, number> = {}
  for (const k of keys) out[k] = history[k]
  return out
}

export function ensureHydrationToday(state: HydrationState, now = new Date()): HydrationState {
  const key = getLocalDateKey(now)
  if (state.dateKey === key) return state
  const nextHistory = { ...(state.history ?? {}) }
  if (state.dateKey && state.todayMl > 0) {
    nextHistory[state.dateKey] = state.todayMl
  }
  return {
    ...state,
    dateKey: key,
    todayMl: 0,
    cupsToday: 0,
    logs: [],
    history: pruneHistory(nextHistory),
  }
}

export function addWaterIntake(
  state: HydrationState,
  ml: number,
  label = '一杯水',
  now = new Date()
): { next: HydrationState; hitGoalNow: boolean } {
  const synced = ensureHydrationToday(state, now)
  const wasReached = synced.todayMl >= synced.goalMl
  const nextMl = synced.todayMl + ml
  const hitGoalNow = !wasReached && nextMl >= synced.goalMl

  const prevKey = getPrevDateKey(now)
  let streakDays = synced.streakDays ?? 0
  let lastGoalDate = synced.lastGoalDate
  if (hitGoalNow && lastGoalDate !== synced.dateKey) {
    streakDays = lastGoalDate === prevKey ? streakDays + 1 : 1
    lastGoalDate = synced.dateKey
  }

  const nextLogs = [
    { id: uid('w'), ml, label, timestamp: now.getTime() },
    ...(synced.logs ?? []),
  ].slice(0, 25)

  const nextHistory = pruneHistory({
    ...(synced.history ?? {}),
    [synced.dateKey]: nextMl,
  })

  const next: HydrationState = {
    ...synced,
    todayMl: nextMl,
    cupsToday: synced.cupsToday + 1,
    lastDrinkAt: now.getTime(),
    logs: nextLogs,
    history: nextHistory,
    streakDays,
    lastGoalDate,
  }
  return { next, hitGoalNow }
}

export function undoLastWaterIntake(state: HydrationState, now = new Date()): HydrationState {
  const synced = ensureHydrationToday(state, now)
  const logs = synced.logs ?? []
  if (logs.length === 0) {
    if (synced.todayMl <= 0) return synced
    const nextMl = Math.max(0, synced.todayMl - 250)
    return {
      ...synced,
      todayMl: nextMl,
      cupsToday: Math.max(0, synced.cupsToday - 1),
      history: pruneHistory({ ...(synced.history ?? {}), [synced.dateKey]: nextMl }),
    }
  }
  const [last, ...rest] = logs
  const nextMl = Math.max(0, synced.todayMl - last.ml)
  return {
    ...synced,
    todayMl: nextMl,
    cupsToday: Math.max(0, synced.cupsToday - 1),
    logs: rest,
    history: pruneHistory({ ...(synced.history ?? {}), [synced.dateKey]: nextMl }),
  }
}

export function updateWaterGoal(state: HydrationState, goalMl: number): HydrationState {
  const safe = Math.max(800, Math.min(5000, Math.round(goalMl)))
  return { ...state, goalMl: safe }
}

export interface HydrationDayBar {
  dateKey: string
  dayLabel: string
  ml: number
  pct: number
  reached: boolean
}

export function getLast7DaysWater(state: HydrationState, now = new Date()): HydrationDayBar[] {
  const synced = ensureHydrationToday(state, now)
  const bars: HydrationDayBar[] = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now)
    d.setDate(d.getDate() - i)
    const key = getLocalDateKey(d)
    const ml = key === synced.dateKey ? synced.todayMl : (synced.history?.[key] ?? 0)
    const pct = Math.min(100, Math.round((ml / Math.max(1, synced.goalMl)) * 100))
    bars.push({
      dateKey: key,
      dayLabel: i === 0 ? '今天' : `${d.getMonth() + 1}/${d.getDate()}`,
      ml,
      pct,
      reached: ml >= synced.goalMl,
    })
  }
  return bars
}

export function getWaterPetReaction(
  bond: number,
  hitGoalNow: boolean
): { text: string; expression: ExpressionId } {
  const stage = getBondStage(bond)
  if (hitGoalNow) {
    if (stage.id === 'shy') return { text: '哇，你今天喝夠水了……好厲害。', expression: '4OAO' }
    if (stage.id === 'warming') return { text: '今天喝水達標耶，很棒。', expression: '3clever' }
    if (stage.id === 'cozy') return { text: '算你有乖乖喝水，今天給你滿分。', expression: '3clever' }
    return { text: '喝水達標啦～這樣我就放心了。', expression: '5QAQ' }
  }
  if (stage.id === 'shy') return { text: '嗯，記得慢慢喝水喔。', expression: 'default' }
  if (stage.id === 'warming') return { text: '喝口水休息一下也不錯。', expression: 'default' }
  if (stage.id === 'cozy') return { text: '不錯喔，不用我催就知道喝水。', expression: '3clever' }
  return { text: '乖，我也陪你喝一口。', expression: '5QAQ' }
}

export function playWaterDropSfx(): void {
  if (typeof window === 'undefined') return
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    const now = ctx.currentTime
    osc.frequency.setValueAtTime(380, now)
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.11)
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.025)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.2)
  } catch {
    // ignore audio restrictions
  }
}

export function ensurePomodoroToday(state: PomodoroState, now = new Date()): PomodoroState {
  const key = getLocalDateKey(now)
  if (state.dateKey === key) return state
  return {
    ...state,
    dateKey: key,
    todaySessions: 0,
    todayMinutes: 0,
    logs: [],
  }
}

export function recordPomodoroComplete(
  state: PomodoroState,
  minutes: number,
  label = '專注時光',
  now = new Date()
): PomodoroState {
  const synced = ensurePomodoroToday(state, now)
  const cleanMin = Math.max(1, Math.round(minutes))
  const cleanLabel = label.trim().slice(0, 20) || '專注時光'
  const prevKey = getPrevDateKey(now)
  let streakDays = synced.streakDays ?? 0
  let lastActiveDate = synced.lastActiveDate
  if (lastActiveDate !== synced.dateKey) {
    streakDays = lastActiveDate === prevKey ? streakDays + 1 : 1
    lastActiveDate = synced.dateKey
  }

  return {
    ...synced,
    todaySessions: synced.todaySessions + 1,
    todayMinutes: synced.todayMinutes + cleanMin,
    streakDays,
    lastActiveDate,
    logs: [
      { id: uid('pm'), label: cleanLabel, minutes: cleanMin, completedAt: now.getTime() },
      ...(synced.logs ?? []),
    ].slice(0, 20),
  }
}

export function getPomodoroPetReaction(
  bond: number,
  phase: 'start' | 'finish' | 'break',
  minutes: number
): { text: string; expression: ExpressionId } {
  const stage = getBondStage(bond)
  if (phase === 'start') {
    if (stage.id === 'shy') return { text: `好……那我安靜趴著陪你 ${minutes} 分鐘。`, expression: '1desk' }
    if (stage.id === 'warming') return { text: `嗯，你先專心，我就在旁邊不吵你。`, expression: '1desk' }
    if (stage.id === 'cozy') return { text: `好啦，這 ${minutes} 分鐘不准偷滑手機喔，我盯著你。`, expression: '1desk' }
    return { text: `加油，我乖乖窩在旁邊陪你做完。`, expression: '1desk' }
  }
  if (phase === 'break') {
    if (stage.id === 'shy') return { text: `休息 ${minutes} 分鐘，活動一下肩膀吧……`, expression: 'default' }
    if (stage.id === 'warming') return { text: `短休息 ${minutes} 分鐘！起來喝口水看看遠方。`, expression: '3clever' }
    if (stage.id === 'cozy') return { text: `休息時間到，快伸個懶腰，等一下再繼續。`, expression: '3clever' }
    return { text: `這 ${minutes} 分鐘先放空休息，我陪你發呆。`, expression: '5QAQ' }
  }
  if (stage.id === 'shy') return { text: `時間到了……辛苦你了，先歇一下吧。`, expression: '4OAO' }
  if (stage.id === 'warming') return { text: `做完了！伸個懶腰喝口水吧。`, expression: '3clever' }
  if (stage.id === 'cozy') return { text: `居然真的專心完了，還不賴嘛，快休息一下。`, expression: '3clever' }
  return { text: `辛苦啦～過來休息一下，我一直在等你做完。`, expression: '5QAQ' }
}

export function playSoftBellChime(): void {
  if (typeof window === 'undefined') return
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AudioCtx()
    const notes = [523.25, 659.25, 783.99]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const start = ctx.currentTime + i * 0.14
      gain.gain.setValueAtTime(0.001, start)
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.04)
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.55)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.6)
    })
  } catch {
    // ignore audio restrictions
  }
}

export function formatMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const mm = String(Math.floor(safe / 60)).padStart(2, '0')
  const ss = String(safe % 60).padStart(2, '0')
  return `${mm}:${ss}`
}
