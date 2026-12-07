import type { PetSettings } from '../../types/pet'
import { canEmbedWithGemini, cosineSimilarity, embedTextForMemory } from '../vectorMemory'
import { listRegisteredTools } from './builtinTools'
import type { PetToolDefinition, RoutedToolCandidate } from './types'

const PROTO_CACHE_KEY = 'aibo_pet_tool_proto_vec_v1'
const SEMANTIC_ROUTE_THRESHOLD = 0.48
const COMBINED_ROUTE_THRESHOLD = 0.45

// In-memory cache of tool prototype 256-dim vectors (signature -> vector)
const protoVectors = new Map<string, number[]>()
let cacheLoaded = false
let warmingUp = false

function toolSignature(tool: PetToolDefinition): string {
  return `${tool.id}::${tool.triggerPhrases.join('|')}`
}

function loadProtoCacheOnce(): void {
  if (cacheLoaded) return
  cacheLoaded = true
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(PROTO_CACHE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, number[]>
    if (!parsed || typeof parsed !== 'object') return
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v) && v.length > 0) protoVectors.set(k, v)
    }
  } catch {
    // ignore storage errors
  }
}

function persistProtoCache(): void {
  if (typeof window === 'undefined') return
  try {
    const obj: Record<string, number[]> = {}
    for (const [k, v] of protoVectors.entries()) obj[k] = v
    window.localStorage.setItem(PROTO_CACHE_KEY, JSON.stringify(obj))
  } catch {
    // ignore quota errors
  }
}

/**
 * Quietly pre-computes 256-dim prototype vectors for registered tools in the background
 * (cached in localStorage so each tool is embedded only once across sessions).
 */
export async function warmUpToolPrototypes(settings: PetSettings): Promise<void> {
  loadProtoCacheOnce()
  if (warmingUp || !canEmbedWithGemini(settings)) return
  const tools = listRegisteredTools()
  const missing = tools.filter((t) => !protoVectors.has(toolSignature(t)))
  if (missing.length === 0) return

  warmingUp = true
  try {
    for (const tool of missing) {
      const sig = toolSignature(tool)
      const protoText = `${tool.title}：${tool.triggerPhrases.join('；')}`
      const res = await embedTextForMemory(protoText, settings, 'document', 3000)
      if (res?.vector?.length) {
        protoVectors.set(sig, res.vector)
      }
    }
    persistProtoCache()
  } finally {
    warmingUp = false
  }
}

export function setToolPrototypeVectorForTests(tool: PetToolDefinition, vector: number[]): void {
  protoVectors.set(toolSignature(tool), vector)
}

export function clearToolPrototypeCacheForTests(): void {
  protoVectors.clear()
  cacheLoaded = false
}

/**
 * Zero-cost Co-Vector Semantic Tool Router:
 * Reuses the exact queryVector already computed by hippocampus.ts + fast lexical intent scoring.
 * - Casual turns (~80%) return [] in < 2ms (0 Executive LLM calls).
 * - Actionable turns return only the Top-K (default 4) most relevant tools so the Executive Brain
 *   stays fast, accurate, and cheap even as the tool registry scales.
 */
export function routeToolsForTurn(params: {
  userText: string
  queryVector?: number[] | null
  toolFormBoosts?: Record<string, number>
  forceSearch?: boolean
  topK?: number
  tools?: PetToolDefinition[]
}): RoutedToolCandidate[] {
  const {
    userText,
    queryVector = null,
    toolFormBoosts = {},
    forceSearch = false,
    topK = 4,
    tools = listRegisteredTools(),
  } = params

  loadProtoCacheOnce()
  const clean = userText.trim()
  if (clean.length < 2) return []

  const scored: RoutedToolCandidate[] = []

  for (const tool of tools) {
    let lexicalScore = 0
    if (forceSearch && tool.id === 'web_search') {
      lexicalScore = 1.0
    } else if (tool.strongTrigger?.test(clean)) {
      lexicalScore = 0.92
    } else if (tool.lexicalTrigger.test(clean)) {
      lexicalScore = 0.68
    }

    let semanticScore = 0
    if (queryVector && queryVector.length > 0) {
      const protoVec = protoVectors.get(toolSignature(tool))
      if (protoVec && protoVec.length === queryVector.length) {
        const rawCos = cosineSimilarity(queryVector, protoVec)
        // Calibrated for gemini-embedding-001 (unrelated hovers ~0.52-0.58)
        semanticScore = Math.max(0, Math.min(1, (rawCos - 0.63) / 0.23))
      }
    }

    const baseScore =
      lexicalScore > 0 && semanticScore > 0
        ? Math.min(1, Math.max(lexicalScore, semanticScore) + 0.08)
        : Math.max(lexicalScore, semanticScore)

    // Form boost only strengthens an already-signaled candidate (never causes casual-chat false triggers)
    const formBoost = baseScore >= 0.3 ? (toolFormBoosts[tool.id] ?? 0) : 0
    const score = Math.min(1, baseScore + formBoost)

    if (
      lexicalScore >= 0.65 ||
      semanticScore >= SEMANTIC_ROUTE_THRESHOLD ||
      score >= COMBINED_ROUTE_THRESHOLD
    ) {
      scored.push({ tool, score, lexicalScore, semanticScore })
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || b.lexicalScore - a.lexicalScore)
    .slice(0, topK)
}
