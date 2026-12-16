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
})

