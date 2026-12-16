import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  getActiveModelId,
  getGeminiFallbackChain,
  normalizeGeminiModelId,
} from '../config/models'
import { buildConversationHistory, buildGeminiPayload } from './aiClient'
import { BOND_STAGES, getBondProgressPct, getBondStage, getSnackReaction, pickPetReaction } from './bondStages'
import { addWaterIntake, getPomodoroPetReaction, getWaterPetReaction, recordPomodoroComplete } from './companionCare'
import { selectMemoriesForTurn } from './hippocampus'
import { isDuplicateMemory } from './memoryObserver'
import { buildPetSystemPrompt } from './promptBuilder'
import { inferExpressionFromReply, parsePetReply } from './replyParser'
import { shouldRunSearchSidecar } from './searchSidecar'
import { createInitialPetState, exportPetBackupJson, parsePetBackupJson } from './storage'
import { prepareTextForSpeech } from './ttsService'
import { getMinimalWeatherHint, resolveWeatherAccessory } from './weatherService'

describe('bondStages', () => {
  it('progresses cleanly across all 4 bonding stages', () => {
    expect(getBondStage(0).id).toBe('shy')
    expect(getBondStage(24).id).toBe('shy')
    expect(getBondStage(25).id).toBe('warming')
    expect(getBondStage(65).id).toBe('cozy')
    expect(getBondStage(120).id).toBe('bonded')
    expect(getBondProgressPct(120)).toBe(100)
  })

  it('gives stage-appropriate tactile reactions (shy at Lv.1, affectionate at Lv.4)', () => {
    const shyTap = pickPetReaction(0, 0)
    const bondedTap = pickPetReaction(130, 0)
    expect(shyTap.text).toContain('嚇我一跳')
    expect(bondedTap.text).toContain('靠著你')
    expect(getSnackReaction(0, 'cookie').text).toContain('謝謝')
  })
})

describe('Naturalness Firewall: promptBuilder red-line checks', () => {
  it('stays compact (<700 chars), zero [OS], zero trait sliders, and zero leaked weather on ordinary turns', () => {
    const initial = createInitialPetState(new Date('2026-12-03T14:30:00').getTime())
    const sunnyWeather = {
      current: {
        city: '台北',
        temperatureC: 25,
        condition: 'sunny' as const,
        conditionLabel: '晴天',
        emoji: '☀️',
        isDay: true,
        precipProbPct: 10,
        updatedAt: Date.now(),
      },
      manualCity: '',
      accessoryMode: 'auto' as const,
    }
    const weatherHint = getMinimalWeatherHint(sunnyWeather, '剛吃完午餐好想睡')
    expect(weatherHint).toBe('')

    const prompt = buildPetSystemPrompt({
      pet: initial.pet,
      memories: [],
      weatherHint,
      now: new Date('2026-12-03T14:30:00'),
    })

    expect(prompt).toContain('剛來到你身邊')
    expect(prompt).toContain('|||')
    expect(prompt).not.toContain('[OS]')
    expect(prompt).not.toContain('/100')
    expect(prompt).not.toContain('大肥魚')
    expect(prompt).not.toContain('台北')
    expect(prompt.length).toBeLessThan(700)
  })

  it('injects concise weather hint ONLY when raining or weather is mentioned', () => {
    const rainyWeather = {
      current: {
        city: '台北',
        temperatureC: 21,
        condition: 'rainy' as const,
        conditionLabel: '下雨',
        emoji: '🌧️',
        isDay: true,
        precipProbPct: 80,
        updatedAt: Date.now(),
      },
      manualCity: '',
      accessoryMode: 'auto' as const,
    }
    expect(resolveWeatherAccessory(rainyWeather)).toBe('umbrella')
    const hint = getMinimalWeatherHint(rainyWeather, '早安')
    expect(hint).toBe('窗外正在下雨（21°C）')
    expect(hint.length).toBeLessThanOrEqual(22)
  })

  it('swaps few-shot voice examples as bond deepens', () => {
    const base = createInitialPetState()
    const shyPrompt = buildPetSystemPrompt({ pet: { ...base.pet, bond: 0 }, memories: [] })
    const cozyPrompt = buildPetSystemPrompt({ pet: { ...base.pet, bond: 80 }, memories: [] })

    expect(shyPrompt).toContain('嗯？……哈囉。')
    expect(cozyPrompt).toContain('才沒在等你')
    expect(shyPrompt).not.toContain('才沒在等你')
  })
})

describe('replyParser', () => {
  it('splits multi-bubble ||| replies and strips markdown, [OS], and theatrical stage directions', () => {
    const bubbles = parsePetReply(
      '[OS] 內心戲 [/OS]\n（歪頭看你）**蛤**，怎麼又加班 ||| 那你有吃飯沒（輕笑）'
    )
    expect(bubbles).toEqual(['蛤，怎麼又加班', '那你有吃飯沒'])
  })

  it('caps overflow bubbles cleanly at 3', () => {
    const bubbles = parsePetReply('一句 ||| 兩句 ||| 三句 ||| 四句')
    expect(bubbles).toHaveLength(3)
    expect(bubbles[2]).toContain('四句')
  })

  it('infers Live2D expressions without needing function calling', () => {
    expect(inferExpressionFromReply('才沒在等你，就剛好醒著')).toBe('6i gi a ri')
    expect(inferExpressionFromReply('辛苦了，躺著休息吧')).toBe('5QAQ')
    expect(inferExpressionFromReply('蛤，真的假的！')).toBe('4OAO')
  })
})

describe('Gemini 2.5 zero-thinking, Gemma compatibility, multimodal, and 429 fallback', () => {
  it('sets thinkingBudget: 0 for gemini-2.5-flash and keeps tools undefined', () => {
    const history = buildConversationHistory([
      { id: '1', role: 'user', bubbles: ['哈囉'], createdAt: 1 },
      { id: '2', role: 'assistant', bubbles: ['嗯？', '哈囉'], createdAt: 2 },
      {
        id: '3',
        role: 'user',
        bubbles: ['你看這隻貓'],
        images: [{ id: 'img1', mimeType: 'image/jpeg', base64: 'AAAA', previewUrl: 'data:image/jpeg;base64,AAAA' }],
        createdAt: 3,
      },
    ])

    expect(history[1].text).toBe('嗯？ 哈囉')

    const geminiBody = buildGeminiPayload({
      model: 'gemini-2.5-flash',
      systemPrompt: '你是 Aibo',
      history,
      temperature: 0.85,
      maxOutputTokens: 320,
    })
    expect(geminiBody.systemInstruction).toBeDefined()
    expect(geminiBody.tools).toBeUndefined()
    const genCfg = geminiBody.generationConfig as Record<string, unknown>
    expect(genCfg.thinkingConfig).toEqual({ thinkingBudget: 0 })

    const contents = geminiBody.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    const lastParts = contents[contents.length - 1].parts
    expect(lastParts.some((p) => 'inlineData' in p)).toBe(true)

    const gemmaBody = buildGeminiPayload({
      model: 'gemma-4-26b-a4b-it',
      systemPrompt: '你是 Aibo',
      history,
      temperature: 0.85,
      maxOutputTokens: 320,
    })
    expect(gemmaBody.systemInstruction).toBeUndefined()
    expect((gemmaBody.generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined()
  })

  it('builds 429 fallback chain starting from active model', () => {
    expect(getGeminiFallbackChain('gemini-2.5-flash', true)).toEqual([
      'gemini-2.5-flash',
      'gemini-3.5-flash-lite',
      'gemma-4-26b-a4b-it',
    ])
    expect(getGeminiFallbackChain('gemini-2.5-flash', false)).toEqual(['gemini-2.5-flash'])
    expect(normalizeGeminiModelId('gemini-2.5-flash-lite')).toBe('gemini-3.5-flash-lite')
    expect(getActiveModelId({ ...DEFAULT_SETTINGS, geminiModel: 'gemini-2.5-flash-lite' })).toBe(
      'gemini-3.5-flash-lite'
    )
  })
})

describe('Hippocampus bounded memory recall, search sidecar, care tools, and backup', () => {
  it('strictly bounds core <= 6 and recalls relevant archival memories <= 3', async () => {
    const initial = createInitialPetState()
    const memories = Array.from({ length: 14 }, (_, i) => ({
      id: `m${i}`,
      text: i === 11 ? '最愛吃拉麵配半熟蛋' : `一般記憶事項編號${i}`,
      createdAt: 1000 + i,
      source: 'auto' as const,
      tier: i < 6 ? ('core' as const) : ('archival' as const),
    }))

    const res = await selectMemoriesForTurn({
      memories,
      queryText: '晚上想吃拉麵',
      settings: initial.settings,
      skipRemoteEmbedding: true,
    })

    expect(res.core).toHaveLength(6)
    expect(res.recalled.length).toBeLessThanOrEqual(3)
    expect(res.recalled.some((m) => m.text.includes('拉麵'))).toBe(true)
  })

  it('triggers search sidecar only on explicit lookup intent or manual toggle', () => {
    expect(shouldRunSearchSidecar('今天好累', false)).toBe(false)
    expect(shouldRunSearchSidecar('幫我查一下台北車站拉麵', false)).toBe(true)
    expect(shouldRunSearchSidecar('台北拉麵', true)).toBe(true)
  })

  it('handles hydration, pomodoro, TTS text sanitization, and API-key-safe JSON backup', () => {
    const state = createInitialPetState()
    state.settings.geminiApiKey = 'AIzaSySECRET_TEST'
    state.pet.bond = 70

    const water = addWaterIntake(state.hydration, 2000)
    expect(water.hitGoalNow).toBe(true)
    expect(getWaterPetReaction(70, true).text.length).toBeGreaterThan(4)

    const pomo = recordPomodoroComplete(state.pomodoro, 25)
    expect(pomo.todaySessions).toBe(1)
    expect(getPomodoroPetReaction(0, 'start', 25).expression).toBe('1desk')

    expect(prepareTextForSpeech('蛤，真的假的 ||| **太扯** 🌧️')).toBe('蛤，真的假的 ， 太扯')
    expect(isDuplicateMemory('喝拿鐵', [{ id: '1', text: '喜歡喝拿鐵', createdAt: 1, source: 'auto' }])).toBe(true)

    const exported = exportPetBackupJson(state)
    expect(exported).not.toContain('AIzaSySECRET_TEST')
    const restored = parsePetBackupJson(exported, state.settings)
    expect(restored.pet.bond).toBe(70)
    expect(restored.settings.geminiApiKey).toBe('AIzaSySECRET_TEST')
  })
})

import { generatePetDiaryEntry } from './diaryService'
import { checkWinner, chooseGomokuMove, createEmptyBoard } from './gomokuEngine'
import { extractLikedVoicePairs } from './promptBuilder'
import {
  computeSleepScore,
  createSleepSession,
  getMinimalSleepHint,
  getWakeupPetReaction,
} from './sleepService'

describe('Phase 3 & Sleep Sanctuary: sleep gating, organic voice learning, Gomoku, and diary', () => {
  it('scores sleep cleanly and gates sleepHint strictly under Naturalness Firewall', () => {
    const startMs = new Date('2026-12-02T23:00:00').getTime()
    const endMs = startMs + 8 * 3_600_000
    const session = createSleepSession({ startTimeMs: startMs, endTimeMs: endMs, source: 'companion' })
    expect(session.score).toBeGreaterThanOrEqual(90)
    expect(computeSleepScore(240, new Date('2026-12-03T03:00:00').getTime())).toBeLessThan(65)

    const sleepState = { isSleeping: false, sleepStartedAt: null, sessions: [session] }

    // 10 hours after waking on unrelated casual topic -> 0 chars leaked!
    expect(getMinimalSleepHint(sleepState, '今天午餐吃什麼', endMs + 10 * 3_600_000)).toBe('')

    // Within 6 hours of waking -> crisp <= 26 char hint
    const freshHint = getMinimalSleepHint(sleepState, '哈囉', endMs + 2 * 3_600_000)
    expect(freshHint).toBe('對方剛睡了8 小時醒來')
    expect(freshHint.length).toBeLessThanOrEqual(26)

    // Stage-tuned wakeup lines
    expect(getWakeupPetReaction(0, session).text).toContain('早安')
    expect(getWakeupPetReaction(80, session).text).toContain('及格')
  })

  it('replaces trailing examples with starred voice pairs without bloating system prompt', () => {
    const state = createInitialPetState()
    const turns = [
      { id: 'u1', role: 'user' as const, bubbles: ['今天好冷'], createdAt: 1 },
      { id: 'a1', role: 'assistant' as const, bubbles: ['那多穿一點啊', '手會冰冰的'], createdAt: 2, liked: true },
      { id: 'u2', role: 'user' as const, bubbles: ['摸摸頭'], createdAt: 3 },
      { id: 'a2', role: 'assistant' as const, bubbles: ['嗯……再一下下就好'], createdAt: 4, liked: true },
    ]

    const pairs = extractLikedVoicePairs(turns, 2)
    expect(pairs).toHaveLength(2)

    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [],
      likedVoicePairs: pairs,
    })
    expect(prompt).toContain('那多穿一點啊 ||| 手會冰冰的')
    expect(prompt).toContain('嗯……再一下下就好')
    expect(prompt.length).toBeLessThan(700)
  })

  it('plays tactical 15x15 Gomoku (blocks immediate 4-in-a-row) and writes isolated pet diary', async () => {
    const board = createEmptyBoard()
    // User places 4 black stones in a row at row 7, cols 4..7
    board[7][4] = 1
    board[7][5] = 1
    board[7][6] = 1
    board[7][7] = 1

    const move = chooseGomokuMove(board, 2, 'standard', 70)
    expect(move).not.toBeNull()
    expect(move!.row).toBe(7)
    expect([3, 8]).toContain(move!.col)

    // Verify 5-in-a-row detection
    board[7][8] = 1
    const win = checkWinner(board, 7, 8)
    expect(win?.winner).toBe(1)

    // Verify diary generation in demo mode
    const state = createInitialPetState()
    const entry = await generatePetDiaryEntry(state)
    expect(entry.content.length).toBeGreaterThan(15)
    expect(entry.stageTitle).toBe('剛來到你身邊')
  })

  it('generates 4-stage Android daily notification copy without any fish or rice clichés', async () => {
    const { buildStageDailyNotificationCopy } = await import('./nativeBridge')
    for (const bond of [5, 25, 60, 90]) {
      const items = buildStageDailyNotificationCopy('Aibo', bond)
      expect(items).toHaveLength(3)
      for (const item of items) {
        expect(item.body.length).toBeGreaterThan(4)
        expect(`${item.title} ${item.body}`).not.toMatch(/大肥魚|魚片|白飯|體重|本鯨/)
      }
    }
  })

  it('aggregates 8-source daily diary topics, enforces 1-per-day auto-diary gating, and preserves Naturalness Firewall', async () => {
    const { buildDiaryTopicBrief, decideAutoDiaryTarget, getDateKeyForTimestamp, updateDailyLogMap } =
      await import('./diaryService')

    const nowMs = new Date('2026-12-04T22:35:00').getTime()
    const todayKey = getDateKeyForTimestamp(nowMs)
    const yesterdayMs = new Date('2026-12-03T19:00:00').getTime()
    const yesterdayKey = getDateKeyForTimestamp(yesterdayMs)

    const state = createInitialPetState()
    state.pet.firstMetAt = yesterdayMs
    state.dailyLogs = updateDailyLogMap(state.dailyLogs, todayKey, (cur) => ({
      ...cur,
      chatCount: 2,
      photosShared: 1,
      petsToday: 3,
      overlayPetsToday: 1,
      snacksToday: ['daifuku'],
      gomokuPlayed: 1,
      gomokuPetWins: 1,
      stageUpTo: 2,
      weatherSummary: '小雨 19°C',
    }))
    state.turns = [
      { id: 'u-today', role: 'user', bubbles: ['今天加班好累但吃了拉麵'], createdAt: nowMs - 3600_000 },
    ]
    state.diary = [
      {
        id: 'd-old',
        dateKey: '2026-12-01',
        origin: 'auto',
        read: true,
        content: '舊日記內容',
        moodEmoji: '🌱',
        stageTitle: '剛來到你身邊',
        createdAt: yesterdayMs - 2 * 86_400_000,
        userReply: '明天帶草莓大福給你',
      },
    ]

    const brief = buildDiaryTopicBrief(state, todayKey, nowMs)
    expect(brief.isQuietDay).toBe(false)
    expect(brief.clues.length).toBeGreaterThanOrEqual(4)
    expect(brief.topics.length).toBeGreaterThanOrEqual(1)
    expect(brief.topics.length).toBeLessThanOrEqual(3)
    expect(brief.previousReplyNote).toBe('明天帶草莓大福給你')
    expect(brief.recentDiaries).toContain('舊日記內容')

    // On open -> catches up on yesterday since yesterday has no diary yet
    expect(decideAutoDiaryTarget(state, 'open', nowMs)).toEqual({
      targetDateKey: yesterdayKey,
      isYesterdayRecap: true,
    })

    // On bedtime / evening >= 22:00 -> writes today's diary
    expect(decideAutoDiaryTarget(state, 'bedtime', nowMs)).toEqual({
      targetDateKey: todayKey,
      isYesterdayRecap: false,
    })
    expect(decideAutoDiaryTarget(state, 'evening', nowMs)).toEqual({
      targetDateKey: todayKey,
      isYesterdayRecap: false,
    })

    // Once today has a diary, never triggers a duplicate auto-diary for today
    const written = await generatePetDiaryEntry(state, { targetDateKey: todayKey, origin: 'auto' })
    expect(written.origin).toBe('auto')
    expect(written.read).toBe(false)
    expect(written.dateKey).toBe(todayKey)
    state.diary = [written, ...state.diary]
    expect(decideAutoDiaryTarget(state, 'bedtime', nowMs)).toBeNull()
    expect(decideAutoDiaryTarget(state, 'evening', nowMs)).toBeNull()

    // Disabled switch -> never auto-writes
    state.settings.autoDiaryEnabled = false
    expect(decideAutoDiaryTarget(state, 'open', nowMs)).toBeNull()
  })

  it('unlocks 24 outside-world spots across 4 bond stages, completes solo trips with souvenirs, and feeds diary without bloating chat prompt', async () => {
    const { buildActiveTrip, completeSoloTrip, getUnlockedSpots, OUTING_SPOTS, pickTripSpot } =
      await import('./outingService')
    const { buildDiaryTopicBrief, getDateKeyForTimestamp, updateDailyLogMap } = await import('./diaryService')

    expect(OUTING_SPOTS).toHaveLength(24)
    expect(getUnlockedSpots(0)).toHaveLength(24)
    expect(getUnlockedSpots(130)).toHaveLength(24)

    // Prioritize unvisited spots
    const allIds = getUnlockedSpots(0).map((s) => s.id)
    const remaining = pickTripSpot(0, allIds.slice(0, 23))
    expect(remaining.id).toBe(allIds[23])

    const state = createInitialPetState()
    state.pet.bond = 70
    const trip = buildActiveTrip({
      bond: state.pet.bond,
      snackId: 'daifuku',
      durationMin: 20,
      visitedSpotIds: [],
    })
    expect(trip.returnAt - trip.startedAt).toBe(20 * 60_000)

    const result = await completeSoloTrip({ state, trip })
    expect(result.postcard.kind).toBe('solo_trip')
    expect(result.postcard.caption.length).toBeGreaterThan(8)
    expect(result.postcard.caption).not.toMatch(/大肥魚|魚片|白飯|體重|本鯨/)
    expect(result.souvenir.name.length).toBeGreaterThan(2)

    // Diary picks up today's outing cleanly
    const todayKey = getDateKeyForTimestamp(Date.now())
    state.dailyLogs = updateDailyLogMap(state.dailyLogs, todayKey, (cur) => ({
      ...cur,
      outingsToday: [result.diaryNote],
    }))
    const brief = buildDiaryTopicBrief(state, todayKey)
    expect(brief.topics).toContain('🌿 外面看看')

    // Naturalness Firewall: permanent System Prompt stays < 700 chars with zero album/souvenir bloat
    state.outing.postcards = [result.postcard]
    state.outing.souvenirs = [result.souvenir]
    const prompt = buildPetSystemPrompt({ pet: state.pet, memories: [] })
    expect(prompt.length).toBeLessThan(700)
    expect(prompt).not.toContain(result.souvenir.name)
  })

  it('handles GPS roaming geometry, unlocked radii, OSM POI filtering, and real-GPS trip completion', async () => {
    const {
      classifyOverpassElement,
      computeCompassDirection,
      formatDistanceLabel,
      getMaxGpsRadiusMeters,
      haversineMeters,
      pickRealPoiForTrip,
    } = await import('./gpsRoamingService')
    const { buildRealGpsTrip, completeSoloTrip } = await import('./outingService')

    // All GPS roaming radii are unlocked without game-level gates
    expect(getMaxGpsRadiusMeters(0)).toBe(25000)
    expect(getMaxGpsRadiusMeters(130)).toBe(25000)

    // Haversine & compass geometry (Taipei Main Station -> Daan Forest Park ~2.6km SE)
    const dist = haversineMeters(25.0478, 121.517, 25.0297, 121.5363)
    expect(dist).toBeGreaterThan(2200)
    expect(dist).toBeLessThan(3200)
    expect(computeCompassDirection(25.0478, 121.517, 25.0297, 121.5363)).toBe('東南')
    expect(formatDistanceLabel(640)).toBe('640 公尺')
    expect(formatDistanceLabel(2660)).toBe('2.7 公里')

    // POI filtering: accepts parks/cafes/bookstores, rejects hospitals/banks/unnamed
    expect(classifyOverpassElement({ name: '大安森林公園', leisure: 'park' })).toEqual({
      name: '大安森林公園',
      category: 'park',
    })
    expect(classifyOverpassElement({ name: '街角咖啡館', amenity: 'cafe' })).toEqual({
      name: '街角咖啡館',
      category: 'cafe',
    })
    expect(classifyOverpassElement({ name: '台大醫院', amenity: 'hospital' })).toBeNull()
    expect(classifyOverpassElement({ name: '台灣銀行', amenity: 'bank' })).toBeNull()
    expect(classifyOverpassElement({ leisure: 'park' })).toBeNull()

    const candidate = {
      osmId: 'way_12345',
      name: '大安森林公園',
      category: 'park' as const,
      lat: 25.0297,
      lon: 121.5363,
      distanceMeters: 1240,
      compassDir: '東南',
    }
    expect(pickRealPoiForTrip([candidate], [])?.name).toBe('大安森林公園')

    const state = createInitialPetState()
    state.pet.bond = 30
    const trip = buildRealGpsTrip({ poi: candidate, snackId: 'milk', durationMin: 20 })
    expect(trip.isRealGps).toBe(true)
    expect(trip.regionLabel).toBe('東南 · 1.2 公里')

    const res = await completeSoloTrip({ state, trip })
    expect(res.postcard.isRealGps).toBe(true)
    expect(res.postcard.placeLabel).toBe('大安森林公園')
    expect(res.postcard.destLat).toBe(25.0297)
    expect(res.postcard.caption).toContain('大安森林公園')
    expect(res.souvenir.spotName).toBe('大安森林公園')
  })

  it('fixes touch-hint pronouns, mirrors user cadence cleanly, prevents ||| self-echoing, and resolves nearest Taiwan city', async () => {
    const { formatTouchHintForUser, inferUserStyleHint } = await import('./promptBuilder')
    const { resolveNearestTaiwanCity } = await import('./weatherService')

    // 1. Pronoun conversion never says "你剛剛輕輕摸了你的頭"
    expect(formatTouchHintForUser('對方剛剛輕輕摸了你的頭', 'Aibo')).toBe(
      '你剛剛輕輕摸了Aibo的頭'
    )
    expect(formatTouchHintForUser('對方剛剛拿了「草莓大福」給你吃', 'Aibo')).toBe(
      '你剛剛拿了「草莓大福」給Aibo吃'
    )
    expect(formatTouchHintForUser('對方剛跟你下完一局五子棋，對方贏了', 'Aibo')).toBe(
      '你剛跟Aibo下完一局五子棋，你贏了'
    )
    expect(formatTouchHintForUser('對方剛喝了一杯水', 'Aibo')).toBe('你剛喝了一杯水')

    // 2. Mirrors user's casual no-period texting cadence & keeps prompt compact (< 700 chars)
    const casualTurns = [
      { id: 'u1', role: 'user' as const, bubbles: ['放假的一天 真開心'], createdAt: 1 },
      { id: 'a1', role: 'assistant' as const, bubbles: ['對喔', '今天不用上班'], createdAt: 2 },
      { id: 'u2', role: 'user' as const, bubbles: ['整天在家耍廢啊'], createdAt: 3 },
      { id: 'a2', role: 'assistant' as const, bubbles: ['聽起來蠻好的', '我陪你'], createdAt: 4 },
      { id: 'u3', role: 'user' as const, bubbles: ['我也不知道誒 明天也放假'], createdAt: 5 },
      { id: 'a3', role: 'assistant' as const, bubbles: ['那可以睡晚一點', '慢慢來'], createdAt: 6 },
      { id: 'u4', role: 'user' as const, bubbles: ['放假就變懶散了 打字打錯哈哈'], createdAt: 7 },
    ]
    const styleHint = inferUserStyleHint(casualTurns)
    expect(styleHint).toContain('不太用句號')
    expect(styleHint.length).toBeLessThanOrEqual(42)

    const initial = createInitialPetState()
    const promptWithStyle = buildPetSystemPrompt({
      pet: initial.pet,
      memories: [],
      userStyleHint: styleHint,
    })
    expect(promptWithStyle).toContain(styleHint)
    expect(promptWithStyle.length).toBeLessThan(700)

    expect(promptWithStyle).toContain('|||')

    // 3. History strips ||| from ALL assistant turns (zero-||| anti-echo) while stage examples preserve <= 1 |||
    const hist = buildConversationHistory(casualTurns, 16)
    const assistantMsgs = hist.filter((m) => m.role === 'assistant')
    expect(assistantMsgs).toHaveLength(3)
    expect(assistantMsgs.every((m) => !m.text.includes('|||'))).toBe(true)
    for (const stage of BOND_STAGES) {
      const multiCount = stage.examples.filter((ex) => ex.aibo.includes('|||')).length
      expect(multiCount).toBeLessThanOrEqual(1)
    }

    // 4. Nearest Taiwan city lookup for GPS weather
    expect(resolveNearestTaiwanCity(25.033, 121.565)).toBe('台北')
    expect(resolveNearestTaiwanCity(24.15, 120.67)).toBe('台中')
    expect(resolveNearestTaiwanCity(22.63, 120.3)).toBe('高雄')
    expect(resolveNearestTaiwanCity(35.68, 139.76)).toBe('你這邊')
  })

  it('gates passive rain/wakeup hints once per session, preserves lastChatAt across petting, and inserts history time dividers', async () => {
    const { formatHistoryTimeGap } = await import('./aiClient')
    const { mergeWithDefaults } = await import('./storage')

    // 1. Passive weather rain hint: fires on session opening, suppressed mid-session, fires again on explicit ask
    const baseNow = new Date('2026-12-04T15:00:00').getTime()
    const rainyWeather = {
      current: {
        city: '台北',
        temperatureC: 20,
        condition: 'rainy' as const,
        conditionLabel: '下雨',
        emoji: '🌧️',
        isDay: true,
        precipProbPct: 85,
        updatedAt: baseNow,
      },
      manualCity: '',
      accessoryMode: 'auto' as const,
    }
    const oldSessionTurns = [
      { id: 'a-old', role: 'assistant' as const, bubbles: ['早安'], createdAt: baseNow - 4 * 3_600_000 },
    ]
    const activeSessionTurns = [
      { id: 'a-now', role: 'assistant' as const, bubbles: ['對啊下好大'], createdAt: baseNow - 5 * 60_000 },
    ]
    expect(getMinimalWeatherHint(rainyWeather, '今天工作好忙', oldSessionTurns, baseNow)).toBe(
      '窗外正在下雨（20°C）'
    )
    expect(getMinimalWeatherHint(rainyWeather, '晚餐要吃什麼', activeSessionTurns, baseNow)).toBe('')
    expect(getMinimalWeatherHint(rainyWeather, '等下出門要帶傘嗎', activeSessionTurns, baseNow)).toBe(
      '台北現在下雨（20°C）'
    )

    // 2. Passive sleep wakeup hint: fires on first turn after waking, suppressed after first reply, fires on explicit sleep mention
    const wakeAt = new Date('2026-12-04T08:00:00').getTime()
    const sleepSession = createSleepSession({
      startTimeMs: wakeAt - 7 * 3_600_000,
      endTimeMs: wakeAt,
      source: 'companion',
    })
    const sleepState = { isSleeping: false, sleepStartedAt: null, sessions: [sleepSession] }
    const morningNow = wakeAt + 90 * 60_000
    const beforeWakeTurns = [
      { id: 'a-prev', role: 'assistant' as const, bubbles: ['晚安'], createdAt: wakeAt - 8 * 3_600_000 },
    ]
    const afterWakeTurns = [
      { id: 'a-wake', role: 'assistant' as const, bubbles: ['醒啦'], createdAt: wakeAt + 20 * 60_000 },
    ]
    expect(getMinimalSleepHint(sleepState, '在幹嘛', morningNow, beforeWakeTurns)).toBe(
      '對方剛睡了7 小時醒來'
    )
    expect(getMinimalSleepHint(sleepState, '中午想吃咖哩', morningNow, afterWakeTurns)).toBe('')
    expect(getMinimalSleepHint(sleepState, '今天還是好累喔', morningNow, afterWakeTurns)).toBe(
      '對方剛睡了7 小時醒來'
    )

    // 3. lastChatAt stays separate from lastInteractionAt (petting/feeding does not erase multi-day chat gap)
    const twoDaysAgo = baseNow - 2 * 86_400_000 - 3_600_000
    const petState = createInitialPetState(twoDaysAgo)
    petState.pet.lastInteractionAt = baseNow - 10_000 // just petted 10s ago
    petState.pet.lastChatAt = twoDaysAgo
    petState.pet.pendingTouchHint = '對方剛剛輕輕摸了你的頭'
    const promptAfterPet = buildPetSystemPrompt({
      pet: petState.pet,
      memories: [],
      now: new Date(baseNow),
    })
    expect(promptAfterPet).toContain('已經隔了 2 天沒聊天')
    expect(promptAfterPet).toContain('對方剛剛輕輕摸了你的頭')
    expect(promptAfterPet.length).toBeLessThan(700)

    // Legacy save without lastChatAt falls back cleanly to lastInteractionAt
    const legacyMerged = mergeWithDefaults({
      pet: { ...petState.pet, lastChatAt: undefined, lastInteractionAt: twoDaysAgo },
    })
    expect(legacyMerged.pet.lastChatAt).toBe(twoDaysAgo)

    // 4. History time dividers across multi-hour & cross-day gaps (never on assistant turns, no false midnight trigger)
    const d1Late = new Date('2026-12-01T23:55:00').getTime()
    const d2Early = new Date('2026-12-02T00:05:00').getTime()
    const d2Noon = new Date('2026-12-02T12:00:00').getTime()
    const d2Evening = new Date('2026-12-02T18:00:00').getTime()
    const d4Morning = new Date('2026-12-04T09:00:00').getTime()

    expect(formatHistoryTimeGap(d1Late, d2Early)).toBe('')
    expect(formatHistoryTimeGap(d1Late, d2Noon)).toBe('--- 隔天 ---')
    expect(formatHistoryTimeGap(d2Noon, d2Evening)).toBe('--- 隔了 6 小時 ---')
    expect(formatHistoryTimeGap(d2Evening, d4Morning)).toBe('--- 隔了 2 天 ---')

    const spacedHistory = buildConversationHistory([
      { id: 'u1', role: 'user', bubbles: ['準備要睡了'], createdAt: d1Late },
      { id: 'a1', role: 'assistant', bubbles: ['晚安'], createdAt: d1Late + 30_000 },
      { id: 'u2', role: 'user', bubbles: ['午安吃飽沒'], createdAt: d2Noon },
      { id: 'a2', role: 'assistant', bubbles: ['剛醒而已'], createdAt: d2Noon + 30_000 },
      { id: 'u3', role: 'user', bubbles: ['好久沒開來找你'], createdAt: d4Morning },
    ])
    expect(spacedHistory[0].text).toBe('準備要睡了')
    expect(spacedHistory[1].text).toBe('晚安')
    expect(spacedHistory[2].text).toBe('--- 隔天 ---\n午安吃飽沒')
    expect(spacedHistory[3].text).toBe('剛醒而已')
    expect(spacedHistory[4].text).toBe('--- 隔了 2 天 ---\n好久沒開來找你')
  })

  it('observes short answers to Aibo questions / name intros and routes background calls to flash-lite first', async () => {
    const { shouldObserveTurn } = await import('./memoryObserver')
    const { getGeminiBackgroundChain } = await import('../config/models')

    // Trivial greetings still skipped
    expect(shouldObserveTurn('早安', '')).toBe(false)
    expect(shouldObserveTurn('好啊', '外面風很涼')).toBe(false)

    // Short name intro or direct answer to Aibo's question is now observed!
    expect(shouldObserveTurn('叫我阿哲', '')).toBe(true)
    expect(shouldObserveTurn('小明', 'Aibo 那你要我怎麼叫你？')).toBe(true)
    expect(shouldObserveTurn('拉麵', '你平常最喜歡吃什麼？')).toBe(true)

    // Background chain spares main gemini-2.5-flash 250 RPD quota by starting on flash-lite (500 RPD)
    expect(getGeminiBackgroundChain('gemini-2.5-flash', true)).toEqual([
      'gemini-3.5-flash-lite',
      'gemma-4-26b-a4b-it',
      'gemini-2.5-flash',
    ])
    expect(getGeminiBackgroundChain('gemini-2.5-flash', false)).toEqual(['gemini-2.5-flash'])
  })

  it('deterministically captures English/Chinese names like 我叫做Cris, uses JSON mode on Gemini, and deduplicates semantic duplicates', async () => {
    const { extractLocalOwnerName, sanitizeOwnerName } = await import('./memoryObserver')

    expect(extractLocalOwnerName('對了 我叫做Cris')).toBe('Cris')
    expect(extractLocalOwnerName('對了 你知道嗎 我叫Cris')).toBe('Cris')
    expect(extractLocalOwnerName('你可以叫我阿哲就好')).toBe('阿哲')
    expect(extractLocalOwnerName('我的名字是 Alex喔')).toBe('Alex')
    expect(extractLocalOwnerName('今天天氣不錯')).toBeUndefined()
    expect(extractLocalOwnerName('我想想 你知道我叫什麼嗎')).toBeUndefined()
    expect(extractLocalOwnerName('猜猜我叫啥')).toBeUndefined()
    expect(extractLocalOwnerName('我叫你起床')).toBeUndefined()

    expect(sanitizeOwnerName('Cris（使用者）')).toBe('Cris')
    expect(sanitizeOwnerName('什麼嗎')).toBeUndefined()
    expect(sanitizeOwnerName('叫什麼')).toBeUndefined()
    expect(sanitizeOwnerName('null')).toBeUndefined()
    expect(sanitizeOwnerName('對方')).toBeUndefined()

    // JSON mode enabled on Gemini, omitted on Gemma
    const geminiJsonBody = buildGeminiPayload({
      model: 'gemini-3.5-flash-lite',
      systemPrompt: 'JSON only',
      history: [{ role: 'user', text: '對了 我叫做Cris' }],
      temperature: 0.1,
      maxOutputTokens: 320,
      responseMimeType: 'application/json',
    })
    expect((geminiJsonBody.generationConfig as Record<string, unknown>).responseMimeType).toBe(
      'application/json'
    )

    const gemmaJsonBody = buildGeminiPayload({
      model: 'gemma-4-26b-a4b-it',
      systemPrompt: 'JSON only',
      history: [{ role: 'user', text: '對了 我叫做Cris' }],
      temperature: 0.1,
      maxOutputTokens: 320,
      responseMimeType: 'application/json',
    })
    expect((gemmaJsonBody.generationConfig as Record<string, unknown>).responseMimeType).toBeUndefined()

    // Semantic vector deduplication catches near-identical memories with different wording
    const existing = [
      { id: 'm1', text: '喜歡早起享受安靜時光', createdAt: 1, source: 'auto' as const, embedding: [0.8, 0.6, 0] },
    ]
    expect(isDuplicateMemory('習慣清晨早起', existing, [0.81, 0.586, 0])).toBe(true)
    expect(isDuplicateMemory('喜歡喝無糖拿鐵', existing, [0, 0, 1])).toBe(false)
  })

  it('uses supply-side natural memory recall (cooldown, breakthrough, session serendipity, episode decay) with zero negative prompt rules', async () => {
    const { computeTimeAffinityBonus, detectMentionedMemoryIds } = await import('./hippocampus')
    const state = createInitialPetState()
    const nowMs = new Date('2026-12-04T07:30:00').getTime()
    const morning = new Date(nowMs)

    const earlyBird = {
      id: 'mem-early',
      text: '喜歡早起享受安靜時光',
      createdAt: nowMs - 10 * 86_400_000,
      source: 'auto' as const,
      tier: 'archival' as const,
      kind: 'profile' as const,
    }
    const latte = {
      id: 'mem-latte',
      text: '喜歡喝無糖拿鐵',
      createdAt: nowMs - 10 * 86_400_000,
      source: 'auto' as const,
      tier: 'archival' as const,
      kind: 'profile' as const,
    }
    const oldEpisode = {
      id: 'mem-ep',
      text: '這兩天連假在家耍廢',
      createdAt: nowMs - 10 * 86_400_000,
      source: 'auto' as const,
      tier: 'archival' as const,
      kind: 'episode' as const,
    }

    // 1. Prompt has ZERO negative memory rules, stays < 700 chars, and cleanly omits memory block when gated to 0
    const promptWithMemories = buildPetSystemPrompt({
      pet: state.pet,
      memories: [earlyBird, latte],
      coreMemories: [latte],
      recalledMemories: [earlyBird],
      now: morning,
    })
    expect(promptWithMemories).not.toContain('不用一直重複')
    expect(promptWithMemories).not.toContain('不要重複')
    expect(promptWithMemories).toContain('你平常知道關於對方的事：')
    expect(promptWithMemories).toContain('聊到這裡，你剛好想到：')
    expect(promptWithMemories.length).toBeLessThan(700)

    const promptGatedQuiet = buildPetSystemPrompt({
      pet: state.pet,
      memories: [earlyBird],
      coreMemories: [],
      recalledMemories: [],
      now: morning,
    })
    expect(promptGatedQuiet).not.toContain('喜歡早起')
    expect(promptGatedQuiet).not.toContain('你才剛認識對方')
    expect(promptGatedQuiet.length).toBeLessThan(700)

    // 2. Post-reply mention detection catches real mentions without false positives on generic "喜歡"
    expect(detectMentionedMemoryIds('早起真的很舒服耶，空氣很涼', [earlyBird, latte])).toEqual([
      'mem-early',
    ])
    expect(detectMentionedMemoryIds('我也喜歡這樣慢慢聊天', [earlyBird, latte])).toEqual([])

    // 3. Cooldown suppresses unrelated mid-session repeats, while explicit user topic breaks through
    const recentSessionTurns = [
      {
        id: 'a-recent',
        role: 'assistant' as const,
        bubbles: ['對啊你平常早起精神都很好'],
        createdAt: nowMs - 5 * 60_000,
      },
    ]
    const cooledEarlyBird = { ...earlyBird, lastMentionedAt: nowMs - 5 * 60_000, mentionCount: 1 }

    const unrelatedMidSession = await selectMemoriesForTurn({
      memories: [cooledEarlyBird],
      queryText: '今天晚餐吃什麼',
      settings: state.settings,
      recentTurns: recentSessionTurns,
      nowMs,
      coreLimit: 2,
      recalledLimit: 2,
      skipRemoteEmbedding: true,
    })
    expect(unrelatedMidSession.core).toEqual([])
    expect(unrelatedMidSession.recalled).toEqual([])

    const explicitBreakthrough = await selectMemoriesForTurn({
      memories: [cooledEarlyBird],
      queryText: '明天鬧鐘設 6 點要早起',
      settings: state.settings,
      recentTurns: recentSessionTurns,
      nowMs,
      coreLimit: 2,
      recalledLimit: 2,
      skipRemoteEmbedding: true,
    })
    expect(explicitBreakthrough.recalled.map((m) => m.id)).toContain('mem-early')

    // 4. Session-opening serendipity (>= 4h gap) surfaces 1 uncooled memory with morning time affinity,
    //    while stale >7d episodes stay out of passive background unless explicitly referenced
    expect(computeTimeAffinityBonus(earlyBird.text, morning)).toBeGreaterThan(0)
    const oldSessionTurns = [
      {
        id: 'a-old',
        role: 'assistant' as const,
        bubbles: ['晚安好好睡'],
        createdAt: nowMs - 6 * 3_600_000,
      },
    ]

    const sessionOpen = await selectMemoriesForTurn({
      memories: [oldEpisode, latte, earlyBird],
      queryText: '哈囉早安',
      settings: state.settings,
      recentTurns: oldSessionTurns,
      nowMs,
      coreLimit: 2,
      recalledLimit: 2,
      skipRemoteEmbedding: true,
    })
    expect(sessionOpen.core).toHaveLength(1)
    expect(sessionOpen.core[0].id).toBe('mem-early')

    // Stale episode alone never appears in passive background core
    const staleOnlySessionOpen = await selectMemoriesForTurn({
      memories: [oldEpisode],
      queryText: '哈囉早安',
      settings: state.settings,
      recentTurns: oldSessionTurns,
      nowMs,
      coreLimit: 2,
      recalledLimit: 2,
      skipRemoteEmbedding: true,
    })
    expect(staleOnlySessionOpen.core).toEqual([])
    expect(staleOnlySessionOpen.recalled).toEqual([])

    // But explicit user mention still recalls the stale episode from archival!
    const staleExplicitRecall = await selectMemoriesForTurn({
      memories: [oldEpisode],
      queryText: '上次連假在家耍廢好爽',
      settings: state.settings,
      recentTurns: recentSessionTurns,
      nowMs,
      coreLimit: 2,
      recalledLimit: 2,
      skipRemoteEmbedding: true,
    })
    expect(staleExplicitRecall.recalled.map((m) => m.id)).toContain('mem-ep')

    // Mid-session restraint with small memory library (< 4, no manual pinned) -> quiet background
    const quietMidSession = await selectMemoriesForTurn({
      memories: [latte, earlyBird],
      queryText: '等等不知道要看什麼電影',
      settings: state.settings,
      recentTurns: recentSessionTurns,
      nowMs,
      coreLimit: 2,
      recalledLimit: 2,
      skipRemoteEmbedding: true,
    })
    expect(quietMidSession.core).toEqual([])
    expect(quietMidSession.recalled).toEqual([])
  })

  it('scores Deep/REM/Light/Awake sleep stages, merges smartwatch stages over bare timers, and preserves Naturalness Firewall', async () => {
    const { mergeSleepSessions, formatSleepSourceLabel } = await import('./healthConnectBridge')
    const { buildSleepChatMessage, hasSleepStages } = await import('./sleepService')

    const startMs = new Date('2026-12-03T23:15:00').getTime()
    const endMs = startMs + 480 * 60_000

    const bareCompanion = createSleepSession({
      startTimeMs: startMs,
      endTimeMs: endMs,
      source: 'companion',
    })
    const richWatch = createSleepSession({
      startTimeMs: startMs + 5 * 60_000,
      endTimeMs: endMs,
      source: 'health_connect',
      sourceLabel: formatSleepSourceLabel('com.mi.health'),
      deepMin: 95,
      remMin: 90,
      lightMin: 275,
      awakeMin: 15,
    })

    expect(hasSleepStages(bareCompanion)).toBe(false)
    expect(hasSleepStages(richWatch)).toBe(true)
    expect(richWatch.sourceLabel).toBe('小米運動健康')
    expect(richWatch.score).toBeGreaterThanOrEqual(92)

    // Poor restorative ratio (low deep+REM, high awake) scores noticeably lower
    const shallowWatch = createSleepSession({
      startTimeMs: startMs,
      endTimeMs: endMs,
      source: 'health_connect',
      deepMin: 20,
      remMin: 20,
      lightMin: 320,
      awakeMin: 120,
    })
    expect(shallowWatch.score).toBeLessThan(richWatch.score)

    // Merging overlapping same-night sessions keeps the richer smartwatch Deep/REM record
    const merged = mergeSleepSessions([bareCompanion], [richWatch])
    expect(merged).toHaveLength(1)
    expect(merged[0].deepMin).toBe(95)
    expect(merged[0].remMin).toBe(90)

    // Naturalness Firewall: 0 chars leaked on unrelated casual chat >6h after wake
    const sleepState = { isSleeping: false, sleepStartedAt: null, sessions: merged }
    expect(getMinimalSleepHint(sleepState, '等一下吃什麼好', endMs + 8 * 3_600_000)).toBe('')
    // Includes concise stage summary when user explicitly mentions sleep
    const sleepHint = getMinimalSleepHint(sleepState, '今天覺得有點累是不是昨晚沒睡沉', endMs + 8 * 3_600_000)
    expect(sleepHint).toContain('深睡1h35m')
    expect(sleepHint).toContain('REM1h30m')

    expect(buildSleepChatMessage(richWatch)).toContain('深眠 1h35m')
  })

  it('supports hydration undo, 7-day history, pomodoro task logs, memory categories, and legal Western Chess AI moves', async () => {
    const {
      getLast7DaysWater,
      undoLastWaterIntake,
      updateWaterGoal,
    } = await import('./companionCare')
    const { buildMemoriesMarkdown, inferMemoryCategory } = await import('./memoryObserver')
    const { chooseChessMove } = await import('./chessEngine')
    const { Chess } = await import('chess.js')

    const state = createInitialPetState()
    const w1 = addWaterIntake(state.hydration, 250, '一杯開水')
    const w2 = addWaterIntake(w1.next, 350, '溫茶')
    expect(w2.next.todayMl).toBe(600)
    expect(w2.next.logs).toHaveLength(2)

    const undone = undoLastWaterIntake(w2.next)
    expect(undone.todayMl).toBe(250)
    expect(undone.cupsToday).toBe(1)

    const updatedGoal = updateWaterGoal(undone, 2500)
    expect(updatedGoal.goalMl).toBe(2500)
    expect(getLast7DaysWater(updatedGoal)).toHaveLength(7)

    const pomo = recordPomodoroComplete(state.pomodoro, 25, '寫程式')
    expect(pomo.logs?.[0].label).toBe('寫程式')
    expect(pomo.streakDays).toBe(1)

    // Memory categories & Markdown export
    expect(inferMemoryCategory('喜歡喝無糖拿鐵')).toBe('preference')
    expect(inferMemoryCategory('討厭吃香菜')).toBe('dislike')
    expect(inferMemoryCategory('每天固定晚上十一點睡覺')).toBe('habit')
    const md = buildMemoriesMarkdown(
      'Aibo',
      [{ id: 'm1', text: '喜歡喝無糖拿鐵', createdAt: Date.now(), source: 'manual', tier: 'core' }],
      []
    )
    expect(md).toContain('[喜好] 喜歡喝無糖拿鐵')

    // Chess AI produces legal FIDE move without fish clichés
    const game = new Chess()
    game.move('e4')
    const aiChoice = chooseChessMove(game.fen(), 'standard')
    expect(aiChoice).not.toBeNull()
    expect(aiChoice!.banter).not.toMatch(/大肥魚|魚片|白飯|體重|本鯨/)
    expect(() => game.move(aiChoice!.move)).not.toThrow()
  })
})

describe('Naturalness-First Context Engine (Time, Location, Weather, Care, Sidecar)', () => {
  it('formats compact weekday/date/holiday time anchor and keeps casual prompts strictly < 700 chars', async () => {
    const { describeRichTimeContext } = await import('./contextAssembler')
    const xmas = new Date('2026-12-25T20:15:00')
    const xmasLabel = describeRichTimeContext(xmas, xmas.getTime() - 10 * 60_000)
    expect(xmasLabel).toContain('12/25')
    expect(xmasLabel).toContain('週五')
    expect(xmasLabel).toContain('聖誕節')

    const friNight = new Date('2026-12-04T19:30:00')
    expect(describeRichTimeContext(friNight, friNight.getTime())).toContain('週五晚')

    const initial = createInitialPetState(friNight.getTime())
    const prompt = buildPetSystemPrompt({ pet: initial.pet, memories: [], now: friNight })
    expect(prompt.length).toBeLessThan(700)
  })

  it('unlocks rich weather, district location, 4-stage sleep, hydration, focus & wish capsules ONLY on matching intents with <= 75 char budget', async () => {
    const { assembleAmbientContext } = await import('./contextAssembler')
    const now = new Date('2026-12-04T15:00:00').getTime()
    const base = createInitialPetState(now)
    const state = {
      ...base,
      weather: {
        current: {
          city: '台北市大安區',
          temperatureC: 21,
          apparentC: 18,
          humidityPct: 80,
          condition: 'cloudy' as const,
          conditionLabel: '多雲',
          emoji: '⛅',
          isDay: true,
          precipProbPct: 60,
          updatedAt: now,
        },
        manualCity: '',
        accessoryMode: 'auto' as const,
      },
      hydration: { ...base.hydration, todayMl: 500, goalMl: 2000 },
      pomodoro: { ...base.pomodoro, todaySessions: 2, todayMinutes: 50 },
      sleep: {
        isSleeping: false,
        sleepStartedAt: null,
        sessions: [
          {
            id: 's1',
            startTimeMs: now - 14 * 3_600_000,
            endTimeMs: now - 7.5 * 3_600_000,
            durationMin: 390,
            deepMin: 38,
            remMin: 95,
            lightMin: 245,
            awakeMin: 12,
            score: 74,
            source: 'health_connect' as const,
          },
        ],
      },
      wishlist: [
        { id: 'w1', text: '想去看一次夜景', owner: 'aibo' as const, done: false, createdAt: now },
      ],
    }

    // Ordinary casual turn -> ZERO weather/location/care leakage
    const casual = assembleAmbientContext({ state, userText: '剛吃完午餐好想發呆', nowMs: now })
    expect(casual.weatherHint).toBe('')
    expect(casual.sleepHint).toBe('')
    expect(casual.extraContext).toBe('')

    // Apparel / weather turn -> city + temp + apparent + humidity + precip prob
    const apparel = assembleAmbientContext({ state, userText: '等一下出門穿什麼外套好', nowMs: now })
    expect(apparel.weatherHint).toContain('台北市大安區')
    expect(apparel.weatherHint).toContain('體感 18°C')
    expect(apparel.weatherHint).toContain('濕度 80%')
    expect(apparel.weatherHint).toContain('降雨率 60%')

    // Local food / nearby intent -> unlocks district location cleanly
    const nearby = assembleAmbientContext({ state, userText: '這附近有什麼好吃的拉麵', nowMs: now })
    expect(nearby.extraContext).toContain('台北市大安區')

    // Fatigue / dream turn -> unlocks colloquial Deep/REM sleep breakdown + focus stats
    const tired = assembleAmbientContext({
      state,
      userText: '昨晚一直做夢好累，剛忙完工作',
      nowMs: now,
    })
    expect(tired.sleepHint).toContain('深眠偏少 38m')
    expect(tired.sleepHint).toContain('REM')
    expect(tired.extraContext).toContain('已專注 2 輪')

    // Thirst + boredom overlap -> stays strictly within <= 75 char budget
    const multi = assembleAmbientContext({
      state,
      userText: '好渴喔想買飲料，這附近週末無聊可以幹嘛工作剛做完',
      nowMs: now,
    })
    expect(multi.extraContext.length).toBeLessThanOrEqual(75)
  })

  it('auto-triggers searchSidecar on timely/local queries and enriches with city & date', async () => {
    const { buildEnrichedSearchQuery } = await import('./searchSidecar')
    expect(shouldRunSearchSidecar('明天會不會下雨', false)).toBe(true)
    expect(shouldRunSearchSidecar('這附近推薦好吃的拉麵', false)).toBe(true)
    expect(shouldRunSearchSidecar('剛吃完午餐好想睡', false)).toBe(false)

    const enriched = buildEnrichedSearchQuery('這附近推薦好吃的拉麵', {
      city: '台北市大安區',
      now: new Date('2026-12-05T12:00:00'),
    })
    expect(enriched).toContain('2026-12-05')
    expect(enriched).toContain('台北市大安區')
  })

  it('skips remote embedding ONLY on pure phatic greetings/acks so semantic tool routing never loses accuracy', async () => {
    const { isPurePhaticUtterance } = await import('./hippocampus')

    // Pure phatic -> safely skip remote embedding
    expect(isPurePhaticUtterance('早安')).toBe(true)
    expect(isPurePhaticUtterance('晚安～')).toBe(true)
    expect(isPurePhaticUtterance('嗯嗯')).toBe(true)
    expect(isPurePhaticUtterance('哈哈哈')).toBe(true)
    expect(isPurePhaticUtterance('好喔！')).toBe(true)
    expect(isPurePhaticUtterance('ok')).toBe(true)

    // Implicit tool triggers / emotions / questions -> NEVER skipped
    expect(isPurePhaticUtterance('肚子快餓扁了')).toBe(false)
    expect(isPurePhaticUtterance('口乾死了')).toBe(false)
    expect(isPurePhaticUtterance('明天會不會下雨')).toBe(false)
    expect(isPurePhaticUtterance('好累想睡')).toBe(false)
    expect(isPurePhaticUtterance('剛喝一杯拿鐵')).toBe(false)
    expect(isPurePhaticUtterance('早安，今天台北冷嗎')).toBe(false)
  })

  it('enforces prompt budget guard on heavy turns while preserving subconscious tool results and search facts intact', () => {
    const state = createInitialPetState()
    state.pet.ownerName = '阿哲'
    const now = new Date('2026-12-06T20:00:00')
    const longCore = [
      { id: 'c1', text: '對方平常喜歡在下雨天的咖啡廳角落寫程式，常點無糖燕麥拿鐵', createdAt: 1, source: 'manual' as const, tier: 'core' as const },
      { id: 'c2', text: '對方最近在準備年底的大專案發表會，偶爾會加班到很晚', createdAt: 2, source: 'manual' as const, tier: 'core' as const },
    ]
    const longRecalled = [
      { id: 'r1', text: '上週去大安森林公園散步的時候遇到一隻橘貓蹭褲腳', createdAt: 3, source: 'auto' as const },
      { id: 'r2', text: '說好週末天氣好的話要一起去河濱騎腳踏車看夕陽', createdAt: 4, source: 'auto' as const },
    ]
    const longPetMemories = [
      { id: 'p1', text: '最愛吃草莓大福配溫熱的麥茶，下雨天會特別想窩在窗邊', createdAt: 5, source: 'auto' as const, subject: 'pet' as const },
      { id: 'p2', text: '答應對方等他忙完專案要一起慶祝吃頓好吃的拉麵', createdAt: 6, source: 'auto' as const, subject: 'pet' as const },
      { id: 'p3', text: '每次聽到爵士樂就會忍不住跟著節奏輕輕晃尾巴', createdAt: 7, source: 'auto' as const, subject: 'pet' as const },
    ]
    const toolNote = '剛順手幫對方記了喝水 350ml（今日共 1400ml），並已開始 25 分鐘專注番茄鐘'

    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [...longCore, ...longRecalled, ...longPetMemories],
      coreMemories: longCore,
      recalledMemories: longRecalled,
      wovenMemoryHints: [
        '願望瓶還寫著「想一起去看海邊夕陽」',
        '昨天手帳寫到窗外風很涼想喝熱可可',
      ],
      extraContext: '這陣子已專注 4 輪（100m），今天喝水還差一點，剛結束一場五子棋小勝',
      subconsciousNote: toolNote,
      weatherHint: '台北市大安區 陰雨 17°C',
      sleepHint: '昨晚睡了 6.2h，深眠偏少',
      now,
    })

    // Non-search prompt stays tightly bounded AND preserves tool results 100%
    expect(prompt.length).toBeLessThanOrEqual(960)
    expect(prompt).toContain(toolNote)

    // Explicit food/agency intent in extraContext survives when coreOwner/petSelf compete for space
    const desireExtra = '你現在偏想吃清爽的東西'
    const desirePrompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [...longCore, ...longPetMemories],
      coreMemories: longCore,
      recalledMemories: longRecalled,
      wovenMemoryHints: ['願望瓶還寫著「想一起去看海邊夕陽」'],
      extraContext: desireExtra,
      now,
    })
    expect(desirePrompt.length).toBeLessThanOrEqual(960)
    expect(desirePrompt).toContain(desireExtra)
  })

  it('weaves concrete daily clues into fallback diaries and avoids repeating recent diary templates', async () => {
    const { generatePetDiaryEntry } = await import('./diaryService')
    const state = createInitialPetState()
    state.pet.bond = 160 // cozy stage
    state.settings.geminiApiKey = ''
    state.dailyLogs['2026-12-05'] = {
      dateKey: '2026-12-05',
      chatCount: 2,
      petsToday: 1,
      snacksToday: ['milk'],
      overlayPetsToday: 0,
      overlaySnacksToday: 0,
      photosShared: 0,
      gomokuPlayed: 0,
      gomokuUserWins: 0,
      gomokuPetWins: 0,
    }
    state.dailyLogs['2026-12-07'] = {
      dateKey: '2026-12-07',
      chatCount: 3,
      petsToday: 0,
      snacksToday: [],
      overlayPetsToday: 0,
      overlaySnacksToday: 0,
      photosShared: 0,
      gomokuPlayed: 0,
      gomokuUserWins: 0,
      gomokuPetWins: 0,
    }
    state.turns = [
      {
        id: 't_d7',
        role: 'user',
        bubbles: ['明天要去北港工作順便買黑巧克力'],
        createdAt: new Date(2026, 11, 7, 15, 0, 0).getTime(),
      },
    ]

    const d5 = await generatePetDiaryEntry(state, { targetDateKey: '2026-12-05', origin: 'auto' })
    expect(d5.content).toContain('溫牛奶')

    state.diary = [d5]
    const d7 = await generatePetDiaryEntry(state, { targetDateKey: '2026-12-07', origin: 'auto' })
    expect(d7.content).toContain('北港工作')
    expect(d7.content).not.toBe(d5.content)
  })
})



