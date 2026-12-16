import type { MemoryLink, MemoryNote, MemoryRelationKind } from '../types/pet'
import { getMemorySubject } from './memoryPerspective'
import { buildVectorCalibration, computeSemanticSimilarity } from './vectorMemory'

export const STOP_WORDS = new Set([
  '喜歡',
  '最愛',
  '很愛',
  '討厭',
  '不喜歡',
  '平常',
  '習慣',
  '常常',
  '經常',
  '最近',
  '今天',
  '昨天',
  '明天',
  '後天',
  '這週',
  '上週',
  '下週',
  '每天',
  '偶爾',
  '比較',
  '有點',
  '非常',
  '特別',
  '想要',
  '希望',
  '準備',
  '打算',
  '覺得',
  '感覺',
  '因為',
  '所以',
  '但是',
  '可是',
  '然後',
  '如果',
  '自己',
  '對方',
  '時候',
  '東西',
  '事情',
  '地方',
  '一起',
  '一直',
  '不會',
  '不能',
  '不要',
  '一個',
  '一點',
  '一些',
  '正在',
  '已經',
  '剛剛',
  '好像',
  '應該',
  '可能',
  '其實',
  '我最',
  '你最',
  '這時候',
  '點久耶',
  '那你',
  '你說話',
  '一早',
  '這一次',
  '我明天',
  '我只',
  '你一起',
  '那一口',
  '晚上',
  '早上',
  '下午',
  '過一半',
  '越苦越好',
  '吃不了',
  '喝不了',
  '當然',
  '知道',
  '這樣',
  '那樣',
  '哪裡',
  '什麼',
  '怎麼',
  '測試一下',
  '以後',
  '點久',
  '麵只',
  '知道我可',
  '明天要開',
  '哪裡都',
  '當然要帶',
])

const MAX_LINKS_PER_MEMORY = 6

/**
 * Lightweight deterministic entity/concept extractor (0 API calls) so both manual and auto
 * memories immediately participate in multi-hop linking even offline.
 */
export function extractEntitiesLocal(text: string, maxCount = 5): string[] {
  const clean = text.trim()
  if (!clean) return []
  const found: string[] = []
  const seen = new Set<string>()

  const push = (raw: string) => {
    const t = raw.trim()
    if (t.length < 2 || t.length > 14) return
    if (STOP_WORDS.has(t)) return
    const key = t.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    found.push(t)
  }

  for (const m of clean.matchAll(/[「『"']([^「『」』"']{2,12})[」』"']/g)) {
    if (m[1]) push(m[1])
  }

  for (const m of clean.matchAll(/[A-Za-z][A-Za-z0-9._-]{1,14}/g)) {
    push(m[0])
  }

  const stripped = clean
    .replace(/[「『」』"'，。、！？!?,.\s：:；;（）()]/g, '|')
    .replace(
      /(?:不喜歡|喜歡|討厭|習慣|準備|打算|想要|希望|最近|常常|每天|正在|已經|覺得|因為|所以|而且|還有|會去|要去|想去|愛喝|愛吃|不吃|不甜|不苦|不要|不想|不會|不能|沒辦法|吃不了|喝不了|越苦越好|一定|才能|然後|不然|怕|在|的|了|嗎|呢|吧|喔|啊|啦|是|有|會|想|去|吃|喝|看|做|寫|跟|和|與|把|被|給|到|對|很|超|太|真|都|也|又|還)/g,
      '|'
    )

  for (const seg of stripped.split('|')) {
    const s = seg
      .trim()
      .replace(/^[我你妳他她它這那]+/, '')
      .replace(/[我你妳他她它呢吧啦喔啊呀嗎]+$/, '')
    if (s.length >= 2 && s.length <= 8 && /^[\u4e00-\u9fff]+$/.test(s)) {
      push(s)
    } else if (s.length > 8 && /^[\u4e00-\u9fff]+$/.test(s)) {
      push(s.slice(0, 4))
      push(s.slice(-4))
    }
    if (found.length >= maxCount) break
  }

  return found.slice(0, maxCount)
}

export function getMemoryEntities(memory: MemoryNote): string[] {
  if (Array.isArray(memory.entities) && memory.entities.length > 0) {
    return memory.entities.slice(0, 5)
  }
  return extractEntitiesLocal(memory.text, 5)
}

export function shareEntityOverlap(a: string[], b: string[]): string[] {
  if (a.length === 0 || b.length === 0) return []
  const bLower = b.map((x) => x.toLowerCase())
  const shared: string[] = []
  for (const item of a) {
    const il = item.toLowerCase()
    if (
      bLower.some(
        (bl) => bl === il || (il.length >= 2 && bl.includes(il)) || (bl.length >= 2 && il.includes(bl))
      )
    ) {
      shared.push(item)
    }
  }
  return shared
}

const RELATION_PRIORITY: Record<MemoryRelationKind, number> = {
  supersedes: 4,
  causal: 3,
  cross_modal: 2,
  related: 1,
}

export function upsertMemoryEdge(links: MemoryLink[] | undefined, next: MemoryLink): MemoryLink[] {
  const list = [...(links ?? [])]
  const idx = list.findIndex((l) => l.targetId === next.targetId)
  if (idx >= 0) {
    const prev = list[idx]
    const keepRelation: MemoryRelationKind =
      RELATION_PRIORITY[next.relation] >= RELATION_PRIORITY[prev.relation]
        ? next.relation
        : prev.relation
    list[idx] = {
      targetId: next.targetId,
      relation: keepRelation,
      weight: Math.max(prev.weight, next.weight),
      note: next.note || prev.note,
      updatedAt: next.updatedAt ?? Date.now(),
    }
  } else {
    list.push(next)
  }
  return list
    .sort((a, b) => b.weight - a.weight || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, MAX_LINKS_PER_MEMORY)
}

/**
 * Automatically connects a newly added memory to related existing memories via shared entities,
 * vector similarity, and optional explicit causal / supersedes edges.
 */
export function integrateMemoryIntoGraph(params: {
  newMemory: MemoryNote
  existing: MemoryNote[]
  causalTargetText?: string
  supersedesText?: string
  nowMs?: number
}): MemoryNote[] {
  const { newMemory, existing, causalTargetText, supersedesText, nowMs = Date.now() } = params
  const enrichedNew: MemoryNote = {
    ...newMemory,
    entities: getMemoryEntities(newMemory),
    links: [...(newMemory.links ?? [])],
  }

  const newEntities = enrichedNew.entities ?? []
  const newSubject = getMemorySubject(enrichedNew)
  const updatedExisting = existing.map((m) => ({ ...m, links: m.links ? [...m.links] : undefined }))
  const vecCal = buildVectorCalibration([
    enrichedNew.embedding,
    ...updatedExisting.map((m) => m.embedding),
  ])

  for (let i = 0; i < updatedExisting.length; i++) {
    const other = updatedExisting[i]
    if (other.id === enrichedNew.id) continue
    if (getMemorySubject(other) !== newSubject) continue

    const otherEntities = getMemoryEntities(other)
    const shared = shareEntityOverlap(newEntities, otherEntities)
    const semSim = computeSemanticSimilarity(enrichedNew.embedding, other.embedding, vecCal)

    const matchesSupersedes = Boolean(
      supersedesText &&
        supersedesText.trim().length >= 2 &&
        (other.text.includes(supersedesText.trim()) ||
          supersedesText.trim().includes(other.text.slice(0, 8)))
    )

    const matchesCausal = Boolean(
      causalTargetText &&
        causalTargetText.trim().length >= 2 &&
        (other.text.includes(causalTargetText.trim()) ||
          causalTargetText.trim().includes(other.text.slice(0, 8)))
    )

    if (matchesSupersedes) {
      other.supersededById = enrichedNew.id
      enrichedNew.links = upsertMemoryEdge(enrichedNew.links, {
        targetId: other.id,
        relation: 'supersedes',
        weight: 0.9,
        note: '狀態更新',
        updatedAt: nowMs,
      })
      continue
    }

    if (matchesCausal) {
      const linkNote = shared[0] ? `跟「${shared[0]}」有關` : undefined
      enrichedNew.links = upsertMemoryEdge(enrichedNew.links, {
        targetId: other.id,
        relation: 'causal',
        weight: 0.88,
        note: linkNote,
        updatedAt: nowMs,
      })
      other.links = upsertMemoryEdge(other.links, {
        targetId: enrichedNew.id,
        relation: 'causal',
        weight: 0.85,
        note: linkNote,
        updatedAt: nowMs,
      })
      continue
    }

    const entityScore = shared.length >= 2 ? 0.82 : shared.length === 1 ? 0.62 : 0
    const weight = Math.max(entityScore, semSim >= 0.42 ? Number(semSim.toFixed(2)) : 0)

    if (weight >= 0.52) {
      const note = shared[0] ? `都提到「${shared[0]}」` : undefined
      enrichedNew.links = upsertMemoryEdge(enrichedNew.links, {
        targetId: other.id,
        relation: 'related',
        weight,
        note,
        updatedAt: nowMs,
      })
      other.links = upsertMemoryEdge(other.links, {
        targetId: enrichedNew.id,
        relation: 'related',
        weight,
        note,
        updatedAt: nowMs,
      })
    }
  }

  return [enrichedNew, ...updatedExisting]
}

/**
 * Counts unique undirected links across all memories for Notebook UI telemetry.
 */
export function countMemoryGraphLinks(memories: MemoryNote[]): number {
  const seen = new Set<string>()
  for (const m of memories) {
    for (const l of m.links ?? []) {
      const pair = m.id < l.targetId ? `${m.id}:${l.targetId}` : `${l.targetId}:${m.id}`
      seen.add(pair)
    }
  }
  return seen.size
}
