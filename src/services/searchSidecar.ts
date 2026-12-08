import { GEMINI_BASE_URL, getActiveModelId } from '../config/models'
import type { PetSettings } from '../types/pet'
import { fetchNativePublicText } from './backgroundBridge'
import { recordApiUsage } from './usageTracker'

const EXPLICIT_SEARCH_RE = /幫我查一下|幫我查|查一下|查查看|查查|幫我找一下|幫我找|找一下|搜尋一下|google一下|上網查/i
const TIMELY_LOCAL_QUERY_RE =
  /(明天|後天|這週|週末).*(天氣|會不會下雨|降雨|幾度|氣溫)|(這)?附近.*(有什麼(好吃|吃的|可以吃)|吃什麼|美食|小吃|推薦.*(吃|餐廳|咖啡|拉麵|小吃|店)|開到幾點)|(今天|昨天|最新).*(新聞|比賽|戰績|股價|台股|匯率|上映|票房)/i

const NON_WIKI_QUERY_RE =
  /天氣|幾度|下雨|氣溫|附近|吃的|好吃|美食|餐廳|小吃|導航|怎麼去|怎麼走|現在查|查查看|試試看|股價|匯率|比分|戰績/i

export interface SearchSidecarContext {
  city?: string
  now?: Date
}

export interface GroundedPromptResult {
  text: string | null
  status?: number
  model?: string
}

export interface DetailedSearchResult {
  text: string | null
  source?: 'google_grounding' | 'news_rss' | 'wikipedia'
  groundingStatus?: number
  errorHint?: string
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

async function fetchJsonWithStatus<T>(
  url: string,
  timeoutMs = 11000,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    if (!res.ok) return { ok: false, status: res.status, data: null }
    const data = (await res.json()) as T
    return { ok: true, status: res.status, data }
  } catch {
    return { ok: false, status: 0, data: null }
  } finally {
    globalThis.clearTimeout(timer)
  }
}

export async function runGeminiGroundedPromptDetailed(params: {
  prompt: string
  settings: PetSettings
  maxOutputTokens?: number
  maxChars?: number
  timeoutMs?: number
}): Promise<GroundedPromptResult> {
  const {
    prompt,
    settings,
    maxOutputTokens = 320,
    maxChars = 260,
    timeoutMs = 12000,
  } = params
  const apiKey = settings.geminiApiKey.trim()
  if (!apiKey) return { text: null, status: 0 }

  const active = getActiveModelId(settings)
  const candidates = Array.from(
    new Set([active, 'gemini-2.5-flash', 'gemini-2.5-flash-lite'])
  ).filter((m) => !m.toLowerCase().includes('gemma'))

  let lastStatus: number | undefined

  for (const model of candidates) {
    const endpoint = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`

    const attempts = model.includes('gemini-2.5') ? [true, false] : [false]
    for (const includeThinkingOff of attempts) {
      const res = await fetchJsonWithStatus<{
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
            ...(includeThinkingOff ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        }),
      })

      lastStatus = res.status || lastStatus
      if (!res.ok || !res.data) {
        // Only retry without thinkingConfig on HTTP 400; otherwise move to next model
        if (res.status === 400 && includeThinkingOff) continue
        break
      }

      const um = res.data.usageMetadata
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

      const parts = res.data.candidates?.[0]?.content?.parts ?? []
      const text = parts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text!.trim())
        .filter(Boolean)
        .join(' ')
        .trim()

      if (text) {
        return { text: text.slice(0, maxChars), status: res.status, model }
      }
      break
    }
  }
  return { text: null, status: lastStatus }
}

export async function runGeminiGroundedPrompt(params: {
  prompt: string
  settings: PetSettings
  maxOutputTokens?: number
  maxChars?: number
  timeoutMs?: number
}): Promise<string | null> {
  const res = await runGeminiGroundedPromptDetailed(params)
  return res.text
}

export function extractSearchSubject(raw: string): string {
  return raw
    .replace(EXPLICIT_SEARCH_RE, '')
    .replace(/^(?:那你|你|請|可以|現在|幫我|再)?(?:看一下|看看|看|問一下)?/g, '')
    .replace(/(?:是什麼|是誰|怎麼樣|怎麼了|多少|吧|呢|嗎|啊|喔|啦|呀|？|\?)+$/g, '')
    .trim()
}

export function hasTitleRelevance(subject: string, title: string): boolean {
  const s = subject.toLowerCase().replace(/[^\u4e00-\u9fffa-z0-9]/g, '')
  const t = title.toLowerCase().replace(/[^\u4e00-\u9fffa-z0-9]/g, '')
  if (s.length < 2 || t.length < 2) return false
  if (t.includes(s) || s.includes(t)) return true
  for (let i = 0; i <= s.length - 2; i++) {
    if (t.includes(s.slice(i, i + 2))) return true
  }
  return false
}

export function parseGoogleNewsRssTitles(xml: string, limit = 3): string[] {
  const items: string[] = []
  const itemMatches = xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<\/item>/gi)
  for (const m of itemMatches) {
    const rawTitle = (m[1] ?? '')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim()
    if (rawTitle.length >= 4) {
      items.push(rawTitle)
      if (items.length >= limit) break
    }
  }
  return items
}

async function searchViaNativeNewsRss(query: string): Promise<string | null> {
  const subject = extractSearchSubject(query)
  if (subject.length < 2) return null
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(subject)}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`
  const xml = await fetchNativePublicText(url)
  if (!xml) return null
  const titles = parseGoogleNewsRssTitles(xml, 3)
  if (titles.length === 0) return null
  return `最新新聞：${titles.join('；')}`.slice(0, 240)
}

async function searchViaWikipediaFallback(query: string): Promise<string | null> {
  if (NON_WIKI_QUERY_RE.test(query)) return null
  const subject = extractSearchSubject(query)
  if (subject.length < 2 || subject.length > 26) return null

  const res = await fetchJsonWithStatus<{
    query?: { search?: Array<{ title: string; snippet: string }> }
  }>(
    `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      subject
    )}&srlimit=3&utf8=&format=json&origin=*`,
    5500
  )

  const hits = (res.data?.query?.search ?? []).filter((h) => hasTitleRelevance(subject, h.title))
  if (hits.length === 0) return null
  return hits
    .slice(0, 2)
    .map((h) =>
      `${h.title}：${h.snippet
        .replace(/<[^>]*>/g, '')
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'")
        .replace(/&amp;/g, '&')
        .trim()}`
    )
    .join('；')
    .slice(0, 220)
}

export async function runSearchSidecarDetailed(
  userText: string,
  settings: PetSettings,
  context?: SearchSidecarContext
): Promise<DetailedSearchResult> {
  const clean = userText.trim()
  if (clean.length < 2) return { text: null }

  const enriched = buildEnrichedSearchQuery(clean, context)
  const geminiRes = await runGeminiGroundedPromptDetailed({
    prompt: `請用 Google 搜尋並用繁體中文精簡回答重點事實（限 180 字以內、純文字無條列編號，只留具體店名／地址／日期／數字／關鍵資訊）：${enriched}`,
    settings,
    maxOutputTokens: 320,
    maxChars: 240,
    timeoutMs: 12000,
  })
  if (geminiRes.text) {
    return { text: geminiRes.text, source: 'google_grounding', groundingStatus: geminiRes.status }
  }

  // Free live fallback 1: Native Google News RSS (no key, no CORS block on Android)
  const newsHit = await searchViaNativeNewsRss(clean)
  if (newsHit) {
    return { text: newsHit, source: 'news_rss', groundingStatus: geminiRes.status }
  }

  // Free fallback 2: Strict title-verified Wikipedia (only for encyclopedia topics)
  const wikiHit = await searchViaWikipediaFallback(clean)
  if (wikiHit) {
    return { text: wikiHit, source: 'wikipedia', groundingStatus: geminiRes.status }
  }

  const errorHint =
    geminiRes.status === 429
      ? 'Google 搜尋 Grounding 目前受 Gemini 免費額度限制（HTTP 429）'
      : geminiRes.status && geminiRes.status >= 400
        ? `Google 搜尋暫時無法使用（HTTP ${geminiRes.status}）`
        : undefined

  return { text: null, groundingStatus: geminiRes.status, errorHint }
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
  const res = await runSearchSidecarDetailed(userText, settings, context)
  return res.text
}
