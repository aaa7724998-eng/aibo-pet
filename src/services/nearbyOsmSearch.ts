import {
  computeCompassDirection,
  haversineMeters,
  OVERPASS_ENDPOINTS,
} from './gpsRoamingService'

export interface NearbyPlace {
  name: string
  categoryLabel?: string
  address?: string
  lat?: number
  lon?: number
  distanceMeters?: number
  compassDir?: string
  source: 'osm' | 'google_search'
}

function classifyFoodOsmTags(tags: Record<string, string> | undefined): {
  name: string
  categoryLabel: string
} | null {
  if (!tags) return null
  const name = (tags['name:zh-Hant'] || tags['name:zh'] || tags.name || '').trim()
  if (name.length < 2 || name.length > 26) return null

  if (tags.amenity === 'restaurant') return { name, categoryLabel: '餐廳' }
  if (tags.amenity === 'fast_food') return { name, categoryLabel: '小吃快餐' }
  if (tags.amenity === 'cafe') return { name, categoryLabel: '咖啡廳' }
  if (tags.amenity === 'food_court') return { name, categoryLabel: '美食廣場' }
  if (tags.amenity === 'ice_cream') return { name, categoryLabel: '冰品甜點' }
  if (tags.amenity === 'marketplace') return { name, categoryLabel: '市集小吃' }
  if (tags.amenity === 'pub' || tags.amenity === 'bar') return { name, categoryLabel: '餐酒小館' }
  if (tags.shop === 'bakery' || tags.shop === 'pastry') return { name, categoryLabel: '烘焙點心' }
  if (tags.shop === 'tea' || tags.shop === 'beverages' || tags.shop === 'coffee') {
    return { name, categoryLabel: '飲品茶店' }
  }
  if (tags.shop === 'seafood' || tags.shop === 'deli') return { name, categoryLabel: '在地美食' }
  if (tags.shop === 'convenience') return { name, categoryLabel: '便利商店' }
  if (tags.shop === 'supermarket') return { name, categoryLabel: '超市熟食' }
  return null
}

async function queryOverpassFoodOnce(
  lat: number,
  lon: number,
  radiusMeters: number
): Promise<NearbyPlace[]> {
  const r = Math.min(8000, Math.max(400, Math.round(radiusMeters)))
  const query = `[out:json][timeout:8];(
  nwr["amenity"~"^(restaurant|fast_food|cafe|food_court|ice_cream|marketplace|pub|bar)$"]["name"](around:${r},${lat},${lon});
  nwr["shop"~"^(bakery|pastry|tea|beverages|coffee|seafood|deli|convenience|supermarket)$"]["name"](around:${r},${lat},${lon});
);out center 35;`

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => controller.abort(), 6500)
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      })
      globalThis.clearTimeout(timer)
      if (!res.ok) continue

      const json = (await res.json()) as {
        elements?: Array<{
          lat?: number
          lon?: number
          center?: { lat: number; lon: number }
          tags?: Record<string, string>
        }>
      }

      const seen = new Set<string>()
      const out: NearbyPlace[] = []

      for (const el of json.elements ?? []) {
        const elLat = el.lat ?? el.center?.lat
        const elLon = el.lon ?? el.center?.lon
        if (typeof elLat !== 'number' || typeof elLon !== 'number') continue
        const classified = classifyFoodOsmTags(el.tags)
        if (!classified) continue
        const key = classified.name.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)

        const dist = Math.round(haversineMeters(lat, lon, elLat, elLon))
        out.push({
          name: classified.name,
          categoryLabel: classified.categoryLabel,
          lat: elLat,
          lon: elLon,
          distanceMeters: dist,
          compassDir: computeCompassDirection(lat, lon, elLat, elLon),
          source: 'osm',
        })
      }

      // Prioritize real eateries/cafes/bakeries over convenience stores, then by distance
      out.sort((a, b) => {
        const aConv = a.categoryLabel === '便利商店' || a.categoryLabel === '超市熟食' ? 1 : 0
        const bConv = b.categoryLabel === '便利商店' || b.categoryLabel === '超市熟食' ? 1 : 0
        if (aConv !== bConv) return aConv - bConv
        return (a.distanceMeters ?? 99_999) - (b.distanceMeters ?? 99_999)
      })
      if (out.length > 0) return out.slice(0, 6)
    } catch {
      globalThis.clearTimeout(timer)
    }
  }
  return []
}

export async function fetchNearbyFoodOsmPois(
  lat: number,
  lon: number,
  radiusMeters = 2500
): Promise<NearbyPlace[]> {
  const close = await queryOverpassFoodOnce(lat, lon, radiusMeters)
  const nonConv = close.filter((p) => p.categoryLabel !== '便利商店')
  if (nonConv.length >= 3 || radiusMeters >= 6000) return close

  // Widen automatically in rural townships so real local eateries within ~6.5km are found
  const wider = await queryOverpassFoodOnce(lat, lon, 6500)
  return wider.length > close.length ? wider : close
}

export async function fetchNearbyNominatimPois(
  city?: string,
  coords?: { lat: number; lon: number }
): Promise<NearbyPlace[]> {
  if (!city && !coords) return []
  const q = city ? `${city} 美食 餐廳` : '餐廳'
  const viewbox = coords
    ? `&viewbox=${(coords.lon - 0.06).toFixed(4)},${(coords.lat + 0.06).toFixed(4)},${(
        coords.lon + 0.06
      ).toFixed(4)},${(coords.lat - 0.06).toFixed(4)}&bounded=1`
    : ''
  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), 5000)
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        q
      )}${viewbox}&limit=5&accept-language=zh-TW`,
      { signal: controller.signal }
    )
    globalThis.clearTimeout(timer)
    if (!res.ok) return []
    const items = (await res.json()) as Array<{
      name?: string
      display_name?: string
      lat?: string
      lon?: string
    }>
    const out: NearbyPlace[] = []
    for (const item of items) {
      const name = (item.name || item.display_name?.split(',')[0] || '').trim()
      if (name.length < 2 || name.length > 24) continue
      const lat = Number(item.lat)
      const lon = Number(item.lon)
      const validCoord = Number.isFinite(lat) && Number.isFinite(lon)
      out.push({
        name,
        categoryLabel: '附近店家',
        lat: validCoord ? lat : undefined,
        lon: validCoord ? lon : undefined,
        distanceMeters:
          validCoord && coords
            ? Math.round(haversineMeters(coords.lat, coords.lon, lat, lon))
            : undefined,
        compassDir:
          validCoord && coords
            ? computeCompassDirection(coords.lat, coords.lon, lat, lon)
            : undefined,
        source: 'osm',
      })
    }
    return out
  } catch {
    globalThis.clearTimeout(timer)
    return []
  }
}
