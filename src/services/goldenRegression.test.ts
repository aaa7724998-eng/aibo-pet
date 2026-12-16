import { describe, expect, it } from 'vitest'
import { extractEntitiesLocal, integrateMemoryIntoGraph } from './associativeMemory'
import { applyProactiveBubblePatch } from './chatOrchestrator'
import { generatePetDiaryEntry } from './diaryService'
import { computeLexicalScore, selectMemoriesForTurn } from './hippocampus'
import { cleanUtteranceForMemory, ingestTurnMathMemory } from './mathMemoryEngine'
import { evaluateUtteranceSalience } from './mathMemorySalience'
import { runLocalGraphConsolidation } from './memoryConsolidation'
import { buildPetSystemPrompt } from './promptBuilder'
import { parsePetReply } from './replyParser'
import { buildTelemetryAtoms } from './resonanceEncoding'
import { buildResonanceField, evaluateProactiveEmergence } from './resonanceField'
import { createInitialPetState } from './storage'
import { routeToolsForTurn } from './tools/semanticRouter'
import type { ChatTurn, MemoryNote } from '../types/pet'

describe('Golden Regression Suite (De-identified Production Failure Patterns)', () => {
  it('isolates opposite owner vs pet chocolate tastes and heals legacy cross-subject links/supersedes', () => {
    const baseTime = new Date('2026-12-08T14:00:00').getTime()
    const ownerMem: MemoryNote = {
      id: 'mem-owner-choc',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '喜歡黑巧克力',
      source: 'auto',
      tier: 'core',
      createdAt: baseTime - 3600_000,
    }
    const petMem: MemoryNote = {
      id: 'mem-pet-choc',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '比較喜歡甜一點的白巧克力',
      source: 'auto',
      tier: 'archival',
      createdAt: baseTime,
    }

    const integrated = integrateMemoryIntoGraph({ newMemory: petMem, existing: [ownerMem] })
    expect(integrated.find((m) => m.id === ownerMem.id)?.links ?? []).toHaveLength(0)
    expect(integrated.find((m) => m.id === petMem.id)?.links ?? []).toHaveLength(0)

    const corrupted: MemoryNote[] = [
      {
        ...ownerMem,
        supersededById: petMem.id,
        links: [{ targetId: petMem.id, relation: 'supersedes', weight: 0.9 }],
      },
      {
        ...petMem,
        links: [{ targetId: ownerMem.id, relation: 'related', weight: 0.8 }],
      },
    ]
    const consolidated = runLocalGraphConsolidation(corrupted, baseTime)
    const healedOwner = consolidated.memories.find((m) => m.id === ownerMem.id)!
    const healedPet = consolidated.memories.find((m) => m.id === petMem.id)!
    expect(healedOwner.supersededById).toBeUndefined()
    expect(healedOwner.links ?? []).toHaveLength(0)
    expect(healedPet.links ?? []).toHaveLength(0)
  })

  it('extracts clean Taiwanese entities without pronoun/particle/filler noise fragments', () => {
    const ents = extractEntitiesLocal('我最喜歡黑巧克力不甜我喝手沖咖啡點久耶')
    const joined = ents.join(' ')
    expect(ents).not.toContain('我最')
    expect(ents).not.toContain('點久耶')
    expect(ents.some((e) => e.includes('巧克力不甜我'))).toBe(false)
    expect(joined).toMatch(/黑巧克力|巧克力|手沖咖啡/)
  })

  it('keeps casual Taiwanese weather remarks out of get_weather_detail while honoring real queries', () => {
    const casual = routeToolsForTurn({ userText: '這天氣要冷不冷要熱不熱' })
    expect(casual).toHaveLength(0)

    const explicit = routeToolsForTurn({ userText: '明天台北會下雨嗎' })
    expect(explicit.some((c) => c.tool.id === 'get_weather_detail')).toBe(true)
  })

  it('keeps heavy prompt <= 960 chars, avoids negative meta-instructions, and retains food desires + subconsciousNote', () => {
    const baseMs = new Date('2026-12-08T18:30:00').getTime()
    const state = createInitialPetState(baseMs)
    const ownerMemories: MemoryNote[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `om-${idx}`,
      subject: 'owner',
      category: 'preference',
      text: `平時加班後常在巷口買無糖熱美式與起司貝果第${idx}號紀錄`.repeat(2),
      source: 'manual',
      tier: 'core',
      createdAt: baseMs - idx * 1000,
    }))
    const petMemories: MemoryNote[] = Array.from({ length: 4 }, (_, idx) => ({
      id: `pm-${idx}`,
      subject: 'pet',
      category: 'preference',
      text: `偶爾會偷偷想吃草莓泡芙或布丁第${idx}號記憶`.repeat(2),
      source: 'auto',
      tier: 'core',
      createdAt: baseMs - idx * 1000,
    }))
    const extraContext = '（想吃東西：你心裡有個具體想吃的東西（比如草莓泡芙或布丁），自然順口講出來就好。）'
    const subconsciousNote = '（順手幫他記了喝水 350ml，順口輕聲提一下就好。）'

    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [...ownerMemories, ...petMemories],
      extraContext,
      subconsciousNote,
      wovenMemoryHints: ['前陣子剛說起最近睡得不太好。'],
      now: new Date(baseMs),
    })

    expect(prompt.length).toBeLessThanOrEqual(960)
    expect(prompt).toContain('草莓泡芙')
    expect(prompt).toContain('350ml')
    for (const banned of ['別說都好', '別只說發呆', '別硬背', '別像報告', '別只說隨便']) {
      expect(prompt).not.toContain(banned)
    }
  })

  it('produces single-topic proactive emergence and suppresses daytime sunset wishes late at night', () => {
    const nightMs = new Date('2026-12-08T23:30:00').getTime()
    const state = createInitialPetState(nightMs)
    state.pet.bond = 65
    state.wishlist = [
      { id: 'w-sunset', owner: 'aibo', text: '下午去看夕陽', done: false, createdAt: nightMs - 7200_000 },
      { id: 'w-tea', owner: 'aibo', text: '晚上泡一杯熱洋甘菊茶', done: false, createdAt: nightMs - 3600_000 },
    ]
    state.turns = [
      { id: 't1', role: 'user', bubbles: ['今天加班到現在'], createdAt: nightMs - 4 * 3600_000 },
      { id: 't2', role: 'assistant', bubbles: ['辛苦了'], createdAt: nightMs - 3.9 * 3600_000 },
    ]

    const res = evaluateProactiveEmergence({ state, nowMs: nightMs, force: true })
    expect(res.topicSeed).not.toContain('而且又聯想到')
    expect(res.topicSeed).not.toContain('看夕陽')
  })

  it('applies echo cooldown to recently repeated pet memories within the last 10 assistant turns', async () => {
    const nowMs = new Date('2026-12-08T16:00:00').getTime()
    const state = createInitialPetState(nowMs)
    const petEchoMem: MemoryNote = {
      id: 'pet-echo-1',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '下雨天最喜歡窩在窗邊聽雨聲喝熱牛奶',
      source: 'auto',
      tier: 'core',
      createdAt: nowMs - 86_400_000,
    }
    const freshOwnerMem: MemoryNote = {
      id: 'owner-fresh-1',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '下班喜歡沿著河堤散步吹風',
      source: 'manual',
      tier: 'core',
      createdAt: nowMs - 86_400_000,
    }
    const recentTurns: ChatTurn[] = [
      {
        id: 'a-recent',
        role: 'assistant',
        bubbles: ['下雨天我最喜歡窩在窗邊聽雨聲喝熱牛奶了～'],
        createdAt: nowMs - 300_000,
      },
    ]

    const selection = await selectMemoriesForTurn({
      memories: [petEchoMem, freshOwnerMem],
      queryText: '今天下班想去散步',
      settings: state.settings,
      recentTurns,
      nowMs,
      coreLimit: 4,
      recalledLimit: 3,
      skipRemoteEmbedding: true,
    })

    const selectedIds = [...selection.core, ...selection.recalled].map((m) => m.id)
    expect(selectedIds).not.toContain(petEchoMem.id)
    expect(selectedIds).toContain(freshOwnerMem.id)
  })

  it('handles broad and food recall queries without false 我喜 matches', async () => {
    const nowMs = new Date('2026-12-08T19:00:00').getTime()
    const state = createInitialPetState(nowMs)
    const memories: MemoryNote[] = [
      {
        id: 'm-choc',
        subject: 'owner',
        kind: 'profile',
        category: 'preference',
        text: '巧克力不甜我都吃不了',
        source: 'auto',
        tier: 'archival',
        lastMentionedAt: nowMs - 600_000,
        createdAt: nowMs - 86_400_000,
      },
      {
        id: 'm-home',
        subject: 'owner',
        kind: 'profile',
        category: 'preference',
        text: '我喜歡宅在家裡',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 86_400_000,
      },
      {
        id: 'm-work',
        subject: 'owner',
        kind: 'profile',
        category: 'identity',
        text: '我在家工作',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 86_400_000,
      },
      {
        id: 'm-pet-tea',
        subject: 'pet',
        kind: 'profile',
        category: 'preference',
        text: '我喜歡喝一點熱茶',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 86_400_000,
      },
    ]
    const recentTurns: ChatTurn[] = [
      { id: 'u-prev', role: 'user', bubbles: ['今天好冷'], createdAt: nowMs - 600_000 },
      { id: 'a-prev', role: 'assistant', bubbles: ['要穿暖一點喔'], createdAt: nowMs - 590_000 },
    ]

    expect(computeLexicalScore('你記得我喜歡吃什麼嗎', '我喜歡宅在家裡')).toBe(0)

    const foodRes = await selectMemoriesForTurn({
      memories,
      queryText: '你記得我喜歡吃什麼嗎',
      settings: state.settings,
      recentTurns,
      nowMs,
      coreLimit: 3,
      recalledLimit: 3,
      skipRemoteEmbedding: true,
    })
    expect(foodRes.recalled[0]?.id).toBe('m-choc')
    expect(foodRes.recalled.some((m) => m.subject === 'pet')).toBe(false)

    const broadRes = await selectMemoriesForTurn({
      memories,
      queryText: '你現在記得什麼嗎',
      settings: state.settings,
      recentTurns,
      nowMs,
      coreLimit: 3,
      recalledLimit: 3,
      skipRemoteEmbedding: true,
    })
    expect(broadRes.recalled.length).toBeGreaterThanOrEqual(4)
    expect(broadRes.recalled.some((m) => m.id === 'm-choc')).toBe(true)
    expect(broadRes.recalled.some((m) => m.id === 'm-pet-tea')).toBe(true)
  })

  it('honors tier="core" on auto memories mid-session and captures everyday sleep/diet/hobby facts', async () => {
    const nowMs = new Date('2026-12-08T20:00:00').getTime()
    const state = createInitialPetState(nowMs)
    const memories: MemoryNote[] = [
      {
        id: 'm-pinned-auto',
        subject: 'owner',
        kind: 'profile',
        category: 'habit',
        text: '每天早上一定喝黑咖啡',
        source: 'auto',
        tier: 'core',
        createdAt: nowMs - 86_400_000,
      },
      {
        id: 'm-arch-1',
        subject: 'owner',
        kind: 'profile',
        category: 'identity',
        text: '在台北上班',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 43_200_000,
      },
    ]
    const recentTurns: ChatTurn[] = [
      { id: 'u1', role: 'user', bubbles: ['剛下班'], createdAt: nowMs - 300_000 },
      { id: 'a1', role: 'assistant', bubbles: ['辛苦了呀'], createdAt: nowMs - 290_000 },
    ]

    const sel = await selectMemoriesForTurn({
      memories,
      queryText: '今天好累',
      settings: state.settings,
      recentTurns,
      nowMs,
      coreLimit: 3,
      recalledLimit: 3,
      skipRemoteEmbedding: true,
    })
    expect(sel.core.some((m) => m.id === 'm-pinned-auto')).toBe(true)

    const sleepCand = evaluateUtteranceSalience({ userText: '我平常都十一點睡覺', turns: [], memories: [] })
    const dietCand = evaluateUtteranceSalience({ userText: '我不吃香菜', turns: [], memories: [] })
    const hobbyCand = evaluateUtteranceSalience({ userText: '最近在學彈吉他', turns: [], memories: [] })
    const noiseCand = evaluateUtteranceSalience({ userText: '快要睡覺了呢', turns: [], memories: [] })

    expect(sleepCand?.kind).toBe('profile')
    expect(dietCand?.kind).toBe('profile')
    expect(hobbyCand?.kind).toBe('profile')
    expect(noiseCand).toBeNull()
  })

  it('recalls pet-self memories for "你有沒有喜歡的事情 / 你喜歡什麼 / 那你喜歡吃飯還是麵" without mixing owner facts', async () => {
    const nowMs = new Date('2026-12-08T21:45:00').getTime()
    const state = createInitialPetState(nowMs)
    const memories: MemoryNote[] = [
      {
        id: 'pet-shoulder',
        subject: 'pet',
        kind: 'profile',
        category: 'preference',
        text: '我喜歡坐在你肩膀上隨風晃來晃去',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 600_000,
      },
      {
        id: 'pet-noodle',
        subject: 'pet',
        kind: 'profile',
        category: 'preference',
        text: '我想吃麻醬涼麵配冰青茶',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 3600_000,
      },
      {
        id: 'owner-rice',
        subject: 'owner',
        kind: 'profile',
        category: 'preference',
        text: '我喜歡吃飯 麵只吃泡麵',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 1200_000,
      },
    ]
    const recentTurns: ChatTurn[] = [
      { id: 'u1', role: 'user', bubbles: ['剛忙完'], createdAt: nowMs - 120_000 },
      { id: 'a1', role: 'assistant', bubbles: ['辛苦啦'], createdAt: nowMs - 110_000 },
    ]

    for (const q of ['你有沒有喜歡的事情', '你喜歡什麼', '那你喜歡吃飯還是麵']) {
      const sel = await selectMemoriesForTurn({
        memories,
        queryText: q,
        settings: state.settings,
        recentTurns,
        nowMs,
        coreLimit: 3,
        recalledLimit: 3,
        skipRemoteEmbedding: true,
      })
      expect(sel.recalled.length).toBeGreaterThanOrEqual(1)
      expect(sel.recalled.every((m) => m.subject === 'pet')).toBe(true)
    }

    const noodleSel = await selectMemoriesForTurn({
      memories,
      queryText: '那你喜歡吃飯還是麵',
      settings: state.settings,
      recentTurns,
      nowMs,
      coreLimit: 3,
      recalledLimit: 3,
      skipRemoteEmbedding: true,
    })
    expect(noodleSel.recalled[0]?.id).toBe('pet-noodle')
  })

  it('frames proactive pet memory clearly as Aibo self and injects proactiveLine cleanly', () => {
    const nowMs = new Date('2026-12-08T21:43:00').getTime()
    const state = createInitialPetState(nowMs)
    state.pet.name = 'Aibo'
    state.pet.ownerName = 'Cris'
    state.pet.bond = 85
    state.wishlist = []
    state.resonance = {
      proactiveHistory: {
        'telemetry:hydration_low:2026-12-08': nowMs,
      },
    }
    state.memories = [
      {
        id: 'pet-bitter-choc',
        subject: 'pet',
        kind: 'profile',
        category: 'preference',
        text: '我要黑巧克力的，越苦越好',
        source: 'manual',
        tier: 'core',
        createdAt: nowMs - 18_000_000,
      },
    ]

    const res = evaluateProactiveEmergence({ state, nowMs, force: true })
    expect(res.topicSeed).toContain('你（Aibo自己）')
    expect(res.topicSeed).toContain('黑巧克力的，越苦越好')

    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: state.memories,
      coreMemories: state.memories,
      proactiveSeed: res.topicSeed,
      now: new Date(nowMs),
    })
    expect(prompt).toContain('你心裡剛浮現的小念頭：')
    expect(prompt).not.toContain('你剛順手做的事：你（Aibo自己）')
    expect(prompt.length).toBeLessThanOrEqual(960)
  })

  it('filters choice questions/meta-chatter, strips blame prefix, and protects durable profiles from dated episodes', () => {
    const nowMs = new Date('2026-12-08T21:45:00').getTime()
    for (const bad of [
      '那你喜歡吃飯還是麵',
      '你有沒有喜歡的事情',
      '沒注意把你的程式搞壞了 對不起',
      '我又更新你的記憶功能了',
    ]) {
      expect(evaluateUtteranceSalience({ userText: bad, turns: [], memories: [], nowMs })).toBeNull()
    }

    expect(cleanUtteranceForMemory('黑巧克力是你說的啊 我喜歡甜的')).toBe('我喜歡甜的')

    const earlyProfile: MemoryNote = {
      id: 'early-prof',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '喜歡早起享受安靜的時光',
      source: 'auto',
      tier: 'archival',
      createdAt: nowMs - 3 * 86_400_000,
    }
    const afterWorkDay = ingestTurnMathMemory({
      userText: '可惜明天早起只能上班',
      turns: [],
      existingMemories: [earlyProfile],
      currentOwnerName: 'Cris',
      nowMs,
    })
    const kept = afterWorkDay.memories.find((m) => m.id === 'early-prof')
    expect(kept?.text).toBe('喜歡早起享受安靜的時光')
  })

  it('enforces 48h shared desire/wish cooldown across legacy slotKeys and suppresses morning memory at night', () => {
    const day1 = new Date('2026-12-11T06:30:00').getTime()
    const day2Morning = new Date('2026-12-12T06:30:00').getTime()
    const day2Night = new Date('2026-12-12T22:32:00').getTime()

    const state = createInitialPetState(day2Morning)
    state.wishlist = [
      {
        id: 'wish_seed_boardgame',
        owner: 'aibo',
        text: '想安安靜靜跟你下完一盤棋',
        done: false,
        createdAt: day1 - 86_400_000,
      },
    ]
    state.memories = [
      {
        id: 'm-morning',
        subject: 'pet',
        kind: 'profile',
        category: 'preference',
        text: '我最喜歡一早醒來這樣靜靜跟你說話了',
        source: 'auto',
        tier: 'archival',
        createdAt: day1 - 86_400_000,
      },
    ]
    state.resonance = {
      proactiveHistory: {
        'desire:wish_urge_wish_seed_boardgame:2026-12-11-s2': day1,
      },
    }

    const morningAtoms = buildResonanceField(state, day2Morning)
    expect(morningAtoms.find((a) => a.id === 'wish:wish_seed_boardgame')?.inRefractory).toBe(true)
    const desireBoardgame = morningAtoms.find((a) => a.id === 'desire:wish_urge_wish_seed_boardgame')
    if (desireBoardgame) {
      expect(desireBoardgame.inRefractory).toBe(true)
    }

    const nightAtoms = buildResonanceField(state, day2Night)
    expect(nightAtoms.find((a) => a.id === 'memory:m-morning')?.inRefractory).toBe(true)
  })

  it('suppresses fake 0ml hydration nags when user is not logging water, while keeping alerts for active logs', () => {
    const eveningMs = new Date('2026-12-12T19:00:00').getTime()
    const inactiveState = createInitialPetState(eveningMs)
    inactiveState.hydration = {
      dateKey: '2026-12-12',
      todayMl: 0,
      goalMl: 2000,
      cupsToday: 0,
      lastDrinkAt: null,
      logs: [],
      history: { '2026-12-08': 2000 },
      streakDays: 0,
    }
    expect(
      buildTelemetryAtoms(inactiveState, eveningMs).some((a) => a.id.startsWith('telemetry:hydration_low:'))
    ).toBe(false)

    const activeState = createInitialPetState(eveningMs)
    activeState.hydration = {
      dateKey: '2026-12-12',
      todayMl: 250,
      goalMl: 2000,
      cupsToday: 1,
      lastDrinkAt: eveningMs - 7200_000,
      logs: [{ id: 'l1', ml: 250, label: '溫開水', timestamp: eveningMs - 7200_000 }],
      history: {},
      streakDays: 1,
    }
    expect(
      buildTelemetryAtoms(activeState, eveningMs).some((a) => a.id.startsWith('telemetry:hydration_low:'))
    ).toBe(true)
  })

  it('expires past M/D event memories, upgrades service/reminder profiles, and drops shift countdowns', async () => {
    const dec13Morning = new Date('2026-12-13T08:00:00').getTime()
    const state = createInitialPetState(dec13Morning)

    for (const transient of ['今天要上班啦', '明天再上一天就放假啦', '還沒啊 上完今天的班才放']) {
      expect(
        evaluateUtteranceSalience({ userText: transient, turns: [], memories: [], nowMs: dec13Morning })
      ).toBeNull()
    }

    const roleIngest = ingestTurnMathMemory({
      userText: '我在消防隊當替代役啊 上班24小時都在分隊備勤',
      turns: [],
      existingMemories: [
        {
          id: 'm-old-work',
          subject: 'owner',
          kind: 'episode',
          category: 'event',
          text: '我在外面工作備勤',
          source: 'auto',
          tier: 'archival',
          createdAt: dec13Morning - 4 * 86_400_000,
        },
      ],
      currentOwnerName: 'Cris',
      nowMs: dec13Morning,
    })
    expect(roleIngest.memories[0]?.kind).toBe('profile')
    expect(roleIngest.memories[0]?.category).toBe('identity')

    const migraineIngest = ingestTurnMathMemory({
      userText: '那當然 我不想在偏頭痛了 以後我不睡覺記得告訴我偏頭痛很痛 哈哈',
      turns: [],
      existingMemories: [],
      currentOwnerName: 'Cris',
      nowMs: dec13Morning,
    })
    expect(migraineIngest.addedMemory?.kind).toBe('profile')
    expect(migraineIngest.addedMemory?.category).toBe('habit')

    const expiredWork: MemoryNote = {
      id: 'm-dec9-1',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '可惜12/9早起只能上班',
      source: 'auto',
      tier: 'archival',
      createdAt: new Date('2026-12-04T07:10:00').getTime(),
    }
    const expiredSleep: MemoryNote = {
      id: 'm-dec9-2',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '希望今天不要睡不著 12/9要上班了',
      source: 'auto',
      tier: 'archival',
      createdAt: new Date('2026-12-08T01:20:00').getTime(),
    }
    const sel = await selectMemoriesForTurn({
      memories: [expiredWork, expiredSleep, roleIngest.memories[0], migraineIngest.addedMemory!],
      queryText: '早安',
      settings: state.settings,
      recentTurns: [{ id: 'a0', role: 'assistant', bubbles: ['晚安'], createdAt: dec13Morning - 8 * 3_600_000 }],
      nowMs: dec13Morning,
      coreLimit: 3,
      recalledLimit: 3,
      skipRemoteEmbedding: true,
    })
    const ids = [...sel.core, ...sel.recalled].map((m) => m.id)
    expect(ids).not.toContain('m-dec9-1')
    expect(ids).not.toContain('m-dec9-2')
  })

  it('tracks proactive mentions, splits single-newline short bubbles, and varies offline diary leads cleanly', async () => {
    const nowMs = new Date('2026-12-11T22:10:00').getTime()
    const state = createInitialPetState(nowMs)
    state.settings.geminiApiKey = ''
    state.memories = [
      {
        id: 'pet-noodle',
        subject: 'pet',
        kind: 'profile',
        category: 'preference',
        text: '我想吃麻醬涼麵配冰青茶',
        source: 'auto',
        tier: 'archival',
        createdAt: nowMs - 86_400_000,
        mentionCount: 0,
      },
    ]
    state.turns = [
      {
        id: 'u-long',
        role: 'user',
        bubbles: ['那當然 我不想在偏頭痛了 以後我不睡覺記得告訴我偏頭痛很痛'],
        createdAt: nowMs - 3600_000,
      },
      { id: 'a-pro', role: 'assistant', bubbles: [], createdAt: nowMs, isPending: true, isProactive: true },
    ]

    const patched = applyProactiveBubblePatch(state, {
      assistantId: 'a-pro',
      visibleBubbles: ['好想吃之前說的那個麻醬涼麵配冰青茶喔'],
      expr: 'default',
      finishedAt: nowMs + 1000,
      isLast: true,
      firedAtomIds: ['memory:pet-noodle'],
      homeWhisper: '想吃麻醬涼麵',
    })
    const noodleAfter = patched.memories.find((m) => m.id === 'pet-noodle')
    expect(noodleAfter?.mentionCount).toBe(1)
    expect(noodleAfter?.lastMentionedAt).toBe(nowMs + 1000)

    expect(parsePetReply('聽起來好好吃喔，分我一口啦\n紅茶別喝太冰的好不好')).toEqual([
      '聽起來好好吃喔，分我一口啦',
      '紅茶別喝太冰的好不好',
    ])

    const d1 = await generatePetDiaryEntry(state, { targetDateKey: '2026-12-11', origin: 'auto' })
    const stateNext = {
      ...state,
      turns: [
        {
          id: 'u-day2',
          role: 'user' as const,
          bubbles: ['那當然 我不想在偏頭痛了 以後我不睡覺記得告訴我偏頭痛很痛'],
          createdAt: nowMs + 86_400_000 - 3600_000,
        },
      ],
    }
    const d2 = await generatePetDiaryEntry(stateNext, { targetDateKey: '2026-12-12', origin: 'auto' })
    expect(d1.content).not.toContain('以後我不睡「')
    expect(d1.content).not.toContain('以後我不睡」')
    expect(d1.content.slice(0, 12)).not.toBe(d2.content.slice(0, 12))
  })

  it('blocks visual deictic follow-ups from triggering memory recallIntent while preserving real recall queries', async () => {
    const { detectMemoryRecallIntent } = await import('./hippocampus')
    expect(detectMemoryRecallIntent('你知道這是什麼嗎')).toBeNull()
    expect(detectMemoryRecallIntent('這個是什麼')).toBeNull()
    expect(detectMemoryRecallIntent('你知道我叫什麼嗎')).toMatchObject({
      scope: 'owner',
      identityFocus: true,
    })
    expect(detectMemoryRecallIntent('你現在記得什麼嗎')).toMatchObject({
      scope: 'all',
      broad: true,
    })
  })
})



