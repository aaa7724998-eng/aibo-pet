import { hasConfiguredKey } from '../config/models'
import type { MemoryNote, PetAppState } from '../types/pet'
import { callLightweightText } from './aiClient'
import {
  countMemoryGraphLinks,
  extractEntitiesLocal,
  getMemoryEntities,
  upsertMemoryEdge,
} from './associativeMemory'
import { recordDebugEvent } from './debugTrace'
import { isStaleEpisode } from './hippocampus'
import { getMemorySubject } from './memoryPerspective'
import { buildVectorCalibration, computeSemanticSimilarity } from './vectorMemory'

export const CONSOLIDATION_COOLDOWN_MS = 18 * 3_600_000
const EXPIRED_OPEN_LOOP_MS = 72 * 3_600_000
const AGED_EPISODE_MS = 21 * 86_400_000

export function isAgedStaleEpisode(memory: MemoryNote, nowMs = Date.now()): boolean {
  return (
    memory.source !== 'manual' &&
    memory.tier !== 'core' &&
    isStaleEpisode(memory, nowMs) &&
    nowMs - memory.createdAt > AGED_EPISODE_MS
  )
}

export interface SleepConsolidationResult {
  memories: MemoryNote[]
  newLinksAdded: number
  supersededCount: number
  resolvedExpiredLoops: number
  refinedCount: number
  refinedIds: string[]
  droppedCount: number
  droppedIds: string[]
  usedLlm: boolean
  consolidatedAt: number
}

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    return null
  }
}

export function shouldRunSleepConsolidation(state: PetAppState, nowMs = Date.now()): boolean {
  if (state.memories.length < 2) return false
  const last = state.sleep.lastConsolidatedAt ?? 0
  return nowMs - last >= CONSOLIDATION_COOLDOWN_MS
}

/**
 * Pure local graph consolidation pass (0 API calls):
 * 1. Backfills missing entities for legacy memories.
 * 2. Prunes dangling and cross-subject links (strictly isolates owner vs pet blocks).
 * 3. Rebuilds entity + vector associative edges within each subject block.
 * 4. Quietly closes open loops that are > 72h overdue.
 */
export function runLocalGraphConsolidation(
  memories: MemoryNote[],
  nowMs = Date.now()
): {
  memories: MemoryNote[]
  newLinksAdded: number
  resolvedExpiredLoops: number
} {
  const beforeLinkCount = countMemoryGraphLinks(memories)
  const byId = new Map(memories.map((m) => [m.id, m]))
  let resolvedExpiredLoops = 0

  const cloned: MemoryNote[] = memories.map((m) => {
    const entities = m.entities && m.entities.length > 0 ? m.entities : extractEntitiesLocal(m.text, 5)
    const subj = getMemorySubject(m)
    const cleanLinks = (m.links ?? []).filter((l) => {
      if (l.relation !== 'causal' && l.relation !== 'supersedes') return false
      const target = byId.get(l.targetId)
      if (!target || target.id === m.id || getMemorySubject(target) !== subj) return false
      if (l.relation === 'supersedes' && target.createdAt > m.createdAt) return false
      return true
    })
    const supersededTarget = m.supersededById ? byId.get(m.supersededById) : undefined
    const cleanSupersededById =
      supersededTarget &&
      supersededTarget.id !== m.id &&
      getMemorySubject(supersededTarget) === subj &&
      supersededTarget.createdAt >= m.createdAt
        ? m.supersededById
        : undefined
    let openLoopResolvedAt = m.openLoopResolvedAt
    if (
      !openLoopResolvedAt &&
      typeof m.openLoopDueAt === 'number' &&
      nowMs - m.openLoopDueAt > EXPIRED_OPEN_LOOP_MS
    ) {
      openLoopResolvedAt = nowMs
      resolvedExpiredLoops++
    }
    return {
      ...m,
      entities,
      links: cleanLinks,
      supersededById: cleanSupersededById,
      openLoopResolvedAt,
    }
  })

  const vecCal = buildVectorCalibration(cloned.map((m) => m.embedding))
  for (let i = 0; i < cloned.length; i++) {
    const a = cloned[i]
    if (a.supersededById || isAgedStaleEpisode(a, nowMs)) continue
    const entsA = getMemoryEntities(a)
    for (let j = i + 1; j < cloned.length; j++) {
      const b = cloned[j]
      if (b.supersededById || isAgedStaleEpisode(b, nowMs)) continue
      if (getMemorySubject(a) !== getMemorySubject(b)) continue
      const entsB = getMemoryEntities(b)
      const shared = entsA.filter((ea) =>
        entsB.some(
          (eb) =>
            ea.toLowerCase() === eb.toLowerCase() ||
            (ea.length >= 2 && eb.toLowerCase().includes(ea.toLowerCase())) ||
            (eb.length >= 2 && ea.toLowerCase().includes(eb.toLowerCase()))
        )
      )
      const semSim = computeSemanticSimilarity(a.embedding, b.embedding, vecCal)
      const entityScore = shared.length >= 2 ? 0.82 : shared.length === 1 ? 0.62 : 0
      const weight = Math.max(entityScore, semSim >= 0.45 ? Number(semSim.toFixed(2)) : 0)
      if (weight >= 0.54) {
        const note = shared[0] ? `都跟「${shared[0]}」有關` : undefined
        a.links = upsertMemoryEdge(a.links, {
          targetId: b.id,
          relation: 'related',
          weight,
          note,
          updatedAt: nowMs,
        })
        b.links = upsertMemoryEdge(b.links, {
          targetId: a.id,
          relation: 'related',
          weight,
          note,
          updatedAt: nowMs,
        })
      }
    }
  }

  const afterLinkCount = countMemoryGraphLinks(cloned)
  return {
    memories: cloned,
    newLinksAdded: Math.max(0, afterLinkCount - beforeLinkCount),
    resolvedExpiredLoops,
  }
}

const MD_DATE_GLOBAL_RE = /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/g
const PERSPECTIVE_FLIP_WORDS = ['對方', '主人', 'Aibo']

function isValidMemoryRefinement(origText: string, nextText: string): boolean {
  if (nextText.length < 4 || nextText.length > 34 || nextText === origText) return false
  const origDates = origText.match(MD_DATE_GLOBAL_RE) ?? []
  for (const d of origDates) {
    if (!nextText.includes(d)) return false
  }
  for (const w of PERSPECTIVE_FLIP_WORDS) {
    if (nextText.includes(w) && !origText.includes(w)) return false
  }
  return true
}

function sanitizeLlmEntities(raw: unknown, fallbackText: string): string[] {
  const clean: string[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string') continue
      const token = item.trim()
      if (token.length < 2 || token.length > 10) continue
      const lower = token.toLowerCase()
      if (seen.has(lower)) continue
      seen.add(lower)
      clean.push(token)
      if (clean.length >= 5) break
    }
  }
  return clean.length > 0 ? clean : extractEntitiesLocal(fallbackText, 5)
}

/**
 * Full Sleep & Daily Consolidation (mirrors biological hippocampal consolidation):
 * Runs local entity/vector graph cleanup first, then (if API key configured and >= 4 active memories)
 * makes at most 1 lightweight call per day to discover causal/superseded edges, prune pure noise
 * fragments (`dropIds`), and distill verbose auto-captured quotes into clean statements + entities.
 */
export async function runSleepConsolidation(params: {
  state: PetAppState
  nowMs?: number
  force?: boolean
  skipRemoteLlm?: boolean
  trigger?: 'auto_daily' | 'sleep' | 'manual'
}): Promise<SleepConsolidationResult> {
  const {
    state,
    nowMs = Date.now(),
    force = false,
    skipRemoteLlm = false,
    trigger = 'sleep',
  } = params
  if (!force && !shouldRunSleepConsolidation(state, nowMs)) {
    return {
      memories: state.memories,
      newLinksAdded: 0,
      supersededCount: 0,
      resolvedExpiredLoops: 0,
      refinedCount: 0,
      refinedIds: [],
      droppedCount: 0,
      droppedIds: [],
      usedLlm: false,
      consolidatedAt: state.sleep.lastConsolidatedAt ?? nowMs,
    }
  }

  const localPass = runLocalGraphConsolidation(state.memories, nowMs)
  let working = localPass.memories
  let supersededCount = 0
  let llmLinksAdded = 0
  let refinedCount = 0
  const refinedIds: string[] = []
  const droppedIds: string[] = []
  let usedLlm = false
  let llmError: string | undefined

  const active = working.filter((m) => !m.supersededById).slice(0, 24)
  if (!skipRemoteLlm && active.length >= 4 && hasConfiguredKey(state.settings)) {
    const indexed = active
      .map((m, idx) => {
        const d = new Date(m.createdAt)
        const md = `${d.getMonth() + 1}/${d.getDate()}`
        const tag = m.source === 'manual' || m.tier === 'core' ? 'pinned' : (m.reinforcements ?? 1) >= 2 ? `auto×${m.reinforcements}` : 'auto'
        return `[${idx}] (${md} / ${getMemorySubject(m) === 'pet' ? 'Aibo自己' : '主人'} / ${m.category ?? 'event'} / ${tag}) ${m.text}`
      })
      .join('\n')
    const recentWishes = state.wishlist
      .filter((w) => !w.done)
      .slice(0, 5)
      .map((w) => w.text)
      .join('、')

    const prompt = `你是 Aibo 的背景海馬迴整理員。請檢視記憶清單，找出「跨事件因果／情緒關聯」、「新記憶已取代舊記憶」、可精煉的「冗長口語 auto 記憶」，以及極少數誤記的「純測試/打錯字/無意義雜訊句」。
只輸出合法 JSON：
{
  "causalLinks": [{ "from": 0, "to": 3, "note": "8字內關聯原因，例如：熬夜常隔天頭痛" }],
  "supersedes": [{ "newer": 0, "older": 5 }],
  "refinements": [{ "idx": 2, "text": "精煉後的自然第一人稱短句（8-26字）", "entities": ["關鍵詞1", "關鍵詞2"] }],
  "dropIds": [4]
}
規則：
- 嚴格只填有明確根據的編號，沒有就填空陣列 []。
- 「主人」與「Aibo自己」屬於不同主體，絕對不可互相關聯或互相取代。
- causalLinks 最多 3 組；supersedes 最多 2 組（不可取代 pinned 記憶，newer 的日期必須晚於或等於 older，且兩者必須明確矛盾或過時）；refinements 最多 4 筆（entities 填 2-4 個精準語意關鍵詞）。
- refinements 只能修改標記為 auto 的雜亂口語原句（去掉無關語氣詞與前後廢話），必須保留原本人稱（「我」）與任何明確日期（如 12/16），不可把事件改成「對方/主人/Aibo」。
- dropIds 最多 4 個編號，只限未強化過的 auto 雜訊/測試句（例如測試功能、誤觸問句、打錯字無實質內容）；絕不可刪任何 pinned、auto×N 或真實喜好/習慣/身分/事件。

【記憶清單（由新到舊）】
${indexed}
${recentWishes ? `\n【參考：未完成願望】${recentWishes}` : ''}`

    try {
      const raw = await callLightweightText({
        settings: state.settings,
        systemPrompt: '你是精準的海馬迴圖譜與記憶精煉整理器，只輸出合法 JSON。',
        userPrompt: prompt,
        temperature: 0.1,
        maxOutputTokens: 420,
        responseMimeType: 'application/json',
        isBackground: true,
      })
      const parsed = parseJsonLoose(raw)
      if (parsed) {
        usedLlm = true
        const byId = new Map(working.map((m) => [m.id, m]))
        const droppedSet = new Set<string>()

        const dropArr = Array.isArray(parsed.dropIds) ? parsed.dropIds : []
        for (const rawIdx of dropArr.slice(0, 4)) {
          const idx = typeof rawIdx === 'number' ? rawIdx : -1
          if (!active[idx]) continue
          const target = byId.get(active[idx].id)
          if (!target || target.supersededById) continue
          if (target.source !== 'auto' || target.tier === 'core') continue
          if ((target.reinforcements ?? 1) > 1) continue
          if (droppedSet.has(target.id)) continue
          droppedSet.add(target.id)
          droppedIds.push(target.id)
        }

        const causalArr = Array.isArray(parsed.causalLinks) ? parsed.causalLinks : []
        for (const item of causalArr.slice(0, 3)) {
          if (!item || typeof item !== 'object') continue
          const rec = item as Record<string, unknown>
          const fromIdx = typeof rec.from === 'number' ? rec.from : -1
          const toIdx = typeof rec.to === 'number' ? rec.to : -1
          if (fromIdx === toIdx || !active[fromIdx] || !active[toIdx]) continue
          const mA = byId.get(active[fromIdx].id)
          const mB = byId.get(active[toIdx].id)
          if (!mA || !mB || droppedSet.has(mA.id) || droppedSet.has(mB.id)) continue
          if (getMemorySubject(mA) !== getMemorySubject(mB)) continue
          const note = typeof rec.note === 'string' ? rec.note.trim().slice(0, 16) : undefined
          mA.links = upsertMemoryEdge(mA.links, { targetId: mB.id, relation: 'causal', weight: 0.88, note, updatedAt: nowMs })
          mB.links = upsertMemoryEdge(mB.links, { targetId: mA.id, relation: 'causal', weight: 0.85, note, updatedAt: nowMs })
          llmLinksAdded++
        }

        const supArr = Array.isArray(parsed.supersedes) ? parsed.supersedes : []
        for (const item of supArr.slice(0, 2)) {
          if (!item || typeof item !== 'object') continue
          const rec = item as Record<string, unknown>
          const newerIdx = typeof rec.newer === 'number' ? rec.newer : -1
          const olderIdx = typeof rec.older === 'number' ? rec.older : -1
          if (newerIdx === olderIdx || !active[newerIdx] || !active[olderIdx]) continue
          const newer = byId.get(active[newerIdx].id)
          const older = byId.get(active[olderIdx].id)
          if (!newer || !older || droppedSet.has(newer.id) || droppedSet.has(older.id)) continue
          if (older.supersededById || newer.supersededById) continue
          if (newer.createdAt < older.createdAt) continue
          if (older.source === 'manual' || older.tier === 'core') continue
          if (getMemorySubject(newer) !== getMemorySubject(older)) continue
          older.supersededById = newer.id
          newer.links = upsertMemoryEdge(newer.links, { targetId: older.id, relation: 'supersedes', weight: 0.9, note: '狀態更新', updatedAt: nowMs })
          supersededCount++
        }

        const refArr = Array.isArray(parsed.refinements) ? parsed.refinements : []
        for (const item of refArr.slice(0, 4)) {
          if (!item || typeof item !== 'object') continue
          const rec = item as Record<string, unknown>
          const idx = typeof rec.idx === 'number' ? rec.idx : -1
          if (!active[idx] || typeof rec.text !== 'string') continue
          const target = byId.get(active[idx].id)
          if (!target || droppedSet.has(target.id)) continue
          if (target.supersededById || target.source !== 'auto' || target.tier === 'core') continue
          const nextText = rec.text.trim()
          if (!isValidMemoryRefinement(target.text, nextText)) continue
          target.text = nextText
          target.entities = sanitizeLlmEntities(rec.entities, nextText)
          target.embedding = undefined
          target.embeddingModel = undefined
          refinedCount++
          refinedIds.push(target.id)
        }

        if (droppedSet.size > 0) {
          working = working
            .filter((m) => !droppedSet.has(m.id))
            .map((m) => {
              const hasDeadSup = Boolean(m.supersededById && droppedSet.has(m.supersededById))
              const hasDeadLink = m.links?.some((l) => droppedSet.has(l.targetId))
              if (!hasDeadSup && !hasDeadLink) return m
              return {
                ...m,
                ...(hasDeadSup ? { supersededById: undefined } : {}),
                ...(hasDeadLink ? { links: m.links!.filter((l) => !droppedSet.has(l.targetId)) } : {}),
              }
            })
        }
      }
    } catch (err) {
      llmError = err instanceof Error ? err.message : String(err)
    }
  }

  const droppedCount = droppedIds.length
  const newLinksAdded = localPass.newLinksAdded + llmLinksAdded
  recordDebugEvent({
    kind: 'memory_consolidation',
    at: nowMs,
    trigger,
    usedLlm,
    refinedCount,
    droppedCount,
    newLinksAdded,
    supersededCount,
    resolvedExpiredLoops: localPass.resolvedExpiredLoops,
    ...(llmError ? { error: llmError } : {}),
  })

  return {
    memories: working,
    newLinksAdded,
    supersededCount,
    resolvedExpiredLoops: localPass.resolvedExpiredLoops,
    refinedCount,
    refinedIds,
    droppedCount,
    droppedIds,
    usedLlm,
    consolidatedAt: nowMs,
  }
}
