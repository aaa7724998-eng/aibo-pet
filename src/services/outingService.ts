import { GEMINI_BASE_URL, getActiveModelId, hasConfiguredKey, SNACKS } from '../config/models'
import type {
  ActiveTrip,
  ChatImage,
  PetAppState,
  PostcardItem,
  SnackId,
  SouvenirItem,
} from '../types/pet'
import { uid } from '../utils/id'
import {
  renderPhotoPolaroid,
  renderScenicPostcard,
  type ScenicPalette,
} from '../utils/postcardCanvas'
import { callLightweightText } from './aiClient'
import { getBondStage } from './bondStages'
import {
  formatDistanceLabel,
  POI_CATEGORY_META,
  type RealPoiCandidate,
} from './gpsRoamingService'
import { recordApiUsage } from './usageTracker'

export { OUTING_SPOTS, type OutingSpot } from './outingSpots'
import { OUTING_SPOTS, type OutingSpot } from './outingSpots'

export function getUnlockedSpots(bond: number): OutingSpot[] {
  const level = getBondStage(bond).level
  return OUTING_SPOTS.filter((s) => s.minLevel <= level)
}

export function pickTripSpot(bond: number, visitedSpotIds: string[]): OutingSpot {
  const unlocked = getUnlockedSpots(bond)
  const unvisited = unlocked.filter((s) => !visitedSpotIds.includes(s.id))
  const pool = unvisited.length > 0 ? unvisited : unlocked
  return pool[Math.floor(Math.random() * pool.length)]
}

function formatShortDate(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

async function generateVisionOutingReaction(
  state: PetAppState,
  image: ChatImage,
  placeLabel: string
): Promise<string> {
  const stage = getBondStage(state.pet.bond)
  const fallbackByStage: Record<'shy' | 'warming' | 'cozy' | 'bonded', string> = {
    shy: `原來${placeLabel}外面長這樣……謝謝你帶我看，感覺世界好大喔。`,
    warming: `哇，這就是${placeLabel}嗎！從螢幕裡看出去覺得好新鮮喔。`,
    cozy: `欸${placeLabel}看起來蠻不錯的嘛，下次出門也要記得帶我一起看喔。`,
    bonded: `跟你一起看${placeLabel}的風景感覺好幸福，這張我要好好收進相簿裡。`,
  }

  if (!hasConfiguredKey(state.settings)) {
    return fallbackByStage[stage.id]
  }

  const prompt = `你是「${state.pet.name}」（一隻住在使用者手機裡的小貓感小寵物），目前熟度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
對方剛剛把手機拿去外面，在「${placeLabel}」拍下這張真實照片給你看，完成了你「想去外面看看」的小願望。
請你看著這張照片裡的真實細節（顏色、光線、物品或風景），寫 1～2 句真誠自然的台灣繁體中文感想（24～52 字），像印在拍立得下方的手寫心得。不要加引號、不要加動作旁白。`

  try {
    if (state.settings.provider === 'gemini') {
      const model = getActiveModelId(state.settings)
      const isGemma = model.toLowerCase().startsWith('gemma')
      const genCfg: Record<string, unknown> = { temperature: 0.88, maxOutputTokens: 120 }
      if (model.startsWith('gemini-2.5')) {
        genCfg.thinkingConfig = { thinkingBudget: 0 }
      }
      const body: Record<string, unknown> = {
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: image.mimeType, data: image.base64 } },
            ],
          },
        ],
        generationConfig: genCfg,
      }
      if (!isGemma) {
        body.systemInstruction = {
          parts: [{ text: '你是剛看到真實外面風景的小寵物，只輸出 1 到 2 句自然台灣繁體中文短感想。' }],
        }
      }
      const url = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(
        state.settings.geminiApiKey.trim()
      )}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) return fallbackByStage[stage.id]
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
      }
      recordApiUsage({
        provider: 'gemini',
        model,
        usage: {
          promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          totalTokens:
            (data.usageMetadata?.promptTokenCount ?? 0) +
            (data.usageMetadata?.candidatesTokenCount ?? 0),
        },
        isBackground: false,
      })
      const txt =
        data.candidates?.[0]?.content?.parts
          ?.filter((p) => !p.thought && typeof p.text === 'string')
          .map((p) => p.text)
          .join(' ')
          .replace(/[*_#`"「」]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80) ?? ''
      return txt || fallbackByStage[stage.id]
    }

    const base = state.settings.compatBaseUrl.trim().replace(/\/+$/, '')
    const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.settings.compatApiKey.trim()}`,
      },
      body: JSON.stringify({
        model: getActiveModelId(state.settings),
        temperature: 0.88,
        max_tokens: 120,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
              },
            ],
          },
        ],
      }),
    })
    if (!res.ok) return fallbackByStage[stage.id]
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const txt = (data.choices?.[0]?.message?.content ?? '')
      .replace(/[*_#`"「」]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
    return txt || fallbackByStage[stage.id]
  } catch {
    return fallbackByStage[stage.id]
  }
}

export async function createPhotoOutingPostcard(params: {
  state: PetAppState
  image: ChatImage
  placeLabel: string
}): Promise<{ postcard: PostcardItem; touchHint: string; diaryNote: string }> {
  const { state, image } = params
  const now = Date.now()
  const cleanPlace =
    params.placeLabel.trim() || state.weather.current?.city || '外面某個角落'
  const weatherSnap = state.weather.current
  const weatherLabel = weatherSnap
    ? `${weatherSnap.emoji} ${weatherSnap.conditionLabel}`
    : ''

  const caption = await generateVisionOutingReaction(state, image, cleanPlace)
  const polaroidUrl = await renderPhotoPolaroid({
    photoDataUrl: image.previewUrl,
    placeLabel: cleanPlace,
    dateLabel: formatShortDate(now),
    weatherLabel,
    weatherCondition: weatherSnap?.condition,
    caption,
    petName: state.pet.name,
  })

  const postcard: PostcardItem = {
    id: uid('pc'),
    kind: 'photo_outing',
    placeLabel: cleanPlace,
    weatherLabel,
    caption,
    imageDataUrl: polaroidUrl,
    createdAt: now,
    read: true,
  }

  return {
    postcard,
    touchHint: `對方剛帶你去「${cleanPlace}」拍了外面風景合照`,
    diaryNote: `對方帶我去「${cleanPlace}」看了真實外面的風景`,
  }
}

export function buildActiveTrip(params: {
  bond: number
  snackId: SnackId
  durationMin: number
  visitedSpotIds: string[]
  nowMs?: number
}): ActiveTrip {
  const now = params.nowMs ?? Date.now()
  const spot = pickTripSpot(params.bond, params.visitedSpotIds)
  return {
    id: uid('trip'),
    spotId: spot.id,
    spotName: spot.name,
    regionLabel: spot.regionLabel,
    snackId: params.snackId,
    startedAt: now,
    returnAt: now + Math.max(1, params.durationMin) * 60_000,
    isRealGps: false,
  }
}

export function buildRealGpsTrip(params: {
  poi: RealPoiCandidate
  snackId: SnackId
  durationMin: number
  nowMs?: number
}): ActiveTrip {
  const now = params.nowMs ?? Date.now()
  const { poi } = params
  return {
    id: uid('trip'),
    spotId: `gps_${poi.osmId}`,
    spotName: poi.name,
    regionLabel: `${poi.compassDir} · ${formatDistanceLabel(poi.distanceMeters)}`,
    snackId: params.snackId,
    startedAt: now,
    returnAt: now + Math.max(1, params.durationMin) * 60_000,
    isRealGps: true,
    poiCategory: poi.category,
    distanceMeters: poi.distanceMeters,
    compassDir: poi.compassDir,
    destLat: poi.lat,
    destLon: poi.lon,
  }
}

export async function completeSoloTrip(params: {
  state: PetAppState
  trip: ActiveTrip
  recalledEarly?: boolean
}): Promise<{
  postcard: PostcardItem
  souvenir: SouvenirItem
  touchHint: string
  diaryNote: string
}> {
  const { state, trip, recalledEarly } = params
  const now = Date.now()
  const stage = getBondStage(state.pet.bond)
  const snack = SNACKS.find((s) => s.id === trip.snackId)
  const isNightNow = new Date(now).getHours() >= 19 || new Date(now).getHours() < 5

  // Resolve real GPS POI vs classic curated spot
  if (trip.isRealGps && trip.poiCategory) {
    const meta = POI_CATEGORY_META[trip.poiCategory]
    const distLabel = formatDistanceLabel(trip.distanceMeters ?? 300)
    const dirLabel = trip.compassDir ? `${trip.compassDir}方 ${distLabel}` : distLabel
    const pickedSouvenir =
      meta.souvenirs[Math.floor(Math.random() * meta.souvenirs.length)] ?? meta.souvenirs[0]

    let caption = meta.offlineLines(trip.spotName, distLabel)[stage.id]
    if (hasConfiguredKey(state.settings)) {
      // Privacy guard: NEVER send raw GPS coordinates to LLM; only public place name & category.
      const prompt = `你是「${state.pet.name}」（小貓感的小寵物），熟度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
你剛剛背著小背包帶著對方塞的「${snack?.label ?? '小點心'}」，往${dirLabel}散步去真實地點「${trip.spotName}」（類型：${meta.label}，氛圍：${meta.vibe}）逛了一圈${recalledEarly ? '，後來對方提早叫你回家你就開心跑回來了' : '回來了'}，還撿了一個「${pickedSouvenir.name}」。
請寫 1～2 句自然真誠的台灣繁體中文明信片短語（28～58 字），不要加引號與括號旁白，直接輸出正文。`
      try {
        const raw = await callLightweightText({
          settings: state.settings,
          systemPrompt: '你是剛去附近真實地點散步回來的小寵物，只輸出 1 到 2 句自然台灣繁體中文明信片短語。',
          userPrompt: prompt,
          temperature: 0.9,
          maxOutputTokens: 130,
          isBackground: true,
        })
        const clean = raw
          .replace(/[*_#`"「」]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 88)
        if (clean) caption = clean
      } catch {
        // use curated offline line
      }
    }

    const souvenir: SouvenirItem = {
      id: `gps_suv_${trip.poiCategory}_${pickedSouvenir.name}`,
      emoji: pickedSouvenir.emoji,
      name: pickedSouvenir.name,
      spotName: trip.spotName,
      obtainedAt: now,
    }

    const adaptedPalette: ScenicPalette = isNightNow
      ? {
          ...meta.palette,
          skyTop: '#1A223D',
          skyMid: '#34416B',
          skyBottom: '#6E6684',
          isNight: true,
        }
      : meta.palette

    const imageDataUrl = await renderScenicPostcard({
      palette: adaptedPalette,
      placeLabel: trip.spotName,
      regionLabel: trip.regionLabel,
      dateLabel: formatShortDate(now),
      caption,
      souvenirEmoji: pickedSouvenir.emoji,
      petName: state.pet.name,
    })

    const postcard: PostcardItem = {
      id: uid('pc'),
      kind: 'solo_trip',
      spotId: trip.spotId,
      placeLabel: trip.spotName,
      weatherLabel: trip.regionLabel,
      caption,
      imageDataUrl,
      souvenir,
      createdAt: now,
      read: false,
      isRealGps: true,
      distanceLabel: trip.regionLabel,
      destLat: trip.destLat,
      destLon: trip.destLon,
    }

    return {
      postcard,
      souvenir,
      touchHint: `剛去附近的「${trip.spotName}」散步回來，帶了${pickedSouvenir.name}`,
      diaryNote: `沿著 GPS 去附近的「${trip.spotName}」（${trip.regionLabel}）散步，帶回${pickedSouvenir.name}`,
    }
  }

  const spot = OUTING_SPOTS.find((s) => s.id === trip.spotId) ?? OUTING_SPOTS[0]

  let caption = spot.offlineLines[stage.id]
  if (hasConfiguredKey(state.settings)) {
    const prompt = `你是「${state.pet.name}」（小貓感的小寵物），熟度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
你剛剛背著小背包帶著對方塞給你的「${snack?.label ?? '小點心'}」，獨自去「${spot.name}」（${spot.vibe}）散步${recalledEarly ? '，後來對方提早叫你回家你就開心跑回來了' : '回來了'}，還撿了一個「${spot.souvenirName}」。
請寫 1～2 句自然真誠的台灣繁體中文明信片短語（28～58 字），不要加引號與括號旁白，直接輸出正文。`
    try {
      const raw = await callLightweightText({
        settings: state.settings,
        systemPrompt: '你是剛去外面散步回來的小寵物，只輸出 1 到 2 句自然台灣繁體中文明信片短語。',
        userPrompt: prompt,
        temperature: 0.9,
        maxOutputTokens: 130,
        isBackground: true,
      })
      const clean = raw
        .replace(/[*_#`"「」]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 88)
      if (clean) caption = clean
    } catch {
      // use curated offline line
    }
  }

  const souvenir: SouvenirItem = {
    id: spot.id,
    emoji: spot.souvenirEmoji,
    name: spot.souvenirName,
    spotName: spot.name,
    obtainedAt: now,
  }

  const imageDataUrl = await renderScenicPostcard({
    palette: spot.palette,
    placeLabel: spot.name,
    regionLabel: spot.regionLabel,
    dateLabel: formatShortDate(now),
    caption,
    souvenirEmoji: spot.souvenirEmoji,
    petName: state.pet.name,
  })

  const postcard: PostcardItem = {
    id: uid('pc'),
    kind: 'solo_trip',
    spotId: spot.id,
    placeLabel: spot.name,
    weatherLabel: spot.regionLabel,
    caption,
    imageDataUrl,
    souvenir,
    createdAt: now,
    read: false,
  }

  return {
    postcard,
    souvenir,
    touchHint: `剛背小背包去「${spot.name}」散步回來，帶了${spot.souvenirName}`,
    diaryNote: `背小背包去「${spot.name}」散步，撿了${spot.souvenirName}回來`,
  }
}
