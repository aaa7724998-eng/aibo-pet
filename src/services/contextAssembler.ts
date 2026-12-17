import type { PetAppState, SleepSession } from '../types/pet'
import { getDateKeyForTimestamp } from './diaryService'
import { computePetInnerDesire } from './petDesireEngine'
import { formatSleepDuration, formatStageCompact, getMinimalSleepHint, hasSleepStages, MIN_MEANINGFUL_SLEEP_MIN } from './sleepService'

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const

const WEATHER_MENTION_RE =
  /天氣|下雨|雨傘|帶傘|太陽|好冷|好熱|好悶|出門|颱風|氣溫|冷不冷|熱不熱|穿什麼|外套|短袖|長袖|保暖|防曬|濕不濕|會不會下/
const LOCATION_MENTION_RE =
  /附近|這裡|這邊|這區|這帶|在哪|去哪|好吃|吃什麼|餐廳|拉麵|咖啡廳|飲料店|散步|晃晃|逛街|交通|塞車|通勤|推薦.*店|約會/
const SLEEP_MENTION_RE = /睡|累|睏|醒|熬夜|做夢|作夢|黑眼圈|沒精神|早安|深眠|淺眠|REM/i
const HYDRATION_MENTION_RE = /喝水|口渴|好渴|頭痛|頭暈|手搖|飲料|咖啡|茶|嘴乾/
const FOCUS_MENTION_RE = /工作|上班|讀書|念書|寫程式|忙完|做完|好累|專注|番茄|加班|報告|開會/
const OUTING_MENTION_RE = /今天|出去|好玩|散步|照片|開心|充實|去哪/
const WISH_MENTION_RE = /無聊|幹嘛|做什麼|週末|有什麼事|願望|想做/
const PET_FOOD_ASK_RE =
  /(?:(?:你|妳)(?:會不會|有沒?有)?想(?:吃|喝)|想吃(?:什麼|啥|點什麼)|想喝(?:什麼|啥|點什麼)|(?:早餐|午餐|晚餐|宵夜|等下|等等|今天|今晚)吃(?:什麼|啥)|推薦.*吃)/
const PET_AGENCY_ASK_RE =
  /(?:(?:你|妳)(?:有沒?有)?想(?:要)?(?:幹嘛|做什麼|去哪|玩什麼|做點什麼)|(?:你|妳)想要(?:什麼|啥)|(?:你|妳)(?:平常|最)?喜歡(?:什麼|做什麼)|有什麼(?:願望|想法|計畫|小念頭)|想做點什麼|想玩什麼)/

function getCalendarMoodTag(now: Date, suppressWeekendTag = false): string {
  const m = now.getMonth() + 1
  const d = now.getDate()
  const day = now.getDay()
  const hour = now.getHours()

  if (m === 1 && d === 1) return '（元旦）'
  if (m === 2 && d === 14) return '（情人節）'
  if (m === 10 && d === 31) return '（萬聖節）'
  if (m === 12 && d === 24) return '（平安夜）'
  if (m === 12 && d === 25) return '（聖誕節）'
  if (m === 12 && d === 31) return '（跨年）'
  if (suppressWeekendTag) return ''
  if (day === 5 && hour >= 17) return '（週五晚）'
  if (day === 0 || day === 6) return '（週末）'
  return ''
}

/**
 * Layer 1 Always-On Compact Time Anchor:
 * Gives Aibo natural awareness of date, day of week, time of day, weekend/holiday rhythm,
 * and conversation gap in <= 26 chars so normal chat stays effortless and human.
 */
export function describeRichTimeContext(
  now: Date,
  lastInteractionAt: number,
  options?: { suppressWeekendTag?: boolean }
): string {
  const month = now.getMonth() + 1
  const date = now.getDate()
  const weekday = WEEKDAYS_ZH[now.getDay()]
  const hour = now.getHours()
  const hh = String(hour).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')

  let period = '白天'
  if (hour >= 5 && hour < 9) period = '一大早'
  else if (hour >= 9 && hour < 12) period = '上午'
  else if (hour >= 12 && hour < 14) period = '中午'
  else if (hour >= 14 && hour < 18) period = '下午'
  else if (hour >= 18 && hour < 22) period = '晚上'
  else if (hour >= 22 || hour < 2) period = '深夜'
  else period = '凌晨'

  const moodTag = getCalendarMoodTag(now, Boolean(options?.suppressWeekendTag))
  const gapHours = Math.max(0, (now.getTime() - lastInteractionAt) / 3_600_000)
  let gapNote = ''
  if (gapHours >= 24) {
    const days = Math.floor(gapHours / 24)
    gapNote = `，已經隔了 ${days} 天沒聊天`
  } else if (gapHours >= 6) {
    gapNote = `，距離上次說話過了大概 ${Math.round(gapHours)} 小時`
  }

  return `${month}/${date} 週${weekday}${period} ${hh}:${mm}${moodTag}${gapNote}`
}

function buildRichWeatherCapsule(state: PetAppState, userText: string, nowMs: number): string {
  const cur = state.weather?.current
  if (!cur) return ''

  const tempNum = Math.round(cur.temperatureC)
  const feelNum = Math.round(cur.apparentC ?? cur.temperatureC)
  const mentionsWeather = WEATHER_MENTION_RE.test(userText)

  if (mentionsWeather) {
    const extras: string[] = []
    if (Math.abs(feelNum - tempNum) >= 2) extras.push(`體感 ${feelNum}°C`)
    if (typeof cur.humidityPct === 'number' && (cur.humidityPct >= 75 || cur.humidityPct <= 40)) {
      extras.push(`濕度 ${cur.humidityPct}%`)
    }
    if (cur.precipProbPct >= 40) extras.push(`降雨率 ${cur.precipProbPct}%`)
    const suffix = extras.length > 0 ? `（${extras.join('、')}）` : ''
    return `${cur.city}現在${cur.conditionLabel} ${tempNum}°C${suffix}`
  }

  // Passive ambient weather cue: at most once per 3-hour active chat session
  const alreadyChattingInSession = state.turns.some(
    (t) =>
      t.role === 'assistant' &&
      !t.isError &&
      !t.isPending &&
      nowMs - t.createdAt >= 0 &&
      nowMs - t.createdAt < 3 * 3_600_000
  )
  if (alreadyChattingInSession) return ''

  if (cur.condition === 'rainy' || cur.condition === 'storm') {
    return `窗外正在${cur.conditionLabel}（${tempNum}°C）`
  }
  if (cur.precipProbPct >= 70) {
    return `外面待會降雨率 ${cur.precipProbPct}%`
  }
  if (feelNum <= 14) {
    return `外面體感只有 ${feelNum}°C 蠻冷的`
  }
  if (feelNum >= 33) {
    return `外面體感 ${feelNum}°C 超熱的`
  }
  return ''
}

function buildRichSleepCapsule(state: PetAppState, userText: string, nowMs: number): string {
  const baseHint = getMinimalSleepHint(state.sleep, userText, nowMs, state.turns)
  if (!baseHint) return ''

  // Enrich with colloquial Deep/REM detail when user explicitly talks about sleep/fatigue/dreams
  if (!SLEEP_MENTION_RE.test(userText)) return baseHint

  const latest: SleepSession | undefined = state.sleep.sessions.find(
    (s) => s.durationMin >= MIN_MEANINGFUL_SLEEP_MIN
  )
  if (!latest || !hasSleepStages(latest)) return baseHint

  const dur = formatSleepDuration(latest.durationMin)
  const stageNotes: string[] = []
  if ((latest.deepMin ?? 0) > 0) {
    const deep = latest.deepMin ?? 0
    stageNotes.push(
      deep < 45 ? `深眠偏少 ${formatStageCompact(deep)}` : `深眠 ${formatStageCompact(deep)}`
    )
  }
  if ((latest.remMin ?? 0) > 0) {
    stageNotes.push(`REM ${formatStageCompact(latest.remMin ?? 0)}`)
  }
  if (stageNotes.length === 0) return baseHint
  return `昨晚睡了 ${dur}（${stageNotes.join('、')}）`
}

export interface AssembledAmbientContext {
  weatherHint: string
  sleepHint: string
  extraContext: string
}

/**
 * Layer 2 Intent-Gated Context Capsules (Naturalness-First):
 * - Normal casual turns inject ZERO extra city/weather/health noise.
 * - Relevant intents unlock concise, colloquial capsules strictly capped at <= 75 chars total.
 */
export function assembleAmbientContext(params: {
  state: PetAppState
  userText: string
  nowMs?: number
}): AssembledAmbientContext {
  const { state, userText, nowMs = Date.now() } = params
  const cleanText = userText.trim()

  const weatherHint = buildRichWeatherCapsule(state, cleanText, nowMs)
  const sleepHint = buildRichSleepCapsule(state, cleanText, nowMs)

  if (!cleanText) {
    return { weatherHint, sleepHint, extraContext: '' }
  }

  const capsules: string[] = []
  const city = (state.weather.current?.city || state.weather.manualCity || '').trim()

  // 0. Pet Inner Agency & Desires (only injected when owner asks what Aibo wants to eat or do)
  const asksPetFood = PET_FOOD_ASK_RE.test(cleanText)
  const asksPetAgency = !asksPetFood && PET_AGENCY_ASK_RE.test(cleanText)
  if (asksPetFood || asksPetAgency) {
    const desire = computePetInnerDesire(state, nowMs)
    capsules.push(asksPetFood ? desire.foodCraving.promptHint : desire.activityUrge.promptHint)
  }

  // 1. Location / District capsule (never leaked unless location/going-out/food intent matches)
  if (city && LOCATION_MENTION_RE.test(cleanText) && !weatherHint.includes(city)) {
    const recentGpsSpot = state.outing.postcards.find(
      (c) => c.isRealGps && c.placeLabel && c.placeLabel.length <= 14
    )?.placeLabel
    capsules.push(
      recentGpsSpot
        ? `對方目前在「${city}」一帶（附近曾散步到「${recentGpsSpot}」）`
        : `對方目前在「${city}」一帶`
    )
  }

  // 2. Hydration capsule
  if (HYDRATION_MENTION_RE.test(cleanText)) {
    const { todayMl, goalMl } = state.hydration
    const hour = new Date(nowMs).getHours()
    if (todayMl >= goalMl && goalMl > 0) {
      capsules.push(`今天已經喝水達標（${todayMl}ml）`)
    } else if (todayMl > 0) {
      capsules.push(`今天目前喝了 ${todayMl}ml 水`)
    } else if (hour >= 14) {
      capsules.push('今天還沒什麼喝水')
    }
  }

  // 3. Focus / Pomodoro capsule
  if (FOCUS_MENTION_RE.test(cleanText) && state.pomodoro.todaySessions > 0) {
    capsules.push(
      `今天已專注 ${state.pomodoro.todaySessions} 輪（共 ${state.pomodoro.todayMinutes} 分）`
    )
  }

  // 4. Today's Outing OR 1 uncompleted Wishlist item (at most 1 lifestyle touch)
  const todayKey = getDateKeyForTimestamp(nowMs)
  const todayOutings = state.dailyLogs[todayKey]?.outingsToday ?? []
  if (OUTING_MENTION_RE.test(cleanText) && todayOutings.length > 0) {
    const latestOuting = todayOutings[todayOutings.length - 1].slice(0, 22)
    capsules.push(`今天去過${latestOuting}`)
  } else if (!asksPetAgency && WISH_MENTION_RE.test(cleanText)) {
    const openWish = state.wishlist.find((w) => !w.done)
    if (openWish) {
      capsules.push(`願望瓶裡寫著「${openWish.text.slice(0, 18)}」`)
    }
  }

  // Strictly enforce <= 75 char budget for extraContext so system prompt never bloats
  let extraContext = ''
  for (const cap of capsules) {
    const candidate = extraContext ? `${extraContext}，${cap}` : cap
    if (candidate.length <= 75) {
      extraContext = candidate
    }
  }

  return { weatherHint, sleepHint, extraContext }
}
