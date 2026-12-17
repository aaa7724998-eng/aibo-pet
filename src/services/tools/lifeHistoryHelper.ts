import { uid } from '../../utils/id'
import { findRelevantArchives } from '../chatArchive'
import { formatSleepDuration } from '../sleepService'
import type { ToolExecutionContext, ToolExecutionResult } from './types'

const FIRST_MET_QUERY_RE =
  /第一句話|第一天|第一次(?:聊天|對話|認識|見面|說話|講話)|(?:什麼時候|哪一?天).*(?:認識|開始聊|第一天|說話)|剛認識|最早/

function formatLocalTimestamp(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`
}

export function executeLifeHistoryQuery(
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): ToolExecutionResult {
  const domain = typeof args.domain === 'string' ? args.domain : 'all'
  const parts: string[] = []

  if (domain === 'sleep' || domain === 'all') {
    const recent = ctx.state.sleep.sessions.slice(0, 5)
    if (recent.length > 0) {
      const avgMin = Math.round(recent.reduce((s, r) => s + r.durationMin, 0) / recent.length)
      const last = recent[0]
      const tail =
        last.trackingQuality === 'duration_only'
          ? last.source === 'companion'
            ? '（陪睡時長紀錄）'
            : '（睡眠時長紀錄）'
          : `（${last.score}分）`
      parts.push(
        `最近 ${recent.length} 晚平均睡 ${formatSleepDuration(avgMin)}，上次睡了 ${formatSleepDuration(last.durationMin)}${tail}`
      )
    } else if (domain === 'sleep') {
      parts.push('目前還沒有記錄到睡眠紀錄')
    }
  }

  if (domain === 'care' || domain === 'all') {
    parts.push(
      `今天喝了 ${ctx.state.hydration.todayMl}/${ctx.state.hydration.goalMl}ml，專注了 ${ctx.state.pomodoro.todaySessions} 次共 ${ctx.state.pomodoro.todayMinutes} 分鐘`
    )
  }

  if (domain === 'diary' || domain === 'all') {
    const latest = ctx.state.diary[0]
    if (latest) {
      parts.push(`最近一篇手帳（${latest.dateKey ?? '前幾天'}）寫了：${latest.content.slice(0, 48)}`)
    }
  }

  if (domain === 'outing' || domain === 'all') {
    const cards = ctx.state.outing.postcards.slice(0, 3)
    if (cards.length > 0) {
      parts.push(`最近去過：${cards.map((c) => c.placeLabel).join('、')}`)
    }
  }

  if (domain === 'archive' || domain === 'all') {
    const archives = ctx.state.chatArchives ?? []
    const isFirstMetQuery = FIRST_MET_QUERY_RE.test(ctx.userText)
    if (isFirstMetQuery && ctx.state.pet.firstMetAt > 0) {
      parts.push(`第一次認識是在 ${formatLocalTimestamp(ctx.state.pet.firstMetAt)}`)
    }
    if (isFirstMetQuery && archives.length > 0) {
      const earliest = [...archives].sort((a, b) => a.fromTs - b.fromTs)[0]
      const rawQuote = earliest.starredQuotes[0]?.slice(0, 20)
      const quote = rawQuote && !earliest.summary.includes(rawQuote) ? `（曾說「${rawQuote}」）` : ''
      parts.push(`最早封存的對話：${earliest.summary}${quote}`)
    } else if (archives.length > 0) {
      const matched = findRelevantArchives(archives, ctx.userText, [], 2)
      for (const arch of matched) {
        const rawQuote = arch.starredQuotes[0]?.slice(0, 20)
        const quote = rawQuote && !arch.summary.includes(rawQuote) ? `（曾說「${rawQuote}」）` : ''
        parts.push(`過去對話回憶：${arch.summary}${quote}`)
      }
    } else if (isFirstMetQuery) {
      const firstUser = [...ctx.state.turns]
        .filter((t) => t.role === 'user' && !t.isPending && t.bubbles.join(' ').trim().length > 0)
        .sort((a, b) => a.createdAt - b.createdAt)[0]
      if (firstUser) {
        parts.push(
          `留存最早的一句話（${formatLocalTimestamp(firstUser.createdAt)}）：「${firstUser.bubbles.join(' ').trim().slice(0, 28)}」`
        )
      }
    }
  }

  const joined = parts.join('；').slice(0, 180)
  if (!joined) return { ok: false, sensorySnippet: '' }
  const snippetCap = domain === 'archive' ? 128 : 96
  return {
    ok: true,
    sensorySnippet: `你剛翻了一下小本本想起：${joined.slice(0, snippetCap)}`,
    chip: {
      id: uid('chip'),
      toolId: 'query_life_history',
      icon: '📔',
      label: domain === 'archive' ? '翻了翻以前聊過的紀錄' : '翻了翻小本本紀錄',
      detail: joined,
    },
  }
}
