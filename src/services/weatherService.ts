import type { ChatTurn, WeatherCondition, WeatherSnapshot, WeatherState } from '../types/pet'
import { getNativeLocation } from './backgroundBridge'
import { getBondStage } from './bondStages'

export interface QuickCity {
  name: string
  lat: number
  lon: number
}

export interface CitySearchResult {
  name: string
  admin?: string
  country?: string
  lat: number
  lon: number
}

export const TAIWAN_CITIES: QuickCity[] = [
  { name: '台北', lat: 25.033, lon: 121.5654 },
  { name: '新北', lat: 25.012, lon: 121.4657 },
  { name: '桃園', lat: 24.9936, lon: 121.301 },
  { name: '新竹', lat: 24.8138, lon: 120.9675 },
  { name: '台中', lat: 24.1477, lon: 120.6736 },
  { name: '台南', lat: 22.9997, lon: 120.227 },
  { name: '高雄', lat: 22.6273, lon: 120.3014 },
  { name: '花蓮', lat: 23.9872, lon: 121.6015 },
]

export type ActiveAccessory = 'umbrella' | 'sunglasses' | 'none'

export function interpretWmoCode(
  code: number,
  isDay: boolean,
  tempC = 24
): { condition: WeatherCondition; label: string; emoji: string } {
  if (code === 95 || code === 96 || code === 99) {
    return { condition: 'storm', label: '雷陣雨', emoji: '⛈️' }
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    const heavy = code >= 63 || code >= 81
    return { condition: 'rainy', label: heavy ? '大雨' : '下雨', emoji: heavy ? '🌧️' : '🌦️' }
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { condition: 'snowy', label: '下雪', emoji: '❄️' }
  }
  if (code === 0 || code === 1) {
    if (!isDay) return { condition: 'clear_night', label: '晴朗夜晚', emoji: '🌙' }
    return { condition: 'sunny', label: tempC >= 29 ? '大太陽' : '晴天', emoji: '☀️' }
  }
  if (code === 2) {
    return { condition: isDay ? 'sunny' : 'cloudy', label: '多雲時晴', emoji: isDay ? '⛅' : '☁️' }
  }
  return { condition: 'cloudy', label: '陰天', emoji: '☁️' }
}

export function resolveWeatherAccessory(weather?: WeatherState | null): ActiveAccessory {
  if (!weather) return 'none'
  if (weather.accessoryMode === 'umbrella') return 'umbrella'
  if (weather.accessoryMode === 'sunglasses') return 'sunglasses'
  if (weather.accessoryMode === 'none') return 'none'

  const cur = weather.current
  if (!cur) return 'none'
  if (cur.condition === 'rainy' || cur.condition === 'storm' || cur.precipProbPct >= 65) {
    return 'umbrella'
  }
  if (cur.condition === 'sunny' && cur.isDay) {
    return 'sunglasses'
  }
  return 'none'
}

export function getWeatherPetTip(bond: number, snap: WeatherSnapshot | null): string {
  if (!snap) return '點一下更新定位，我就幫你看看外面現在是什麼天氣。'
  const stage = getBondStage(bond)
  const feel = Math.round(snap.apparentC ?? snap.temperatureC)
  if (snap.condition === 'rainy' || snap.condition === 'storm' || snap.precipProbPct >= 65) {
    if (stage.id === 'shy') return '外面好像在下雨……出門記得帶把傘喔。'
    if (stage.id === 'warming') return '下雨天路滑，出門要記得帶傘別淋濕了。'
    if (stage.id === 'cozy') return '外面在下雨耶，不帶傘淋成落湯雞我可會笑你喔。'
    return '雨聲滴答滴答的，出門記得帶傘，早點回來窩著吧。'
  }
  if (feel <= 16) {
    if (stage.id === 'shy') return `體感只有 ${feel}°C……出門多加件外套比較好。`
    return `外面體感 ${feel}°C 有點涼，記得多穿一件保暖喔。`
  }
  if (feel >= 31) {
    if (stage.id === 'shy') return `外面體感 ${feel}°C 好熱……記得多喝水喔。`
    return `外面體感 ${feel}°C 超熱的，記得防曬也要多補充水分！`
  }
  if (stage.id === 'shy') return `現在體感 ${feel}°C，感覺是蠻舒服的天氣。`
  if (stage.id === 'cozy') return `現在體感 ${feel}°C 剛剛好，很適合出去晃晃。`
  return `現在 ${snap.conditionLabel}、體感 ${feel}°C，是個讓人想慢慢散步的天氣呢。`
}

/**
 * Naturalness Firewall gate for weather:
 * Returns EMPTY string on ordinary turns; only injects a tiny <=22 char phrase
 * when the user explicitly asks about weather/going out, OR on the opening turn of
 * a chat session while it's actively raining/storming (so she doesn't repeat "it's raining" every turn).
 */
export function getMinimalWeatherHint(
  weather: WeatherState | undefined,
  userText: string,
  recentTurns?: ChatTurn[],
  nowMs = Date.now()
): string {
  const cur = weather?.current
  if (!cur) return ''

  const mentionsWeather = /天氣|下雨|雨傘|帶傘|太陽|好冷|好熱|出門|颱風|氣溫|冷不冷|熱不熱/.test(
    userText
  )
  const isRaining = cur.condition === 'rainy' || cur.condition === 'storm'

  if (!mentionsWeather && !isRaining) return ''

  const temp = `${Math.round(cur.temperatureC)}°C`
  if (mentionsWeather) {
    return `${cur.city}現在${cur.conditionLabel}（${temp}）`
  }

  // Passive rain cue: mention at most once per active chat session (3-hour window)
  if (recentTurns && recentTurns.length > 0) {
    const alreadyChattingInSession = recentTurns.some(
      (t) =>
        t.role === 'assistant' &&
        !t.isError &&
        !t.isPending &&
        nowMs - t.createdAt >= 0 &&
        nowMs - t.createdAt < 3 * 3_600_000
    )
    if (alreadyChattingInSession) return ''
  }

  return `窗外正在${cur.conditionLabel}（${temp}）`
}

async function fetchJsonTimeout<T>(url: string, timeoutMs = 7500): Promise<T> {
  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as T
  } finally {
    globalThis.clearTimeout(timer)
  }
}

const ALL_TAIWAN_COUNTIES: QuickCity[] = [
  ...TAIWAN_CITIES,
  { name: '基隆', lat: 25.1276, lon: 121.7392 },
  { name: '苗栗', lat: 24.5602, lon: 120.8214 },
  { name: '彰化', lat: 24.0518, lon: 120.5161 },
  { name: '南投', lat: 23.9609, lon: 120.9719 },
  { name: '雲林', lat: 23.7092, lon: 120.4313 },
  { name: '嘉義', lat: 23.48, lon: 120.4491 },
  { name: '屏東', lat: 22.6714, lon: 120.488 },
  { name: '宜蘭', lat: 24.757, lon: 121.753 },
  { name: '台東', lat: 22.7583, lon: 121.1444 },
  { name: '澎湖', lat: 23.5711, lon: 119.5793 },
  { name: '金門', lat: 24.4321, lon: 118.3171 },
  { name: '馬祖', lat: 26.1505, lon: 119.9499 },
]

export function resolveNearestTaiwanCity(lat: number, lon: number, maxKm = 65): string {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  let bestName = ''
  let bestDistKm = Infinity

  for (const c of ALL_TAIWAN_COUNTIES) {
    const dLat = toRad(c.lat - lat)
    const dLon = toRad(c.lon - lon)
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat)) * Math.cos(toRad(c.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
    const distKm = 2 * 6371 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
    if (distKm < bestDistKm) {
      bestDistKm = distKm
      bestName = c.name
    }
  }
  return bestDistKm <= maxKm ? bestName : '你這邊'
}

function getBrowserCoords(timeoutMs = 5000): Promise<{ lat: number; lon: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 15 * 60_000 }
    )
  })
}

async function reverseGeocodeCity(lat: number, lon: number): Promise<string | null> {
  try {
    const data = await fetchJsonTimeout<{
      city?: string
      locality?: string
      principalSubdivision?: string
    }>(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=zh`,
      4500
    )
    const city = data.city?.trim() || data.principalSubdivision?.trim() || ''
    const locality = data.locality?.trim() || ''
    if (city && locality && !city.includes(locality) && locality.length <= 6) {
      return `${city}${locality}`.slice(0, 12)
    }
    return (city || locality || null)?.slice(0, 12) ?? null
  } catch {
    return null
  }
}

async function fetchIpFallbackLocation(): Promise<{
  city: string
  lat: number
  lon: number
} | null> {
  try {
    const data = await fetchJsonTimeout<{
      city?: string
      region?: string
      latitude?: string | number
      longitude?: string | number
    }>('https://get.geojs.io/v1/ip/geo.json', 4500)
    const lat = Number(data.latitude)
    const lon = Number(data.longitude)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
    const city = (data.city || data.region || '所在城市').trim().slice(0, 12)
    return { city, lat, lon }
  } catch {
    return null
  }
}

export async function searchGlobalCities(query: string): Promise<CitySearchResult[]> {
  const clean = query.trim()
  if (clean.length < 1) return []
  try {
    const geo = await fetchJsonTimeout<{
      results?: Array<{
        name: string
        admin1?: string
        country?: string
        latitude: number
        longitude: number
      }>
    }>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        clean
      )}&count=5&language=zh&format=json`,
      6000
    )
    return (geo.results ?? []).map((r) => ({
      name: r.name,
      admin: r.admin1,
      country: r.country,
      lat: r.latitude,
      lon: r.longitude,
    }))
  } catch {
    return []
  }
}

export async function fetchLiveWeather(options?: {
  manualCity?: string
  coords?: { lat: number; lon: number; label: string }
  preferGps?: boolean
}): Promise<WeatherSnapshot> {
  let city = options?.manualCity?.trim() || ''
  let lat = TAIWAN_CITIES[0].lat
  let lon = TAIWAN_CITIES[0].lon
  let source: 'gps' | 'ip' | 'manual' = 'manual'

  if (options?.coords) {
    city = options.coords.label
    lat = options.coords.lat
    lon = options.coords.lon
    source = 'manual'
  } else if (city) {
    const preset = TAIWAN_CITIES.find((c) => c.name === city)
    if (preset) {
      lat = preset.lat
      lon = preset.lon
    } else {
      const hits = await searchGlobalCities(city)
      const hit = hits[0]
      if (hit) {
        city = hit.name
        lat = hit.lat
        lon = hit.lon
      }
    }
    source = 'manual'
  } else if (options?.preferGps !== false) {
    const nativeLoc = await getNativeLocation()
    const coords = nativeLoc ?? (await getBrowserCoords())
    if (coords) {
      lat = coords.lat
      lon = coords.lon
      source = 'gps'
      const resolvedName = await reverseGeocodeCity(lat, lon)
      city = resolvedName || resolveNearestTaiwanCity(lat, lon)
    } else {
      const ipLoc = await fetchIpFallbackLocation()
      if (ipLoc) {
        lat = ipLoc.lat
        lon = ipLoc.lon
        city = ipLoc.city
        source = 'ip'
      } else {
        city = TAIWAN_CITIES[0].name
        source = 'manual'
      }
    }
  } else {
    city = TAIWAN_CITIES[0].name
    source = 'manual'
  }

  const meteo = await fetchJsonTimeout<{
    current?: {
      temperature_2m?: number
      apparent_temperature?: number
      relative_humidity_2m?: number
      weather_code?: number
      is_day?: number
    }
    hourly?: { precipitation_probability?: number[] }
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day&hourly=precipitation_probability&forecast_days=1&timezone=auto`
  )

  const tempC = Number(meteo.current?.temperature_2m ?? 24)
  const apparentC = Number(meteo.current?.apparent_temperature ?? tempC)
  const humidityPct =
    typeof meteo.current?.relative_humidity_2m === 'number'
      ? Math.round(meteo.current.relative_humidity_2m)
      : undefined
  const code = Number(meteo.current?.weather_code ?? 1)
  const isDay = Number(meteo.current?.is_day ?? 1) === 1
  const hourNow = new Date().getHours()
  const precipProbPct = Number(meteo.hourly?.precipitation_probability?.[hourNow] ?? 0)
  const info = interpretWmoCode(code, isDay, tempC)

  return {
    city: city || '台北',
    temperatureC: Math.round(tempC * 10) / 10,
    apparentC: Math.round(apparentC * 10) / 10,
    humidityPct,
    condition: info.condition,
    conditionLabel: info.label,
    emoji: info.emoji,
    isDay,
    precipProbPct,
    source,
    updatedAt: Date.now(),
  }
}
