import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildPetSystemPrompt } from '../promptBuilder'
import { createInitialPetState } from '../storage'
import {
  clearCustomToolsForTests,
  getToolById,
  registerCustomTool,
  unregisterCustomTool,
} from './builtinTools'
import { distillToolOutcomesToSensoryNote, runExecutiveSidecar } from './executiveSidecar'
import {
  clearToolPrototypeCacheForTests,
  routeToolsForTurn,
  setToolPrototypeVectorForTests,
} from './semanticRouter'
import type { PetToolDefinition } from './types'

const NOW = 1_735_000_000_000

afterEach(() => {
  clearCustomToolsForTests()
  clearToolPrototypeCacheForTests()
})

describe('Semantic Tool Router + Subconscious Executive Sidecar', () => {
  it('bypasses Executive Brain completely (0 tools) on ordinary casual chat', () => {
    const casualTurns = [
      '今天好累喔',
      '哈哈真的假的',
      '早安安',
      '好想喝珍奶但忍住了',
      '晚安先去睡囉',
    ]
    for (const msg of casualTurns) {
      expect(routeToolsForTurn({ userText: msg })).toHaveLength(0)
    }
  })

  it('routes via co-vector semantic similarity even with zero lexical overlap', () => {
    const pomoTool = getToolById('start_pomodoro')!
    // Unit-normalized prototype vector aligned with query vector
    setToolPrototypeVectorForTests(pomoTool, [1, 0, 0, 0])
    const candidates = routeToolsForTurn({
      userText: '我要進入心流狀態衝一波了', // no lexical trigger words
      queryVector: [0.96, 0.28, 0, 0], // cosine = 0.96 -> semanticScore = 1.0
      topK: 4,
    })
    expect(candidates.some((c) => c.tool.id === 'start_pomodoro')).toBe(true)
    expect(candidates[0].semanticScore).toBeGreaterThan(0.7)
  })

  it('executes log_water, distills natural sensory note (zero JSON/tool names), and emits undoable chip', async () => {
    const state = createInitialPetState(NOW)
    state.hydration.todayMl = 800
    state.hydration.goalMl = 2000
    const onLogWater = vi.fn()

    const outcome = await runExecutiveSidecar({
      state,
      userText: '剛剛喝了 350ml 溫開水',
      nowMs: NOW,
      handlers: { onLogWater },
      skipRemotePlanner: true,
    })

    expect(outcome.ranTools).toEqual(['log_water'])
    expect(onLogWater).toHaveBeenCalledWith(350, expect.any(String))
    expect(outcome.sensoryNote).toContain('350ml')
    expect(outcome.sensoryNote).not.toMatch(/\{|\}|log_water|JSON/i)
    expect(outcome.chips).toHaveLength(1)
    expect(outcome.chips[0].undoAction?.kind).toBe('undo_water')
  })

  it('executes start_pomodoro, add_wish, set_reminder_loop, and query_life_history cleanly', async () => {
    const state = createInitialPetState(NOW)
    state.sleep.sessions = [
      {
        id: 's1',
        startTimeMs: NOW - 8 * 3_600_000,
        endTimeMs: NOW,
        durationMin: 460,
        score: 86,
        source: 'companion',
      },
    ]

    const onStartPomodoro = vi.fn()
    const pomoRes = await runExecutiveSidecar({
      state,
      userText: '幫我開 30 分鐘番茄鐘寫報告',
      nowMs: NOW,
      handlers: { onStartPomodoro },
      skipRemotePlanner: true,
    })
    expect(onStartPomodoro).toHaveBeenCalledWith(30, expect.stringContaining('報告'))
    expect(pomoRes.chips[0]?.undoAction?.kind).toBe('reset_pomodoro')

    const onAddWish = vi.fn(() => 'wish_99')
    const wishRes = await runExecutiveSidecar({
      state,
      userText: '把「去京都看楓葉」放進願望瓶',
      nowMs: NOW,
      handlers: { onAddWish },
      skipRemotePlanner: true,
    })
    expect(onAddWish).toHaveBeenCalledWith('去京都看楓葉', 'user')
    expect(wishRes.chips[0]?.undoAction).toEqual({ kind: 'delete_wish', targetId: 'wish_99' })

    const onAddReminderLoop = vi.fn(() => 'mem_loop_1')
    const remRes = await runExecutiveSidecar({
      state,
      userText: '明天提醒我帶雨傘出門',
      nowMs: NOW,
      handlers: { onAddReminderLoop },
      skipRemotePlanner: true,
    })
    expect(onAddReminderLoop).toHaveBeenCalledWith('帶雨傘出門', NOW + 24 * 3_600_000)
    expect(remRes.chips[0]?.undoAction).toEqual({ kind: 'delete_memory', targetId: 'mem_loop_1' })

    const histRes = await runExecutiveSidecar({
      state,
      userText: '我最近睡得怎麼樣',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })
    expect(histRes.ranTools).toEqual(['query_life_history'])
    expect(histRes.sensoryNote).toContain('86分')
  })

  it('supports Phase 3 runtime plugin registration without modifying Voice Cortex', async () => {
    const customSpy = vi.fn()
    const customTool: PetToolDefinition = {
      id: 'play_lofi_music',
      title: '播放 Lo-Fi 音樂',
      description: '播放輕鬆音樂',
      triggerPhrases: ['放點音樂聽'],
      lexicalTrigger: /放點音樂|播音樂/i,
      strongTrigger: /放點音樂/i,
      permission: 'silent',
      parameters: { type: 'object', properties: {} },
      extractDeterministicArgs: () => ({}),
      execute: async () => {
        customSpy()
        return {
          ok: true,
          sensorySnippet: '你幫他輕輕放了一首舒服的音樂',
          chip: { id: 'c_music', toolId: 'play_lofi_music', icon: '🎵', label: '已播放 Lo-Fi' },
        }
      },
    }

    registerCustomTool(customTool)
    const state = createInitialPetState(NOW)
    const res = await runExecutiveSidecar({
      state,
      userText: '放點音樂聽聽',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })
    expect(customSpy).toHaveBeenCalledTimes(1)
    expect(res.ranTools).toEqual(['play_lofi_music'])
    expect(unregisterCustomTool('play_lofi_music')).toBe(true)
  })

  it('keeps Voice Cortex prompt 100% schema-free when injecting distilled notes & woven memories', () => {
    const state = createInitialPetState(NOW)
    const distilled = distillToolOutcomesToSensoryNote([
      { ok: true, sensorySnippet: '你剛順手幫他記了喝 350ml（今天喝超過一半了）' },
    ])
    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [],
      wovenMemoryHints: ['從「想喝珍奶」順著想起：這陣子正在認真減糖（而且願望瓶裡還留著「少喝手搖」）'],
      subconsciousNote: distilled,
      now: new Date(NOW),
    })

    expect(prompt).toContain('順手幫他記了喝 350ml')
    expect(prompt).toContain('願望瓶裡還留著')
    // Naturalness Firewall invariants: zero tool schemas, zero JSON, zero [OS]
    expect(prompt).not.toContain('function_declarations')
    expect(prompt).not.toContain('log_water')
    expect(prompt).not.toContain('[OS]')
  })

  it('calls Gemini Function Calling via /v1beta endpoint (regression against 404 bug)', async () => {
    const state = createInitialPetState(NOW)
    state.settings.geminiApiKey = 'test-key'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [] } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    try {
      await runExecutiveSidecar({
        state,
        userText: '幫我把願望打勾',
        nowMs: NOW,
        handlers: {},
        skipRemotePlanner: false,
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const calledUrl = String(fetchMock.mock.calls[0]?.[0] ?? '')
      expect(calledUrl).toContain('/v1beta/models/')
      expect(calledUrl).toContain(':generateContent')
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('routes nearby food queries and direct navigation requests to find_nearby_and_navigate with clickable navAction chips', async () => {
    const state = createInitialPetState(NOW)
    state.weather.manualCity = '四湖鄉'

    // 1. Direct navigation request
    const navRes = await runExecutiveSidecar({
      state,
      userText: '帶我去四湖參天宮',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })
    expect(navRes.ranTools).toEqual(['find_nearby_and_navigate'])
    expect(navRes.chips).toHaveLength(1)
    expect(navRes.chips[0].icon).toBe('🧭')
    expect(navRes.chips[0].navAction?.destination).toBe('四湖參天宮')

    // 2. Nearby food lookup with "查查這附近有什麼吃的" routes to find_nearby_and_navigate (not silent miss)
    const candidates = routeToolsForTurn({ userText: '那你查查這附近有什麼吃的' })
    expect(candidates[0]?.tool.id).toBe('find_nearby_and_navigate')
    expect(candidates[0]?.lexicalScore).toBeGreaterThanOrEqual(0.85)

    // 3. General "查查" query routes to web_search deterministically
    const searchCandidates = routeToolsForTurn({ userText: '查查今天台積電股價多少' })
    expect(searchCandidates[0]?.tool.id).toBe('web_search')
    expect(searchCandidates[0]?.lexicalScore).toBeGreaterThanOrEqual(0.85)
  })

  it('routes local weather queries to get_weather_detail (never Wikipedia) and resolves bare follow-ups like 現在查查看吧 to nearby search', async () => {
    const state = createInitialPetState(NOW)
    state.weather.current = {
      city: '四湖鄉',
      temperatureC: 28.7,
      apparentC: 31.5,
      humidityPct: 65,
      condition: 'sunny',
      conditionLabel: '晴天',
      emoji: '☀️',
      isDay: true,
      precipProbPct: 3,
      source: 'gps',
      updatedAt: NOW - 60_000,
    }

    // 1. "那你查查今天天氣怎麼樣" uses live weather snapshot, NOT web_search/Wikipedia
    const weatherRes = await runExecutiveSidecar({
      state,
      userText: '那你查查今天天氣怎麼樣',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })
    expect(weatherRes.ranTools).toEqual(['get_weather_detail'])
    expect(weatherRes.chips[0]?.label).toContain('四湖鄉')
    expect(weatherRes.chips[0]?.label).toContain('29°C')

    // 2. Bare follow-up "現在查查看吧" after mentioning nearby food routes to find_nearby_and_navigate
    state.turns = [
      {
        id: 'u40',
        role: 'user',
        bubbles: ['我幫你更新了 現在你真的查得到哪裡有吃的啦'],
        createdAt: NOW - 30_000,
      },
    ]
    const followUpCandidates = routeToolsForTurn({ userText: '現在查查看吧' })
    expect(followUpCandidates[0]?.tool.id).toBe('find_nearby_and_navigate')

    // 3. Bare deictic search follow-up ("現在查查看吧") rewrites using recent topic instead of Googling literally
    const { resolveContextualSearchQuery } = await import('./builtinTools')
    const movieTurns = [
      { id: 'u50', role: 'user' as const, bubbles: ['鬼滅之刃無限城台灣什麼時候上映'], createdAt: NOW - 20_000 },
    ]
    expect(resolveContextualSearchQuery('現在查查看吧', movieTurns)).toBe(
      '鬼滅之刃無限城台灣什麼時候上映'
    )
    expect(
      resolveContextualSearchQuery('現在查查看吧', [
        { id: 'u51', role: 'user', bubbles: ['早安'], createdAt: NOW - 10_000 },
      ])
    ).toBeNull()

    // 4. Casual weather remarks never trigger get_weather_detail
    const casualWeather = await runExecutiveSidecar({
      state,
      userText: '哈哈 這天氣要冷不冷要熱不熱',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })
    expect(casualWeather.ranTools).toEqual([])
    expect(routeToolsForTurn({ userText: '今天天氣真好' })).toEqual([])
  })

  it('routes past chat queries to query_life_history archive domain and surfaces chatArchives digest', async () => {
    const state = createInitialPetState(NOW)
    state.chatArchives = [
      {
        id: 'arch-past',
        createdAt: NOW - 7 * 86_400_000,
        fromTs: NOW - 14 * 86_400_000,
        toTs: NOW - 8 * 86_400_000,
        turnCount: 42,
        topics: ['黑巧克力', '北港', '備勤'],
        summary: '12/1～12/7 共 42 則對話，聊到了 黑巧克力、北港、備勤',
        starredQuotes: ['你要黑巧克力的，越苦越好'],
      },
    ]

    const res = await runExecutiveSidecar({
      state,
      userText: '我們剛認識的時候以前聊過什麼',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })

    expect(res.ranTools).toEqual(['query_life_history'])
    expect(res.sensoryNote).toContain('12/1～12/7')
    expect(res.chips[0]?.label).toContain('以前聊過的紀錄')

    // First-met / first-message queries return firstMetAt + earliest archive digest (sorted by fromTs asc)
    const stateMulti = createInitialPetState(NOW)
    stateMulti.pet.firstMetAt = new Date(2026, 11, 4, 7, 8, 0).getTime()
    stateMulti.chatArchives = [
      {
        id: 'arch-later',
        createdAt: NOW - 2 * 86_400_000,
        fromTs: new Date(2026, 11, 8, 9, 0, 0).getTime(),
        toTs: new Date(2026, 11, 9, 21, 0, 0).getTime(),
        turnCount: 30,
        topics: ['拉麵'],
        summary: '12/8～12/9 共 30 則對話，聊到了 拉麵',
        starredQuotes: [],
      },
      {
        id: 'arch-first',
        createdAt: NOW - 8 * 86_400_000,
        fromTs: new Date(2026, 11, 4, 7, 9, 0).getTime(),
        toTs: new Date(2026, 11, 6, 20, 0, 0).getTime(),
        turnCount: 74,
        topics: ['Cris', '早安'],
        summary: '12/4～12/6 共 74 則對話，聊到了 Cris、早安',
        starredQuotes: [],
      },
    ]

    const firstMetWithArchive = await runExecutiveSidecar({
      state: stateMulti,
      userText: '好厲害 那我對你說的第一句話是什麼時候 講了什麼',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })
    expect(firstMetWithArchive.ranTools).toEqual(['query_life_history'])
    expect(firstMetWithArchive.sensoryNote).toContain('2026/12/4 07:08')
    expect(firstMetWithArchive.sensoryNote).toContain('12/4～12/6')

    // Fallback to earliest user turn when chatArchives is empty
    const stateTurnsOnly = createInitialPetState(NOW)
    stateTurnsOnly.pet.firstMetAt = new Date(2026, 11, 10, 9, 15, 0).getTime()
    stateTurnsOnly.turns = [
      {
        id: 'u-first',
        role: 'user',
        bubbles: ['嗨 Aibo 我剛把你做出來'],
        createdAt: new Date(2026, 11, 10, 9, 16, 0).getTime(),
      },
      {
        id: 'u-second',
        role: 'user',
        bubbles: ['晚安先去睡'],
        createdAt: new Date(2026, 11, 10, 23, 30, 0).getTime(),
      },
    ]
    const firstMetTurnsOnly = await runExecutiveSidecar({
      state: stateTurnsOnly,
      userText: '我對你說的第一句話是什麼時候 講了什麼',
      nowMs: NOW,
      handlers: {},
      skipRemotePlanner: true,
    })
    expect(firstMetTurnsOnly.ranTools).toEqual(['query_life_history'])
    expect(firstMetTurnsOnly.sensoryNote).toContain('2026/12/10 09:15')
    expect(firstMetTurnsOnly.sensoryNote).toContain('嗨 Aibo 我剛把你做出來')
  })

  it('deterministically routes natural first-day / earliest-chat questions with 0 LLM calls even when API key is configured', async () => {
    const state = createInitialPetState(NOW)
    state.settings.geminiApiKey = 'test-key'
    state.pet.firstMetAt = new Date(2026, 11, 4, 7, 8, 0).getTime()
    state.chatArchives = [
      {
        id: 'arch-first',
        createdAt: NOW - 8 * 86_400_000,
        fromTs: new Date(2026, 11, 4, 7, 9, 0).getTime(),
        toTs: new Date(2026, 11, 6, 20, 0, 0).getTime(),
        turnCount: 74,
        topics: ['Cris', '早安', '什麼'],
        summary: '12/4～12/6 共 74 則對話，聊到了 Cris、早安',
        starredQuotes: [],
      },
    ]

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      for (const q of [
        '哈哈 現在想的起最早聊天的那段記憶嗎',
        '真的不記得第一天說話是哪天了嗎',
      ]) {
        const res = await runExecutiveSidecar({
          state,
          userText: q,
          nowMs: NOW,
          handlers: {},
          skipRemotePlanner: false,
        })
        expect(res.usedExecutiveLlm).toBe(false)
        expect(res.ranTools).toEqual(['query_life_history'])
        expect(res.sensoryNote).toContain('2026/12/4 07:08')
        expect(res.sensoryNote).toContain('12/4～12/6')
      }
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('falls back from 404 on gemini-3.5-flash-lite and omits thinkingConfig for non-2.5 models', async () => {
    const state = createInitialPetState(NOW)
    state.settings.geminiApiKey = 'test-key'
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ functionCall: { name: 'complete_wish', args: { query: '台北' } } }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    state.wishlist = [{ id: 'w1', text: '去台北吃拉麵', owner: 'user', createdAt: NOW - 1000, done: false }]
    const onCompleteWish = vi.fn()

    try {
      const res = await runExecutiveSidecar({
        state,
        userText: '幫我把去台北願望打勾',
        nowMs: NOW,
        handlers: { onCompleteWish },
        skipRemotePlanner: false,
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      const firstReqUrl = String(fetchMock.mock.calls[0]?.[0] ?? '')
      const firstReqBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit)?.body ?? '{}')) as {
        generationConfig?: Record<string, unknown>
      }
      expect(firstReqUrl).toContain('gemini-3.5-flash-lite')
      expect(firstReqBody.generationConfig?.thinkingConfig).toBeUndefined()
      expect(res.ranTools).toEqual(['complete_wish'])
      expect(onCompleteWish).toHaveBeenCalledWith('w1')
    } finally {
      fetchMock.mockRestore()
    }
  })
})
