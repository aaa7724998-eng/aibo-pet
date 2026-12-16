import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatArchiveDigest, ChatTurn, MemoryNote } from '../types/pet'
import * as aiClient from './aiClient'
import { runAssociativeSpread } from './associativeMemory'
import { archiveOlderTurns, enrichArchiveDigestWithLlm, findRelevantArchives } from './chatArchive'
import { createInitialPetState } from './storage'

afterEach(() => {
  vi.restoreAllMocks()
})

const NOW = 1_735_000_000_000

function makeTurns(count: number): ChatTurn[] {
  const list: ChatTurn[] = []
  for (let i = 0; i < count; i++) {
    const isUser = i % 2 === 0
    list.push({
      id: `t_${i}`,
      role: isUser ? 'user' : 'assistant',
      bubbles: [
        isUser
          ? i === 2
            ? '我超喜歡吃抹茶千層蛋糕'
            : `第 ${i} 句關於拉麵的日常`
          : `回應第 ${i} 句`,
      ],
      createdAt: NOW - (count - i) * 60_000,
      liked: i === 5,
    })
  }
  return list
}

describe('chatArchive: smart old-turn archiving & digest compression', () => {
  it('archives older turns into a compact digest while keeping recent turns, starred turns, firstUserQuote, and promoting likes into Hippocampus', () => {
    const turns = makeTurns(40)
    const res = archiveOlderTurns({
      turns,
      memories: [],
      keepRecent: 20,
      nowMs: NOW,
    })

    expect(res.archivedCount).toBe(18)
    expect(res.archivedTurns).toHaveLength(18)
    expect(res.remainingTurns).toHaveLength(22)
    expect(res.remainingTurns.some((t) => t.id === 't_5' && t.liked)).toBe(true)
    expect(res.remainingTurns.some((t) => t.id === 't_4')).toBe(true)
    expect(res.digest).not.toBeNull()
    expect(res.digest?.turnCount).toBe(18)
    expect(res.digest?.firstUserQuote).toBe('第 0 句關於拉麵的日常')
    expect(res.digest?.firstTurnAt).toBe(turns[0].createdAt)
    expect(res.digest?.summarySource).toBe('local')
    expect(res.digest?.starredQuotes[0]).toContain('回應第 5 句')
    expect(res.extractedMemoriesCount).toBe(1)
    expect(res.updatedMemories[0]?.text).toContain('抹茶千層蛋糕')
    expect(res.updatedMemories[0]?.subject).toBe('owner')
  })

  it('no-ops gracefully when active chat is already short', () => {
    const turns = makeTurns(12)
    const res = archiveOlderTurns({ turns, memories: [], keepRecent: 20, nowMs: NOW })
    expect(res.archivedCount).toBe(0)
    expect(res.archivedTurns).toEqual([])
    expect(res.digest).toBeNull()
    expect(res.remainingTurns).toHaveLength(12)
  })

  it('findRelevantArchives matches topic overlap and returns oldest first for Day-1 queries vs newest first for general past queries', () => {
    const archives: ChatArchiveDigest[] = [
      {
        id: 'arch-1',
        createdAt: NOW - 10 * 86_400_000,
        fromTs: NOW - 15 * 86_400_000,
        toTs: NOW - 11 * 86_400_000,
        turnCount: 30,
        topics: ['拉麵', '加班', '台南'],
        summary: '12/1～12/4 共 30 則對話，聊到了 拉麵、加班、台南',
        starredQuotes: ['豚骨拉麵加溏心蛋最好吃'],
        firstUserQuote: '嗨 Aibo 你是我的第一隻螢幕小寵物嗎',
        firstTurnAt: NOW - 15 * 86_400_000,
      },
      {
        id: 'arch-2',
        createdAt: NOW - 3 * 86_400_000,
        fromTs: NOW - 6 * 86_400_000,
        toTs: NOW - 4 * 86_400_000,
        turnCount: 24,
        topics: ['消防隊', '偏頭痛'],
        summary: '12/7～12/9 共 24 則對話，聊到了 消防隊、偏頭痛',
        starredQuotes: [],
      },
    ]

    const topicHit = findRelevantArchives(archives, '最近好想再去台南吃拉麵')
    expect(topicHit).toHaveLength(1)
    expect(topicHit[0].id).toBe('arch-1')

    const broadHit = findRelevantArchives(archives, '我們以前剛認識的時候聊過什麼')
    expect(broadHit).toHaveLength(2)
    expect(broadHit[0].id).toBe('arch-2')

    const dayOneHit = findRelevantArchives(archives, '你記得第一天我跟你說的第一句話嗎')
    expect(dayOneHit[0].id).toBe('arch-1')

    expect(findRelevantArchives(archives, '今天過得還不錯')).toEqual([])

    const emptyMemSpread = runAssociativeSpread({
      memories: [],
      seedScores: new Map(),
      cooledIds: new Set(),
      staleEpisodeIds: new Set(),
      queryText: '你還記得我第一天第一句話講了什麼嗎',
      crossModal: { archives },
      nowMs: NOW,
    })
    expect(emptyMemSpread.crossModalHits[0]).toMatchObject({ kind: 'archive', id: 'arch-1' })
    expect(emptyMemSpread.crossModalHits[0].label).toContain('嗨 Aibo 你是我的第一隻螢幕小寵物嗎')

    const seedMem: MemoryNote = {
      id: 'm1',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '很愛吃博多豚骨拉麵',
      entities: ['拉麵'],
      source: 'auto',
      tier: 'archival',
      createdAt: NOW - 86_400_000,
    }
    const spread = runAssociativeSpread({
      memories: [seedMem],
      seedScores: new Map([['m1', 0.85]]),
      cooledIds: new Set(),
      staleEpisodeIds: new Set(),
      queryText: '晚上吃拉麵',
      crossModal: { archives },
      nowMs: NOW,
    })
    expect(spread.crossModalHits[0]).toMatchObject({ kind: 'archive', id: 'arch-1' })
  })

  it('findRelevantArchives ignores stop-word topics like 什麼/早安 on unrelated updates while matching earliest-chat queries', () => {
    const noisyArchive: ChatArchiveDigest[] = [
      {
        id: 'arch-real',
        createdAt: NOW - 8 * 86_400_000,
        fromTs: NOW - 11 * 86_400_000,
        toTs: NOW - 9 * 86_400_000,
        turnCount: 74,
        topics: ['Cris', '早安', '什麼', '放假', '一天'],
        summary: '12/4～12/6 共 74 則對話，聊到了 Cris、早安、什麼、放假',
        starredQuotes: [],
      },
    ]

    expect(
      findRelevantArchives(noisyArchive, '這是今天最後一次更新了 感覺有什麼不一樣嗎')
    ).toEqual([])

    const earliestHit = findRelevantArchives(
      noisyArchive,
      '哈哈 現在想的起最早聊天的那段記憶嗎'
    )
    expect(earliestHit).toHaveLength(1)
    expect(earliestHit[0].id).toBe('arch-real')
  })

  it('enrichArchiveDigestWithLlm upgrades summary when LLM succeeds and falls back safely on error', async () => {
    const turns = makeTurns(12)
    const state = createInitialPetState(NOW)
    state.settings.geminiApiKey = 'AIzaSyTestArchive123'
    const digest: ChatArchiveDigest = {
      id: 'arch-llm',
      createdAt: NOW,
      fromTs: turns[0].createdAt,
      toTs: turns[turns.length - 1].createdAt,
      turnCount: 12,
      topics: ['拉麵', '抹茶千層蛋糕'],
      summary: '原本的本地統計摘要',
      starredQuotes: [],
      summarySource: 'local',
    }

    vi.spyOn(aiClient, 'callLightweightText').mockResolvedValueOnce(
      '「我們一起聊到最愛的抹茶千層蛋糕跟博多拉麵，那天聊天節奏超輕鬆。」'
    )
    const ok = await enrichArchiveDigestWithLlm({
      digest,
      archivedTurns: turns,
      settings: state.settings,
      petName: 'Aibo',
    })
    expect(ok.summarySource).toBe('llm')
    expect(ok.summary).toBe('我們一起聊到最愛的抹茶千層蛋糕跟博多拉麵，那天聊天節奏超輕鬆。')

    vi.spyOn(aiClient, 'callLightweightText').mockRejectedValueOnce(new Error('429 rate limit'))
    const errFallback = await enrichArchiveDigestWithLlm({
      digest,
      archivedTurns: turns,
      settings: state.settings,
      petName: 'Aibo',
    })
    expect(errFallback).toEqual(digest)
  })
})
