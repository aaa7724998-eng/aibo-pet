import type { MemoryNote, PetSettings } from '../types/pet'
import { canEmbedWithGemini, cosineSimilarity, embedTextForMemory } from './vectorMemory'

export interface HippocampusSelection {
  core: MemoryNote[]
  recalled: MemoryNote[]
}

const FILLER_BIGRAMS = new Set([
  '什麼',
  '怎麼',
  '這個',
  '那個',
  '一下',
  '可以',
  '現在',
  '真的',
  '沒有',
  '不是',
  '就是',
  '覺得',
  '今天',
  '剛剛',
  '已經',
  '東西',
  '我們',
  '你們',
  '自己',
  '時候',
  '這樣',
  '好像',
  '應該',
  '其實',
  '然後',
  '因為',
  '所以',
  '但是',
  '還是',
  '如果',
  '一個',
  '一點',
  '知道',
])

function extractTokens(text: string): Set<string> {
  const clean = text.toLowerCase().trim()
  const tokens = new Set<string>()
  if (!clean) return tokens

  for (const m of clean.matchAll(/[a-z0-9]{2,}/g)) {
    tokens.add(m[0])
  }
  for (const seg of clean.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = seg[0]
    if (run.length === 1) {
      tokens.add(run)
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        const bg = run.slice(i, i + 2)
        if (!FILLER_BIGRAMS.has(bg)) tokens.add(bg)
      }
    }
  }
  return tokens
}

export function computeLexicalScore(query: string, memoryText: string): number {
  const q = extractTokens(query)
  const m = extractTokens(memoryText)
  if (q.size === 0 || m.size === 0) return 0
  let overlap = 0
  for (const tok of q) {
    if (m.has(tok)) overlap++
  }
  if (overlap === 0) return 0
  const minSize = Math.min(q.size, m.size)
  return Math.min(1, (overlap / Math.max(1, minSize)) * 0.72 + ((2 * overlap) / (q.size + m.size)) * 0.28)
}

/**
 * Naturalness-safe Hippocampus recall:
 * - Strictly caps core memories at <= 6 and semantically recalled archival memories at <= 3
 *   so the main chat prompt NEVER bloats regardless of how many memories accumulate over months.
 */
export async function selectMemoriesForTurn(params: {
  memories: MemoryNote[]
  queryText: string
  settings: PetSettings
  coreLimit?: number
  recalledLimit?: number
  skipRemoteEmbedding?: boolean
}): Promise<HippocampusSelection> {
  const {
    memories,
    queryText,
    settings,
    coreLimit = 6,
    recalledLimit = 3,
    skipRemoteEmbedding = false,
  } = params

  if (!memories || memories.length === 0) {
    return { core: [], recalled: [] }
  }

  // Manual memories and most recent core memories take priority (capped at coreLimit)
  const explicitCore = memories.filter((m) => m.tier === 'core' || m.source === 'manual')
  const core: MemoryNote[] = []
  const seen = new Set<string>()

  for (const m of [...explicitCore, ...memories]) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    core.push(m)
    if (core.length >= coreLimit) break
  }

  const archival = memories.filter((m) => !seen.has(m.id))
  if (archival.length === 0 || queryText.trim().length < 2) {
    return { core, recalled: [] }
  }

  const hasEmbeddings = archival.some((m) => Array.isArray(m.embedding) && m.embedding.length > 0)
  let queryVec: number[] | null = null
  if (!skipRemoteEmbedding && hasEmbeddings && canEmbedWithGemini(settings)) {
    const res = await embedTextForMemory(queryText, settings, 'query', 1600)
    if (res) queryVec = res.vector
  }

  const scored = archival
    .map((m) => {
      const lexical = computeLexicalScore(queryText, m.text)
      let semantic = 0
      if (queryVec && m.embedding && m.embedding.length === queryVec.length) {
        const rawCos = cosineSimilarity(queryVec, m.embedding)
        // Calibrated for gemini-embedding-001 (unrelated pairs hover ~0.50-0.58)
        semantic = Math.max(0, Math.min(1, (rawCos - 0.62) / 0.24))
      }
      const score = Math.max(lexical, semantic)
      return { m, score, lexical, semantic }
    })
    .filter((item) => item.lexical >= 0.34 || item.semantic >= 0.28)
    .sort((a, b) => b.score - a.score || b.m.createdAt - a.m.createdAt)
    .slice(0, recalledLimit)
    .map((item) => item.m)

  return { core, recalled: scored }
}
