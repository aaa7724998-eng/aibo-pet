import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiaryEntry, MemoryNote, WishItem } from '../types/pet'
import { runAssociativeSpread } from './associativeMemory'
import { detectMentionedMemoryIds, selectMemoriesForTurn } from './hippocampus'
import { evaluateUtteranceSalience } from './mathMemorySalience'
import { runLocalGraphConsolidation } from './memoryConsolidation'
import { createInitialPetState } from './storage'
import { listRegisteredTools } from './tools/builtinTools'
import {
  clearToolPrototypeCacheForTests,
  routeToolsForTurn,
  setToolPrototypeVectorForTests,
} from './tools/semanticRouter'
import * as vectorMemory from './vectorMemory'
import {
  buildVectorCalibration,
  computeSemanticSimilarity,
  normalizeVector,
} from './vectorMemory'

function makeConeVector(dim: number, orthoIdx: number, coneAlpha = 0.91, extraIdx?: number, extraWeight = 0): number[] {
  const raw = new Array<number>(dim).fill(0)
  raw[0] = coneAlpha
  const rem = Math.sqrt(Math.max(0, 1 - coneAlpha * coneAlpha))
  raw[orthoIdx] = rem
  if (extraIdx && extraWeight !== 0) raw[extraIdx] = extraWeight
  return normalizeVector(raw)
}

afterEach(() => {
  vi.restoreAllMocks()
  clearToolPrototypeCacheForTests()
})

describe('anisotropic 256-dim vector calibration & memory hygiene', () => {
  it('detects high-dim anisotropic cones while treating low-dim orthogonal vectors as isotropic', () => {
    const dim = 64
    const coneVecs = [1, 2, 3, 4, 5].map((idx) => makeConeVector(dim, idx))
    const coneCal = buildVectorCalibration(coneVecs)
    expect(coneCal).not.toBeNull()
    expect(coneCal!.isAnisotropic).toBe(true)
    expect(coneCal!.meanNorm).toBeGreaterThanOrEqual(0.65)

    // Unrelated vectors inside the same cone (raw cosine ~0.83) should calibrate to 0
    expect(computeSemanticSimilarity(coneVecs[0], coneVecs[1], coneCal)).toBe(0)

    // A vector sharing cone axis + strong orthogonal direction 1 should score high
    const alignedWithZero = makeConeVector(dim, 1, 0.89, 10, 0.14)
    expect(computeSemanticSimilarity(coneVecs[0], alignedWithZero, coneCal)).toBeGreaterThan(0.55)

    // Uncalibrated high-dim fallback suppresses baseline ~0.84 to 0 and rewards ~0.94
    const raw84 = normalizeVector([0.92, ...new Array(63).fill(0).map((_, i) => (i === 0 ? 0.39 : 0))])
    const raw84Other = normalizeVector([0.92, ...new Array(63).fill(0).map((_, i) => (i === 1 ? 0.39 : 0))])
    expect(computeSemanticSimilarity(raw84, raw84Other, null)).toBe(0)

    const raw94A = makeConeVector(dim, 1, 0.97)
    const raw94B = makeConeVector(dim, 2, 0.97)
    expect(computeSemanticSimilarity(raw94A, raw94B, null)).toBeGreaterThan(0.75)

    // Low-dim isotropic unit test compatibility
    const lowA = [1, 0, 0, 0]
    const lowB = [0.96, 0.28, 0, 0]
    const lowCal = buildVectorCalibration([lowA, [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]])
    expect(lowCal?.isAnisotropic).toBe(false)
    expect(computeSemanticSimilarity(lowA, lowB, lowCal)).toBe(1)
  })

  it('prevents stale episodes and unrelated cone memories from surfacing in selectMemoriesForTurn', async () => {
    const now = 1_735_000_000_000
    const state = createInitialPetState(now)
    state.settings.geminiApiKey = 'AIzaSyFakeKeyForMock123456'

    const dim = 64
    const mems: MemoryNote[] = [
      {
        id: 'stale-work',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '可惜12/9早起只能上班',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 15 * 86_400_000,
        embedding: makeConeVector(dim, 1),
      },
      {
        id: 'm-2',
        subject: 'owner',
        kind: 'profile',
        category: 'preference',
        text: '我喜歡喝黑咖啡',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 4 * 86_400_000,
        embedding: makeConeVector(dim, 2),
      },
      {
        id: 'm-3',
        subject: 'owner',
        kind: 'profile',
        category: 'habit',
        text: '放假喜歡去郊外看海',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 3 * 86_400_000,
        embedding: makeConeVector(dim, 3),
      },
      {
        id: 'm-4',
        subject: 'owner',
        kind: 'profile',
        category: 'dislike',
        text: '不喜歡香菜',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 2 * 86_400_000,
        embedding: makeConeVector(dim, 4),
      },
    ]

    vi.spyOn(vectorMemory, 'embedTextForMemory').mockResolvedValue({
      vector: makeConeVector(dim, 12),
      model: 'gemini:gemini-embedding-001',
    })

    const sel = await selectMemoriesForTurn({
      memories: mems,
      queryText: '我知道我可以讓你更好',
      settings: state.settings,
      recentTurns: [{ id: 'a0', role: 'assistant', bubbles: ['嗯嗯'], createdAt: now - 60_000 }],
      nowMs: now,
    })

    expect(sel.recalled).toHaveLength(0)
    expect(sel.core.some((m) => m.id === 'stale-work')).toBe(false)
  })

  it('prevents false semantic tool routing on casual queries inside an anisotropic prototype cone', () => {
    const dim = 64
    const tools = listRegisteredTools()
    tools.forEach((tool, idx) => {
      setToolPrototypeVectorForTests(tool, makeConeVector(dim, idx + 1))
    })

    const casualQueryVec = makeConeVector(dim, 30)
    const casualHits = routeToolsForTurn({
      userText: '我知道我可以讓你更好',
      queryVector: casualQueryVec,
    })
    expect(casualHits).toHaveLength(0)

    const weatherToolIdx = tools.findIndex((t) => t.id === 'get_weather_detail')
    expect(weatherToolIdx).toBeGreaterThanOrEqual(0)
    const weatherHits = routeToolsForTurn({
      userText: '外面氣候如何',
      queryVector: makeConeVector(dim, weatherToolIdx + 1, 0.89, 45, 0.12),
    })
    expect(weatherHits[0]?.tool.id).toBe('get_weather_detail')
  })

  it('prunes poisoned dense related clique edges while keeping causal/supersedes edges', () => {
    const now = 1_735_000_000_000
    const dim = 64
    const memories: MemoryNote[] = [
      {
        id: 'm1',
        subject: 'owner',
        kind: 'profile',
        category: 'habit',
        text: '不想偏頭痛要早睡',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 10 * 86_400_000,
        embedding: makeConeVector(dim, 1),
        links: [
          { targetId: 'm2', relation: 'related', weight: 0.9, updatedAt: now },
          { targetId: 'm3', relation: 'causal', weight: 0.88, note: '熬夜引發頭痛', updatedAt: now },
        ],
      },
      {
        id: 'm2',
        subject: 'owner',
        kind: 'profile',
        category: 'preference',
        text: '我喜歡吃甜食蛋糕',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 8 * 86_400_000,
        embedding: makeConeVector(dim, 2),
        links: [{ targetId: 'm1', relation: 'related', weight: 0.9, updatedAt: now }],
      },
      {
        id: 'm3',
        subject: 'owner',
        kind: 'episode',
        category: 'event',
        text: '昨天半夜追劇沒睡覺',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 5 * 86_400_000,
        embedding: makeConeVector(dim, 3),
      },
      {
        id: 'm4',
        subject: 'owner',
        kind: 'profile',
        category: 'identity',
        text: '在消防隊當替代役',
        source: 'auto',
        tier: 'archival',
        createdAt: now - 3 * 86_400_000,
        embedding: makeConeVector(dim, 4),
      },
    ]

    const res = runLocalGraphConsolidation(memories, now)
    const m1 = res.memories.find((m) => m.id === 'm1')!
    expect(m1.links?.some((l) => l.targetId === 'm2')).toBe(false)
    expect(m1.links?.some((l) => l.targetId === 'm3' && l.relation === 'causal')).toBe(true)
  })

  it('skips fallback template diaries and never produces unclosed parentheses in wovenHints', () => {
    const now = 1_735_000_000_000
    const m1: MemoryNote = {
      id: 'm1',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '喜歡手沖咖啡',
      entities: ['咖啡'],
      source: 'auto',
      tier: 'archival',
      createdAt: now - 86_400_000,
      links: [{ targetId: 'm2', relation: 'related', weight: 0.8 }],
    }
    const m2: MemoryNote = {
      id: 'm2',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '每天早上在消防隊備勤都會先沖一大杯黑咖啡配奶油酥餅提神醒腦',
      entities: ['咖啡'],
      source: 'auto',
      tier: 'archival',
      createdAt: now - 86_400_000,
    }
    const diaries: DiaryEntry[] = [
      {
        id: 'd-fallback',
        dateKey: '2026-12-13',
        origin: 'auto',
        read: false,
        topics: ['咖啡'],
        content: '今天聊到咖啡心情很放鬆。',
        moodEmoji: '☕',
        stageTitle: '離不開你了',
        createdAt: now - 3_600_000,
        generatedBy: 'fallback',
      },
      {
        id: 'd-legacy-template',
        dateKey: '2026-12-12',
        origin: 'auto',
        read: false,
        topics: ['咖啡'],
        content: '今天跟他聊到「早起去喝黑咖啡」的時候，耳朵不自覺豎起來。',
        moodEmoji: '☕',
        stageTitle: '離不開你了',
        createdAt: now - 7_200_000,
      },
    ]
    const wishlist: WishItem[] = [
      {
        id: 'w1',
        text: '一起去巷口那家有老木桌的手沖咖啡店坐一個下午喝咖啡看夕陽',
        owner: 'aibo',
        done: false,
        createdAt: now - 3_600_000,
      },
    ]

    const spread = runAssociativeSpread({
      memories: [m1, m2],
      seedScores: new Map([['m1', 0.9]]),
      cooledIds: new Set(),
      staleEpisodeIds: new Set(),
      queryText: '想喝咖啡',
      crossModal: { diary: diaries, wishlist, postcards: [] },
      nowMs: now,
    })

    expect(spread.crossModalHits.some((c) => c.kind === 'diary')).toBe(false)
    for (const h of spread.wovenHints) {
      if (h.includes('（')) {
        expect(h).toContain('）')
      }
    }
  })

  it('filters greeting false positives in detectMentionedMemoryIds and noise turns in evaluateUtteranceSalience', () => {
    const mem: MemoryNote = {
      id: 'm-breakfast',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '早安啊 我今天吃蔥抓餅配紅茶',
      source: 'auto',
      tier: 'archival',
      createdAt: 1_735_000_000_000,
    }
    expect(detectMentionedMemoryIds('早安啊 Cris', [mem])).toEqual([])

    const baseTurns = [
      { id: 'u1', role: 'user' as const, bubbles: ['早安'], createdAt: 1 },
      { id: 'a1', role: 'assistant' as const, bubbles: ['早安呀'], createdAt: 2 },
    ]
    expect(
      evaluateUtteranceSalience({ userText: '講錯了是奶茶', turns: baseTurns, memories: [] })
    ).toBeNull()
    expect(
      evaluateUtteranceSalience({
        userText: '我在想要怎麼讓你的記憶可以自然一點',
        turns: baseTurns,
        memories: [],
      })
    ).toBeNull()
    expect(
      evaluateUtteranceSalience({
        userText: '新的一天 今天也要累積對話記錄',
        turns: baseTurns,
        memories: [],
      })
    ).toBeNull()
  })
})
