import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildBackupDebugEnvelope,
  loadDebugTrace,
  recordDebugEvent,
  recordPromptSnapshot,
  resetDebugTraceForTests,
  sanitizeDebugText,
} from './debugTrace'
import { upgradeMemoriesForRuleVersion } from './memoryUpgrade'
import { buildPetSystemPromptDetailed } from './promptBuilder'
import {
  CURRENT_MEMORY_RULE_VERSION,
  createInitialPetState,
  exportPetBackupJson,
  parsePetBackupJson,
} from './storage'
import type { MemoryNote } from '../types/pet'

describe('debugTrace & R&D _debug envelope', () => {
  beforeEach(() => {
    resetDebugTraceForTests()
  })

  it('sanitizeDebugText redacts URL ?key=, AIza keys, and Bearer tokens', () => {
    const raw =
      'POST https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSySecretToken123456&alt=json Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc AIzaSyAnotherSecret987654321'
    const clean = sanitizeDebugText(raw)
    expect(clean).not.toContain('AIzaSySecretToken123456')
    expect(clean).not.toContain('AIzaSyAnotherSecret987654321')
    expect(clean).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(clean).toContain('?key=[REDACTED]')
    expect(clean).toContain('Bearer [REDACTED]')
    expect(clean).toContain('[REDACTED_KEY]')
  })

  it('caps events at 80 and recentPrompts at 10 while sanitizing secrets', () => {
    for (let i = 0; i < 95; i++) {
      recordDebugEvent({
        kind: 'diary_gen',
        at: 1_700_000_000_000 + i,
        dateKey: `2026-12-${String(i).padStart(2, '0')}`,
        origin: 'auto',
        usedFallback: i % 2 === 0,
        error: `fail ?key=AIzaSyLeak${i}000000000`,
      })
    }
    for (let i = 0; i < 15; i++) {
      recordPromptSnapshot({
        at: 1_700_000_000_000 + i,
        turnId: `turn-${i}`,
        kind: 'chat',
        modelUsed: 'gemini-2.5-flash',
        chars: 120,
        shed: [],
        systemPrompt: `prompt-${i} Bearer secretToken${i}`,
      })
    }

    const trace = loadDebugTrace()
    expect(trace.events).toHaveLength(80)
    expect(trace.events[0]).toMatchObject({ kind: 'diary_gen', dateKey: '2026-12-15' })
    expect(trace.events[79]).toMatchObject({ kind: 'diary_gen', dateKey: '2026-12-94' })
    expect(JSON.stringify(trace.events)).not.toContain('AIzaSyLeak')

    expect(trace.recentPrompts).toHaveLength(10)
    expect(trace.recentPrompts[0].turnId).toBe('turn-5')
    expect(trace.recentPrompts[9].turnId).toBe('turn-14')
    expect(trace.recentPrompts[9].systemPrompt).toContain('Bearer [REDACTED]')
    expect(trace.recentPrompts[9].systemPrompt).not.toContain('secretToken14')
  })

  it('buildBackupDebugEnvelope computes health metrics and never leaks keys', () => {
    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.settings.geminiApiKey = 'AIzaSyTopSecretGeminiKey999999'
    state.settings.compatApiKey = 'sk-compat-secret-token'

    const petMem: MemoryNote = {
      id: 'mem-pet-1',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '我喜歡喝溫熱烏龍茶',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 86_400_000,
    }
    const crossLinkedOwnerMem: MemoryNote = {
      id: 'mem-owner-cross',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '每天早上喝黑咖啡',
      source: 'auto',
      tier: 'core',
      createdAt: now - 86_400_000,
      embedding: [0.1, 0.2],
      links: [{ targetId: 'mem-pet-1', relation: 'related', weight: 0.6, updatedAt: now }],
    }
    const staleEpisodeMem: MemoryNote = {
      id: 'mem-owner-stale',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '11/10 去朋友家聚餐',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 35 * 86_400_000,
    }

    state.memories = [petMem, crossLinkedOwnerMem, staleEpisodeMem]
    state.diary = [
      {
        id: 'd-fallback',
        dateKey: '2026-12-12',
        origin: 'auto',
        read: false,
        topics: ['咖啡'],
        content: '今天聞到咖啡香。',
        moodEmoji: '☁️',
        stageTitle: '剛熟一點',
        createdAt: now - 86_400_000,
        generatedBy: 'fallback',
      },
      {
        id: 'd-llm',
        dateKey: '2026-12-13',
        origin: 'manual',
        read: true,
        topics: ['散步'],
        content: '傍晚一起聊天很開心。',
        moodEmoji: '🍪',
        stageTitle: '窩在一起',
        createdAt: now,
        generatedBy: 'llm',
        modelUsed: 'gemini-2.5-flash',
      },
    ]

    const env = buildBackupDebugEnvelope(state, now)
    expect(env.meta.hasGeminiKey).toBe(true)
    expect(env.meta.hasCompatKey).toBe(true)
    expect(env.meta.latestMemoryRuleVersion).toBe(CURRENT_MEMORY_RULE_VERSION)
    expect(env.health.memoriesTotal).toBe(3)
    expect(env.health.ownerMemories).toBe(2)
    expect(env.health.petMemories).toBe(1)
    expect(env.health.vectorizedMemories).toBe(1)
    expect(env.health.missingVectorMemories).toBe(2)
    expect(env.health.crossSubjectLinkBugs).toBe(1)
    expect(env.health.staleMemoriesCount).toBe(1)
    expect(env.health.diaryTotal).toBe(2)
    expect(env.health.diaryFallbackCount).toBe(1)

    const serialized = JSON.stringify(env)
    expect(serialized).not.toContain('AIzaSyTopSecretGeminiKey999999')
    expect(serialized).not.toContain('sk-compat-secret-token')
  })

  it('exportPetBackupJson embeds _debug while stripping keys, and parsePetBackupJson strips _debug', () => {
    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.pet.name = '米果'
    state.settings.geminiApiKey = 'AIzaSyExportLeakCheck888888'
    state.settings.compatApiKey = 'sk-export-leak-check'

    const json = exportPetBackupJson(state)
    expect(json).not.toContain('AIzaSyExportLeakCheck888888')
    expect(json).not.toContain('sk-export-leak-check')

    const rawParsed = JSON.parse(json) as Record<string, unknown>
    expect(rawParsed._debug).toBeTruthy()
    expect((rawParsed._debug as { meta: { hasGeminiKey: boolean } }).meta.hasGeminiKey).toBe(true)

    const imported = parsePetBackupJson(json, createInitialPetState(now).settings)
    expect((imported as unknown as Record<string, unknown>)._debug).toBeUndefined()
    expect(imported.pet.name).toBe('米果')
    expect(imported.settings.geminiApiKey).toBe('')
    expect(imported.settings.compatApiKey).toBe('')
  })

  it('upgradeMemoriesForRuleVersion idempotently upgrades legacy classifications while locking dated episodes and manual/core memories', () => {
    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.memoryRuleVersion = 0
    state.memories = [
      {
        id: 'm-fire',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '目前在消防隊替代役服役',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 10 * 86_400_000,
      },
      {
        id: 'm-migraine',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '以後天氣轉冷記得告訴他，不想再偏頭痛了',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 5 * 86_400_000,
      },
      {
        id: 'm-dated',
        subject: 'owner',
        kind: 'profile',
        category: 'identity',
        text: '12/9 要去消防隊輪班報到',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 2 * 86_400_000,
      },
      {
        id: 'm-manual',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '在消防隊第一次出勤',
        source: 'manual',
        tier: 'core',
        createdAt: now - 15 * 86_400_000,
      },
      {
        id: 'm-noise-typo',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '講錯了是奶茶',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 4 * 86_400_000,
      },
      {
        id: 'm-manual-typo',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '更正一下我喜歡無糖綠茶',
        source: 'manual',
        tier: 'archival',
        createdAt: now - 4 * 86_400_000,
      },
    ]

    const first = upgradeMemoriesForRuleVersion({ state, allTurns: [], nowMs: now })
    expect(first.didUpgrade).toBe(true)
    expect(first.upgradedCount).toBe(4)

    const byId = new Map(first.memories.map((m) => [m.id, m]))
    expect(byId.get('m-fire')?.kind).toBe('profile')
    expect(byId.get('m-fire')?.category).toBe('identity')
    expect(byId.get('m-migraine')?.kind).toBe('profile')
    expect(byId.get('m-migraine')?.category).toBe('habit')
    expect(byId.get('m-dated')?.kind).toBe('episode')
    expect(byId.get('m-manual')?.kind).toBe('episode')
    expect(byId.get('m-manual')?.tier).toBe('core')
    expect(byId.get('m-noise-typo')).toBeUndefined()
    expect(byId.get('m-manual-typo')?.text).toBe('更正一下我喜歡無糖綠茶')

    const migrationEvent = loadDebugTrace().events.find((e) => e.kind === 'memory_migration')
    expect(migrationEvent).toMatchObject({
      kind: 'memory_migration',
      trigger: 'auto_upgrade',
      fromRuleVersion: 0,
      toRuleVersion: CURRENT_MEMORY_RULE_VERSION,
      upgradedCount: 4,
    })

    const second = upgradeMemoriesForRuleVersion({
      state: { ...state, memories: first.memories, memoryRuleVersion: CURRENT_MEMORY_RULE_VERSION },
      allTurns: [],
      nowMs: now + 1000,
    })
    expect(second.didUpgrade).toBe(false)
    expect(second.addedCount).toBe(0)
    expect(second.reinforcedCount).toBe(0)
    expect(second.upgradedCount).toBe(0)
  })

  it('buildPetSystemPromptDetailed records shed stages when prompt exceeds 960 chars', () => {
    const now = new Date(1_735_000_000_000)
    const state = createInitialPetState(now.getTime())
    const coreOwner: MemoryNote[] = Array.from({ length: 4 }, (_, i) => ({
      id: `core-${i}`,
      subject: 'owner',
      kind: 'profile',
      category: 'event',
      text: `他平常週末喜歡騎車去郊外喝手沖咖啡順便拍照紀錄生活點滴第${i}項`,
      source: 'auto',
      tier: 'core',
      createdAt: now.getTime() - i * 86_400_000,
    }))
    const corePet: MemoryNote[] = Array.from({ length: 2 }, (_, i) => ({
      id: `pet-core-${i}`,
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: `我最喜歡在窗邊曬太陽聽下雨聲順便偷吃剛出爐草莓派第${i}個`,
      source: 'auto',
      tier: 'core',
      createdAt: now.getTime() - i * 86_400_000,
    }))
    const recalledOwner: MemoryNote[] = Array.from({ length: 4 }, (_, i) => ({
      id: `rec-${i}`,
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: `前幾天剛聊到工作專案趕工之後打算抽空好好休息看場電影第${i}段`,
      source: 'auto',
      tier: 'archival',
      createdAt: now.getTime() - i * 3_600_000,
    }))
    const recalledPet: MemoryNote[] = Array.from({ length: 2 }, (_, i) => ({
      id: `pet-rec-${i}`,
      subject: 'pet',
      kind: 'episode',
      category: 'event',
      text: `昨天下午自己在陽台追完泡泡之後還打了一個大大的哈欠第${i}回`,
      source: 'auto',
      tier: 'archival',
      createdAt: now.getTime() - i * 3_600_000,
    }))

    const built = buildPetSystemPromptDetailed({
      pet: state.pet,
      memories: [...coreOwner, ...corePet, ...recalledOwner, ...recalledPet],
      coreMemories: [...coreOwner, ...corePet],
      recalledMemories: [...recalledOwner, ...recalledPet],
      wovenMemoryHints: [
        '願望瓶裡面還默默收著一個想一起去海邊看夕陽與吃草莓冰的小約定喔',
        '前幾天講到夜市章魚燒和紅茶牛奶的時候感覺整個心情都鬆下來了耶',
      ],
      weatherHint: '台北市大安區 陰雨綿綿 17°C 濕度偏高記得帶傘',
      sleepHint: '昨晚大概睡了 6.2 小時深眠稍微偏少一點點',
      extraContext: '如果等一下忙完想出門散步的話可以揪我一起喔',
      now,
    })

    expect(built.prompt.length).toBeLessThanOrEqual(960)
    expect(built.shed).toContain('woven')
  })

  it('upgradeMemoriesForRuleVersion (v4) heals corrupted ownerName and prunes question/update-chatter auto noise while preserving manual/core', () => {
    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.memoryRuleVersion = 3
    state.pet.ownerName = '什麼嗎'
    state.chatArchives = [
      {
        id: 'arch-1',
        createdAt: now - 5 * 86_400_000,
        fromTs: now - 8 * 86_400_000,
        toTs: now - 6 * 86_400_000,
        turnCount: 20,
        topics: ['Cris', '早安'],
        summary: '12/4～12/6 共 20 則對話，聊到了 Cris、早安',
        starredQuotes: [],
      },
    ]
    state.memories = [
      {
        id: 'm-q-noise',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '好厲害 那我對你說的第一句話是什麼時候 講了什麼',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 3_600_000,
      },
      {
        id: 'm-meta-noise',
        subject: 'owner',
        kind: 'profile',
        category: 'goal',
        text: '沒關係 這也是我要幫你更新的一部分',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 1_800_000,
      },
      {
        id: 'm-manual-keep',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '我對你說的第一句話是什麼',
        source: 'manual',
        tier: 'archival',
        createdAt: now - 1_200_000,
      },
      {
        id: 'm-core-keep',
        subject: 'owner',
        kind: 'profile',
        category: 'goal',
        text: '沒關係 這也是我要幫你更新的一部分',
        source: 'auto',
        tier: 'core',
        createdAt: now - 900_000,
      },
    ]

    const allTurns = [
      { id: 'a1', role: 'assistant' as const, bubbles: ['早安啊 Cris。'], createdAt: now - 10_000 },
      { id: 'a2', role: 'assistant' as const, bubbles: ['晚安啦 Cris'], createdAt: now - 5_000 },
    ]

    const healed = upgradeMemoriesForRuleVersion({ state, allTurns, nowMs: now })
    expect(healed.didUpgrade).toBe(true)
    expect(healed.detectedOwnerName).toBe('Cris')
    expect(healed.memories.some((m) => m.id === 'm-q-noise')).toBe(false)
    expect(healed.memories.some((m) => m.id === 'm-meta-noise')).toBe(false)
    expect(healed.memories.some((m) => m.id === 'm-manual-keep')).toBe(true)
    expect(healed.memories.some((m) => m.id === 'm-core-keep')).toBe(true)

    // Falls back to empty string when no recoverable name exists so corrupted text never lingers
    const emptyRecovery = upgradeMemoriesForRuleVersion({
      state: { ...state, chatArchives: [] },
      allTurns: [{ id: 'a3', role: 'assistant', bubbles: ['今天好冷喔'], createdAt: now - 2_000 }],
      nowMs: now,
    })
    expect(emptyRecovery.detectedOwnerName).toBe('')
  })

  it('detects legacy template fallback diaries and computes backgroundLlmHealth stats cleanly', async () => {
    const { isFallbackDiaryEntry } = await import('./diaryFallback')
    const { recordApiFailure, recordApiUsage, resetDailyUsage } = await import('./usageTracker')
    resetDailyUsage()

    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.diary = [
      {
        id: 'd-legacy-template',
        content: '今天跟他聊到「黑咖啡」，待在這個新角落還有一點不習慣，不過偷看他的時候覺得他蠻溫柔的。明天見面的時候，再多回半句好了。',
        moodEmoji: '🌱',
        stageTitle: '剛認識',
        createdAt: now - 2 * 86_400_000,
      },
      {
        id: 'd-legacy-closing-only',
        content: '窗外下起小雨，已經慢慢摸清楚他的節奏了，只要他偶爾敲一下或摸一下頭，就覺得今天過得蠻不錯的。',
        moodEmoji: '☁️',
        stageTitle: '剛熟一點',
        createdAt: now - 86_400_000,
      },
      {
        id: 'd-organic-llm',
        content: '晚上看他加班回來還是有記得拍可愛的甜點給我看，我也偷偷替他打氣。',
        moodEmoji: '🧡',
        stageTitle: '很親近',
        createdAt: now,
      },
    ]

    expect(isFallbackDiaryEntry(state.diary[0])).toBe(true)
    expect(isFallbackDiaryEntry(state.diary[1])).toBe(true)
    expect(isFallbackDiaryEntry(state.diary[2])).toBe(false)

    recordApiUsage({ provider: 'gemini', model: 'gemini-2.5-flash-lite', isBackground: true })
    recordApiUsage({ provider: 'gemini', model: 'gemini-2.5-flash-lite', isBackground: true })
    recordApiFailure({ provider: 'gemini', model: 'gemini-2.5-flash-lite', isBackground: true })
    recordApiUsage({ provider: 'gemini', model: 'gemini-2.5-flash', isBackground: false })

    const env = buildBackupDebugEnvelope(state, now)
    expect(env.health.diaryFallbackCount).toBe(2)
    expect(env.health.backgroundLlmHealth).toEqual({
      attempts: 3,
      successes: 2,
      failures: 1,
      successRatePct: 67,
      byModel: {
        'gemini:gemini-2.5-flash-lite': {
          successes: 2,
          failures: 1,
          attempts: 3,
          successRatePct: 67,
        },
      },
    })

    resetDailyUsage()
    expect(buildBackupDebugEnvelope(state, now).health.backgroundLlmHealth.attempts).toBe(0)
  })
})
