import type { ChatTurn } from '../../types/pet'
import { uid } from '../../utils/id'
import { extractSearchSubject, runSearchSidecarDetailed } from '../searchSidecar'
import { fetchLiveWeather } from '../weatherService'
import {
  DIRECT_NAV_RE,
  isNearbyContextFollowUp,
  NEARBY_FOOD_OR_PLACE_RE,
} from './nearbyNavTool'
import type { PetToolDefinition, ToolExecutionResult } from './types'

export const CASUAL_WEATHER_REMARK_RE =
  /要冷不冷|要熱不熱|不冷不熱|天氣(?:真好|超好|好怪|好棒|好舒服|不錯|好爛|好差|很怪|太怪)/

export const WEATHER_QUERY_RE =
  /(?:查查|查一下|查查看|幫我看|幫我查|看一下|告訴我).*(?:天氣|氣溫|幾度|會不會下雨|會下雨嗎|降雨)|(?:天氣(?:怎麼樣|怎樣|如何|好不好)|幾度|氣溫|會不會下雨|會下雨嗎|下不下雨|降雨機率)|(?:今天|現在|明天|外面|台北|臺北|新北|桃園|台中|臺中|台南|臺南|高雄|東京|大阪|京都|首爾|香港|新加坡).*?(?:冷不冷|熱不熱|冷嗎|熱嗎)(?:[？?啊嗎呢呀喔\s]*$)/i

export const META_CHAT_IGNORE_RE =
  /^(?:早安|午安|晚安|哈哈+|嗯+|好喔|好啊|謝謝|對啊|現在查|查查看|幫我查|查一下|再查|試試看|我(?:又|剛)?(?:幫你|給你)?更新了)/

/**
 * Rewrites bare deictic search follow-ups (e.g. "現在查查看吧", "幫我查一下")
 * using the topic from recent turns so web_search NEVER Googles literal "現在查查看吧".
 */
export function resolveContextualSearchQuery(
  userText: string,
  turns: ChatTurn[]
): string | null {
  const trimmed = userText.trim()
  if (!trimmed) return null
  const subject = extractSearchSubject(trimmed)
  if (subject.length >= 2) return trimmed

  const recent = [...turns]
    .filter((t) => !t.isPending && !t.isError && t.bubbles.length > 0)
    .slice(-5)
    .reverse()

  for (const turn of recent) {
    const joined = turn.bubbles.join(' ').replace(/\s+/g, ' ').trim()
    if (!joined || joined === trimmed || joined.length < 4) continue
    if (META_CHAT_IGNORE_RE.test(joined)) continue
    const candidate = extractSearchSubject(joined)
    if (candidate.length >= 3) {
      return candidate.slice(0, 48)
    }
  }
  return null
}

export const webSearchTool: PetToolDefinition = {
  id: 'web_search',
  title: '即時聯網搜尋',
  description:
    '查詢最新新聞、比賽戰績、股價匯率、展覽電影、或即時百科與網路資料。若是天氣請用 get_weather_detail；找附近吃的或導航請用 find_nearby_and_navigate。閒聊不用呼叫。',
  triggerPhrases: [
    '幫我查一下最新新聞或資料',
    '今天比賽戰績或股價匯率多少',
    '這週末有什麼展覽或電影上映',
    '幫我上網搜尋這個東西',
  ],
  lexicalTrigger:
    /幫我查|查一下|查查|搜尋|google一下|上網查|幫我找一下|最新.*(新聞|比賽|戰績|股價|匯率|上映|展覽)|開到幾點/i,
  strongTrigger: /幫我查|查一下|查查|google一下|上網查|幫我找一下|搜尋一下/i,
  permission: 'silent',
  isSlow: true,
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '要搜尋的精簡查詢關鍵字' },
    },
    required: ['query'],
  },
  extractDeterministicArgs: (text, ctx) => {
    if (
      WEATHER_QUERY_RE.test(text) ||
      NEARBY_FOOD_OR_PLACE_RE.test(text) ||
      DIRECT_NAV_RE.test(text) ||
      isNearbyContextFollowUp(text, ctx.state.turns)
    ) {
      return null
    }
    if (/幫我查|查一下|查查|google一下|上網查|幫我找一下|搜尋一下/i.test(text)) {
      const resolved = resolveContextualSearchQuery(text, ctx.state.turns)
      return resolved ? { query: resolved } : null
    }
    return null
  },
  execute: async (args, ctx): Promise<ToolExecutionResult> => {
    const rawQ = (typeof args.query === 'string' && args.query.trim()) || ctx.userText.trim()
    const q = resolveContextualSearchQuery(rawQ, ctx.state.turns)
    if (!q) return { ok: false, sensorySnippet: '' }
    const city = ctx.state.weather.current?.city || ctx.state.weather.manualCity || undefined
    const res = await runSearchSidecarDetailed(q, ctx.settings, { city, now: new Date(ctx.nowMs) })
    if (!res.text) {
      if (res.errorHint) {
        return {
          ok: true,
          sensorySnippet: '你剛試著上網查但搜尋額度暫時受限連不上，老實告訴他不要亂猜',
          chip: {
            id: uid('chip'),
            toolId: 'web_search',
            icon: '⚠️',
            label: res.groundingStatus === 429 ? 'Google 聯網額度受限（429）' : '聯網搜尋暫時失敗',
            detail: res.errorHint,
          },
        }
      }
      return { ok: false, sensorySnippet: '' }
    }
    const sourceTag =
      res.source === 'google_grounding'
        ? 'Google'
        : res.source === 'news_rss'
          ? '即時新聞'
          : '維基百科'
    return {
      ok: true,
      sensorySnippet: `你剛真的上網查了一下「${q.slice(0, 18)}」，心裡有譜了`,
      factDetail: res.text,
      chip: {
        id: uid('chip'),
        toolId: 'web_search',
        icon: '🔎',
        label: `查了「${q.slice(0, 12)}${q.length > 12 ? '…' : ''}」· ${sourceTag}`,
        detail: res.text.slice(0, 260),
      },
    }
  },
}

export const weatherDetailTool: PetToolDefinition = {
  id: 'get_weather_detail',
  title: '查詢目前或指定城市即時天氣',
  description: '查詢使用者所在地或特定城市此刻的氣溫、體感、降雨機率（例如目前位置、東京、高雄、台北）。',
  triggerPhrases: ['今天天氣怎麼樣', '東京現在幾度會不會下雨', '幫我看高雄天氣怎樣', '台南今天熱不熱'],
  lexicalTrigger:
    /^(?!.*(?:要冷不冷|要熱不熱|不冷不熱|天氣(?:真好|超好|好怪|好棒|好舒服|不錯|好爛|好差|很怪|太怪)))(?:(?:查查|查一下|查查看|幫我看|幫我查|看一下|告訴我).*(?:天氣|氣溫|幾度|會不會下雨|會下雨嗎)|.*(?:天氣(?:怎麼樣|怎樣|如何|好不好)|幾度|氣溫|會不會下雨|會下雨嗎|下不下雨|降雨機率)|(?:今天|現在|明天|外面|[\u4e00-\u9fff]{2,4}).*?(?:冷不冷|熱不熱|冷嗎|熱嗎)[？?啊嗎呢呀喔\s]*$)/i,
  strongTrigger:
    /^(?!.*(?:要冷不冷|要熱不熱|不冷不熱|天氣(?:真好|超好|好怪|好棒|好舒服|不錯|好爛|好差|很怪|太怪)))(?:(?:查查|查一下|查查看|幫我看|幫我查).*(?:天氣|氣溫|幾度|會不會下雨|會下雨嗎)|.*(?:天氣(?:怎麼樣|怎樣|如何|好不好)|幾度|氣溫|會不會下雨|會下雨嗎|下不下雨)|.*?(?:冷不冷|熱不熱)[？?啊嗎呢呀喔\s]*$)/i,
  permission: 'silent',
  isSlow: true,
  parameters: {
    type: 'object',
    properties: {
      city: { type: 'string', description: '城市名稱，留空代表使用者目前所在地' },
    },
  },
  extractDeterministicArgs: (text, ctx) => {
    if (CASUAL_WEATHER_REMARK_RE.test(text) || !WEATHER_QUERY_RE.test(text)) return null
    const cityMatch = text.match(
      /(台北|臺北|新北|基隆|桃園|新竹|苗栗|台中|臺中|彰化|南投|雲林|嘉義|台南|臺南|高雄|屏東|宜蘭|花蓮|台東|臺東|澎湖|金門|馬祖|東京|大阪|京都|首爾|香港|新加坡)/
    )
    if (cityMatch?.[1]) return { city: cityMatch[1] }
    const currentCity = ctx.state.weather.current?.city || ctx.state.weather.manualCity || ''
    return { city: currentCity || 'LOCAL' }
  },
  execute: async (args, ctx): Promise<ToolExecutionResult> => {
    const requested = typeof args.city === 'string' ? args.city.trim().slice(0, 20) : ''
    const currentSnap = ctx.state.weather.current
    const isLocalRequest =
      !requested || requested === 'LOCAL' || (currentSnap?.city && requested === currentSnap.city)

    if (isLocalRequest && currentSnap && ctx.nowMs - currentSnap.updatedAt < 30 * 60_000) {
      const feels =
        typeof currentSnap.apparentC === 'number'
          ? `、體感 ${Math.round(currentSnap.apparentC)}°C`
          : ''
      const summary = `${currentSnap.conditionLabel} ${Math.round(currentSnap.temperatureC)}°C${feels}（降雨機率 ${currentSnap.precipProbPct}%）`
      return {
        ok: true,
        sensorySnippet: `你剛看了眼 ${currentSnap.city} 即時天氣：${summary}`,
        factDetail: `${currentSnap.city} 即時天氣：${summary}`,
        chip: {
          id: uid('chip'),
          toolId: 'get_weather_detail',
          icon: currentSnap.emoji || '🌤️',
          label: `${currentSnap.city} ${Math.round(currentSnap.temperatureC)}°C · ${currentSnap.conditionLabel}`,
          detail: summary,
        },
      }
    }

    const city = isLocalRequest
      ? currentSnap?.city || ctx.state.weather.manualCity || ''
      : requested
    if (city && ctx.handlers.onRefreshWeatherCity) {
      const summary = await ctx.handlers.onRefreshWeatherCity(city)
      if (summary) {
        return {
          ok: true,
          sensorySnippet: `你剛探頭看了一下 ${city} 天氣：${summary}`,
          factDetail: `${city} 天氣：${summary}`,
          chip: {
            id: uid('chip'),
            toolId: 'get_weather_detail',
            icon: '🌤️',
            label: `${city}：${summary.slice(0, 22)}`,
            detail: summary,
          },
        }
      }
    }
    const snap = await fetchLiveWeather(city ? { manualCity: city } : undefined).catch(() => null)
    if (!snap) return { ok: false, sensorySnippet: '' }
    const summary = `${snap.conditionLabel} ${Math.round(snap.temperatureC)}°C（降雨 ${snap.precipProbPct}%）`
    return {
      ok: true,
      sensorySnippet: `你剛查了一下 ${snap.city} 天氣：${summary}`,
      factDetail: `${snap.city} 即時天氣：${summary}`,
      chip: {
        id: uid('chip'),
        toolId: 'get_weather_detail',
        icon: snap.emoji || '🌤️',
        label: `${snap.city} ${Math.round(snap.temperatureC)}°C · ${snap.conditionLabel}`,
        detail: summary,
      },
    }
  },
}
