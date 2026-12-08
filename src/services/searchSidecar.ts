import { GEMINI_BASE_URL, getActiveModelId } from '../config/models'
import type { PetSettings } from '../types/pet'
import { recordApiUsage } from './usageTracker'

const EXPLICIT_SEARCH_RE = /幫我查|查一下|查查|幫我找一下|幫我找|找一下|搜尋一下|google一下|上網查/i
const TIMELY_LOCAL_QUERY_RE =
  /(明天|後天|這週|週末).*(天氣|會不會下雨|降雨|幾度|氣溫)|(這)?附近.*(有什麼(好吃|吃的|可以吃)|吃什麼|美食|小吃|推薦.*(吃|餐廳|咖啡|拉麵|小吃|店)|開到幾點)|(今天|昨天|最新).*(新聞|比賽|戰績|股價|台股|匯率|上映|票房)/i

export interface SearchSidecarContext {
  city?: string
  now?: Date
}

export function shouldRunSearchSidecar(userText: string, manualToggle: boolean): boolean {
  const clean = userText.trim()
  if (manualToggle) return clean.length >= 2
  return EXPLICIT_SEARCH_RE.test(clean) || TIMELY_LOCAL_QUERY_RE.test(clean)
}

export function buildEnrichedSearchQuery(
  userText: string,
  context?: SearchSidecarContext
): string {
  const clean = userText.trim()
  const now = context?.now ?? new Date()
  const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`
  const city = context?.city?.trim() || ''

  const metaParts: string[] = [`今天日期：${dateStr}`]
  if (
    city &&
    /附近|這邊|這區|這帶|明天|後天|這週|週末|天氣|下雨|氣溫|好吃|吃的|吃什麼|美食|小吃|宵夜|餐廳|咖啡|拉麵|飲料|展覽|開到幾點|在哪|怎麼去|導航/.test(
      clean
    )
  ) {
    metaParts.push(`使用者所在地：${city}`)
  }

  return `${clean}（${metaParts.join('；')}）`
}

async function fetchJsonTimeout<T>(
  url: string,
  timeoutMs = 11000,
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

export async function runGeminiGroundedPrompt(params: {
  prompt: string
  settings: PetSettings
  maxOutputTokens?: number
  maxChars?: number
  timeoutMs?: number
}): Promise<string | null> {
  const {
    prompt,
    settings,
    maxOutputTokens = 320,
    maxChars = 260,
    timeoutMs = 12000,
  } = params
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
    }>(endpoint, timeoutMs, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }],
          },
        ],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens,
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

    if (text) return text.slice(0, maxChars)
  }
  return null
}

async function searchViaGeminiGrounding(
  query: string,
  settings: PetSettings
): Promise<string | null> {
  return runGeminiGroundedPrompt({
    prompt: `請用 Google 搜尋並用繁體中文精簡回答重點事實（限 180 字以內、純文字無條列編號，只留具體店名／地址／日期／數字／關鍵資訊）：${query}`,
    settings,
    maxOutputTokens: 320,
    maxChars: 240,
    timeoutMs: 12000,
  })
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
 * Keeps the main pet chat prompt 100% tool-free while still letting Aibo look up real local & timely facts.
 */
export async function runSearchSidecar(
  userText: string,
  settings: PetSettings,
  context?: SearchSidecarContext
): Promise<string | null> {
  const clean = userText.trim()
  if (clean.length < 2) return null

  const enriched = buildEnrichedSearchQuery(clean, context)
  const geminiHit = await searchViaGeminiGrounding(enriched, settings)
  if (geminiHit) return geminiHit

  return searchViaWikipediaFallback(clean)
}
