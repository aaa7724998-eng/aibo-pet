import { GEMINI_BASE_URL } from '../config/models'
import type { PetSettings } from '../types/pet'
import { recordDebugEvent } from './debugTrace'

export const VECTOR_DIMENSIONS = 256

export interface EmbeddingResult {
  vector: number[]
  model: string
}

export function normalizeVector(raw: number[]): number[] {
  let normSq = 0
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]
    if (Number.isFinite(v)) normSq += v * v
  }
  const norm = Math.sqrt(normSq)
  if (norm === 0) return raw.map(() => 0)
  return raw.map((v) => Math.round((v / norm) * 10_000) / 10_000)
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let magA = 0
  let magB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    magA += a[i] * a[i]
    magB += b[i] * b[i]
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB)
  return denom > 0 ? dot / denom : 0
}

export function canEmbedWithGemini(settings: PetSettings): boolean {
  return settings.geminiApiKey.trim().length > 0
}

export async function embedTextForMemory(
  text: string,
  settings: PetSettings,
  taskType: 'query' | 'document' = 'document',
  timeoutMs = taskType === 'query' ? 1800 : 6000
): Promise<EmbeddingResult | null> {
  const clean = text.trim().slice(0, 600)
  if (!clean || !canEmbedWithGemini(settings)) return null

  const apiKey = settings.geminiApiKey.trim()
  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const endpoint = `${GEMINI_BASE_URL}/v1beta/models/gemini-embedding-001:embedContent?key=${encodeURIComponent(
      apiKey
    )}`
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'models/gemini-embedding-001',
        content: { parts: [{ text: clean }] },
        outputDimensionality: VECTOR_DIMENSIONS,
        taskType: taskType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
      }),
    })
    if (!res.ok) {
      recordDebugEvent({
        kind: 'llm_fallback',
        at: Date.now(),
        scope: 'embed',
        fromModel: 'gemini-embedding-001',
        status: res.status,
        error: `HTTP ${res.status}`,
      })
      return null
    }
    const json = (await res.json()) as { embedding?: { values?: number[] } }
    const values = json?.embedding?.values
    if (Array.isArray(values) && values.length > 0) {
      return {
        vector: normalizeVector(values),
        model: 'gemini:gemini-embedding-001',
      }
    }
    return null
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    if (!isAbort) {
      recordDebugEvent({
        kind: 'llm_fallback',
        at: Date.now(),
        scope: 'embed',
        fromModel: 'gemini-embedding-001',
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return null
  } finally {
    globalThis.clearTimeout(timer)
  }
}
