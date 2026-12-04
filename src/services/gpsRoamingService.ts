import type { PoiCategory } from '../types/pet'
import type { ScenicPalette } from '../utils/postcardCanvas'
import { getNativeLocation } from './backgroundBridge'
import { getBondStage } from './bondStages'
import { TAIWAN_CITIES } from './weatherService'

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

export function getMaxGpsRadiusMeters(bond: number): number {
  const level = getBondStage(bond).level
  const unlocked = GPS_RADIUS_OPTIONS.filter((o) => o.minLevel <= level)
  return unlocked[unlocked.length - 1]?.meters ?? 500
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

export interface PoiCategoryMeta {
  label: string
  vibe: string
  palette: ScenicPalette
  souvenirs: Array<{ emoji: string; name: string }>
  offlineLines: (place: string, distLabel: string) => Record<'shy' | 'warming' | 'cozy' | 'bonded', string>
}

export const POI_CATEGORY_META: Record<PoiCategory, PoiCategoryMeta> = {
  park: {
    label: '公園綠地',
    vibe: '樹影隨風輕晃，空氣裡有草地和陽光的味道',
    palette: {
      skyTop: '#83C5BE',
      skyMid: '#C8E6D6',
      skyBottom: '#F5EED8',
      hillBack: '#7BA881',
      hillFront: '#588260',
      accent: '#7CA982',
      scene: 'park',
    },
    souvenirs: [
      { emoji: '🍃', name: '剛吹落的小嫩葉' },
      { emoji: '🌰', name: '圓圓的小橡果' },
      { emoji: '🪶', name: '蓬鬆的小羽毛' },
    ],
    offlineLines: (place, dist) => ({
      shy: `偷偷溜去離你 ${dist} 的「${place}」逛了一圈……樹蔭下涼涼的好安靜。`,
      warming: `去「${place}」吹了會風，看著樹葉晃來晃去覺得心情都變輕了。`,
      cozy: `跑去「${place}」踩草地放風，順手撿了個路邊小東西帶回來給你。`,
      bonded: `剛在「${place}」散步時覺得這裡超舒服，下次休假我們一起去走走嘛。`,
    }),
  },
  cafe: {
    label: '咖啡甜點店',
    vibe: '門口飄著烤麵包和烘焙咖啡的暖香氣',
    palette: {
      skyTop: '#95B5CE',
      skyMid: '#DED5CE',
      skyBottom: '#F5D6B5',
      hillBack: '#9A7C6A',
      hillFront: '#6E5547',
      accent: '#D98E62',
      scene: 'balcony',
    },
    souvenirs: [
      { emoji: '☕', name: '印著拉花的小杯墊' },
      { emoji: '🥐', name: '香香的麵包紙貼紙' },
      { emoji: '🍪', name: '可愛的小點心糖紙' },
    ],
    offlineLines: (place, dist) => ({
      shy: `經過離你 ${dist} 的「${place}」門口……味道香香的，我多聞了兩秒。`,
      warming: `在「${place}」窗邊聽了一小段店裡的音樂，覺得整個人都暖起來了。`,
      cozy: `路過「${place}」香到我差點走不動，下次你去買的時候記得算我一份喔。`,
      bonded: `「${place}」的燈光暖暖的超像跟你待在一起的感覺，決定幫你記進口袋名單。`,
    }),
  },
  culture: {
    label: '書店與藝文角落',
    vibe: '暖黃燈光映著書架和展覽櫥窗，步調慢慢的',
    palette: {
      skyTop: '#6A7599',
      skyMid: '#B19EAC',
      skyBottom: '#F0CFAF',
      hillBack: '#8C6F5F',
      hillFront: '#604A3E',
      accent: '#DFB172',
      scene: 'street',
    },
    souvenirs: [
      { emoji: '🔖', name: '復古小書籤' },
      { emoji: '🎟️', name: '展覽小票根' },
      { emoji: '✏️', name: '迷你木頭鉛筆' },
    ],
    offlineLines: (place, dist) => ({
      shy: `去「${place}」外面繞了一下，那邊安安靜靜的，離你大概 ${dist}。`,
      warming: `在「${place}」晃了一圈，覺得那裡的氣氛好溫柔，會讓人不自覺慢下來。`,
      cozy: `去「${place}」裝了一波文青，順手拿了張可愛小紀念回來給你。`,
      bonded: `在「${place}」看到好多有趣的角落，腦袋一直想著你如果也在一定會喜歡。`,
    }),
  },
  water: {
    label: '河濱與水岸',
    vibe: '水波閃著光，風帶著微微水氣吹過來',
    palette: {
      skyTop: '#5E9ED4',
      skyMid: '#A6D4EC',
      skyBottom: '#F5E4CB',
      hillBack: '#558EAD',
      hillFront: '#C6AF92',
      accent: '#6DB3D9',
      scene: 'coast',
    },
    souvenirs: [
      { emoji: '🪨', name: '被水磨圓的白石頭' },
      { emoji: '🐚', name: '聽得到水聲的小貝殼' },
      { emoji: '🌾', name: '軟綿綿的河邊芒草' },
    ],
    offlineLines: (place, dist) => ({
      shy: `走到離你 ${dist} 的「${place}」看水波一閃一閃的，風吹得好舒服。`,
      warming: `在「${place}」吹了陣水岸微風，感覺一整天的疲勞都被吹散了。`,
      cozy: `「${place}」的風把我都吹亂了，不過看風景真的超讚，給你帶了小禮物。`,
      bonded: `望著「${place}」閃閃發亮的水面，最想做的事還是趕快回家跟你分享。`,
    }),
  },
  mountain: {
    label: '山丘與觀景處',
    vibe: '視野一下子開闊起來，風清涼又透徹',
    palette: {
      skyTop: '#7FA3C9',
      skyMid: '#DBC5AE',
      skyBottom: '#F5E1C6',
      hillBack: '#8D9E83',
      hillFront: '#5D705B',
      accent: '#D98562',
      scene: 'mountain',
    },
    souvenirs: [
      { emoji: '🍁', name: '壓得平平的楓葉' },
      { emoji: '🌲', name: '帶著木香的小松果' },
      { emoji: '🌅', name: '山頂風景小印章' },
    ],
    offlineLines: (place, dist) => ({
      shy: `爬去離你 ${dist} 的「${place}」看了一下，從高處看下去房子都小小的。`,
      warming: `在「${place}」吹著山風深呼吸了好幾口，眼睛看遠方變好放鬆喔。`,
      cozy: `走到「${place}」有點小累，但上面視野超好，沒白走這一趟！`,
      bonded: `站在「${place}」往下望的時候偷偷找了你那邊的方向，看完就乖乖跑回來了。`,
    }),
  },
  station: {
    label: '車站與街角',
    vibe: '人來人往帶著旅行的節奏，偶爾傳來進站聲',
    palette: {
      skyTop: '#8BAEC9',
      skyMid: '#D8CFC4',
      skyBottom: '#F4D4B4',
      hillBack: '#8A8076',
      hillFront: '#63564B',
      accent: '#C97B5D',
      scene: 'street',
    },
    souvenirs: [
      { emoji: '🎫', name: '懷舊硬紙小車票' },
      { emoji: '🔔', name: '路邊撿到的小銅鈴' },
      { emoji: '🧭', name: '迷你方向小徽章' },
    ],
    offlineLines: (place, dist) => ({
      shy: `在離你 ${dist} 的「${place}」旁邊看大家來來去去，有一點探險的感覺。`,
      warming: `去「${place}」繞了一圈，聽著車聲覺得世界好熱鬧喔。`,
      cozy: `在「${place}」忍住沒跳上車亂跑，乖乖帶了小東西回來找你囉。`,
      bonded: `看著「${place}」來往的旅人，覺得不管外頭多遠，回來你身邊最安心。`,
    }),
  },
  heritage: {
    label: '老街與景點',
    vibe: '紅磚與老招牌留著歲月的溫度，很好逛',
    palette: {
      skyTop: '#7B90B3',
      skyMid: '#DFB69C',
      skyBottom: '#F7DFBE',
      hillBack: '#B8846D',
      hillFront: '#885B48',
      accent: '#D97862',
      scene: 'street',
    },
    souvenirs: [
      { emoji: '🏮', name: '平安小御守吊飾' },
      { emoji: '🎋', name: '迷你許願小木牌' },
      { emoji: '🎐', name: '會叮噹響的小風鈴' },
    ],
    offlineLines: (place, dist) => ({
      shy: `去離你 ${dist} 的「${place}」慢慢看了一圈，舊舊的建築蠻有味道的。`,
      warming: `在「${place}」逛著逛著覺得時間慢了下來，還幫你祈了個小平安喔。`,
      cozy: `「${place}」比想像中還好逛耶，帶了個可愛的小御守回來給你保平安。`,
      bonded: `在「${place}」默默許了個小願望，希望你每天都吃飽睡好不要太累。`,
    }),
  },
  market: {
    label: '市集與熱鬧街口',
    vibe: '燈火亮晶晶的，空氣裡混著各種小吃香氣',
    palette: {
      skyTop: '#6C739C',
      skyMid: '#C98A88',
      skyBottom: '#F5C99E',
      hillBack: '#8E6B6B',
      hillFront: '#5D4648',
      accent: '#F09D78',
      scene: 'street',
    },
    souvenirs: [
      { emoji: '🧾', name: '折成小星星的收據' },
      { emoji: '🍡', name: '熱鬧街口小貼紙' },
      { emoji: '🫧', name: '亮晶晶的彩色彈珠' },
    ],
    offlineLines: (place, dist) => ({
      shy: `在離你 ${dist} 的「${place}」邊邊探頭看了一下，好熱鬧又香香的。`,
      warming: `去「${place}」聞了好多食物的香味，害我回來有點想吃點心了。`,
      cozy: `「${place}」看起來超好逛的，下次你經過記得買點好吃的犒賞自己！`,
      bonded: `剛在「${place}」繞完一圈覺得肚子餓了，快點來跟我聊聊你今天吃了什麼。`,
    }),
  },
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

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

function buildOverpassQuery(lat: number, lon: number, radiusMeters: number): string {
  // Cap raw query radius reasonably for fast Overpass response
  const r = Math.min(25000, Math.max(300, Math.round(radiusMeters)))
  const selectors =
    r <= 3000
      ? `
  nwr["leisure"~"^(park|garden|nature_reserve)$"]["name"](around:${r},${lat},${lon});
  nwr["amenity"~"^(cafe|library|marketplace|place_of_worship)$"]["name"](around:${r},${lat},${lon});
  nwr["shop"~"^(bakery|books|pastry)$"]["name"](around:${r},${lat},${lon});
  nwr["tourism"~"^(attraction|viewpoint|museum|gallery)$"]["name"](around:${r},${lat},${lon});
  nwr["railway"="station"]["name"](around:${r},${lat},${lon});
  nwr["natural"~"^(beach|peak)$"]["name"](around:${r},${lat},${lon});`
      : `
  nwr["tourism"~"^(attraction|viewpoint|museum|gallery)$"]["name"](around:${r},${lat},${lon});
  nwr["leisure"~"^(park|garden|nature_reserve)$"]["name"](around:${r},${lat},${lon});
  nwr["natural"~"^(beach|peak)$"]["name"](around:${r},${lat},${lon});
  nwr["railway"="station"]["name"](around:${r},${lat},${lon});
  nwr["historic"]["name"](around:${r},${lat},${lon});
  nwr["amenity"~"^(library|marketplace)$"]["name"](around:${r},${lat},${lon});`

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
