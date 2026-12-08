import type { ChatImage, ChatTurn, PetAppState } from '../../types/pet'
import { MEDIA_RECONSTRUCT_PREVIEW, MEDIA_REF_PREFIX } from './defaults'

/* ==========================================================================
   Binary Blob <-> Base64 / DataURL Helpers (33% smaller IDB disk footprint)
   ========================================================================== */

export function base64ToBlob(base64: string, mimeType = 'image/jpeg'): Blob | null {
  if (typeof Blob === 'undefined' || typeof atob !== 'function') return null
  try {
    const clean = base64.replace(/\s+/g, '')
    const bin = atob(clean)
    const len = bin.length
    const bytes = new Uint8Array(len)
    for (let i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i)
    }
    return new Blob([bytes], { type: mimeType })
  } catch {
    return null
  }
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) return null
  return base64ToBlob(match[2], match[1])
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function' && typeof btoa === 'function') {
    const buf = await blob.arrayBuffer()
    const bytes = new Uint8Array(buf)
    let bin = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return btoa(bin)
  }
  return ''
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const b64 = await blobToBase64(blob)
  if (!b64) return ''
  return `data:${blob.type || 'image/jpeg'};base64,${b64}`
}

export function encodeMediaForIdb(key: string, value: string): string | Blob {
  if (typeof Blob === 'undefined') return value
  if (value.startsWith('data:')) {
    return dataUrlToBlob(value) ?? value
  }
  if (key.endsWith(':b64')) {
    return base64ToBlob(value, 'image/jpeg') ?? value
  }
  return value
}

export async function decodeMediaFromIdb(key: string, raw: unknown): Promise<string | null> {
  if (typeof raw === 'string') return raw
  if (typeof Blob !== 'undefined' && raw instanceof Blob) {
    if (key.endsWith(':b64')) {
      return await blobToBase64(raw)
    }
    return await blobToDataUrl(raw)
  }
  return null
}

/* ==========================================================================
   Media Dehydration & Hydration (Single-Turn & Full-State)
   ========================================================================== */

export function dehydrateTurnMedia(
  turn: ChatTurn,
  mediaEntries: Map<string, string>
): ChatTurn {
  if (!turn.images || turn.images.length === 0) return turn
  const lightImages: ChatImage[] = turn.images.map((img) => {
    if (!img.base64 || img.base64.startsWith(MEDIA_REF_PREFIX)) return img
    const b64Key = `img:${img.id}:b64`
    mediaEntries.set(b64Key, img.base64)

    const canonicalPreview = `data:${img.mimeType};base64,${img.base64}`
    let previewRef = MEDIA_RECONSTRUCT_PREVIEW
    if (
      img.previewUrl &&
      img.previewUrl !== canonicalPreview &&
      !img.previewUrl.startsWith(MEDIA_REF_PREFIX)
    ) {
      const prevKey = `img:${img.id}:preview`
      mediaEntries.set(prevKey, img.previewUrl)
      previewRef = `${MEDIA_REF_PREFIX}${prevKey}`
    }

    return {
      ...img,
      base64: `${MEDIA_REF_PREFIX}${b64Key}`,
      previewUrl: previewRef,
    }
  })
  return { ...turn, images: lightImages }
}

export function hydrateTurnMedia(turn: ChatTurn, mediaMap: Map<string, string>): ChatTurn {
  if (!turn.images || turn.images.length === 0) return turn
  const hydratedImages = turn.images.map((img) => {
    const base64 = img.base64.startsWith(MEDIA_REF_PREFIX)
      ? (mediaMap.get(img.base64.slice(MEDIA_REF_PREFIX.length)) ?? '')
      : img.base64
    let previewUrl = img.previewUrl
    if (previewUrl === MEDIA_RECONSTRUCT_PREVIEW) {
      previewUrl = base64 ? `data:${img.mimeType};base64,${base64}` : ''
    } else if (previewUrl.startsWith(MEDIA_REF_PREFIX)) {
      previewUrl = mediaMap.get(previewUrl.slice(MEDIA_REF_PREFIX.length)) ?? ''
    }
    return { ...img, base64, previewUrl }
  })
  return { ...turn, images: hydratedImages }
}

export function collectTurnMediaRefKeys(turns: ChatTurn[]): string[] {
  const keys: string[] = []
  for (const turn of turns) {
    for (const img of turn.images ?? []) {
      if (img.base64?.startsWith(MEDIA_REF_PREFIX)) {
        keys.push(img.base64.slice(MEDIA_REF_PREFIX.length))
      }
      if (img.previewUrl?.startsWith(MEDIA_REF_PREFIX)) {
        keys.push(img.previewUrl.slice(MEDIA_REF_PREFIX.length))
      }
    }
  }
  return keys
}

export function dehydrateStateMedia(state: PetAppState): {
  lightState: PetAppState
  mediaEntries: Map<string, string>
} {
  const mediaEntries = new Map<string, string>()
  const lightTurns = state.turns.map((turn) => dehydrateTurnMedia(turn, mediaEntries))

  const lightPostcards = state.outing.postcards.map((card) => {
    if (!card.imageDataUrl || card.imageDataUrl.startsWith(MEDIA_REF_PREFIX)) return card
    const key = `postcard:${card.id}`
    mediaEntries.set(key, card.imageDataUrl)
    return {
      ...card,
      imageDataUrl: `${MEDIA_REF_PREFIX}${key}`,
    }
  })

  return {
    lightState: {
      ...state,
      turns: lightTurns,
      outing: {
        ...state.outing,
        postcards: lightPostcards,
      },
    },
    mediaEntries,
  }
}

export function collectMediaRefKeys(state: Partial<PetAppState>): string[] {
  const keys = collectTurnMediaRefKeys(state.turns ?? [])
  for (const card of state.outing?.postcards ?? []) {
    if (card.imageDataUrl?.startsWith(MEDIA_REF_PREFIX)) {
      keys.push(card.imageDataUrl.slice(MEDIA_REF_PREFIX.length))
    }
  }
  return keys
}

export function hydrateStateMedia(
  state: PetAppState,
  mediaMap: Map<string, string>
): PetAppState {
  const hydratedTurns = state.turns.map((turn) => hydrateTurnMedia(turn, mediaMap))

  const hydratedPostcards = state.outing.postcards.map((card) => {
    if (!card.imageDataUrl.startsWith(MEDIA_REF_PREFIX)) return card
    const key = card.imageDataUrl.slice(MEDIA_REF_PREFIX.length)
    return {
      ...card,
      imageDataUrl: mediaMap.get(key) ?? '',
    }
  })

  return {
    ...state,
    turns: hydratedTurns,
    outing: {
      ...state.outing,
      postcards: hydratedPostcards,
    },
  }
}
