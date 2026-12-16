import { hasConfiguredKey } from '../config/models'
import type { MemoryLink, MemoryNote, PetAppState } from '../types/pet'
import { callLightweightText } from './aiClient'
import {
  countMemoryGraphLinks,
  extractEntitiesLocal,
  getMemoryEntities,
} from './associativeMemory'
import { recordDebugEvent } from './debugTrace'
import { getMemorySubject } from './memoryPerspective'
import { buildVectorCalibration, computeSemanticSimilarity } from './vectorMemory'

export const CONSOLIDATION_COOLDOWN_MS = 18 * 3_600_000
const EXPIRED_OPEN_LOOP_MS = 72 * 3_600_000

export interface SleepConsolidationResult {
  memories: MemoryNote[]
  newLinksAdded: number
  supersededCount: number
  resolvedExpiredLoops: number
  refinedCount: number
  refinedIds: string[]
  usedLlm: boolean
  consolidatedAt: number
}

function upsertEdge(links: MemoryLink[] | undefined, next: MemoryLink): MemoryLink[] {
  const list = [...(links ?? [])]
  const idx = list.findIndex((l) => l.targetId === next.targetId)
  if (idx >= 0) {
    const prev = list[idx]
    list[idx] = {
      targetId: next.targetId,
      relation:
        next.relation === 'causal' || next.relation === 'supersedes'
          ? next.relation
          : prev.relation,
      weight: Math.max(prev.weight, next.weight),
      note: next.note || prev.note,
      updatedAt: next.updatedAt ?? Date.now(),
    }
  } else {
    list.push(next)
  }
  return list
    .sort((a, b) => b.weight - a.weight || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 6)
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
    if (a.supersededById) continue
    const entsA = getMemoryEntities(a)
    for (let j = i + 1; j < cloned.length; j++) {
      const b = cloned[j]
      if (b.supersededById) continue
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
        a.links = upsertEdge(a.links, {
          targetId: b.id,
          relation: 'related',
          weight,
          note,
          updatedAt: nowMs,
        })
        b.links = upsertEdge(b.links, {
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

/**
 * Full Sleep & Daily Consolidation (mirrors biological hippocampal consolidation):
 * Runs local entity/vector graph cleanup first, then (if API key configured and >= 4 active memories)
 * makes at most 1 lightweight call per day to discover causal/superseded edges and distill verbose
 * auto-captured quotes into clean first-person statements.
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
      usedLlm: false,
      consolidatedAt: state.sleep.lastConsolidatedAt ?? nowMs,
    }
  }

  const localPass = runLocalGraphConsolidation(state.memories, nowMs)
  const working = localPass.memories
  let supersededCount = 0
  let llmLinksAdded = 0
  let refinedCount = 0
  const refinedIds: string[] = []
  let usedLlm = false
  let llmError: string | undefined

  const active = working.filter((m) => !m.supersededById).slice(0, 24)
  if (!skipRemoteLlm && active.length >= 4 && hasConfiguredKey(state.settings)) {
    const indexed = active
      .map((m, idx) => {
        const d = new Date(m.createdAt)
        const md = `${d.getMonth() + 1}/${d.getDate()}`
        return `[${idx}] (${md} / ${getMemorySubject(m) === 'pet' ? 'Aibo自己' : '主人'} / ${m.category ?? 'event'} / ${m.source === 'manual' || m.tier === 'core' ? 'pinned' : 'auto'}) ${m.text}`
      })
      .join('\n')
    const recentWishes = state.wishlist
      .filter((w) => !w.done)
      .slice(0, 5)
      .map((w) => w.text)
      .join('、')

    const prompt = `你是 Aibo 的背景海馬迴整理員。請檢視記憶清單，找出「跨事件因果／情緒關聯」、「新記憶已取代舊記憶」，以及可選擇精煉的「冗長口語 auto 記憶」。
只輸出合法 JSON：
{
  "causalLinks": [{ "from": 0, "to": 3, "note": "8字內關聯原因，例如：熬夜常隔天頭痛" }],
  "supersedes": [{ "newer": 0, "older": 5 }],
  "refinements": [{ "idx": 2, "text": "精煉後的自然第一人稱短句（8-26字）" }]
}
規則：
- 嚴格只填有明確根據的編號，沒有就填空陣列 []。
- 「主人」與「Aibo自己」屬於不同主體，絕對不可互相關聯或互相取代。
- causalLinks 最多 3 組；supersedes 最多 2 組（不可取代 pinned 記憶，newer 的日期必須晚於或等於 older，且兩者必須明確矛盾或過時；互補細節不可互相取代）；refinements 最多 4 筆。
- refinements 只能修改標記為 auto 的雜亂口語原句（去掉無關語氣詞與前後廢話），必須保留原本人稱（「我」）與任何明確日期（如 12/16），不可把事件改成「對方/主人/Aibo」，已經很清楚的就不要改。

【記憶清單（由新到舊）】
${indexed}
${recentWishes ? `\n【參考：未完成願望】${recentWishes}` : ''}`

    try {
      const raw = await callLightweightText({
        settings: state.settings,
        systemPrompt: '你是精準的海馬迴圖譜與記憶精煉整理器，只輸出合法 JSON。',
        userPrompt: prompt,
        temperature: 0.1,
        maxOutputTokens: 340,
        responseMimeType: 'application/json',
        isBackground: true,
      })
      const parsed = parseJsonLoose(raw)
      if (parsed) {
        usedLlm = true
        const byId = new Map(working.map((m) => [m.id, m]))
        const causalArr = Array.isArray(parsed.causalLinks) ? parsed.causalLinks : []
        for (const item of causalArr.slice(0, 3)) {
          if (!item || typeof item !== 'object') continue
          const rec = item as Record<string, unknown>
          const fromIdx = typeof rec.from === 'number' ? rec.from : -1
          const toIdx = typeof rec.to === 'number' ? rec.to : -1
          if (fromIdx === toIdx || !active[fromIdx] || !active[toIdx]) continue
          const note = typeof rec.note === 'string' ? rec.note.trim().slice(0, 16) : undefined
          const mA = byId.get(active[fromIdx].id)
          const mB = byId.get(active[toIdx].id)
          if (!mA || !mB || getMemorySubject(mA) !== getMemorySubject(mB)) continue
          mA.links = upsertEdge(mA.links, { targetId: mB.id, relation: 'causal', weight: 0.88, note, updatedAt: nowMs })
          mB.links = upsertEdge(mB.links, { targetId: mA.id, relation: 'causal', weight: 0.85, note, updatedAt: nowMs })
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
          if (!newer || !older || older.supersededById || newer.supersededById) continue
          if (newer.createdAt < older.createdAt) continue
          if (older.source === 'manual' || older.tier === 'core') continue
          if (getMemorySubject(newer) !== getMemorySubject(older)) continue
          older.supersededById = newer.id
          newer.links = upsertEdge(newer.links, { targetId: older.id, relation: 'supersedes', weight: 0.9, note: '狀態更新', updatedAt: nowMs })
          supersededCount++
        }

        const refArr = Array.isArray(parsed.refinements) ? parsed.refinements : []
        for (const item of refArr.slice(0, 4)) {
          if (!item || typeof item !== 'object') continue
          const rec = item as Record<string, unknown>
          const idx = typeof rec.idx === 'number' ? rec.idx : -1
          if (!active[idx] || typeof rec.text !== 'string') continue
          const target = byId.get(active[idx].id)
          if (!target || target.supersededById || target.source !== 'auto' || target.tier === 'core') continue
          const nextText = rec.text.trim()
          if (!isValidMemoryRefinement(target.text, nextText)) continue
          target.text = nextText
          target.entities = extractEntitiesLocal(nextText, 5)
          target.embedding = undefined
          target.embeddingModel = undefined
          refinedCount++
          refinedIds.push(target.id)
        }
      }
    } catch (err) {
      llmError = err instanceof Error ? err.message : String(err)
    }
  }

  const newLinksAdded = localPass.newLinksAdded + llmLinksAdded
  recordDebugEvent({
    kind: 'memory_consolidation',
    at: nowMs,
    trigger,
    usedLlm,
    refinedCount,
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
    usedLlm,
    consolidatedAt: nowMs,
  }
}
