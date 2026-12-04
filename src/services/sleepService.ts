import type { ChatTurn, ExpressionId, SleepSession, SleepState } from '../types/pet'
import { uid } from '../utils/id'
import { getBondStage } from './bondStages'

export const MIN_MEANINGFUL_SLEEP_MIN = 15

export function computeSleepScore(durationMin: number, startTimeMs: number): number {
  const hours = durationMin / 60
  let durScore = 72
  if (hours < 7) {
    durScore = Math.max(18, Math.round((hours / 7) * 72))
  } else if (hours > 9.5) {
    durScore = Math.max(46, Math.round(72 - (hours - 9.5) * 8))
  }

  const startHour = new Date(startTimeMs).getHours()
  let bedScore = 28
  if (startHour >= 22 || startHour === 0) {
    bedScore = 28
  } else if (startHour === 1) {
    bedScore = 19
  } else if (startHour >= 2 && startHour < 6) {
    bedScore = 10
  } else {
    bedScore = 20
  }

  return Math.max(20, Math.min(100, durScore + bedScore))
}

export function formatSleepDuration(totalMin: number): string {
  const safe = Math.max(0, Math.round(totalMin))
  const h = Math.floor(safe / 60)
  const m = safe % 60
  if (h === 0) return `${m} 分鐘`
  if (m === 0) return `${h} 小時`
  return `${h} 小時 ${m} 分`
}

export function formatElapsedClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function createSleepSession(params: {
  startTimeMs: number
  endTimeMs: number
  source: 'companion' | 'manual'
}): SleepSession {
  const safeEnd = Math.max(params.startTimeMs + 60_000, params.endTimeMs)
  const durationMin = Math.max(1, Math.round((safeEnd - params.startTimeMs) / 60_000))
  return {
    id: uid('sleep'),
    startTimeMs: params.startTimeMs,
    endTimeMs: safeEnd,
    durationMin,
    score: computeSleepScore(durationMin, params.startTimeMs),
    source: params.source,
  }
}

export function getBedtimePetLine(bond: number): string {
  const stage = getBondStage(bond)
  if (stage.id === 'shy') return '晚安……我會安靜窩在旁邊，不會吵你。'
  if (stage.id === 'warming') return '晚安喔，眼睛閉起來慢慢睡，我在這邊守著。'
  if (stage.id === 'cozy') return '手機放下來啦，乖乖睡覺，醒來我還在。'
  return '晚安，放心睡吧，我一直窩在你旁邊。'
}

export function getWakeupPetReaction(
  bond: number,
  session: SleepSession
): { text: string; expression: ExpressionId } {
  const stage = getBondStage(bond)
  const hours = session.durationMin / 60
  const dur = formatSleepDuration(session.durationMin)

  if (hours < 6) {
    if (stage.id === 'shy') return { text: `早安……只睡了 ${dur}，不會很累嗎？`, expression: '5QAQ' }
    if (stage.id === 'warming') return { text: `早安，今天睡不到六小時耶，記得找時間瞇一下。`, expression: '5QAQ' }
    if (stage.id === 'cozy') return { text: `醒啦？才睡 ${dur} 是想當熊貓喔，今天別硬撐。`, expression: '6i gi a ri' }
    return { text: `早安，才睡了 ${dur}……今天累了記得靠過來歇一下。`, expression: '5QAQ' }
  }

  if (hours >= 7 && hours <= 9.5) {
    if (stage.id === 'shy') return { text: `早安，你睡了 ${dur}……精神有變好嗎？`, expression: 'default' }
    if (stage.id === 'warming') return { text: `早安！睡滿 ${dur} 感覺很不錯耶。`, expression: '3clever' }
    if (stage.id === 'cozy') return { text: `喔，居然乖乖睡了 ${dur}，今天算你及格啦。`, expression: '3clever' }
    return { text: `早安～睡了 ${dur}，感覺今天會是很順的一天。`, expression: '5QAQ' }
  }

  if (stage.id === 'shy') return { text: `早安……剛睡醒先慢慢來就好。`, expression: 'default' }
  if (stage.id === 'warming') return { text: `早安，剛睡了 ${dur}，喝口水醒醒腦吧。`, expression: 'default' }
  if (stage.id === 'cozy') return { text: `終於醒啦？睡了 ${dur}，快起來伸個懶腰。`, expression: '3clever' }
  return { text: `早安，我剛就在等你醒來呢。`, expression: '5QAQ' }
}

/**
 * Naturalness Firewall gate for sleep context:
 * - Returns EMPTY string on normal turns so sleep stats never bloat or derail casual chat.
 * - Injects a crisp <= 26 char plain phrase when the user explicitly mentions sleep/fatigue/morning,
 *   OR on the first chat turn after waking up (within 6 hours) so she doesn't repeat sleep commentary every turn.
 */
export function getMinimalSleepHint(
  sleep: SleepState | undefined,
  userText: string,
  nowMs = Date.now(),
  recentTurns?: ChatTurn[]
): string {
  if (!sleep || sleep.sessions.length === 0) return ''
  const latest = sleep.sessions.find((s) => s.durationMin >= MIN_MEANINGFUL_SLEEP_MIN)
  if (!latest) return ''

  const hoursSinceWake = (nowMs - latest.endTimeMs) / 3_600_000
  if (hoursSinceWake < 0 || hoursSinceWake > 36) return ''

  const mentionsSleep = /睡|熬夜|失眠|早安|起床|剛醒|好累|累|精神|黑眼圈|午覺|作息/.test(userText)
  const justWokeUp = hoursSinceWake <= 6

  if (!mentionsSleep && !justWokeUp) return ''

  // Passive wakeup cue: only inject before the first assistant reply since waking up
  if (!mentionsSleep && justWokeUp && recentTurns && recentTurns.length > 0) {
    const alreadyChattedSinceWake = recentTurns.some(
      (t) =>
        t.role === 'assistant' &&
        !t.isError &&
        !t.isPending &&
        t.createdAt >= latest.endTimeMs &&
        t.createdAt <= nowMs
    )
    if (alreadyChattedSinceWake) return ''
  }

  const dur = formatSleepDuration(latest.durationMin)
  return justWokeUp ? `對方剛睡了${dur}醒來` : `對方上次睡了${dur}`
}
