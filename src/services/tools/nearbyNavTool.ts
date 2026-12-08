import { uid } from '../../utils/id'
import {
  extractNavigationDestination,
  inferTravelMode,
  searchNearbyRealPlaces,
} from '../navigationService'
import type { PetToolDefinition, ToolExecutionResult } from './types'

export const NEARBY_FOOD_OR_PLACE_RE =
  /(?:這|我)?附近.*(?:有什麼(?:好吃|吃的|可以吃|店|餐廳|小吃|咖啡|飲料|逛)|吃什麼|美食|小吃|宵夜|早午餐|午餐|晚餐|餐廳|咖啡|拉麵|飲料|推薦)|(?:查|找).*(?:附近|周邊).*(?:吃|喝|餐廳|小吃|美食|咖啡|店)/i

export const DIRECT_NAV_RE =
  /(?:幫我|請|要|可以)?(?:開)?導航(?:去|到|至)?|帶我去|載我去|指路|怎麼去|怎麼走|(?:哪裡|在哪裡|在哪兒)(?:啊|呀|呢|嗎)?$/i

export const findNearbyAndNavigateTool: PetToolDefinition = {
  id: 'find_nearby_and_navigate',
  title: '附近真實店家查詢與一鍵導航',
  description:
    '查詢使用者目前位置附近的真實餐廳、小吃、咖啡或景點，或為指定地點／剛剛聊到的店家準備 Google Maps 一鍵導航路線。',
  triggerPhrases: [
    '查查這附近有什麼吃的或美食',
    '這附近有什麼好吃的餐廳或小吃',
    '帶我去四湖參天宮幫我導航',
    '導航到台北車站怎麼走',
  ],
  lexicalTrigger:
    /(?:這|我)?附近.*(?:吃的|好吃|美食|小吃|宵夜|餐廳|咖啡|拉麵|飲料|店)|(?:幫我)?導航|帶我去|怎麼去|怎麼走|指路|在哪裡/i,
  strongTrigger:
    /(?:這|我)?附近.*(?:有什麼(?:好吃|吃的|可以吃)|吃什麼|美食|小吃|餐廳|咖啡|拉麵|飲料)|(?:幫我|開)?導航(?:去|到|至)?|帶我去[^\s，。！？]{2,}|[^\s，。！？]{2,}(?:怎麼走|怎麼去)/i,
  permission: 'silent',
  isSlow: true,
  parameters: {
    type: 'object',
    properties: {
      intent: {
        type: 'string',
        description: 'nearby（查附近真實店家）或 navigate（準備導航到指定目的地）',
        enum: ['nearby', 'navigate'],
      },
      query: { type: 'string', description: '想找的食物／店家類型或目的地名稱' },
      travelMode: {
        type: 'string',
        description: '交通方式：driving / walking / two_wheeler',
        enum: ['driving', 'walking', 'two_wheeler'],
      },
    },
    required: ['intent'],
  },
  extractDeterministicArgs: (text, ctx) => {
    const mode = inferTravelMode(text)
    if (NEARBY_FOOD_OR_PLACE_RE.test(text)) {
      return { intent: 'nearby', query: text.trim(), travelMode: mode }
    }
    if (DIRECT_NAV_RE.test(text)) {
      const dest = extractNavigationDestination(text, ctx.state.turns)
      if (dest) {
        return { intent: 'navigate', query: dest.destination, travelMode: mode }
      }
    }
    return null
  },
  execute: async (args, ctx): Promise<ToolExecutionResult> => {
    const city = ctx.state.weather.current?.city || ctx.state.weather.manualCity || undefined
    const mode =
      args.travelMode === 'walking' || args.travelMode === 'two_wheeler'
        ? args.travelMode
        : inferTravelMode(ctx.userText)
    const intent =
      args.intent === 'navigate' ||
      (!NEARBY_FOOD_OR_PLACE_RE.test(ctx.userText) && DIRECT_NAV_RE.test(ctx.userText))
        ? 'navigate'
        : 'nearby'

    if (intent === 'navigate') {
      const extracted = extractNavigationDestination(ctx.userText, ctx.state.turns)
      const rawDest =
        (typeof args.query === 'string' && args.query.trim()) || extracted?.destination || ''
      if (!rawDest) return { ok: false, sensorySnippet: '' }
      const cityStem = city?.replace(/[縣市區鄉鎮]$/, '') || ''
      const alreadyHasArea = Boolean(
        (city && rawDest.includes(city)) ||
          (cityStem.length >= 2 && rawDest.includes(cityStem)) ||
          /[縣市區鄉鎮]/.test(rawDest)
      )
      const fullDest = city && !alreadyHasArea && !extracted?.lat ? `${city} ${rawDest}` : rawDest
      return {
        ok: true,
        sensorySnippet: `你剛幫他把去「${rawDest.slice(0, 16)}」的導航路線準備好了，點下面的膠囊就能直接開 Google Maps 出發`,
        factDetail: `導航目的地：${fullDest}`,
        chip: {
          id: uid('chip'),
          toolId: 'find_nearby_and_navigate',
          icon: '🧭',
          label: `前往「${rawDest.slice(0, 14)}${rawDest.length > 14 ? '…' : ''}」`,
          navAction: {
            destination: fullDest,
            label: rawDest.slice(0, 18),
            lat: extracted?.lat,
            lon: extracted?.lon,
            mode,
          },
        },
      }
    }

    const query = (typeof args.query === 'string' && args.query.trim()) || ctx.userText.trim()
    const res = await searchNearbyRealPlaces({
      query,
      settings: ctx.settings,
      city,
    })

    if (!res.summaryText && res.places.length === 0) {
      return { ok: false, sensorySnippet: '' }
    }

    const chips = []
    if (res.summaryText) {
      chips.push({
        id: uid('chip'),
        toolId: 'find_nearby_and_navigate',
        icon: '🔎',
        label: `查了${city ? `${city}附近` : '附近'}真實店家`,
        detail: res.summaryText,
      })
    }

    for (const p of res.places.slice(0, 3)) {
      const destQuery =
        city && !p.name.includes(city) && typeof p.lat !== 'number' ? `${city} ${p.name}` : p.name
      const distTag =
        typeof p.distanceMeters === 'number'
          ? p.distanceMeters < 1000
            ? ` · ${p.distanceMeters}m`
            : ` · ${(p.distanceMeters / 1000).toFixed(1)}km`
          : ''
      chips.push({
        id: uid('chip'),
        toolId: 'find_nearby_and_navigate',
        icon: '🧭',
        label: `${p.name.slice(0, 12)}${p.name.length > 12 ? '…' : ''}${distTag}`,
        detail: [p.categoryLabel, p.address].filter(Boolean).join('｜') || undefined,
        navAction: {
          destination: destQuery,
          label: p.name,
          lat: p.lat,
          lon: p.lon,
          mode,
        },
      })
    }

    const placeNames = res.places.map((p) => p.name).join('、')
    return {
      ok: true,
      sensorySnippet: placeNames
        ? `你剛真的上網定位幫他查了${city ?? '附近'}的真實店家（${placeNames.slice(0, 32)}），底下也放好一鍵導航了`
        : `你剛幫他查了一下${city ?? '附近'}的真實店家資訊`,
      factDetail: res.summaryText,
      chips,
    }
  },
}
