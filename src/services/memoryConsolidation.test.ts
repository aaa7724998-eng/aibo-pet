import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MemoryNote } from '../types/pet'
import * as aiClient from './aiClient'
import { loadDebugTrace, resetDebugTraceForTests } from './debugTrace'
import { runLocalGraphConsolidation, runSleepConsolidation } from './memoryConsolidation'
import { createInitialPetState } from './storage'

afterEach(() => {
  vi.restoreAllMocks()
  resetDebugTraceForTests()
})

describe('memoryConsolidation LLM distillation & safety guards', () => {
  it('distills verbose auto memories cleanly while rejecting cross-subject links, manual/core edits, dropped dates, and perspective flips', async () => {
    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.settings.geminiApiKey = 'AIzaSyTestConsolidation123'
    state.sleep.lastConsolidatedAt = now - 30 * 3_600_000

    const verboseAuto: MemoryNote = {
      id: 'm-verbose',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '那當然 我不想在偏頭痛了 以後我不睡覺記得告訴我偏頭痛很痛',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 3 * 86_400_000,
      embedding: [0.1, 0.2, 0.3],
      embeddingModel: 'gemini:gemini-embedding-001',
    }
    const datedAuto: MemoryNote = {
      id: 'm-dated',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '12/16才上班要去輪班',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 2 * 86_400_000,
    }
    const manualMem: MemoryNote = {
      id: 'm-manual',
      subject: 'owner',
      kind: 'profile',
      category: 'identity',
      text: '在消防隊當替代役備勤',
      source: 'manual',
      tier: 'core',
      createdAt: now - 5 * 86_400_000,
    }
    const petMem: MemoryNote = {
      id: 'm-pet',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '我想吃麻醬涼麵配冰青茶',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 4 * 86_400_000,
    }
    const oldAuto: MemoryNote = {
      id: 'm-old-work',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '希望今天不要睡不著 12/9要上班了',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 6 * 86_400_000,
    }
    const newerWork: MemoryNote = {
      id: 'm-new-work',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '明天12/16正式回去上班了',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 86_400_000,
    }

    state.memories = [verboseAuto, datedAuto, manualMem, petMem, oldAuto, newerWork]

    vi.spyOn(aiClient, 'callLightweightText').mockResolvedValue(
      JSON.stringify({
        causalLinks: [
          { from: 0, to: 1, note: '熬夜輪班怕頭痛' }, // valid same-subject ('owner')
          { from: 0, to: 3, note: '跨主體偷連' }, // invalid: owner -> pet
        ],
        supersedes: [
          { newer: 5, older: 4 }, // valid: newer auto supersedes older auto
          { newer: 5, older: 2 }, // invalid: older is manual/core
        ],
        refinements: [
          { idx: 0, text: '怕偏頭痛，沒早睡記得提醒我' }, // valid clean distillation
          { idx: 1, text: '要去輪班了' }, // invalid: dropped 12/16
          { idx: 2, text: '消防役男備勤中' }, // invalid: target is manual/core
          { idx: 4, text: '對方12/9要去上班' }, // invalid: injected '對方'
        ],
      })
    )

    const res = await runSleepConsolidation({
      state,
      nowMs: now,
      trigger: 'auto_daily',
    })

    expect(res.usedLlm).toBe(true)
    expect(res.refinedCount).toBe(1)
    expect(res.refinedIds).toEqual(['m-verbose'])
    expect(res.supersededCount).toBe(1)

    const byId = new Map(res.memories.map((m) => [m.id, m]))
    const updatedVerbose = byId.get('m-verbose')!
    expect(updatedVerbose.text).toBe('怕偏頭痛，沒早睡記得提醒我')
    expect(updatedVerbose.embedding).toBeUndefined()
    expect(updatedVerbose.embeddingModel).toBeUndefined()
    expect(updatedVerbose.links?.some((l) => l.targetId === 'm-dated' && l.relation === 'causal')).toBe(true)
    expect(updatedVerbose.links?.some((l) => l.targetId === 'm-pet')).toBe(false)

    // Rejected edits preserved untouched
    expect(byId.get('m-dated')?.text).toBe('12/16才上班要去輪班')
    expect(byId.get('m-manual')?.text).toBe('在消防隊當替代役備勤')
    expect(byId.get('m-manual')?.supersededById).toBeUndefined()
    expect(byId.get('m-old-work')?.supersededById).toBe('m-new-work')
    expect(byId.get('m-old-work')?.text).toBe('希望今天不要睡不著 12/9要上班了')

    const ev = loadDebugTrace().events.find((e) => e.kind === 'memory_consolidation')
    expect(ev).toMatchObject({
      kind: 'memory_consolidation',
      trigger: 'auto_daily',
      usedLlm: true,
      refinedCount: 1,
      supersededCount: 1,
    })
  })

  it('rejects reverse-chronological supersedes where an older memory attempts to supersede a newer one', async () => {
    const now = new Date('2026-12-16T06:40:00').getTime()
    const state = createInitialPetState(now)
    state.settings.geminiApiKey = 'AIzaSyTestConsolidation123'
    state.sleep.lastConsolidatedAt = now - 30 * 3_600_000

    const newerEightAm: MemoryNote = {
      id: 'mem-new-8am',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '八點才開始上班',
      source: 'auto',
      tier: 'archival',
      createdAt: new Date('2026-12-16T06:39:00').getTime(),
    }
    const olderDec16Work: MemoryNote = {
      id: 'mem-old-dec16',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '12/16才上班',
      source: 'auto',
      tier: 'archival',
      createdAt: new Date('2026-12-14T23:09:00').getTime(),
    }
    const filler1: MemoryNote = {
      id: 'mem-filler-1',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '喜歡吃飯 麵只吃泡麵',
      source: 'auto',
      tier: 'archival',
      createdAt: new Date('2026-12-08T21:48:00').getTime(),
    }
    const filler2: MemoryNote = {
      id: 'mem-filler-2',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '我喜歡甜的',
      source: 'auto',
      tier: 'archival',
      createdAt: new Date('2026-12-08T21:43:00').getTime(),
    }

    state.memories = [newerEightAm, olderDec16Work, filler1, filler2]

    vi.spyOn(aiClient, 'callLightweightText').mockResolvedValue(
      JSON.stringify({
        causalLinks: [],
        supersedes: [{ newer: 1, older: 0 }], // inverted: 12/14 tries to supersede 12/16
        refinements: [],
      })
    )

    const res = await runSleepConsolidation({
      state,
      nowMs: now,
      trigger: 'auto_daily',
    })

    expect(res.supersededCount).toBe(0)
    const newerAfter = res.memories.find((m) => m.id === 'mem-new-8am')!
    const olderAfter = res.memories.find((m) => m.id === 'mem-old-dec16')!
    expect(newerAfter.supersededById).toBeUndefined()
    expect(olderAfter.links?.some((l) => l.relation === 'supersedes')).toBe(false)
  })

  it('heals legacy reverse-chronological supersededById and supersedes edges in runLocalGraphConsolidation', () => {
    const olderCreatedAt = new Date('2026-12-14T23:09:00').getTime()
    const newerCreatedAt = new Date('2026-12-16T06:39:00').getTime()
    const corrupted: MemoryNote[] = [
      {
        id: 'mem-new-8am',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '八點才開始上班',
        source: 'auto',
        tier: 'archival',
        createdAt: newerCreatedAt,
        supersededById: 'mem-old-dec16',
      },
      {
        id: 'mem-old-dec16',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '12/16才上班',
        source: 'auto',
        tier: 'archival',
        createdAt: olderCreatedAt,
        links: [{ targetId: 'mem-new-8am', relation: 'supersedes', weight: 0.9, note: '狀態更新' }],
      },
    ]

    const healed = runLocalGraphConsolidation(corrupted, newerCreatedAt + 60_000)
    const healedNewer = healed.memories.find((m) => m.id === 'mem-new-8am')!
    const healedOlder = healed.memories.find((m) => m.id === 'mem-old-dec16')!
    expect(healedNewer.supersededById).toBeUndefined()
    expect(healedOlder.links?.some((l) => l.relation === 'supersedes')).toBe(false)
  })

  it('drops unreinforced auto archival noise via dropIds while protecting manual/core/reinforced memories and pruning dangling edges', async () => {
    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.settings.geminiApiKey = 'AIzaSyTestConsolidation123'
    state.sleep.lastConsolidatedAt = now - 30 * 3_600_000

    const testNoise: MemoryNote = {
      id: 'm-noise',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '只是測試一下這句會不會被存下來',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 3_600_000,
    }
    const reinforcedAuto: MemoryNote = {
      id: 'm-reinforced',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '平常大概十二點左右睡覺',
      source: 'auto',
      tier: 'archival',
      reinforcements: 2,
      createdAt: now - 2 * 3_600_000,
      links: [{ targetId: 'm-noise', relation: 'related', weight: 0.6 }],
    }
    const manualMem: MemoryNote = {
      id: 'm-manual-keep',
      subject: 'owner',
      kind: 'profile',
      category: 'identity',
      text: '住在台南安平附近',
      source: 'manual',
      tier: 'core',
      createdAt: now - 3 * 3_600_000,
    }
    const verbosePref: MemoryNote = {
      id: 'm-verbose-pref',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '其實我週末早起偶爾會想喝無糖熱拿鐵哈哈',
      source: 'auto',
      tier: 'archival',
      createdAt: now - 4 * 3_600_000,
    }

    state.memories = [testNoise, reinforcedAuto, manualMem, verbosePref]

    vi.spyOn(aiClient, 'callLightweightText').mockResolvedValue(
      JSON.stringify({
        causalLinks: [],
        supersedes: [],
        refinements: [
          { idx: 3, text: '週末早起喜歡喝無糖熱拿鐵', entities: ['週末', '無糖熱拿鐵', '早起', '啊'] },
        ],
        dropIds: [0, 1, 2],
      })
    )

    const res = await runSleepConsolidation({
      state,
      nowMs: now,
      trigger: 'auto_daily',
    })

    expect(res.droppedCount).toBe(1)
    expect(res.droppedIds).toEqual(['m-noise'])
    expect(res.memories.some((m) => m.id === 'm-noise')).toBe(false)
    expect(res.memories.some((m) => m.id === 'm-reinforced')).toBe(true)
    expect(res.memories.some((m) => m.id === 'm-manual-keep')).toBe(true)
    expect(res.memories.find((m) => m.id === 'm-reinforced')?.links ?? []).toHaveLength(0)

    const refined = res.memories.find((m) => m.id === 'm-verbose-pref')!
    expect(refined.text).toBe('週末早起喜歡喝無糖熱拿鐵')
    expect(refined.entities).toEqual(['週末', '無糖熱拿鐵', '早起'])

    const ev = loadDebugTrace().events.find((e) => e.kind === 'memory_consolidation')
    expect(ev).toMatchObject({ kind: 'memory_consolidation', droppedCount: 1, refinedCount: 1 })
  })

  it('skips rebuilding passive related links for aged (>21d) stale archival episodes', () => {
    const now = 1_735_000_000_000
    const agedEp: MemoryNote = {
      id: 'm-aged-ep',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '11/15 跟朋友吃拉麵配可樂',
      entities: ['拉麵', '可樂'],
      source: 'auto',
      tier: 'archival',
      createdAt: now - 25 * 86_400_000,
    }
    const freshProf: MemoryNote = {
      id: 'm-fresh-prof',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '超愛吃豚骨拉麵加溏心蛋',
      entities: ['拉麵'],
      source: 'auto',
      tier: 'archival',
      createdAt: now - 86_400_000,
    }
    const out = runLocalGraphConsolidation([agedEp, freshProf], now)
    expect(out.memories.find((m) => m.id === 'm-aged-ep')?.links ?? []).toHaveLength(0)
    expect(out.memories.find((m) => m.id === 'm-fresh-prof')?.links ?? []).toHaveLength(0)
  })
})

