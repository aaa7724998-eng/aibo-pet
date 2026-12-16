import { hasConfiguredKey } from '../config/models'
import type { ChatArchiveDigest, ChatTurn, MemoryNote, PetSettings } from '../types/pet'
import { uid } from '../utils/id'
import { callLightweightText } from './aiClient'
import { extractEntitiesLocal, integrateMemoryIntoGraph } from './memoryGraphOps'
import { inferMemoryCategory, isDuplicateMemory } from './memoryObserver'

export const EARLIEST_ARCHIVE_QUERY_RE = /最早|第一天|第一句話|第一次(?:聊天|對話|認識|說話)/
export const PAST_ARCHIVE_QUERY_RE = /以前|之前|剛認識|過去|歸檔|早期/

const ARCHIVE_STOP_TOPICS = new Set([
  '什麼',
  '甚麼',
  '早安',
  '午安',
  '晚安',
  '一天',
  '今天',
  '昨天',
  '明天',
  '現在',
  '時候',
  '東西',
  '事情',
  '問題',
  '感覺',
  '這樣',
  '那樣',
  '一下',
  '這個',
  '那個',
  '我們',
  '你們',
  '自己',
  '真的',
  '好像',
  '應該',
  '可能',
  '剛剛',
  '突然',
  '一起',
  '不一樣',
])

function isMeaningfulArchiveToken(token: string): boolean {
  const trimmed = token.trim().toLowerCase()
  if (!trimmed || ARCHIVE_STOP_TOPICS.has(trimmed)) return false
  if (trimmed.length >= 2) return true
  return /^[a-z0-9]{2,}$/i.test(trimmed)
}

export interface ArchiveOldTurnsResult {
  archivedCount: number
  archivedTurns: ChatTurn[]
  remainingTurns: ChatTurn[]
  digest: ChatArchiveDigest | null
  updatedMemories: MemoryNote[]
  extractedMemoriesCount: number
}

function turnText(turn: ChatTurn): string {
  return turn.bubbles
    .map((b) => b.trim())
    .filter(Boolean)
    .join(' ')
}

function formatShortRange(fromTs: number, toTs: number): string {
  const fmt = (ts: number) => {
    const d = new Date(ts)
    return `${d.getMonth() + 1}/${d.getDate()}`
  }
  const a = fmt(fromTs)
  const b = fmt(toTs)
  return a === b ? a : `${a}～${b}`
}

/**
 * Compresses older chat turns into a compact `ChatArchiveDigest` while keeping:
 * 1. The latest `keepRecent` turns untouched in the active chat room.
 * 2. Any `★ liked` assistant turns (and their preceding user turn) so organic voice learning
 *    and fine-tuning ratings are never lost.
 * 3. Any explicit "我喜歡 / 我討厭" cues in archived user turns promoted into Hippocampus.
 * 4. The very first user quote & timestamp (`firstUserQuote`, `firstTurnAt`) for Day-1 recall.
 */
export function archiveOlderTurns(params: {
  turns: ChatTurn[]
  memories: MemoryNote[]
  keepRecent?: number
  nowMs?: number
}): ArchiveOldTurnsResult {
  const { turns, memories, keepRecent = 20, nowMs = Date.now() } = params
  const cleanTurns = turns.filter((t) => !t.isPending)
  if (cleanTurns.length <= keepRecent + 4) {
    return {
      archivedCount: 0,
      archivedTurns: [],
      remainingTurns: turns,
      digest: null,
      updatedMemories: memories,
      extractedMemoriesCount: 0,
    }
  }

  const splitIndex = Math.max(0, cleanTurns.length - keepRecent)
  const older = cleanTurns.slice(0, splitIndex)
  const recent = cleanTurns.slice(splitIndex)

  const preservedIndices = new Set<number>()
  for (let i = 0; i < older.length; i++) {
    const t = older[i]
    if (t.role === 'assistant' && t.liked && !t.isError) {
      preservedIndices.add(i)
      if (i > 0 && older[i - 1].role === 'user') preservedIndices.add(i - 1)
    }
  }

  const toArchive = older.filter((_, i) => !preservedIndices.has(i))
  if (toArchive.length < 4) {
    return {
      archivedCount: 0,
      archivedTurns: [],
      remainingTurns: turns,
      digest: null,
      updatedMemories: memories,
      extractedMemoriesCount: 0,
    }
  }

  const preserved = older.filter((_, i) => preservedIndices.has(i))
  const remainingTurns = [...preserved, ...recent]

  const topicFreq = new Map<string, number>()
  const starredQuotes: string[] = []
  let updatedMemories = memories
  let extractedMemoriesCount = 0

  for (const t of toArchive) {
    const txt = turnText(t)
    if (!txt) continue
    for (const ent of extractEntitiesLocal(txt, 4)) {
      if (!isMeaningfulArchiveToken(ent)) continue
      topicFreq.set(ent, (topicFreq.get(ent) ?? 0) + 1)
    }
    if (t.role === 'user') {
      const mLike = txt.match(/我(?:很|超|最)?喜歡([^，。！!？?]{2,14})/)
      if (mLike?.[1]) {
        const note = `喜歡${mLike[1].trim()}`
        if (!isDuplicateMemory(note, updatedMemories)) {
          updatedMemories = integrateMemoryIntoGraph({
            newMemory: {
              id: uid('mem'),
              subject: 'owner',
              text: note,
              createdAt: t.createdAt,
              source: 'auto',
              tier: 'archival',
              kind: 'profile',
              category: inferMemoryCategory(note),
              entities: extractEntitiesLocal(note, 4),
            },
            existing: updatedMemories,
            nowMs,
          })
          extractedMemoriesCount++
        }
      }
    }
  }

  for (const t of preserved) {
    if (t.role === 'assistant' && t.liked) {
      const q = turnText(t).slice(0, 36)
      if (q) starredQuotes.push(q)
    }
  }

  const topics = Array.from(topicFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k]) => k)

  const fromTs = toArchive[0].createdAt
  const toTs = toArchive[toArchive.length - 1].createdAt
  const firstUserTurn = older.find((t) => t.role === 'user' && turnText(t).length > 0)
  const firstUserQuote = firstUserTurn ? turnText(firstUserTurn).slice(0, 48) : undefined
  const firstTurnAt = firstUserTurn?.createdAt

  const userSample = toArchive
    .filter((t) => t.role === 'user')
    .map(turnText)
    .filter((s) => s.length >= 4)
    .slice(-2)
    .map((s) => s.slice(0, 20))

  const topicLine = topics.length > 0 ? `聊到了 ${topics.slice(0, 4).join('、')}` : '聊了不少生活日常'
  const sampleLine = userSample.length > 0 ? `（例如「${userSample.join('」、「')}」）` : ''
  const summary = `${formatShortRange(fromTs, toTs)} 共 ${toArchive.length} 則對話，${topicLine}${sampleLine}`

  const digest: ChatArchiveDigest = {
    id: uid('arch'),
    createdAt: nowMs,
    fromTs,
    toTs,
    turnCount: toArchive.length,
    topics,
    summary: summary.slice(0, 120),
    starredQuotes: starredQuotes.slice(0, 3),
    ...(firstUserQuote ? { firstUserQuote, firstTurnAt } : {}),
    summarySource: 'local',
  }

  return {
    archivedCount: toArchive.length,
    archivedTurns: toArchive,
    remainingTurns,
    digest,
    updatedMemories,
    extractedMemoriesCount,
  }
}

export function findRelevantArchives(
  archives: ChatArchiveDigest[] | undefined,
  queryText: string,
  activeEntities: string[] = [],
  limit = 2
): ChatArchiveDigest[] {
  if (!archives || archives.length === 0 || limit <= 0) return []
  const queryEnts = queryText.trim() ? extractEntitiesLocal(queryText, 5) : []
  const wanted = Array.from(
    new Set(
      [...activeEntities, ...queryEnts]
        .map((s) => s.trim().toLowerCase())
        .filter((s) => isMeaningfulArchiveToken(s))
    )
  )

  if (wanted.length > 0) {
    const scored = archives
      .map((a) => {
        let score = 0
        const topicsLower = a.topics
          .map((t) => t.toLowerCase())
          .filter((t) => isMeaningfulArchiveToken(t))
        const summaryLower = a.summary.toLowerCase()
        const quotesLower = a.starredQuotes.map((q) => q.toLowerCase())
        const firstQuoteLower = (a.firstUserQuote ?? '').toLowerCase()
        for (const w of wanted) {
          if (topicsLower.some((t) => t === w || t.includes(w) || (w.length >= 2 && w.includes(t)))) {
            score += 2
          } else if (
            summaryLower.includes(w) ||
            quotesLower.some((q) => q.includes(w)) ||
            (firstQuoteLower && firstQuoteLower.includes(w))
          ) {
            score += 1
          }
        }
        return { a, score }
      })
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score || y.a.toTs - x.a.toTs)
      .slice(0, limit)
      .map((x) => x.a)
    if (scored.length > 0) return scored
  }

  if (EARLIEST_ARCHIVE_QUERY_RE.test(queryText)) {
    return [...archives].sort((a, b) => a.fromTs - b.fromTs).slice(0, limit)
  }
  if (PAST_ARCHIVE_QUERY_RE.test(queryText)) {
    return [...archives].sort((a, b) => b.toTs - a.toTs).slice(0, limit)
  }
  return []
}

function sampleTurnsForSummary(turns: ChatTurn[], petName: string): string {
  const usable = turns.filter((t) => !t.isError && !t.isPending && turnText(t).length > 0)
  if (usable.length === 0) return ''
  let selected: ChatTurn[]
  if (usable.length <= 14) {
    selected = usable
  } else {
    const pickedIdx = new Set<number>([0, 1, usable.length - 2, usable.length - 1])
    const step = (usable.length - 4) / 10
    for (let k = 0; k < 10; k++) {
      pickedIdx.add(Math.min(usable.length - 3, Math.max(2, Math.round(2 + k * step))))
    }
    selected = Array.from(pickedIdx)
      .sort((a, b) => a - b)
      .map((i) => usable[i])
  }
  return selected
    .map((t) => `${t.role === 'user' ? '對方' : petName}：${turnText(t).slice(0, 44)}`)
    .join('\n')
}

/**
 * Generates a warm 1-sentence summary for an archived chat span in the background, falling
 * back cleanly to the local digest when offline or when no API key is configured.
 */
export async function enrichArchiveDigestWithLlm(params: {
  digest: ChatArchiveDigest
  archivedTurns: ChatTurn[]
  settings: PetSettings
  petName: string
}): Promise<ChatArchiveDigest> {
  const { digest, archivedTurns, settings, petName } = params
  if (!hasConfiguredKey(settings) || archivedTurns.length === 0) return digest
  const snippet = sampleTurnsForSummary(archivedTurns, petName)
  if (!snippet) return digest

  try {
    const raw = await callLightweightText({
      settings,
      systemPrompt: '你是貼心的回憶小幫手，只用一句溫暖自然的台灣繁體中文整理這段過往聊天重點，保留具體事件與話題，不超過 80 字。',
      userPrompt: `時間範圍：${formatShortRange(digest.fromTs, digest.toTs)}（共 ${digest.turnCount} 則）\n關鍵詞：${digest.topics.join('、') || '日常'}\n\n對話摘錄：\n${snippet}`,
      temperature: 0.35,
      maxOutputTokens: 120,
      isBackground: true,
      timeoutMs: 12_000,
    })
    const clean = raw
      .replace(/^[「『"']+|[」』"']+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 96)
    if (clean.length < 12) return digest
    return {
      ...digest,
      summary: clean,
      summarySource: 'llm',
    }
  } catch {
    return digest
  }
}
