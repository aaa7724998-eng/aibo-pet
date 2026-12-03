import { GEMINI_BASE_URL, getActiveModelId } from '../config/models'
import type { PetSettings } from '../types/pet'
import { recordApiUsage } from './usageTracker'

const EXPLICIT_SEARCH_RE = /幫我查|查一下|查查|幫我找一下|搜尋一下|google一下|上網查/i

export function shouldRunSearchSidecar(userText: string, manualToggle: boolean): boolean {
  if (manualToggle) return userText.trim().length >= 2
  return EXPLICIT_SEARCH_RE.test(userText)
}

async function fetchJsonTimeout<T>(
  url: string,
  timeoutMs = 9000,
  init?: RequestInit
): Promise<T | null> {
  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  } finally {
    globalThis.clearTimeout(timer)
  }
}

async function searchViaGeminiGrounding(
  query: string,
  settings: PetSettings
): Promise<string | null> {
  const apiKey = settings.geminiApiKey.trim()
  if (!apiKey) return null

  const active = getActiveModelId(settings)
  const candidates = Array.from(
    new Set([active, 'gemini-2.5-flash', 'gemini-2.5-flash-lite'])
  ).filter((m) => !m.toLowerCase().includes('gemma'))

  for (const model of candidates) {
    const endpoint = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`

    const json = await fetchJsonTimeout<{
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
      usageMetadata?: {
        promptTokenCount?: number
        candidatesTokenCount?: number
        totalTokenCount?: number
      }
    }>(endpoint, 10000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `請用 Google 搜尋並用繁體中文精簡回答重點事實（限 180 字以內、純文字無條列編號，只留具體店名／日期／數字／關鍵資訊）：${query}`,
              },
            ],
          },
        ],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 260,
          ...(model.includes('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }),
    })

    if (!json) continue
    const um = json.usageMetadata
    recordApiUsage({
      provider: 'gemini',
      model,
      isBackground: true,
      usage: um
        ? {
            promptTokens: Number(um.promptTokenCount ?? 0),
            outputTokens: Number(um.candidatesTokenCount ?? 0),
            totalTokens: Number(um.totalTokenCount ?? 0),
          }
        : undefined,
    })

    const parts = json.candidates?.[0]?.content?.parts ?? []
    const text = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text!.trim())
      .filter(Boolean)
      .join(' ')
      .trim()

    if (text) return text.slice(0, 220)
  }
  return null
}

async function searchViaWikipediaFallback(query: string): Promise<string | null> {
  const cleanQuery = query.replace(EXPLICIT_SEARCH_RE, '').trim()
  if (cleanQuery.length < 2) return null

  const json = await fetchJsonTimeout<{
    query?: { search?: Array<{ title: string; snippet: string }> }
  }>(
    `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      cleanQuery
    )}&srlimit=2&utf8=&format=json&origin=*`,
    5500
  )

  const hits = json?.query?.search ?? []
  if (hits.length === 0) return null
  return hits
    .map((h) => `${h.title}：${h.snippet.replace(/<[^>]*>/g, '').trim()}`)
    .join('；')
    .slice(0, 220)
}

/**
 * Isolated pre-chat search sidecar.
 * Keeps the main pet chat prompt 100% tool-free while still letting Aibo look up real facts when asked.
 */
export async function runSearchSidecar(
  userText: string,
  settings: PetSettings
): Promise<string | null> {
  const clean = userText.trim()
  if (clean.length < 2) return null

  const geminiHit = await searchViaGeminiGrounding(clean, settings)
  if (geminiHit) return geminiHit

  return searchViaWikipediaFallback(clean)
}
