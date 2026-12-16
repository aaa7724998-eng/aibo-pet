import type { ChatTurn, PetSettings, TurnToolNavAction } from '../types/pet'
import { openNativeNavigation } from './backgroundBridge'
import { fetchCurrentCoords, formatDistanceLabel } from './gpsRoamingService'
import {
  fetchNearbyFoodOsmPois,
  fetchNearbyNominatimPois,
  type NearbyPlace,
} from './nearbyOsmSearch'
import { runGeminiGroundedPromptDetailed } from './searchSidecar'

export { fetchNearbyFoodOsmPois, type NearbyPlace } from './nearbyOsmSearch'

export interface NearbySearchResult {
  city?: string
  coords?: { lat: number; lon: number; isRealGps: boolean }
  places: NearbyPlace[]
  summaryText: string
  usedGoogleSearch: boolean
  usedOsm: boolean
  groundingStatus?: number
}

const PRONOUN_OR_GENERIC_DEST_RE =
  /^(?:那裡|那邊|那家|那間|這家|這間|這邊|這裡|這附近|附近|哪裡|哪邊|巷口|他|她|它|你|我|吃的|好吃的|餐廳|美食|小吃|地方)$/

const NON_PLACE_LINE_RE =
  /^(?:以下|推薦|附近|這裡|當地|您可以|建議|沒有|目前|如果|提醒|資料|注意|總結|總之)/

export function inferTravelMode(text: string): 'driving' | 'walking' | 'two_wheeler' {
  if (/走路|步行|用走的|散步|徒步/i.test(text)) return 'walking'
  if (/騎車|機車|摩托車|騎機車|電動車/i.test(text)) return 'two_wheeler'
  return 'driving'
}

export function buildGoogleMapsNavUrl(action: TurnToolNavAction): string {
  const hasCoords =
    typeof action.lat === 'number' &&
    Number.isFinite(action.lat) &&
    typeof action.lon === 'number' &&
    Number.isFinite(action.lon)
  const dest = hasCoords
    ? `${action.lat},${action.lon}`
    : encodeURIComponent(action.destination.trim())
  const mode =
    action.mode === 'walking'
      ? 'walking'
      : action.mode === 'two_wheeler'
        ? 'two-wheeler'
        : 'driving'
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=${mode}`
}

/**
 * Finds the most recent navigation target from recent assistant whisper chips
 * so follow-ups like "帶我去那家" or "幫我導航" resolve cleanly.
 */
export function findRecentNavAction(recentTurns?: ChatTurn[]): TurnToolNavAction | null {
  if (!recentTurns || recentTurns.length === 0) return null
  const slice = recentTurns.slice(-8).reverse()
  for (const t of slice) {
    if (t.role !== 'assistant' || !t.toolChips?.length) continue
    for (const chip of t.toolChips) {
      if (chip.navAction?.destination) return chip.navAction
    }
  }
  return null
}

function cleanDestinationCandidate(raw: string): string {
  return raw
    .replace(/[「」『』"'（）()]/g, '')
    .replace(/(?:吧|喔|哦|啊|呀|呢|啦|嗎|好嗎|可以嗎|一下|看看)+$/g, '')
    .replace(/^(?:那個|這家|那家|這間|那間)/g, '')
    .trim()
}

export function extractNavigationDestination(
  userText: string,
  recentTurns?: ChatTurn[]
): { destination: string; lat?: number; lon?: number; fromContext: boolean } | null {
  const clean = userText.trim()

  const explicitPatterns = [
    /(?:導航(?:去|到|至)|帶我去|載我去|開導航(?:去|到)|幫我導航(?:去|到)?|指路(?:去|到)|怎麼去)\s*([^，。！？?\s]{2,26})/,
    /(?:^|[，,\s])([^，。！？?\s]{2,22})(?:怎麼走|怎麼去|在哪裡|在哪兒|地址在哪)/,
  ]

  for (const re of explicitPatterns) {
    const m = clean.match(re)
    if (m?.[1]) {
      const candidate = cleanDestinationCandidate(m[1])
      if (candidate.length >= 2 && !PRONOUN_OR_GENERIC_DEST_RE.test(candidate)) {
        return { destination: candidate, fromContext: false }
      }
    }
  }

  // Follow-up referring to a place already suggested in recent chat chips
  if (/導航|帶我去|怎麼去|怎麼走|在哪裡|指路|指指看|去那家|去這家/i.test(clean)) {
    const recent = findRecentNavAction(recentTurns)
    if (recent) {
      return {
        destination: recent.destination,
        lat: recent.lat,
        lon: recent.lon,
        fromContext: true,
      }
    }
  }

  return null
}

export function parseGroundedPlaceLines(raw: string): NearbyPlace[] {
  const lines = raw
    .split(/\r?\n|；/)
    .map((l) => l.trim())
    .filter(Boolean)

  const seen = new Set<string>()
  const places: NearbyPlace[] = []

  for (const line of lines) {
    const stripped = line
      .replace(/^(?:\d+[.)、]|[•\-*▪]+)\s*/, '')
      .replace(/\*\*/g, '')
      .trim()
    if (!stripped || NON_PLACE_LINE_RE.test(stripped)) continue

    const parts = stripped.split(/[｜|]|(?:\s+-\s+)|[：:]/).map((p) => p.trim()).filter(Boolean)
    const name = (parts[0] ?? '').replace(/[「」『』]/g, '').trim()
    if (name.length < 2 || name.length > 24) continue
    if (PRONOUN_OR_GENERIC_DEST_RE.test(name) || NON_PLACE_LINE_RE.test(name)) continue

    const norm = name.toLowerCase()
    if (seen.has(norm)) continue
    seen.add(norm)

    const desc = parts.slice(1).join('，').slice(0, 48)
    places.push({
      name,
      address: desc || undefined,
      source: 'google_search',
    })
    if (places.length >= 4) break
  }

  return places
}

async function searchNearbyPlacesViaGoogle(params: {
  query: string
  settings: PetSettings
  city?: string
  coords?: { lat: number; lon: number; isRealGps: boolean }
}): Promise<{ places: NearbyPlace[]; rawText: string; status?: number }> {
  const { query, settings, city, coords } = params
  const locHints: string[] = []
  if (city) locHints.push(`所在地：${city}`)
  if (coords?.isRealGps) {
    locHints.push(`GPS 約 (${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)})`)
  }
  const locClause = locHints.length > 0 ? `（${locHints.join('；')}）` : ''

  const res = await runGeminiGroundedPromptDetailed({
    prompt: `請用 Google 搜尋台灣真實存在的在地店家來回答：「${query}」${locClause}。
請嚴格列出 3 家真實店名，每家一行，格式為：
店名｜招牌特色與簡短路名或地標
禁止編造不存在的店名，不要加開場白或結尾說明。`,
    settings,
    maxOutputTokens: 320,
    maxChars: 340,
    timeoutMs: 12000,
  })
  if (!res.text) return { places: [], rawText: '', status: res.status }
  return {
    places: parseGroundedPlaceLines(res.text),
    rawText: res.text,
    status: res.status,
  }
}

export async function searchNearbyRealPlaces(params: {
  query: string
  settings: PetSettings
  city?: string
  radiusMeters?: number
}): Promise<NearbySearchResult> {
  const { query, settings, city, radiusMeters = 2500 } = params
  const coordRes = await fetchCurrentCoords(city).catch(() => null)
  const isRealGps = coordRes ? coordRes.source !== 'city_fallback' : false
  const coords = coordRes
    ? { lat: coordRes.lat, lon: coordRes.lon, isRealGps }
    : undefined

  const [googleRes, osmPlaces] = await Promise.all([
    searchNearbyPlacesViaGoogle({ query, settings, city, coords }),
    coords ? fetchNearbyFoodOsmPois(coords.lat, coords.lon, radiusMeters) : Promise.resolve([]),
  ])

  const extraOsm =
    googleRes.places.length + osmPlaces.length < 3
      ? await fetchNearbyNominatimPois(city, coords)
      : []

  const allOsm = [...osmPlaces, ...extraOsm]
  const merged: NearbyPlace[] = []
  const byName = new Map<string, NearbyPlace>()

  // Prefer Google-grounded popular real shops first, enrich with OSM coords if matched
  for (const gp of googleRes.places) {
    const key = gp.name.toLowerCase()
    const osmMatch = allOsm.find(
      (o) => o.name.toLowerCase().includes(key) || key.includes(o.name.toLowerCase())
    )
    const enriched: NearbyPlace = osmMatch
      ? {
          ...gp,
          lat: osmMatch.lat,
          lon: osmMatch.lon,
          distanceMeters: osmMatch.distanceMeters,
          compassDir: osmMatch.compassDir,
        }
      : gp
    byName.set(key, enriched)
    merged.push(enriched)
  }

  // Fill remaining slots with real GPS-measured OSM places
  for (const op of allOsm) {
    const key = op.name.toLowerCase()
    if (byName.has(key)) continue
    if (merged.some((m) => m.name.includes(op.name) || op.name.includes(m.name))) continue
    byName.set(key, op)
    merged.push(op)
    if (merged.length >= 4) break
  }

  const top = merged.slice(0, 3)
  const summaryParts = top.map((p) => {
    const distPart =
      typeof p.distanceMeters === 'number'
        ? `${p.compassDir ?? ''}約 ${formatDistanceLabel(p.distanceMeters)}`
        : ''
    const detailPart = [p.categoryLabel, distPart, p.address].filter(Boolean).join('・')
    return detailPart ? `${p.name}（${detailPart}）` : p.name
  })

  const fallbackText = googleRes.rawText ? googleRes.rawText.slice(0, 220) : ''
  const summaryText =
    summaryParts.length > 0
      ? `${city ? `${city}附近真實店家：` : '附近真實店家：'}${summaryParts.join('；')}`
      : fallbackText

  return {
    city,
    coords,
    places: top,
    summaryText: summaryText.slice(0, 260),
    usedGoogleSearch: Boolean(googleRes.places.length > 0 || googleRes.rawText),
    usedOsm: allOsm.length > 0,
    groundingStatus: googleRes.status,
  }
}

export async function launchNavigation(
  action: TurnToolNavAction,
  options?: { startCopilotOverlay?: boolean }
): Promise<{
  launched: boolean
  via: 'native_maps' | 'native_geo' | 'web'
  copilotStarted?: boolean
}> {
  const nativeRes = await openNativeNavigation({
    destination: action.destination,
    lat: action.lat,
    lon: action.lon,
    mode: action.mode ?? 'driving',
    startCopilotOverlay: options?.startCopilotOverlay ?? true,
  })
  if (nativeRes) return nativeRes

  const url = buildGoogleMapsNavUrl(action)
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer')
    return { launched: true, via: 'web' }
  }
  return { launched: false, via: 'web' }
}
