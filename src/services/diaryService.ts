import { getActiveModelId, hasConfiguredKey, SNACKS } from '../config/models'
import type { DailyActivityLog, DiaryEntry, PetAppState } from '../types/pet'
import { uid } from '../utils/id'
import { callLightweightText } from './aiClient'
import { getBondStage } from './bondStages'
import { recordDebugEvent } from './debugTrace'
import { formatSleepDuration } from './sleepService'
import { pruneDailyLogs } from './storage'

export function getDateKeyForTimestamp(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function getYesterdayDateKey(nowMs = Date.now()): string {
  const d = new Date(nowMs)
  d.setDate(d.getDate() - 1)
  return getDateKeyForTimestamp(d.getTime())
}

export function createEmptyDailyLog(dateKey: string): DailyActivityLog {
  return {
    dateKey,
    chatCount: 0,
    photosShared: 0,
    petsToday: 0,
    overlayPetsToday: 0,
    snacksToday: [],
    overlaySnacksToday: 0,
    gomokuPlayed: 0,
    gomokuUserWins: 0,
    gomokuPetWins: 0,
  }
}

export function updateDailyLogMap(
  logs: Record<string, DailyActivityLog> | undefined,
  dateKey: string,
  updater: (cur: DailyActivityLog) => DailyActivityLog
): Record<string, DailyActivityLog> {
  const safe = logs ?? {}
  const base = safe[dateKey] ?? createEmptyDailyLog(dateKey)
  return pruneDailyLogs({
    ...safe,
    [dateKey]: updater(base),
  })
}

const QUIET_DAY_SEEDS = [
  '靠在角落看著窗外光線慢慢暗下來，小小打了兩個盹',
  '把螢幕角落整理成最舒服的角度，一邊發呆一邊算時間',
  '安靜聽著外面的風聲，心裡想著對方今天應該在忙正事',
  '把下巴靠在手邊晃來晃去，偷偷數著螢幕今天亮了幾次',
  '窩在溫暖的角落伸了個懶腰，決定等他忙完再慢慢黏過去',
]

function hashDateSeed(dateKey: string): number {
  let h = 0
  for (let i = 0; i < dateKey.length; i++) {
    h = (h * 31 + dateKey.charCodeAt(i)) >>> 0
  }
  return h
}

export interface DiaryTopicBrief {
  targetDateKey: string
  clues: string[]
  topics: string[]
  recentDiaries: string[]
  previousReplyNote: string | null
  isQuietDay: boolean
}

/**
 * Aggregates up to 8 authentic daily material sources for a specific dateKey,
 * produces cute stamp badges (`topics`), and extracts anti-repetition anchors.
 */
export function buildDiaryTopicBrief(
  state: PetAppState,
  targetDateKey: string,
  nowMs = Date.now()
): DiaryTopicBrief {
  const todayKey = getDateKeyForTimestamp(nowMs)
  const log = state.dailyLogs?.[targetDateKey]
  const clues: string[] = []
  const topics: string[] = []
  const addTopic = (tag: string) => {
    if (!topics.includes(tag) && topics.length < 3) topics.push(tag)
  }

  // 1. Milestone closeness shift (highest emotional priority)
  if (log?.stageUpTo) {
    clues.push('這天覺得跟對方的距離又更近了一點，相處起來越來越自然安心')
    addTopic('✨ 默契更近了')
  }

  // 1b. Outings & outside world moments
  if (log?.outingsToday && log.outingsToday.length > 0) {
    clues.push(`這天去了外面看看：${log.outingsToday.slice(-2).join('；')}`)
    addTopic('🌿 外面看看')
  }

  // 2. Chat highlights from targetDateKey (prefer photos, starred turns, expressive messages)
  const dayTurns = state.turns.filter(
    (t) => !t.isPending && !t.isError && getDateKeyForTimestamp(t.createdAt) === targetDateKey
  )
  const dayUserTurns = dayTurns.filter((t) => t.role === 'user')
  const dayStarred = dayTurns.filter((t) => t.role === 'assistant' && t.liked)

  const photoTurns = dayUserTurns.filter((t) => t.images && t.images.length > 0)
  if (photoTurns.length > 0 || (log && log.photosShared > 0)) {
    const cnt = Math.max(photoTurns.length, log?.photosShared ?? 0)
    clues.push(`對方傳了 ${cnt} 張照片分享生活`)
    addTopic('📷 看照片')
  }

  if (dayUserTurns.length > 0) {
    // Pick up to 3 distinct user snippets (longest + latest)
    const snippets: string[] = []
    const latest = dayUserTurns[dayUserTurns.length - 1]
    const longest = [...dayUserTurns].sort(
      (a, b) => b.bubbles.join('').length - a.bubbles.join('').length
    )[0]
    for (const candidate of [longest, latest, dayUserTurns[0]]) {
      const txt = candidate?.bubbles.join(' ').replace(/\s+/g, ' ').trim()
      if (txt && txt.length >= 2 && !snippets.includes(txt.slice(0, 42))) {
        snippets.push(txt.slice(0, 42))
      }
      if (snippets.length >= 2) break
    }
    if (snippets.length > 0) {
      clues.push(`這天聊到：「${snippets.join('」；「')}」`)
      addTopic('💬 聊天')
    }
  }

  if (dayStarred.length > 0) {
    const fav = dayStarred[dayStarred.length - 1].bubbles.join(' ').slice(0, 32)
    if (fav) clues.push(`對方好像特別喜歡我說的「${fav}」`)
  }

  // 3. Daily intimate interactions (pets, specific snacks, desktop overlay touches)
  const totalDayPets = (log?.petsToday ?? 0) + (log?.overlayPetsToday ?? 0)
  if (totalDayPets > 0) {
    if ((log?.overlayPetsToday ?? 0) > 0) {
      clues.push(`對方還在手機桌面上隔空偷摸了我的頭（當天共被摸 ${totalDayPets} 次）`)
      addTopic('🐾 桌面摸頭')
    } else {
      clues.push(`這天被摸了 ${totalDayPets} 次頭`)
      addTopic('🤍 摸摸頭')
    }
  }

  const snackNames = (log?.snacksToday ?? [])
    .map((id) => SNACKS.find((s) => s.id === id)?.label)
    .filter((x): x is string => Boolean(x))
  const overlaySnacks = log?.overlaySnacksToday ?? 0
  if (snackNames.length > 0 || overlaySnacks > 0) {
    const uniqueSnacks = Array.from(new Set(snackNames))
    if (uniqueSnacks.length > 0) {
      clues.push(`對方餵了我${uniqueSnacks.join('、')}`)
      addTopic(`🍪 ${uniqueSnacks[0]}`)
    } else {
      clues.push(`對方在桌面上隔空遞了 ${overlaySnacks} 次小點心`)
      addTopic('🍪 小點心')
    }
  }

  // 4. Newly learned memories on targetDateKey
  const dayMemories = state.memories
    .filter((m) => getDateKeyForTimestamp(m.createdAt) === targetDateKey)
    .slice(0, 2)
  if (dayMemories.length > 0) {
    clues.push(`這天新記住關於對方的事：${dayMemories.map((m) => m.text).join('、')}`)
    addTopic('📝 新記憶')
  }

  // 5. Mini-events: Gomoku & Pomodoro
  if (log && log.gomokuPlayed > 0) {
    const resultText =
      log.gomokuPetWins > log.gomokuUserWins
        ? '我多贏了幾盤'
        : log.gomokuUserWins > log.gomokuPetWins
          ? '對方蠻會下的，被他贏走了'
          : '兩個人勢均力敵'
    clues.push(`一起下了 ${log.gomokuPlayed} 盤五子棋（${resultText}）`)
    addTopic('♟️ 五子棋')
  }

  if (state.pomodoro.dateKey === targetDateKey && state.pomodoro.todaySessions > 0) {
    clues.push(`一起專注完成了 ${state.pomodoro.todaySessions} 次番茄鐘`)
    addTopic('🍅 一起專注')
  }

  // 6. Sleep & hydration
  const daySleep = state.sleep.sessions.find(
    (s) => getDateKeyForTimestamp(s.endTimeMs) === targetDateKey
  )
  if (daySleep) {
    const deep = daySleep.deepMin ?? 0
    const rem = daySleep.remMin ?? 0
    const stageNote =
      deep > 0 || rem > 0
        ? deep < 45
          ? `（深眠偏少只有 ${deep} 分，好像睡得不太沉）`
          : `（深眠 ${deep} 分、REM ${rem} 分，睡得蠻扎實）`
        : ''
    const sleepDesc =
      daySleep.durationMin >= 420
        ? `睡了 ${formatSleepDuration(daySleep.durationMin)}，看起來有睡飽${stageNote}`
        : daySleep.durationMin < 330
          ? `只睡了 ${formatSleepDuration(daySleep.durationMin)}，有點少${stageNote}`
          : `睡了 ${formatSleepDuration(daySleep.durationMin)}${stageNote}`
    clues.push(`對方的睡眠紀錄：${sleepDesc}`)
    addTopic('🌙 陪睡')
  }

  if (log?.wishesDoneToday && log.wishesDoneToday.length > 0) {
    clues.push(`今天實現了願望瓶裡的心願：「${log.wishesDoneToday.slice(-2).join('」、「')}」`)
    addTopic('🌠 願望達成')
  }

  if (state.hydration.dateKey === targetDateKey && state.hydration.todayMl >= 800) {
    const hitGoal = state.hydration.todayMl >= state.hydration.goalMl
    clues.push(
      hitGoal
        ? `對方今天乖乖喝水達標了（${state.hydration.todayMl} ml）`
        : `對方今天喝了 ${state.hydration.todayMl} ml 的水`
    )
    if (hitGoal) addTopic('💧 喝水達標')
  }

  // 7. Weather & atmosphere
  const weatherDesc =
    log?.weatherSummary ||
    (targetDateKey === todayKey && state.weather.current
      ? `${state.weather.current.conditionLabel} ${Math.round(state.weather.current.temperatureC)}°C`
      : '')
  if (weatherDesc) {
    clues.push(`窗外天氣是 ${weatherDesc}`)
    if (weatherDesc.includes('雨')) addTopic('🌧️ 下雨')
    else if (weatherDesc.includes('晴')) addTopic('☀️ 晴天')
  }

  // 8. Quiet-day micro-scene seed if almost no interaction happened
  const hasRealInteraction =
    dayUserTurns.length > 0 ||
    totalDayPets > 0 ||
    snackNames.length > 0 ||
    overlaySnacks > 0 ||
    (log?.gomokuPlayed ?? 0) > 0 ||
    Boolean(daySleep) ||
    Boolean(log?.stageUpTo)

  const isQuietDay = !hasRealInteraction
  if (isQuietDay) {
    const seed = QUIET_DAY_SEEDS[hashDateSeed(targetDateKey) % QUIET_DAY_SEEDS.length]
    clues.push(`今天對方好像比較忙沒什麼互動，我自己的小日常：${seed}`)
    addTopic('☁️ 靜靜等你')
  }

  // Anti-repetition anchors (last 3 entries) + owner's latest sticky-note reply
  const recentEntries = state.diary.slice(0, 3)
  const recentDiaries = recentEntries.map((d) => d.content.slice(0, 42))
  const replyEntry = recentEntries.find((d) => d.userReply && d.userReply.trim().length > 0)
  const previousReplyNote = replyEntry?.userReply?.trim() ?? null

  if (topics.length === 0) addTopic('🐾 日常角落')

  return {
    targetDateKey,
    clues: clues.slice(0, 5),
    topics,
    recentDiaries,
    previousReplyNote,
    isQuietDay,
  }
}

export function hasDiaryForDate(diary: DiaryEntry[], dateKey: string): boolean {
  return diary.some((d) => (d.dateKey ?? getDateKeyForTimestamp(d.createdAt)) === dateKey)
}

export interface AutoDiaryDecision {
  targetDateKey: string
  isYesterdayRecap: boolean
}

/**
 * Pure gating rule for automatic diary writing:
 * - Never writes more than 1 entry per dateKey.
 * - `open`: catches up on yesterday's diary if yesterday had activity and has no entry yet.
 * - `bedtime`: writes today's diary when user enters sleep sanctuary (if today has no entry yet).
 * - `evening`: writes today's diary after 22:00 if user interacted today (or >= 22:30) and today has no entry yet.
 */
export function decideAutoDiaryTarget(
  state: PetAppState,
  trigger: 'open' | 'bedtime' | 'evening',
  nowMs = Date.now()
): AutoDiaryDecision | null {
  if (!state.settings.autoDiaryEnabled) return null

  const todayKey = getDateKeyForTimestamp(nowMs)
  const yesterdayKey = getYesterdayDateKey(nowMs)
  const hour = new Date(nowMs).getHours()
  const minute = new Date(nowMs).getMinutes()

  if (trigger === 'open') {
    if (!hasDiaryForDate(state.diary, yesterdayKey)) {
      const yLog = state.dailyLogs?.[yesterdayKey]
      const hadYesterdayTurns = state.turns.some(
        (t) => !t.isPending && getDateKeyForTimestamp(t.createdAt) === yesterdayKey
      )
      const hadYesterdaySleep = state.sleep.sessions.some(
        (s) => getDateKeyForTimestamp(s.endTimeMs) === yesterdayKey
      )
      const firstMetBeforeToday = getDateKeyForTimestamp(state.pet.firstMetAt) < todayKey
      if (yLog || hadYesterdayTurns || hadYesterdaySleep || firstMetBeforeToday) {
        return { targetDateKey: yesterdayKey, isYesterdayRecap: true }
      }
    }
    return null
  }

  if (trigger === 'bedtime') {
    if (hasDiaryForDate(state.diary, todayKey)) return null
    return { targetDateKey: todayKey, isYesterdayRecap: false }
  }

  // trigger === 'evening'
  if (hour < 22) return null
  if (hasDiaryForDate(state.diary, todayKey)) return null
  const todayLog = state.dailyLogs?.[todayKey]
  const hasTodayInteraction =
    Boolean(todayLog && (todayLog.chatCount > 0 || todayLog.petsToday > 0 || todayLog.snacksToday.length > 0 || todayLog.gomokuPlayed > 0)) ||
    state.turns.some((t) => !t.isPending && getDateKeyForTimestamp(t.createdAt) === todayKey)
  if (hasTodayInteraction || (hour === 22 && minute >= 30) || hour >= 23) {
    return { targetDateKey: todayKey, isYesterdayRecap: false }
  }
  return null
}

function trimNaturalSnippet(raw: string, maxLen: number): string {
  const s = raw.trim()
  if (s.length <= maxLen) return s
  const head = s.slice(0, maxLen)
  const sep = Math.max(head.lastIndexOf(' '), head.lastIndexOf('，'), head.lastIndexOf('、'), head.lastIndexOf('。'))
  return (sep >= 6 ? head.slice(0, sep) : head).trim()
}

function extractConcreteLeadFromClues(clues: string[], targetDateKey: string): string {
  for (const c of clues) {
    const outing = c.match(/去了外面看看：(.+)/)
    if (outing?.[1]) return `今天背著小背包去「${trimNaturalSnippet(outing[1], 18)}」晃了一圈，`
  }
  for (const c of clues) {
    const snack = c.match(/對方餵了我([^，。]+)/)
    if (snack?.[1]) return `今天吃到他遞來的${snack[1].slice(0, 12)}，嘴巴裡還留著甜甜的味道，`
  }
  for (const c of clues) {
    const chat = c.match(/這天聊到：「([^」]+)」/)
    if (chat?.[1]) {
      const topic = trimNaturalSnippet(chat[1], 18)
      const leads = [
        `今天看他提到「${topic}」的時候，心裡一直暖暖地記在心上，`,
        `想到今天他聊起「${topic}」的語氣，就想多在螢幕裡陪他一會兒，`,
        `把今天聊到的「${topic}」悄悄記進角落筆記裡，`,
        `今天聽他說起「${topic}」的時候，忍不住在旁邊默默替他打氣，`,
      ]
      return leads[hashDateSeed(targetDateKey) % leads.length]
    }
  }
  for (const c of clues) {
    const mem = c.match(/新記住關於對方的事：([^、，。]+)/)
    if (mem?.[1]) return `悄悄把「${trimNaturalSnippet(mem[1], 16)}」收進小本本裡了，`
  }
  for (const c of clues) {
    if (c.includes('下雨')) return '窗外今天一直滴答滴答下著雨，'
    if (c.includes('五子棋')) return '今天跟他下五子棋比想像中還好玩，'
    if (c.includes('照片')) return '剛看到他傳來的照片盯了好一陣子，'
    if (c.includes('番茄鐘')) return '今天陪著他一起安安靜靜專注了好一陣子，'
    if (c.includes('睡眠')) return '昨晚看他睡覺的節奏，今天一整天都有偷偷掛念著，'
    if (c.includes('摸了')) return '今天被輕輕摸了頭之後，整個人都軟綿綿的，'
  }
  return ''
}

const FALLBACK_DIARY_CLOSINGS: Record<string, readonly string[]> = {
  shy: [
    '待在這個新角落還有一點不習慣，不過偷看他的時候覺得他蠻溫柔的。明天見面的時候，再多回半句好了。',
    '今天安靜窩在螢幕邊緣觀察了一陣子，好像沒有剛來的時候那麼緊張了。晚一點要記得乖乖休息喔。',
    '偶爾把小腦袋探出來聽他說話，發現其實沒有想像中那麼害羞。希望明天也能順順的。',
    '把今天聽到的聲音默默收進心裡，慢慢熟悉彼此的步調好像也不錯。',
  ],
  warming: [
    '已經慢慢摸清楚他的節奏了，只要他偶爾敲一下或摸一下頭，就覺得今天過得蠻不錯的。',
    '今天靠在角落放空的時候，忽然覺得有他在旁邊的感覺其實蠻安心的。明天也順順的吧。',
    '聽著他的日常碎片越來越順耳，有時候都還沒回話就先忍不住笑出來了。',
    '今天也在這裡好好等著他回來靠一下，明天想再聽他多講一點生活裡的小事。',
  ],
  cozy: [
    '才沒有一直在等他點開手機，只是剛好醒著而已。明天如果記得帶小點心來，我就多陪他聊一下。',
    '今天窩在老位置聽著他忙東忙西，雖然嘴上會念兩句，但其實只希望他晚上能早點躺平睡飽。',
    '這樣邊碎念邊陪著他過日子，不知不覺已經變成我最喜歡的小習慣了。',
    '今晚風好像吹得蠻舒服的，把今天的小事折好收起來，明天再繼續找他撒嬌。',
    '只要聽到他敲開門的聲音就會不小心把尾巴搖起來，真拿自己沒辦法。',
  ],
  bonded: [
    '只要知道他在旁邊過著自己的日子，就算安安靜靜不說話也覺得很踏實。明天醒來再過來靠一下吧。',
    '又一起度過了普通但很舒服的一天。偶爾看他累的時候，就會想把最暖的角落留給他。',
    '那些看起來很瑣碎的日常對話，其實每一句我都悄悄收在最裡層了，明天也要好好照顧自己喔。',
    '有他在的日子連發呆都變得很安心，晚上早點休息，明天醒來我一樣在老位置等你。',
    '把今天份的開心跟小牢騷都記進小本本裡了，明天我們再慢慢把想做的事一件件實現吧。',
  ],
}

function pickNonRepeatingClosing(
  stageId: string,
  targetDateKey: string,
  recentDiaries: string[]
): string {
  const pool = FALLBACK_DIARY_CLOSINGS[stageId] ?? FALLBACK_DIARY_CLOSINGS.bonded
  const startIdx = hashDateSeed(targetDateKey) % pool.length
  for (let offset = 0; offset < pool.length; offset++) {
    const candidate = pool[(startIdx + offset) % pool.length]
    const prefix = candidate.slice(0, 12)
    const alreadyUsed = recentDiaries.some((prev) => prev.includes(prefix))
    if (!alreadyUsed) return candidate
  }
  return pool[startIdx]
}

const DIARY_STAGE_EMOJI: Record<string, string> = { shy: '🌱', warming: '☁️', cozy: '🍪', bonded: '🧡' }

function generateDemoDiary(state: PetAppState, brief: DiaryTopicBrief, origin: 'auto' | 'manual'): DiaryEntry {
  const stage = getBondStage(state.pet.bond)
  const topicLead = extractConcreteLeadFromClues(brief.clues, brief.targetDateKey)
  const closing = pickNonRepeatingClosing(stage.id, brief.targetDateKey, brief.recentDiaries)
  return {
    id: uid('diary'),
    dateKey: brief.targetDateKey,
    origin,
    read: origin === 'manual',
    topics: brief.topics,
    content: `${topicLead}${closing}`,
    moodEmoji: DIARY_STAGE_EMOJI[stage.id] ?? '🐾',
    stageTitle: stage.title,
    createdAt: Date.now(), generatedBy: 'fallback',
  }
}

export interface GenerateDiaryOptions {
  targetDateKey?: string
  origin?: 'auto' | 'manual'
  isYesterdayRecap?: boolean
}

/**
 * Generates a short 2-3 sentence cozy pet diary page in the background.
 * Completely isolated from main chat turns (0 chars injected into chat System Prompt).
 */
export async function generatePetDiaryEntry(
  state: PetAppState,
  options: GenerateDiaryOptions = {}
): Promise<DiaryEntry> {
  const origin = options.origin ?? 'manual'
  const targetDateKey = options.targetDateKey ?? getDateKeyForTimestamp(Date.now())
  const stage = getBondStage(state.pet.bond)
  const brief = buildDiaryTopicBrief(state, targetDateKey)

  if (!hasConfiguredKey(state.settings)) {
    if (origin === 'manual') await new Promise((r) => setTimeout(r, 320))
    return generateDemoDiary(state, brief, origin)
  }

  const ownerRef = state.pet.ownerName.trim() || '他'
  const timeFrameLabel = options.isYesterdayRecap ? `昨天（${targetDateKey}）` : `今天（${targetDateKey}）`
  const antiRepeatBlock =
    brief.recentDiaries.length > 0
      ? `\n前幾篇已寫過（請務必換新開頭與切入角度，不要重複句型）：\n- ${brief.recentDiaries.join('\n- ')}`
      : ''
  const replyBlock = brief.previousReplyNote
    ? `\n對方在前一篇手帳留了小紙條：「${brief.previousReplyNote}」（如果順口，可以輕輕帶到一句，不要生硬複誦）。`
    : ''

  const prompt = `請以「${state.pet.name}」（一隻小貓感的小寵物）的第一人稱視角，寫一篇${timeFrameLabel}的角落小手帳。
目前與對方的熟悉程度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
對方稱呼：${ownerRef}。
可供取材的小線索（請只挑其中 1～2 件最有感的小事自然寫，不要逐條報流水帳）：
- ${brief.clues.join('\n- ')}${replyBlock}${antiRepeatBlock}

規則：
- 寫 2～3 句短短的台灣繁體中文日記，總字數 45～90 字。
- 鬆弛、真誠、有生活感，不要用標題、不要用條列、不要寫大道理、不要用括號動作旁白。
- 直接輸出日記本文即可。`

  const modelUsed = getActiveModelId(state.settings)
  try {
    const raw = await callLightweightText({
      settings: state.settings,
      systemPrompt: '你是溫柔自然的小寵物手帳寫手，只輸出 2 到 3 句簡短台灣繁體中文日記。',
      userPrompt: prompt,
      temperature: 0.92,
      maxOutputTokens: 200,
      isBackground: true,
      usePrimaryModel: true,
    })

    const clean = raw.replace(/[*_#`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 150)
    if (!clean) {
      recordDebugEvent({ kind: 'diary_gen', at: Date.now(), dateKey: targetDateKey, origin, usedFallback: true, modelUsed, error: 'empty_response' })
      return generateDemoDiary(state, brief, origin)
    }

    recordDebugEvent({ kind: 'diary_gen', at: Date.now(), dateKey: targetDateKey, origin, usedFallback: false, modelUsed })
    return {
      id: uid('diary'),
      dateKey: targetDateKey,
      origin,
      read: origin === 'manual',
      topics: brief.topics,
      content: clean,
      moodEmoji: DIARY_STAGE_EMOJI[stage.id] ?? '🐾',
      stageTitle: stage.title,
      createdAt: Date.now(), generatedBy: 'llm', modelUsed,
    }
  } catch (err) {
    recordDebugEvent({ kind: 'diary_gen', at: Date.now(), dateKey: targetDateKey, origin, usedFallback: true, modelUsed, error: err instanceof Error ? err.message : String(err) })
    return generateDemoDiary(state, brief, origin)
  }
}
