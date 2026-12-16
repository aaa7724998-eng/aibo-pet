import type { PoiCategory } from '../types/pet'
import { getNativeLocation } from './backgroundBridge'
import { TAIWAN_CITIES } from './weatherService'

export { POI_CATEGORY_META, type PoiCategoryMeta } from './gpsPoiMeta'

export interface GpsRadiusOption {
  meters: number
  label: string
  minLevel: 1 | 2 | 3 | 4
}

export const GPS_RADIUS_OPTIONS: GpsRadiusOption[] = [
  { meters: 500, label: '500m', minLevel: 1 },
  { meters: 2000, label: '2 km', minLevel: 2 },
  { meters: 8000, label: '8 km', minLevel: 3 },
  { meters: 25000, label: '25 km', minLevel: 4 },
]

export function getMaxGpsRadiusMeters(_bond?: number): number {
  return GPS_RADIUS_OPTIONS[GPS_RADIUS_OPTIONS.length - 1]?.meters ?? 25000
}

export function formatDistanceLabel(meters: number): string {
  const m = Math.max(10, Math.round(meters))
  if (m < 1000) return `${m} 公尺`
  return `${(m / 1000).toFixed(1)} 公里`
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6_371_000
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function computeCompassDirection(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number
): string {
  const dLat = toLat - fromLat
  const dLon = (toLon - fromLon) * Math.cos((fromLat * Math.PI) / 180)
  // Angle clockwise from North (0..360)
  const deg = ((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360
  const dirs = ['正北', '東北', '正東', '東南', '正南', '西南', '正西', '西北']
  return dirs[Math.round(deg / 45) % 8]
}

const BLOCKED_NAME_RE =
  /醫院|診所|藥局|銀行|郵局|加油站|停車場|墓|殯儀|派出所|警察|監獄|工廠|公司|大樓|社區管理|廁所|ATM|衛浴|保險|仲介|當舖/i

export function classifyOverpassElement(tags: Record<string, string> | undefined): {
  name: string
  category: PoiCategory
} | null {
  if (!tags) return null
  const rawName = (tags['name:zh-Hant'] || tags['name:zh'] || tags.name || '').trim()
  if (rawName.length < 2 || rawName.length > 26) return null
  if (BLOCKED_NAME_RE.test(rawName)) return null
  if (
    tags.amenity === 'hospital' ||
    tags.amenity === 'clinic' ||
    tags.amenity === 'bank' ||
    tags.amenity === 'fuel' ||
    tags.amenity === 'parking' ||
    tags.amenity === 'police' ||
    tags.amenity === 'toilets' ||
    tags.amenity === 'atm'
  ) {
    return null
  }

  if (
    tags.leisure === 'park' ||
    tags.leisure === 'garden' ||
    tags.leisure === 'nature_reserve'
  ) {
    return { name: rawName, category: 'park' }
  }
  if (tags.natural === 'beach' || tags.leisure === 'marina' || tags.waterway === 'riverbank') {
    return { name: rawName, category: 'water' }
  }
  if (tags.tourism === 'viewpoint' || tags.natural === 'peak') {
    return { name: rawName, category: 'mountain' }
  }
  if (tags.amenity === 'cafe' || tags.shop === 'bakery' || tags.shop === 'pastry') {
    return { name: rawName, category: 'cafe' }
  }
  if (
    tags.shop === 'books' ||
    tags.amenity === 'library' ||
    tags.tourism === 'museum' ||
    tags.tourism === 'gallery'
  ) {
    return { name: rawName, category: 'culture' }
  }
  if (tags.railway === 'station' || tags.railway === 'halt') {
    return { name: rawName, category: 'station' }
  }
  if (
    tags.tourism === 'attraction' ||
    tags.historic ||
    tags.amenity === 'place_of_worship'
  ) {
    return { name: rawName, category: 'heritage' }
  }
  if (tags.amenity === 'marketplace' || tags.shop === 'convenience') {
    return { name: rawName, category: 'market' }
  }
  return null
}

export interface RealPoiCandidate {
  osmId: string
  name: string
  category: PoiCategory
  lat: number
  lon: number
  distanceMeters: number
  compassDir: string
}

export interface CoordinatesResult {
  lat: number
  lon: number
  source: 'native_gps' | 'web_gps' | 'city_fallback'
  cityFallbackName?: string
}

export async function fetchCurrentCoords(fallbackCity?: string): Promise<CoordinatesResult> {
  // 1. Android native LocationManager bridge (fast & reliable inside APK)
  const nativeLoc = await getNativeLocation()
  if (nativeLoc) {
    return { lat: nativeLoc.lat, lon: nativeLoc.lon, source: 'native_gps' }
  }

  // 2. Browser Geolocation API
  if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
    const webLoc = await new Promise<{ lat: number; lon: number } | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 7000, maximumAge: 10 * 60_000 }
      )
    })
    if (webLoc) {
      return { lat: webLoc.lat, lon: webLoc.lon, source: 'web_gps' }
    }
  }

  // 3. Graceful city-center fallback
  const city =
    TAIWAN_CITIES.find((c) => fallbackCity && fallbackCity.includes(c.name)) ?? TAIWAN_CITIES[0]
  return {
    lat: city.lat,
    lon: city.lon,
    source: 'city_fallback',
    cityFallbackName: city.name,
  }
}

const POI_CACHE_KEY = 'aibo_pet_poi_cache_v1'

interface PoiCacheEntry {
  key: string
  savedAt: number
  items: RealPoiCandidate[]
}

function makeCacheKey(lat: number, lon: number, radiusMeters: number): string {
  // ~330m grid rounding so walking around home hits cache cleanly
  return `${lat.toFixed(3)}_${lon.toFixed(3)}_${radiusMeters}`
}

function loadCachedPois(key: string): RealPoiCandidate[] | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(POI_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PoiCacheEntry
    if (parsed.key !== key) return null
    if (Date.now() - parsed.savedAt > 24 * 3_600_000) return null
    return Array.isArray(parsed.items) ? parsed.items : null
  } catch {
    return null
  }
}

function saveCachedPois(key: string, items: RealPoiCandidate[]): void {
  if (typeof window === 'undefined') return
  try {
    const entry: PoiCacheEntry = { key, savedAt: Date.now(), items: items.slice(0, 60) }
    window.localStorage.setItem(POI_CACHE_KEY, JSON.stringify(entry))
  } catch {
    // ignore storage errors
  }
}

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

function buildOverpassQuery(lat: number, lon: number, radiusMeters: number): string {
  const r = Math.min(25000, Math.max(300, Math.round(radiusMeters)))
  const selectors = `
  nwr["leisure"~"^(park|garden|nature_reserve)$"]["name"](around:${r},${lat},${lon});
  nwr["amenity"~"^(cafe|library|marketplace|place_of_worship)$"]["name"](around:${r},${lat},${lon});
  nwr["shop"~"^(bakery|books|pastry)$"]["name"](around:${r},${lat},${lon});
  nwr["tourism"~"^(attraction|viewpoint|museum|gallery)$"]["name"](around:${r},${lat},${lon});
  nwr["historic"]["name"](around:${r},${lat},${lon});
  nwr["railway"="station"]["name"](around:${r},${lat},${lon});
  nwr["natural"~"^(beach|peak)$"]["name"](around:${r},${lat},${lon});`

  return `[out:json][timeout:10];(${selectors}
);out center 55;`
}

export async function fetchNearbyRealPois(
  lat: number,
  lon: number,
  radiusMeters: number
): Promise<RealPoiCandidate[]> {
  const cacheKey = makeCacheKey(lat, lon, radiusMeters)
  const cached = loadCachedPois(cacheKey)
  if (cached && cached.length > 0) return cached

  const query = buildOverpassQuery(lat, lon, radiusMeters)

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 7500)
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      })
      clearTimeout(timeout)
      if (!res.ok) continue

      const json = (await res.json()) as {
        elements?: Array<{
          type: string
          id: number
          lat?: number
          lon?: number
          center?: { lat: number; lon: number }
          tags?: Record<string, string>
        }>
      }

      const seenNames = new Set<string>()
      const candidates: RealPoiCandidate[] = []

      for (const el of json.elements ?? []) {
        const elLat = el.lat ?? el.center?.lat
        const elLon = el.lon ?? el.center?.lon
        if (typeof elLat !== 'number' || typeof elLon !== 'number') continue
        const classified = classifyOverpassElement(el.tags)
        if (!classified) continue
        const normName = classified.name.toLowerCase()
        if (seenNames.has(normName)) continue
        seenNames.add(normName)

        const dist = haversineMeters(lat, lon, elLat, elLon)
        if (dist > radiusMeters * 1.15) continue

        candidates.push({
          osmId: `${el.type}_${el.id}`,
          name: classified.name,
          category: classified.category,
          lat: elLat,
          lon: elLon,
          distanceMeters: Math.round(dist),
          compassDir: computeCompassDirection(lat, lon, elLat, elLon),
        })
      }

      if (candidates.length > 0) {
        saveCachedPois(cacheKey, candidates)
        return candidates
      }
    } catch {
      clearTimeout(timeout)
      // try next Overpass mirror
    }
  }

  return []
}

export function pickRealPoiForTrip(
  candidates: RealPoiCandidate[],
  visitedSpotIds: string[]
): RealPoiCandidate | null {
  if (candidates.length === 0) return null
  const unvisited = candidates.filter((c) => !visitedSpotIds.includes(`gps_${c.osmId}`))
  const basePool = unvisited.length > 0 ? unvisited : candidates
  // Prefer places at least 80m away so it feels like a real outing
  const strollPool = basePool.filter((c) => c.distanceMeters >= 80)
  const pool = strollPool.length > 0 ? strollPool : basePool
  return pool[Math.floor(Math.random() * pool.length)]
}
