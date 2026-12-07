import { describe, expect, it } from 'vitest'
import type { ChatTurn } from '../types/pet'
import { archiveOlderTurns } from './chatArchive'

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
  it('archives older turns into a compact digest while keeping recent turns, starred turns, and promoting likes into Hippocampus', () => {
    const turns = makeTurns(40)
    const res = archiveOlderTurns({
      turns,
      memories: [],
      keepRecent: 20,
      nowMs: NOW,
    })

    // 20 older turns minus 2 preserved (starred t_5 + its preceding user turn t_4) = 18 archived
    expect(res.archivedCount).toBe(18)
    expect(res.remainingTurns).toHaveLength(22)
    expect(res.remainingTurns.some((t) => t.id === 't_5' && t.liked)).toBe(true)
    expect(res.remainingTurns.some((t) => t.id === 't_4')).toBe(true)
    expect(res.digest).not.toBeNull()
    expect(res.digest?.turnCount).toBe(18)
    expect(res.digest?.starredQuotes[0]).toContain('回應第 5 句')
    expect(res.extractedMemoriesCount).toBe(1)
    expect(res.updatedMemories[0]?.text).toContain('抹茶千層蛋糕')
  })

  it('no-ops gracefully when active chat is already short', () => {
    const turns = makeTurns(12)
    const res = archiveOlderTurns({ turns, memories: [], keepRecent: 20, nowMs: NOW })
    expect(res.archivedCount).toBe(0)
    expect(res.digest).toBeNull()
    expect(res.remainingTurns).toHaveLength(12)
  })
})
