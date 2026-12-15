import { uid } from '../../utils/id'
import { findRelevantArchives } from '../chatArchive'
import { formatSleepDuration } from '../sleepService'
import type { ToolExecutionContext, ToolExecutionResult } from './types'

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
      parts.push(
        `最近 ${recent.length} 晚平均睡 ${formatSleepDuration(avgMin)}，上次睡了 ${formatSleepDuration(last.durationMin)}（${last.score}分）`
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
    const matched = findRelevantArchives(ctx.state.chatArchives, ctx.userText, [], 2)
    for (const arch of matched) {
      const quote = arch.starredQuotes[0] ? `（曾說「${arch.starredQuotes[0].slice(0, 20)}」）` : ''
      parts.push(`過去對話回憶：${arch.summary}${quote}`)
    }
  }

  const joined = parts.join('；').slice(0, 140)
  if (!joined) return { ok: false, sensorySnippet: '' }
  return {
    ok: true,
    sensorySnippet: `你剛翻了一下小本本想起：${joined.slice(0, 96)}`,
    chip: {
      id: uid('chip'),
      toolId: 'query_life_history',
      icon: '📔',
      label: domain === 'archive' ? '翻了翻以前聊過的紀錄' : '翻了翻小本本紀錄',
      detail: joined,
    },
  }
}
