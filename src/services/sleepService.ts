import type {
  ChatTurn,
  ExpressionId,
  LifeRhythmMode,
  SleepSession,
  SleepState,
  SleepTrackingQuality,
} from '../types/pet'
import { uid } from '../utils/id'
import { getBondStage } from './bondStages'

export const MIN_MEANINGFUL_SLEEP_MIN = 15

export interface SleepStageBreakdown {
  deepMin?: number
  remMin?: number
  lightMin?: number
  awakeMin?: number
}

export function hasSleepStages(session: SleepStageBreakdown | null | undefined): boolean {
  if (!session) return false
  return (
    (session.deepMin ?? 0) +
      (session.remMin ?? 0) +
      (session.lightMin ?? 0) +
      (session.awakeMin ?? 0) >
    0
  )
}

export function resolveSleepTrackingQuality(session: SleepSession): SleepTrackingQuality {
  if (session.trackingQuality) return session.trackingQuality
  if (session.source === 'health_connect' && hasSleepStages(session)) return 'wearable_stages'
  if (session.source === 'companion' && hasSleepStages(session)) return 'actigraphy'
  return 'duration_only'
}

export function computeSleepScore(
  durationMin: number,
  startTimeMs: number,
  stages?: SleepStageBreakdown,
  rhythmMode: LifeRhythmMode = 'standard'
): number {
  const hours = durationMin / 60
  const staged = hasSleepStages(stages)

  const maxDurPts = staged ? 65 : 72
  const maxBedPts = staged ? 20 : 28

  let durScore = maxDurPts
  if (hours < 7) {
    durScore = Math.max(16, Math.round((hours / 7) * maxDurPts))
  } else if (hours > 9.5) {
    durScore = Math.max(40, Math.round(maxDurPts - (hours - 9.5) * 8))
  }

  const startHour = new Date(startTimeMs).getHours()
  let bedScore = maxBedPts
  if (rhythmMode !== 'standard') {
    bedScore = Math.round(maxBedPts * 0.92)
  } else if (startHour >= 22 || startHour === 0) {
    bedScore = maxBedPts
  } else if (startHour === 1) {
    bedScore = Math.round(maxBedPts * 0.68)
  } else if (startHour >= 2 && startHour < 6) {
    bedScore = Math.round(maxBedPts * 0.36)
  } else {
    bedScore = Math.round(maxBedPts * 0.72)
  }

  let stageScore = 0
  if (staged && stages) {
    const deep = Math.max(0, stages.deepMin ?? 0)
    const rem = Math.max(0, stages.remMin ?? 0)
    const awake = Math.max(0, stages.awakeMin ?? 0)
    const restorativeRatio = (deep + rem) / Math.max(1, durationMin)
    // Healthy restorative ratio (Deep + REM) is typically 35% - 50% of total sleep
    if (restorativeRatio >= 0.35) {
      stageScore = 15
    } else if (restorativeRatio >= 0.25) {
      stageScore = 11
    } else if (restorativeRatio >= 0.15) {
      stageScore = 7
    } else if (deep + rem > 0) {
      stageScore = 4
    } else {
      // Only light/sleeping stages recorded (e.g. phone-only tracking)
      stageScore = 10
    }
    const awakeRatio = awake / Math.max(1, durationMin)
    if (awakeRatio > 0.18) {
      stageScore = Math.max(0, stageScore - 4)
    }
  }

  return Math.max(20, Math.min(100, durScore + bedScore + stageScore))
}

export function formatSleepDuration(totalMin: number): string {
  const safe = Math.max(0, Math.round(totalMin))
  const h = Math.floor(safe / 60)
  const m = safe % 60
  if (h === 0) return `${m} 分鐘`
  if (m === 0) return `${h} 小時`
  return `${h} 小時 ${m} 分`
}

export function formatStageCompact(totalMin: number): string {
  const safe = Math.max(0, Math.round(totalMin))
  const h = Math.floor(safe / 60)
  const m = safe % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h${m}m`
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
  source: 'companion' | 'manual' | 'health_connect'
  sourceLabel?: string
  deepMin?: number
  remMin?: number
  lightMin?: number
  awakeMin?: number
  trackingQuality?: SleepTrackingQuality
  rhythmMode?: LifeRhythmMode
}): SleepSession {
  const safeEnd = Math.max(params.startTimeMs + 60_000, params.endTimeMs)
  const durationMin = Math.max(1, Math.round((safeEnd - params.startTimeMs) / 60_000))
  const stages: SleepStageBreakdown = {
    deepMin: params.deepMin,
    remMin: params.remMin,
    lightMin: params.lightMin,
    awakeMin: params.awakeMin,
  }
  const trackingQuality: SleepTrackingQuality =
    params.trackingQuality ??
    (params.source === 'health_connect' && hasSleepStages(stages)
      ? 'wearable_stages'
      : params.source === 'companion' && hasSleepStages(stages)
        ? 'actigraphy'
        : 'duration_only')
  return {
    id: uid('sleep'),
    startTimeMs: params.startTimeMs,
    endTimeMs: safeEnd,
    durationMin,
    deepMin: params.deepMin,
    remMin: params.remMin,
    lightMin: params.lightMin,
    awakeMin: params.awakeMin,
    score: computeSleepScore(durationMin, params.startTimeMs, stages, params.rhythmMode ?? 'standard'),
    source: params.source,
    sourceLabel: params.sourceLabel,
    trackingQuality,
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
  const deep = session.deepMin ?? 0
  const rem = session.remMin ?? 0

  if (hours < 6) {
    if (stage.id === 'shy') return { text: `早安……只睡了 ${dur}，不會很累嗎？`, expression: '5QAQ' }
    if (stage.id === 'warming') return { text: `早安，今天睡不到六小時耶，記得找時間瞇一下。`, expression: '5QAQ' }
    if (stage.id === 'cozy') return { text: `醒啦？才睡 ${dur} 是想當熊貓喔，今天別硬撐。`, expression: '6i gi a ri' }
    return { text: `早安，才睡了 ${dur}……今天累了記得靠過來歇一下。`, expression: '5QAQ' }
  }

  if (deep > 0 && deep < 45 && hours >= 6) {
    if (stage.id === 'shy') return { text: `早安，昨晚深睡好像比較少……今天慢慢來喔。`, expression: '5QAQ' }
    if (stage.id === 'warming') return { text: `早安，雖然睡了 ${dur}，但深眠有點短，今天別太累。`, expression: '5QAQ' }
    if (stage.id === 'cozy') return { text: `睡了 ${dur} 可是都在淺眠耶，昨晚是不是一直在做夢？`, expression: '6i gi a ri' }
    return { text: `早安，昨晚深睡才 ${formatStageCompact(deep)}，今天有空記得歇一下。`, expression: '5QAQ' }
  }

  if (hours >= 7 && hours <= 9.5) {
    if (deep >= 70 && rem >= 60) {
      if (stage.id === 'shy') return { text: `早安，睡了 ${dur} 而且深眠很夠耶……精神不錯吧？`, expression: '3clever' }
      if (stage.id === 'warming') return { text: `早安！睡滿 ${dur}、深睡也很足，今天氣色一定很好。`, expression: '3clever' }
      if (stage.id === 'cozy') return { text: `喔，睡了 ${dur} 還有滿滿深眠，今天給你滿分及格啦。`, expression: '3clever' }
      return { text: `早安～昨晚睡得好沉（深睡 ${formatStageCompact(deep)}），今天會是很順的一天。`, expression: '5QAQ' }
    }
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

export function buildSleepChatMessage(session: SleepSession): string {
  const dur = formatSleepDuration(session.durationMin)
  const quality = resolveSleepTrackingQuality(session)
  if (quality === 'duration_only') {
    return `我昨晚陪睡計時了 ${dur}（只記錄了時長，沒有翻身／手錶分期），你覺得這樣睡夠嗎？`
  }
  const parts: string[] = []
  if ((session.deepMin ?? 0) > 0) parts.push(`深眠 ${formatStageCompact(session.deepMin ?? 0)}`)
  if ((session.remMin ?? 0) > 0) parts.push(`REM ${formatStageCompact(session.remMin ?? 0)}`)
  if ((session.lightMin ?? 0) > 0) parts.push(`淺眠 ${formatStageCompact(session.lightMin ?? 0)}`)
  if ((session.awakeMin ?? 0) > 0) parts.push(`中途醒了 ${formatStageCompact(session.awakeMin ?? 0)}`)
  if (parts.length > 0) {
    return `我昨晚睡了 ${dur}（${parts.join('、')}），睡眠分數 ${session.score} 分，你覺得怎麼樣？`
  }
  return `我昨晚睡了 ${dur}（睡眠分數 ${session.score} 分），你覺得這樣夠嗎？`
}

/**
 * Naturalness Firewall gate for sleep context:
 * - Returns EMPTY string on normal turns so sleep stats never bloat or derail casual chat.
 * - Injects a crisp plain phrase when the user explicitly mentions sleep/fatigue/morning,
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

  const mentionsSleep = /睡|熬夜|失眠|早安|起床|剛醒|好累|累|精神|黑眼圈|午覺|作息|深眠|淺眠|REM|做夢/.test(
    userText
  )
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
  const deep = latest.deepMin ?? 0
  const rem = latest.remMin ?? 0
  let stageTail = ''
  if (deep > 0 || rem > 0) {
    const bits: string[] = []
    if (deep > 0) bits.push(`深睡${formatStageCompact(deep)}`)
    if (rem > 0) bits.push(`REM${formatStageCompact(rem)}`)
    stageTail = `（${bits.join('、')}）`
  }
  return justWokeUp ? `對方剛睡了${dur}${stageTail}醒來` : `對方上次睡了${dur}${stageTail}`
}
