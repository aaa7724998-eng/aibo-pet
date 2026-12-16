import { describe, expect, it } from 'vitest'
import type { ChatTurn, MemoryNote } from '../types/pet'
import { assembleAmbientContext } from './contextAssembler'
import {
  computePetInnerDesire,
  evaluatePetUtteranceSalience,
  ingestPetReplyMathMemory,
  rebuildPetMemoriesFromTurnsMath,
} from './petSelfEngine'
import { buildResonanceField } from './resonanceField'
import { createInitialPetState } from './storage'

describe('petSelfEngine — Pet Self-Memory (subject: pet)', () => {
  it('rejects owner-memory echoes and passive deflections', () => {
    expect(
      evaluatePetUtteranceSalience({
        replyText: '我記得明天要陪你一起去北港住五天啊 ||| 還知道你剛才幫我更新了記憶',
        existingPetMemories: [],
      })
    ).toBeNull()

    expect(
      evaluatePetUtteranceSalience({
        replyText: '只想貼在你旁邊發呆 ||| 等下晚餐你想吃什麼，我陪你一起挑。',
        existingPetMemories: [],
      })
    ).toBeNull()

    expect(
      evaluatePetUtteranceSalience({
        replyText: '只要是你點的我都好，隨便都可以',
        existingPetMemories: [],
      })
    ).toBeNull()
  })

  it('captures genuine pet vulnerabilities, wishes, and cravings while stripping deflection bubbles', () => {
    const vuln = evaluatePetUtteranceSalience({
      replyText: '五天有點久耶，那你晚上一定要抱緊我，不然我會睡不著 ||| 快去整理行李吧',
      existingPetMemories: [],
    })
    expect(vuln).not.toBeNull()
    expect(vuln?.text).toContain('一定要抱緊我')
    expect(vuln?.text).not.toContain('整理行李')
    expect(vuln?.category).toBe('habit')

    const wish = evaluatePetUtteranceSalience({
      replyText: '我想跟你一起去看一次海邊的夕陽',
      existingPetMemories: [],
    })
    expect(wish).not.toBeNull()
    expect(wish?.category).toBe('goal')

    expect(
      evaluatePetUtteranceSalience({
        replyText: '我想吃你碗裡的那一口 ||| 只要是你點的我都好，快去看看有什麼想吃的。',
        existingPetMemories: [],
      })
    ).toBeNull()

    const craving = evaluatePetUtteranceSalience({
      replyText: '突然超想吃麻醬涼麵配冰青茶 ||| 只要是你點的我都好，快去看看有什麼想吃的。',
      existingPetMemories: [],
    })
    expect(craving).not.toBeNull()
    expect(craving?.text).toBe('突然超想吃麻醬涼麵配冰青茶')
    expect(craving?.category).toBe('preference')

    const darkChoc = evaluatePetUtteranceSalience({
      replyText: '想啊想啊！我要黑巧克力的，越苦越好 ||| 你要分我一半喔',
      existingPetMemories: [],
    })
    expect(darkChoc).not.toBeNull()
    expect(darkChoc?.text).toBe('我要黑巧克力的，越苦越好')
    expect(darkChoc?.category).toBe('preference')

    const morningTalk = evaluatePetUtteranceSalience({
      replyText: '那就好，不然我會心疼。 ||| 我最喜歡一早醒來這樣靜靜跟你說話了',
      existingPetMemories: [],
    })
    expect(morningTalk).not.toBeNull()
    expect(morningTalk?.text).toBe('我最喜歡一早醒來這樣靜靜跟你說話了')
    expect(morningTalk?.text).not.toContain('心疼')
    expect(morningTalk?.category).toBe('preference')

    expect(
      evaluatePetUtteranceSalience({
        replyText: '那就好，不然我會心疼',
        existingPetMemories: [],
      })
    ).toBeNull()
  })

  it('strictly isolates pet memories from owner memories and applies Hebbian reinforcement', () => {
    const ownerMem: MemoryNote = {
      id: 'owner-1',
      text: '我最愛吃草莓大福',
      createdAt: 1_700_000_000_000,
      source: 'manual',
      subject: 'owner',
      tier: 'core',
      category: 'preference',
    }

    const first = ingestPetReplyMathMemory({
      replyText: '我最愛吃草莓大福了',
      existingMemories: [ownerMem],
      nowMs: 1_700_000_010_000,
    })
    expect(first.addedMemory).toBeDefined()
    expect(first.addedMemory?.subject).toBe('pet')
    // Owner memory must remain completely untouched
    expect(first.memories.find((m) => m.id === 'owner-1')).toEqual(ownerMem)

    const second = ingestPetReplyMathMemory({
      replyText: '其實我最愛吃草莓大福',
      liked: true,
      existingMemories: first.memories,
      nowMs: 1_700_000_020_000,
    })
    expect(second.reinforcedMemory).toBeDefined()
    expect(second.reinforcedMemory?.subject).toBe('pet')
    expect(second.reinforcedMemory?.reinforcements).toBe(2)
    expect(second.reinforcedMemory?.stabilityDays).toBe(45)
    expect(second.reinforcedMemory?.tier).toBe('core')
  })

  it('rebuilds pet memories from historical turns with 0 API calls without mutating owner memories', () => {
    const ownerMem: MemoryNote = {
      id: 'owner-trip',
      text: '我會帶你一起去啊 要住五天才能放假',
      createdAt: 1_700_000_000_000,
      source: 'auto',
      subject: 'owner',
      tier: 'archival',
    }
    const turns: ChatTurn[] = [
      {
        id: 't1',
        role: 'assistant',
        bubbles: ['五天有點久耶，那你晚上一定要抱緊我，不然我會睡不著'],
        createdAt: 1_700_000_001_000,
      },
      {
        id: 't2',
        role: 'user',
        bubbles: ['好啊一定抱緊你'],
        createdAt: 1_700_000_002_000,
      },
      {
        id: 't3',
        role: 'assistant',
        bubbles: ['我記得明天要陪你一起去北港住五天啊', '還知道你剛才幫我更新了記憶'],
        createdAt: 1_700_000_003_000,
      },
      {
        id: 't4',
        role: 'assistant',
        bubbles: ['我想跟你一起去看一次海邊的夕陽'],
        createdAt: 1_700_000_004_000,
        liked: true,
      },
      {
        id: 't5',
        role: 'assistant',
        bubbles: ['突然超想吃麻醬涼麵配冰青茶', '只要是你點的我都好'],
        createdAt: 1_700_000_005_000,
      },
      {
        id: 't6-proactive',
        role: 'assistant',
        bubbles: ['哎對了，我剛剛突然好想吃麻醬涼麵配冰青茶喔'],
        createdAt: 1_700_000_006_000,
        isProactive: true,
      },
    ]

    const res = rebuildPetMemoriesFromTurnsMath({
      turns,
      existingMemories: [ownerMem],
    })
    expect(res.addedCount).toBe(3)
    const petMems = res.memories.filter((m) => m.subject === 'pet')
    expect(petMems).toHaveLength(3)
    expect(petMems.some((m) => m.text.includes('抱緊我'))).toBe(true)
    expect(petMems.some((m) => m.text.includes('海邊的夕陽'))).toBe(true)
    expect(petMems.some((m) => m.text.includes('麻醬涼麵'))).toBe(true)
    // Proactive echo must NOT double-reinforce pet memory
    const noodleMem = petMems.find((m) => m.text.includes('麻醬涼麵'))
    expect(noodleMem?.reinforcements).toBe(1)
    // Echo turn must NOT be captured
    expect(petMems.some((m) => m.text.includes('北港'))).toBe(false)
    // Owner memory preserved untouched
    expect(res.memories.find((m) => m.id === 'owner-trip')?.text).toBe(ownerMem.text)

    // Second rebuild must be 100% idempotent (0 added, 0 reinforced)
    const second = rebuildPetMemoriesFromTurnsMath({
      turns,
      existingMemories: res.memories,
    })
    expect(second.addedCount).toBe(0)
    expect(second.reinforcedCount).toBe(0)
    expect(second.memories.filter((m) => m.subject === 'pet')).toHaveLength(3)
  })
})

describe('petSelfEngine — Inner Agency & Desires + Context/Resonance wiring', () => {
  it('computes deterministic cravings & activity urges within a 3-hour window and honors wishes', () => {
    const state = createInitialPetState(1_700_000_000_000)
    state.wishlist = [
      {
        id: 'w-sunset',
        text: '想跟你一起看一次海邊的夕陽',
        owner: 'aibo',
        done: false,
        createdAt: 1_700_000_000_000,
      },
    ]
    state.weather.current = {
      city: '雲林縣',
      temperatureC: 15,
      apparentC: 14,
      condition: 'rainy',
      conditionLabel: '小雨',
      emoji: '🌧️',
      isDay: false,
      precipProbPct: 80,
      updatedAt: 1_700_000_000_000,
    }

    const tA = new Date(2026, 11, 8, 18, 10, 0).getTime()
    const tB = new Date(2026, 11, 8, 18, 55, 0).getTime()
    const d1 = computePetInnerDesire(state, tA)
    const d2 = computePetInnerDesire(state, tB)

    expect(d1.slotKey).toBe(d2.slotKey)
    expect(d1.foodCraving.id).toBe(d2.foodCraving.id)
    expect(d1.activityUrge.id).toBe(d2.activityUrge.id)
    expect(d1.foodCraving.promptHint.length).toBeLessThanOrEqual(55)
    expect(d1.activityUrge.promptHint.length).toBeLessThanOrEqual(55)
  })

  it('injects emergent sensory cravings ONLY on food/agency queries within the 75-char extraContext cap', () => {
    const state = createInitialPetState(1_700_000_000_000)
    const nowMs = new Date(2026, 11, 8, 18, 30, 0).getTime()

    const casual = assembleAmbientContext({ state, userText: '今天好累喔', nowMs })
    expect(casual.extraContext).toBe('')

    const food = assembleAmbientContext({ state, userText: '你想吃什麼', nowMs })
    expect(food.extraContext).toContain('自己自由想一樣具體的')
    expect(food.extraContext.length).toBeLessThanOrEqual(75)

    const agency = assembleAmbientContext({ state, userText: '你有沒有想要幹嘛', nowMs })
    expect(agency.extraContext.length).toBeGreaterThan(0)
    expect(agency.extraContext.length).toBeLessThanOrEqual(75)
  })

  it('captures subject-dropped freely invented dishes into pet memory and feeds them back into future desires', () => {
    const state = createInitialPetState(1_700_000_000_000)
    // Aibo freely invents a dish without hardcoded menu & without leading "我"
    const ingested = ingestPetReplyMathMemory({
      replyText: '突然超想吃越式生春捲配一杯冰冬瓜檸檬',
      existingMemories: state.memories,
      nowMs: 1_700_000_010_000,
    })
    expect(ingested.addedMemory).toBeDefined()
    expect(ingested.addedMemory?.subject).toBe('pet')
    expect(ingested.addedMemory?.text).toContain('越式生春捲')

    // With 2 emergent food memories, future slots organically resurface her own real tastes
    const ingested2 = ingestPetReplyMathMemory({
      replyText: '好想喝一杯冰冰的綠豆沙牛奶',
      existingMemories: ingested.memories,
      nowMs: 1_700_000_020_000,
    })
    state.memories = ingested2.memories

    let sawMemoryOrigin = false
    let sawSensoryOrigin = false
    const startMs = new Date(2026, 11, 8, 9, 0, 0).getTime()
    for (let i = 0; i < 16; i++) {
      const snap = computePetInnerDesire(state, startMs + i * 3 * 3_600_000)
      if (snap.foodCraving.origin === 'memory') sawMemoryOrigin = true
      if (snap.foodCraving.origin === 'sensory') {
        sawSensoryOrigin = true
        // Sensory mode must NEVER prescribe hardcoded dish names
        expect(snap.foodCraving.promptHint).not.toMatch(/麻醬涼麵|關東煮|牛肉麵|草莓大福|鹽酥雞/)
      }
    }
    expect(sawMemoryOrigin).toBe(true)
    expect(sawSensoryOrigin).toBe(true)
  })

  it('fixes owner-memory pronoun perspective and includes a desire atom in Resonance Field', () => {
    const state = createInitialPetState(1_700_000_000_000)
    state.pet.ownerName = 'Cris'
    state.memories = [
      {
        id: 'm-owner-trip',
        text: '我會帶你一起去啊 要住五天才能放假',
        createdAt: 1_700_000_000_000,
        source: 'auto',
        subject: 'owner',
        tier: 'archival',
      },
      {
        id: 'm-pet-hug',
        text: '晚上一定要抱緊我，不然我會睡不著',
        createdAt: 1_700_000_001_000,
        source: 'auto',
        subject: 'pet',
        tier: 'archival',
      },
    ]

    const atoms = buildResonanceField(state, new Date(2026, 11, 8, 19, 0, 0).getTime())
    const ownerAtom = atoms.find((a) => a.id === 'memory:m-owner-trip')
    expect(ownerAtom).toBeDefined()
    expect(ownerAtom?.narrative).toBe('他會帶你一起去啊 要住五天才能放假')
    expect(ownerAtom?.narrative).not.toContain('我會帶你')

    const petAtom = atoms.find((a) => a.id === 'memory:m-pet-hug')
    expect(petAtom).toBeDefined()
    expect(petAtom?.narrative).toContain('你會睡不著')

    const desireAtom = atoms.find((a) => a.kind === 'desire')
    expect(desireAtom).toBeDefined()
    expect(desireAtom?.narrative.length).toBeGreaterThan(5)
  })

  it('never crashes across all 365 days × 8 time slots including bit-31 high-bit hashes (2026-12-08-s4)', () => {
    const state = createInitialPetState(1_700_000_000_000)
    state.wishlist = [
      { id: 'w1', text: '想看海邊夕陽', owner: 'aibo', done: false, createdAt: 1_700_000_000_000 },
      { id: 'w2', text: '想一起散步', owner: 'aibo', done: false, createdAt: 1_700_000_000_000 },
    ]
    state.memories = [
      {
        id: 'p1',
        text: '我最愛吃草莓大福',
        createdAt: 1_700_000_000_000,
        source: 'auto',
        subject: 'pet',
        category: 'preference',
      },
      {
        id: 'p2',
        text: '我想跟你一起去看海',
        createdAt: 1_700_000_000_000,
        source: 'auto',
        subject: 'pet',
        category: 'goal',
      },
    ]

    // Explicitly hit local 2026-12-08 12:30 (slot s4, hash 0xd3b36013 with bit 31 = 1)
    const exactCrashTime = new Date(2026, 11, 8, 12, 30, 0).getTime()
    const hit = computePetInnerDesire(state, exactCrashTime)
    expect(hit.foodCraving.title.length).toBeGreaterThan(0)
    expect(hit.activityUrge.title.length).toBeGreaterThan(0)
    expect(hit.primary.title.length).toBeGreaterThan(0)

    // Sweep an entire year of 3-hour windows (2,920 slots)
    const startMs = new Date(2026, 0, 1, 0, 30, 0).getTime()
    for (let i = 0; i < 365 * 8; i++) {
      const snap = computePetInnerDesire(state, startMs + i * 3 * 3_600_000)
      expect(snap.foodCraving).toBeDefined()
      expect(snap.activityUrge).toBeDefined()
      expect(snap.primary).toBeDefined()
    }
  })

  it('prevents same-day self-echo reinforcement, deduplicates wishlist goals, and blocks sunset wishes after dark', () => {
    const t0 = new Date(2026, 11, 8, 12, 0, 0).getTime()
    const wishlist = [
      { id: 'wish_seed_sunset', text: '想跟你一起看一次海邊的夕陽', owner: 'aibo' as const, done: false, createdAt: t0 },
    ]

    // 1. Duplicate wishlist goal is skipped when not starred
    const dupWishRes = ingestPetReplyMathMemory({
      replyText: '我想跟你一起去看一次海邊的夕陽',
      existingMemories: [],
      wishlist,
      nowMs: t0,
    })
    expect(dupWishRes.addedMemory).toBeUndefined()

    // 2. Same-day self-echo within 18h does NOT inflate reinforcements (kills echo chamber!)
    const first = ingestPetReplyMathMemory({
      replyText: '五天有點久耶，那你晚上一定要抱緊我，不然我會睡不著',
      existingMemories: [],
      nowMs: t0,
    })
    expect(first.addedMemory).toBeDefined()
    expect(first.addedMemory?.reinforcements).toBe(1)

    const sameDayEcho = ingestPetReplyMathMemory({
      replyText: '五天已經超久了好不好 ||| 晚上一定要抱緊我，不然我會睡不著',
      existingMemories: first.memories,
      nowMs: t0 + 6 * 3_600_000, // 6 hours later
    })
    expect(sameDayEcho.reinforcedMemory).toBeUndefined()
    expect(sameDayEcho.memories.find((m) => m.id === first.addedMemory?.id)?.reinforcements).toBe(1)

    // 3. Night-time (18:41, isDay=false) blocks sunset wish in both Resonance Field and Inner Desire
    const state = createInitialPetState(t0)
    state.wishlist = wishlist
    state.weather.current = {
      city: '四湖鄉',
      temperatureC: 26.7,
      apparentC: 31.8,
      humidityPct: 82,
      condition: 'clear_night',
      conditionLabel: '晴朗夜晚',
      emoji: '🌙',
      isDay: false,
      precipProbPct: 0,
      source: 'gps',
      updatedAt: new Date(2026, 11, 8, 18, 40, 0).getTime(),
    }
    const nightMs = new Date(2026, 11, 8, 18, 41, 0).getTime()
    const atoms = buildResonanceField(state, nightMs)
    const sunsetAtom = atoms.find((a) => a.id === 'wish:wish_seed_sunset')
    expect(sunsetAtom?.inRefractory).toBe(true)
    expect(sunsetAtom?.salience).toBeLessThanOrEqual(0.2)

    const desire = computePetInnerDesire(state, nightMs)
    expect(desire.activityUrge.title).not.toContain('夕陽')
  })

  it('uses dedicated morning activity vibes for 05:00-09:59 instead of falling through to evening pool', () => {
    const morningMs = new Date(2026, 11, 16, 6, 38, 0).getTime()
    const state = createInitialPetState(morningMs)
    state.wishlist = []
    state.memories = []

    const desire = computePetInnerDesire(state, morningMs)
    expect(desire.activityUrge.id).toMatch(/^sensory_act_morning_/)
    expect(desire.activityUrge.id).not.toBe('sensory_act_daily_share')
    expect(desire.activityUrge.id).not.toBe('sensory_act_playful_spark')
  })
})

