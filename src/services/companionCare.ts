import type { ExpressionId, HydrationState, PomodoroState } from '../types/pet'
import { getBondStage } from './bondStages'
import { getLocalDateKey } from './storage'

export function ensureHydrationToday(state: HydrationState, now = new Date()): HydrationState {
  const key = getLocalDateKey(now)
  if (state.dateKey === key) return state
  return {
    ...state,
    dateKey: key,
    todayMl: 0,
    cupsToday: 0,
  }
}

export function addWaterIntake(
  state: HydrationState,
  ml: number,
  now = new Date()
): { next: HydrationState; hitGoalNow: boolean } {
  const synced = ensureHydrationToday(state, now)
  const wasReached = synced.todayMl >= synced.goalMl
  const nextMl = synced.todayMl + ml
  const next: HydrationState = {
    ...synced,
    todayMl: nextMl,
    cupsToday: synced.cupsToday + 1,
    lastDrinkAt: now.getTime(),
  }
  return { next, hitGoalNow: !wasReached && nextMl >= next.goalMl }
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

export function ensurePomodoroToday(state: PomodoroState, now = new Date()): PomodoroState {
  const key = getLocalDateKey(now)
  if (state.dateKey === key) return state
  return {
    ...state,
    dateKey: key,
    todaySessions: 0,
    todayMinutes: 0,
  }
}

export function recordPomodoroComplete(
  state: PomodoroState,
  minutes: number,
  now = new Date()
): PomodoroState {
  const synced = ensurePomodoroToday(state, now)
  return {
    ...synced,
    todaySessions: synced.todaySessions + 1,
    todayMinutes: synced.todayMinutes + Math.max(1, Math.round(minutes)),
  }
}

export function getPomodoroPetReaction(
  bond: number,
  phase: 'start' | 'finish',
  minutes: number
): { text: string; expression: ExpressionId } {
  const stage = getBondStage(bond)
  if (phase === 'start') {
    if (stage.id === 'shy') return { text: `好……那我安靜趴著陪你 ${minutes} 分鐘。`, expression: '1desk' }
    if (stage.id === 'warming') return { text: `嗯，你先專心，我就在旁邊不吵你。`, expression: '1desk' }
    if (stage.id === 'cozy') return { text: `好啦，這 ${minutes} 分鐘不准偷滑手機喔，我盯著你。`, expression: '1desk' }
    return { text: `加油，我乖乖窩在旁邊陪你做完。`, expression: '1desk' }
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
