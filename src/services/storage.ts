import { DEFAULT_SETTINGS } from '../config/models'
import type { ChatImage, ChatTurn, PetAppState } from '../types/pet'

const DB_NAME = 'aibo_pet_db'
const DB_VERSION = 3
const STORE_NAME = 'state'
const MEDIA_STORE_NAME = 'media'
const TURNS_STORE_NAME = 'chat_turns'
const TURNS_TIME_INDEX = 'by_createdAt'
const STATE_KEY = 'main_v2'
const LEGACY_LS_KEY = 'aibo_pet_state_v1'
const CURRENT_VERSION = 5

export const MAX_STORED_TURNS = 2000
export const INITIAL_LOADED_TURNS = 80

export const MEDIA_REF_PREFIX = '__idb_media__:'
const MEDIA_RECONSTRUCT_PREVIEW = '__idb_preview_from_b64__'

let cachedDbPromise: Promise<IDBDatabase | null> | null = null
const persistedMediaKeys = new Set<string>()
let gcCounter = 0

export function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function createInitialPetState(now = Date.now()): PetAppState {
  const todayKey = getLocalDateKey(new Date(now))
  return {
    version: CURRENT_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    pet: {
      name: 'Aibo',
      ownerName: '',
      bond: 0,
      firstMetAt: now,
      lastInteractionAt: now,
      lastChatAt: now,
      totalChats: 0,
      totalPets: 0,
      totalSnacks: 0,
      pendingTouchHint: null,
      activeExpression: 'default',
    },
    memories: [],
    turns: [],
    weather: {
      current: null,
      manualCity: '',
      accessoryMode: 'auto',
    },
    hydration: {
      dateKey: todayKey,
      todayMl: 0,
      goalMl: 2000,
      cupsToday: 0,
      lastDrinkAt: null,
      logs: [],
      history: {},
      streakDays: 0,
    },
    pomodoro: {
      dateKey: todayKey,
      todaySessions: 0,
      todayMinutes: 0,
      focusPresetMin: 25,
      breakPresetMin: 5,
      streakDays: 0,
      logs: [],
    },
    sleep: {
      isSleeping: false,
      sleepStartedAt: null,
      sessions: [],
    },
    diary: [],
    dailyLogs: {},
    outing: {
      activeTrip: null,
      postcards: [],
      souvenirs: [],
      visitedSpotIds: [],
    },
    gomokuStats: { userWins: 0, aiboWins: 0, draws: 0 },
    chessStats: { userWins: 0, aiboWins: 0, draws: 0 },
    wishlist: [
      {
        id: 'wish_seed_sunset',
        text: '想跟你一起看一次海邊的夕陽',
        owner: 'aibo',
        done: false,
        createdAt: now,
      },
      {
        id: 'wish_seed_boardgame',
        text: '想安安靜靜跟你下完一盤棋',
        owner: 'aibo',
        done: false,
        createdAt: now - 1000,
      },
    ],
    resonance: {
      unansweredProactiveCount: 0,
      proactiveHistory: {},
    },
    chatArchives: [],
  }
}

export function pruneDailyLogs(
  rawLogs: Record<string, PetAppState['dailyLogs'][string]> | undefined
): PetAppState['dailyLogs'] {
  if (!rawLogs || typeof rawLogs !== 'object') return {}
  const keys = Object.keys(rawLogs)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort()
    .slice(-7)
  const out: PetAppState['dailyLogs'] = {}
  for (const k of keys) {
    const item = rawLogs[k]
    if (!item || typeof item !== 'object') continue
    out[k] = {
      dateKey: k,
      chatCount: Number(item.chatCount) || 0,
      photosShared: Number(item.photosShared) || 0,
      petsToday: Number(item.petsToday) || 0,
      overlayPetsToday: Number(item.overlayPetsToday) || 0,
      snacksToday: Array.isArray(item.snacksToday) ? item.snacksToday.slice(-12) : [],
      overlaySnacksToday: Number(item.overlaySnacksToday) || 0,
      gomokuPlayed: Number(item.gomokuPlayed) || 0,
      gomokuUserWins: Number(item.gomokuUserWins) || 0,
      gomokuPetWins: Number(item.gomokuPetWins) || 0,
      stageUpTo: item.stageUpTo,
      weatherSummary: typeof item.weatherSummary === 'string' ? item.weatherSummary : undefined,
      outingsToday: Array.isArray(item.outingsToday) ? item.outingsToday.slice(-6) : undefined,
      wishesDoneToday: Array.isArray(item.wishesDoneToday)
        ? item.wishesDoneToday.slice(-4)
        : undefined,
      openedAt: typeof item.openedAt === 'number' ? item.openedAt : undefined,
    }
  }
  return out
}

export function mergeWithDefaults(raw: Partial<PetAppState> | null | undefined): PetAppState {
  const base = createInitialPetState()
  if (!raw || typeof raw !== 'object') return base

  const todayKey = getLocalDateKey()
  const rawHydration = raw.hydration
  const preservedHistory: Record<string, number> = {
    ...(rawHydration?.history && typeof rawHydration.history === 'object'
      ? rawHydration.history
      : {}),
  }
  if (rawHydration?.dateKey && rawHydration.dateKey !== todayKey && rawHydration.todayMl > 0) {
    preservedHistory[rawHydration.dateKey] = rawHydration.todayMl
  }
  const hydration =
    rawHydration && rawHydration.dateKey === todayKey
      ? {
          ...base.hydration,
          ...rawHydration,
          logs: Array.isArray(rawHydration.logs) ? rawHydration.logs : [],
          history: preservedHistory,
          streakDays: Number(rawHydration.streakDays) || 0,
        }
      : {
          ...base.hydration,
          goalMl: rawHydration?.goalMl ?? base.hydration.goalMl,
          history: preservedHistory,
          streakDays: Number(rawHydration?.streakDays) || 0,
          lastGoalDate: rawHydration?.lastGoalDate,
          dateKey: todayKey,
        }

  const rawPomodoro = raw.pomodoro
  const pomodoro =
    rawPomodoro && rawPomodoro.dateKey === todayKey
      ? {
          ...base.pomodoro,
          ...rawPomodoro,
          breakPresetMin: rawPomodoro.breakPresetMin ?? base.pomodoro.breakPresetMin,
          logs: Array.isArray(rawPomodoro.logs) ? rawPomodoro.logs : [],
          streakDays: Number(rawPomodoro.streakDays) || 0,
        }
      : {
          ...base.pomodoro,
          focusPresetMin: rawPomodoro?.focusPresetMin ?? base.pomodoro.focusPresetMin,
          breakPresetMin: rawPomodoro?.breakPresetMin ?? base.pomodoro.breakPresetMin,
          streakDays: Number(rawPomodoro?.streakDays) || 0,
          lastActiveDate: rawPomodoro?.lastActiveDate,
          dateKey: todayKey,
        }

  const rawSleep = raw.sleep
  const sleep =
    rawSleep && typeof rawSleep === 'object'
      ? {
          isSleeping: Boolean(rawSleep.isSleeping && typeof rawSleep.sleepStartedAt === 'number'),
          sleepStartedAt: typeof rawSleep.sleepStartedAt === 'number' ? rawSleep.sleepStartedAt : null,
          sessions: Array.isArray(rawSleep.sessions) ? rawSleep.sessions.slice(0, 30) : [],
          lastConsolidatedAt:
            typeof rawSleep.lastConsolidatedAt === 'number' ? rawSleep.lastConsolidatedAt : undefined,
        }
      : base.sleep

  const rawOuting = raw.outing
  const outing =
    rawOuting && typeof rawOuting === 'object'
      ? {
          activeTrip: rawOuting.activeTrip ?? null,
          postcards: Array.isArray(rawOuting.postcards) ? rawOuting.postcards.slice(0, 24) : [],
          souvenirs: Array.isArray(rawOuting.souvenirs) ? rawOuting.souvenirs.slice(0, 60) : [],
          visitedSpotIds: Array.isArray(rawOuting.visitedSpotIds) ? rawOuting.visitedSpotIds : [],
        }
      : base.outing

  const gomokuStats =
    raw.gomokuStats && typeof raw.gomokuStats === 'object'
      ? {
          userWins: Number(raw.gomokuStats.userWins) || 0,
          aiboWins: Number(raw.gomokuStats.aiboWins) || 0,
          draws: Number(raw.gomokuStats.draws) || 0,
        }
      : base.gomokuStats

  const chessStats =
    raw.chessStats && typeof raw.chessStats === 'object'
      ? {
          userWins: Number(raw.chessStats.userWins) || 0,
          aiboWins: Number(raw.chessStats.aiboWins) || 0,
          draws: Number(raw.chessStats.draws) || 0,
        }
      : base.chessStats

  const wishlist = Array.isArray(raw.wishlist) ? raw.wishlist.slice(0, 50) : base.wishlist

  return {
    version: CURRENT_VERSION,
    settings: {
      ...base.settings,
      ...(raw.settings ?? {}),
    },
    pet: {
      ...base.pet,
      ...(raw.pet ?? {}),
      lastChatAt:
        typeof raw.pet?.lastChatAt === 'number'
          ? raw.pet.lastChatAt
          : typeof raw.pet?.lastInteractionAt === 'number'
            ? raw.pet.lastInteractionAt
            : base.pet.lastChatAt,
      pendingTouchHint: raw.pet?.pendingTouchHint ?? null,
    },
    memories: Array.isArray(raw.memories) ? raw.memories : [],
    turns: Array.isArray(raw.turns)
      ? raw.turns.filter((t) => !t.isPending).slice(-MAX_STORED_TURNS)
      : [],
    weather: {
      ...base.weather,
      ...(raw.weather ?? {}),
    },
    hydration,
    pomodoro,
    sleep,
    diary: Array.isArray(raw.diary) ? raw.diary.slice(0, 30) : [],
    dailyLogs: pruneDailyLogs(raw.dailyLogs),
    outing,
    gomokuStats,
    chessStats,
    wishlist,
    resonance:
      raw.resonance && typeof raw.resonance === 'object'
        ? {
            ...base.resonance,
            ...raw.resonance,
            proactiveHistory:
              raw.resonance.proactiveHistory && typeof raw.resonance.proactiveHistory === 'object'
                ? raw.resonance.proactiveHistory
                : {},
          }
        : base.resonance,
    chatArchives: Array.isArray(raw.chatArchives) ? raw.chatArchives.slice(0, 30) : [],
  }
}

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

function encodeMediaForIdb(key: string, value: string): string | Blob {
  if (typeof Blob === 'undefined') return value
  if (value.startsWith('data:')) {
    return dataUrlToBlob(value) ?? value
  }
  if (key.endsWith(':b64')) {
    return base64ToBlob(value, 'image/jpeg') ?? value
  }
  return value
}

async function decodeMediaFromIdb(key: string, raw: unknown): Promise<string | null> {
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

/**
 * Separates heavy base64 / dataURL payloads from `PetAppState` into an independent media map.
 * Deduplicates `ChatImage.previewUrl` when it matches `data:<mime>;base64,<base64>` (50% savings).
 */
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

/**
 * Collects all media reference keys present in a dehydrated state snapshot.
 */
export function collectMediaRefKeys(state: Partial<PetAppState>): string[] {
  const keys = collectTurnMediaRefKeys(state.turns ?? [])
  for (const card of state.outing?.postcards ?? []) {
    if (card.imageDataUrl?.startsWith(MEDIA_REF_PREFIX)) {
      keys.push(card.imageDataUrl.slice(MEDIA_REF_PREFIX.length))
    }
  }
  return keys
}

/**
 * Restores media references back into full in-memory strings.
 * Seamlessly preserves legacy inline base64 / dataURL values when no ref prefix is present.
 */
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

/* ==========================================================================
   IndexedDB v3 Connection & Helpers
   ========================================================================== */

let turnsOpQueue: Promise<void> = Promise.resolve()

function enqueueTurnsOp(op: () => Promise<void>): Promise<void> {
  const next = turnsOpQueue.then(op, op)
  turnsOpQueue = next.catch(() => {})
  return next
}

export function resetStorageCacheForTests(): void {
  cachedDbPromise = null
  persistedMediaKeys.clear()
  gcCounter = 0
  turnsOpQueue = Promise.resolve()
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (cachedDbPromise) return cachedDbPromise

  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME)
        }
        if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
          db.createObjectStore(MEDIA_STORE_NAME)
        }
        if (!db.objectStoreNames.contains(TURNS_STORE_NAME)) {
          const turnStore = db.createObjectStore(TURNS_STORE_NAME, { keyPath: 'id' })
          turnStore.createIndex(TURNS_TIME_INDEX, 'createdAt', { unique: false })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onclose = () => {
          cachedDbPromise = null
          persistedMediaKeys.clear()
        }
        db.onversionchange = () => {
          db.close()
          cachedDbPromise = null
          persistedMediaKeys.clear()
        }
        resolve(db)
      }
      req.onerror = () => {
        cachedDbPromise = null
        resolve(null)
      }
    } catch {
      cachedDbPromise = null
      resolve(null)
    }
  })
  return cachedDbPromise
}

async function fetchMediaMapFromDb(
  db: IDBDatabase,
  refKeys: string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (refKeys.length === 0 || !db.objectStoreNames.contains(MEDIA_STORE_NAME)) return out

  const rawEntries = await new Promise<Array<[string, unknown]>>((resolve) => {
    const collected: Array<[string, unknown]> = []
    const tx = db.transaction(MEDIA_STORE_NAME, 'readonly')
    const store = tx.objectStore(MEDIA_STORE_NAME)
    for (const key of refKeys) {
      const req = store.get(key)
      req.onsuccess = () => {
        if (req.result !== undefined && req.result !== null) {
          collected.push([key, req.result])
          persistedMediaKeys.add(key)
        }
      }
    }
    tx.oncomplete = () => resolve(collected)
    tx.onerror = () => resolve(collected)
  })

  for (const [key, raw] of rawEntries) {
    const decoded = await decodeMediaFromIdb(key, raw)
    if (decoded) out.set(key, decoded)
  }
  return out
}

export function loadPetStateSyncFallback(): PetAppState {
  if (typeof window === 'undefined') return createInitialPetState()
  try {
    const raw = window.localStorage.getItem(LEGACY_LS_KEY)
    if (!raw) return createInitialPetState()
    return mergeWithDefaults(JSON.parse(raw) as Partial<PetAppState>)
  } catch {
    return createInitialPetState()
  }
}

/* ==========================================================================
   Incremental Chat Turns Store API (IndexedDB v3, O(1) writes & pagination)
   ========================================================================== */

/**
 * O(1) immediate persistence for a single chat turn (sent message, completed AI reply, or star toggle).
 * Runs in < 2ms without rewriting PetAppState, preventing message loss if WebView is killed.
 */
export async function upsertChatTurnAsync(turn: ChatTurn): Promise<void> {
  if (turn.isPending) return
  return enqueueTurnsOp(async () => {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(TURNS_STORE_NAME)) return

    const mediaEntries = new Map<string, string>()
    const lightTurn = dehydrateTurnMedia(turn, mediaEntries)
    const hasMediaStore = db.objectStoreNames.contains(MEDIA_STORE_NAME)

    try {
      await new Promise<void>((resolve, reject) => {
        const stores = hasMediaStore ? [TURNS_STORE_NAME, MEDIA_STORE_NAME] : [TURNS_STORE_NAME]
        const tx = db.transaction(stores, 'readwrite')
        if (hasMediaStore) {
          const mediaStore = tx.objectStore(MEDIA_STORE_NAME)
          for (const [k, v] of mediaEntries.entries()) {
            if (!persistedMediaKeys.has(k)) {
              mediaStore.put(encodeMediaForIdb(k, v), k)
            }
          }
        }
        tx.objectStore(TURNS_STORE_NAME).put(lightTurn)
        tx.oncomplete = () => {
          for (const k of mediaEntries.keys()) persistedMediaKeys.add(k)
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      })
    } catch {
      // non-fatal; meta fallback still protects state
    }
  })
}

/**
 * Replaces the `chat_turns` store cleanly (used on v2->v3 migration, backup restore, or archive).
 * Retains up to `MAX_STORED_TURNS` (2,000) newest non-pending turns.
 */
export async function syncChatTurnsStoreAsync(turns: ChatTurn[]): Promise<void> {
  return enqueueTurnsOp(async () => {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(TURNS_STORE_NAME)) return

    const cleanTurns = turns.filter((t) => !t.isPending).slice(-MAX_STORED_TURNS)
    const mediaEntries = new Map<string, string>()
    const lightTurns = cleanTurns.map((t) => dehydrateTurnMedia(t, mediaEntries))
    const hasMediaStore = db.objectStoreNames.contains(MEDIA_STORE_NAME)

    try {
      await new Promise<void>((resolve, reject) => {
        const stores = hasMediaStore ? [TURNS_STORE_NAME, MEDIA_STORE_NAME] : [TURNS_STORE_NAME]
        const tx = db.transaction(stores, 'readwrite')
        const turnStore = tx.objectStore(TURNS_STORE_NAME)
        turnStore.clear()
        for (const lt of lightTurns) {
          turnStore.put(lt)
        }
        if (hasMediaStore) {
          const mediaStore = tx.objectStore(MEDIA_STORE_NAME)
          for (const [k, v] of mediaEntries.entries()) {
            if (!persistedMediaKeys.has(k)) {
              mediaStore.put(encodeMediaForIdb(k, v), k)
            }
          }
        }
        tx.oncomplete = () => {
          for (const k of mediaEntries.keys()) persistedMediaKeys.add(k)
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      })
    } catch {
      // ignore
    }
  })
}

export async function clearChatTurnsAsync(): Promise<void> {
  return enqueueTurnsOp(async () => {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(TURNS_STORE_NAME)) return
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(TURNS_STORE_NAME, 'readwrite')
        tx.objectStore(TURNS_STORE_NAME).clear()
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      })
    } catch {
      // ignore
    }
  })
}

/**
 * Loads the latest `limit` chat turns from `chat_turns` store in ascending chronological order,
 * together with the total stored turn count for seamless pagination.
 */
export async function loadRecentChatTurnsAsync(
  limit = INITIAL_LOADED_TURNS
): Promise<{ turns: ChatTurn[]; totalCount: number }> {
  const db = await openDb()
  if (!db || !db.objectStoreNames.contains(TURNS_STORE_NAME)) {
    return { turns: [], totalCount: 0 }
  }

  try {
    const { rawTurns, totalCount } = await new Promise<{
      rawTurns: ChatTurn[]
      totalCount: number
    }>((resolve) => {
      const tx = db.transaction(TURNS_STORE_NAME, 'readonly')
      const store = tx.objectStore(TURNS_STORE_NAME)
      const countReq = store.count()
      const idx = store.index(TURNS_TIME_INDEX)
      const collected: ChatTurn[] = []
      let total = 0

      countReq.onsuccess = () => {
        total = Number(countReq.result) || 0
      }

      const cursorReq = idx.openCursor(null, 'prev')
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor || collected.length >= limit) return
        collected.push(cursor.value as ChatTurn)
        cursor.continue()
      }

      tx.oncomplete = () => resolve({ rawTurns: collected.reverse(), totalCount: total })
      tx.onerror = () => resolve({ rawTurns: collected.reverse(), totalCount: total })
    })

    if (rawTurns.length === 0) return { turns: [], totalCount }
    const refKeys = collectTurnMediaRefKeys(rawTurns)
    const mediaMap = await fetchMediaMapFromDb(db, refKeys)
    return {
      turns: rawTurns.map((t) => hydrateTurnMedia(t, mediaMap)),
      totalCount,
    }
  } catch {
    return { turns: [], totalCount: 0 }
  }
}

/**
 * Paginates older chat turns at or before `beforeCreatedAt` (ascending chronological order),
 * excluding already-loaded turn IDs so turns sharing the exact same millisecond are never skipped.
 */
export async function loadOlderChatTurnsAsync(
  beforeCreatedAt: number,
  limit = 50,
  excludeIds?: Set<string>
): Promise<{ turns: ChatTurn[]; hasMore: boolean }> {
  const db = await openDb()
  if (!db || !db.objectStoreNames.contains(TURNS_STORE_NAME)) {
    return { turns: [], hasMore: false }
  }

  try {
    const { rawTurns, hasMore } = await new Promise<{ rawTurns: ChatTurn[]; hasMore: boolean }>(
      (resolve) => {
        const tx = db.transaction(TURNS_STORE_NAME, 'readonly')
        const idx = tx.objectStore(TURNS_STORE_NAME).index(TURNS_TIME_INDEX)
        const openUpper = !excludeIds || excludeIds.size === 0
        const range = IDBKeyRange.upperBound(beforeCreatedAt, openUpper)
        const collected: ChatTurn[] = []
        let more = false

        const cursorReq = idx.openCursor(range, 'prev')
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result
          if (!cursor) return
          const turn = cursor.value as ChatTurn
          if (excludeIds?.has(turn.id)) {
            cursor.continue()
            return
          }
          if (collected.length >= limit) {
            more = true
            return
          }
          collected.push(turn)
          cursor.continue()
        }

        tx.oncomplete = () => resolve({ rawTurns: collected.reverse(), hasMore: more })
        tx.onerror = () => resolve({ rawTurns: collected.reverse(), hasMore: more })
      }
    )

    if (rawTurns.length === 0) return { turns: [], hasMore: false }
    const refKeys = collectTurnMediaRefKeys(rawTurns)
    const mediaMap = await fetchMediaMapFromDb(db, refKeys)
    return {
      turns: rawTurns.map((t) => hydrateTurnMedia(t, mediaMap)),
      hasMore,
    }
  } catch {
    return { turns: [], hasMore: false }
  }
}

/**
 * Loads ALL stored turns from `chat_turns` (for full backup export & complete math memory rebuild).
 */
export async function loadAllChatTurnsAsync(): Promise<ChatTurn[]> {
  const db = await openDb()
  if (!db || !db.objectStoreNames.contains(TURNS_STORE_NAME)) return []
  try {
    const rawTurns = await new Promise<ChatTurn[]>((resolve) => {
      const tx = db.transaction(TURNS_STORE_NAME, 'readonly')
      const idx = tx.objectStore(TURNS_STORE_NAME).index(TURNS_TIME_INDEX)
      const req = idx.getAll()
      req.onsuccess = () => resolve((req.result as ChatTurn[]) ?? [])
      req.onerror = () => resolve([])
    })
    if (rawTurns.length === 0) return []
    const refKeys = collectTurnMediaRefKeys(rawTurns)
    const mediaMap = await fetchMediaMapFromDb(db, refKeys)
    return rawTurns.map((t) => hydrateTurnMedia(t, mediaMap))
  } catch {
    return []
  }
}

/**
 * Loads all starred assistant turns across the entire `chat_turns` store together with
 * their immediately preceding user turn so liked voice pairs & Notebook work past 80 turns.
 */
export async function loadLikedChatTurnsAsync(): Promise<ChatTurn[]> {
  const db = await openDb()
  if (!db || !db.objectStoreNames.contains(TURNS_STORE_NAME)) return []
  try {
    const rawTurns = await new Promise<ChatTurn[]>((resolve) => {
      const tx = db.transaction(TURNS_STORE_NAME, 'readonly')
      const idx = tx.objectStore(TURNS_STORE_NAME).index(TURNS_TIME_INDEX)
      const req = idx.getAll()
      req.onsuccess = () => resolve((req.result as ChatTurn[]) ?? [])
      req.onerror = () => resolve([])
    })
    if (rawTurns.length === 0) return []
    const neededIndices = new Set<number>()
    for (let i = 0; i < rawTurns.length; i++) {
      const t = rawTurns[i]
      if (t.role === 'assistant' && t.liked && !t.isError && !t.isPending) {
        neededIndices.add(i)
        for (let j = i - 1; j >= 0; j--) {
          if (rawTurns[j].role === 'user') {
            neededIndices.add(j)
            break
          }
        }
      }
    }
    if (neededIndices.size === 0) return []
    const subset = Array.from(neededIndices)
      .sort((a, b) => a - b)
      .map((idx) => rawTurns[idx])
    const refKeys = collectTurnMediaRefKeys(subset)
    const mediaMap = await fetchMediaMapFromDb(db, refKeys)
    return subset.map((t) => hydrateTurnMedia(t, mediaMap))
  } catch {
    return []
  }
}

/* ==========================================================================
   Main State Hydration & Persistence (v3 Split Meta + Turns + Blob Media)
   ========================================================================== */

export async function loadPetStateWithMetaAsync(): Promise<{
  state: PetAppState
  totalStoredTurns: number
}> {
  const db = await openDb()
  if (db) {
    try {
      const persisted = await new Promise<Partial<PetAppState> | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const req = tx.objectStore(STORE_NAME).get(STATE_KEY)
        req.onsuccess = () => resolve((req.result as Partial<PetAppState>) ?? null)
        req.onerror = () => resolve(null)
      })

      if (persisted) {
        const merged = mergeWithDefaults(persisted)
        const hasTurnsStore = db.objectStoreNames.contains(TURNS_STORE_NAME)
        let totalStoredTurns = merged.turns.length

        if (hasTurnsStore) {
          const recent = await loadRecentChatTurnsAsync(INITIAL_LOADED_TURNS)
          if (recent.totalCount > 0) {
            // Hydrate postcards from media store; turns are already hydrated by loadRecentChatTurnsAsync
            const postcardKeys = collectMediaRefKeys({ outing: merged.outing })
            const mediaMap = await fetchMediaMapFromDb(db, postcardKeys)
            const hydratedMeta = hydrateStateMedia({ ...merged, turns: [] }, mediaMap)
            return {
              state: { ...hydratedMeta, turns: recent.turns },
              totalStoredTurns: recent.totalCount,
            }
          }
          // Auto-migrate legacy v2 inline turns into dedicated v3 `chat_turns` store
          const refKeys = collectMediaRefKeys(merged)
          const mediaMap = await fetchMediaMapFromDb(db, refKeys)
          const fullState = hydrateStateMedia(merged, mediaMap)
          if (fullState.turns.length > 0) {
            totalStoredTurns = fullState.turns.length
            await syncChatTurnsStoreAsync(fullState.turns)
          }
          return { state: fullState, totalStoredTurns }
        }

        const refKeys = collectMediaRefKeys(merged)
        const mediaMap = await fetchMediaMapFromDb(db, refKeys)
        return { state: hydrateStateMedia(merged, mediaMap), totalStoredTurns }
      }
    } catch {
      // fall through to legacy localStorage
    }
  }
  const fallback = loadPetStateSyncFallback()
  return { state: fallback, totalStoredTurns: fallback.turns.length }
}

export async function loadPetStateAsync(): Promise<PetAppState> {
  const res = await loadPetStateWithMetaAsync()
  return res.state
}

export async function savePetStateAsync(
  state: PetAppState,
  options?: { syncTurns?: boolean }
): Promise<void> {
  const cleanState: PetAppState = {
    ...state,
    version: CURRENT_VERSION,
    turns: state.turns.filter((t) => !t.isPending).slice(-MAX_STORED_TURNS),
    sleep: {
      ...state.sleep,
      sessions: state.sleep.sessions.slice(0, 30),
    },
    diary: state.diary.slice(0, 30),
    dailyLogs: pruneDailyLogs(state.dailyLogs),
    outing: {
      ...state.outing,
      postcards: state.outing.postcards.slice(0, 24),
      souvenirs: state.outing.souvenirs.slice(0, 60),
    },
  }

  const db = await openDb()
  if (db) {
    try {
      const hasMediaStore = db.objectStoreNames.contains(MEDIA_STORE_NAME)
      const hasTurnsStore = db.objectStoreNames.contains(TURNS_STORE_NAME)

      if (hasTurnsStore && options?.syncTurns) {
        await syncChatTurnsStoreAsync(cleanState.turns)
      }

      if (hasMediaStore) {
        // Store postcards & meta cleanly without embedding full turns[] inside main_v2 when v3 turns store exists
        const metaTarget: PetAppState = hasTurnsStore
          ? { ...cleanState, turns: [] }
          : cleanState
        const { lightState, mediaEntries } = dehydrateStateMedia(metaTarget)

        // If v3 turns store exists, make sure GC never deletes media still referenced by older turns in chat_turns
        let allReferencedMediaKeys: Set<string> | null = null
        const shouldGc =
          persistedMediaKeys.size > mediaEntries.size + 40 || ++gcCounter % 25 === 0
        if (shouldGc && hasTurnsStore) {
          const storedTurns = await new Promise<ChatTurn[]>((resolve) => {
            const tx = db.transaction(TURNS_STORE_NAME, 'readonly')
            const req = tx.objectStore(TURNS_STORE_NAME).getAll()
            req.onsuccess = () => resolve((req.result as ChatTurn[]) ?? [])
            req.onerror = () => resolve([])
          })
          allReferencedMediaKeys = new Set<string>([
            ...mediaEntries.keys(),
            ...collectTurnMediaRefKeys(storedTurns),
          ])
        }

        const newKeysToWrite: Array<[string, string]> = []
        for (const [k, v] of mediaEntries.entries()) {
          if (!persistedMediaKeys.has(k)) {
            newKeysToWrite.push([k, v])
          }
        }

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([STORE_NAME, MEDIA_STORE_NAME], 'readwrite')
          const stateStore = tx.objectStore(STORE_NAME)
          const mediaStore = tx.objectStore(MEDIA_STORE_NAME)

          for (const [k, v] of newKeysToWrite) {
            mediaStore.put(encodeMediaForIdb(k, v), k)
          }

          if (shouldGc) {
            const keepSet = allReferencedMediaKeys ?? new Set(mediaEntries.keys())
            const keysReq = mediaStore.getAllKeys()
            keysReq.onsuccess = () => {
              for (const rawKey of keysReq.result) {
                const key = String(rawKey)
                if (!keepSet.has(key)) {
                  mediaStore.delete(key)
                  persistedMediaKeys.delete(key)
                }
              }
            }
          }

          stateStore.put(lightState, STATE_KEY)
          tx.oncomplete = () => {
            for (const [k] of newKeysToWrite) persistedMediaKeys.add(k)
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        })
        return
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).put(cleanState, STATE_KEY)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
      return
    } catch {
      // fallback to localStorage
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const compactFallback: PetAppState = {
        ...cleanState,
        turns: cleanState.turns.slice(-60).map((t) => ({ ...t, images: undefined })),
        outing: {
          ...cleanState.outing,
          postcards: cleanState.outing.postcards.slice(0, 6),
        },
      }
      window.localStorage.setItem(LEGACY_LS_KEY, JSON.stringify(compactFallback))
    } catch {
      // ignore quota errors
    }
  }
}

export async function clearPetStorageAsync(): Promise<void> {
  await enqueueTurnsOp(async () => {
    persistedMediaKeys.clear()
    const db = await openDb()
    if (db) {
      try {
        const stores = [STORE_NAME]
        if (db.objectStoreNames.contains(MEDIA_STORE_NAME)) stores.push(MEDIA_STORE_NAME)
        if (db.objectStoreNames.contains(TURNS_STORE_NAME)) stores.push(TURNS_STORE_NAME)
        await new Promise<void>((resolve) => {
          const tx = db.transaction(stores, 'readwrite')
          tx.objectStore(STORE_NAME).delete(STATE_KEY)
          if (db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
            tx.objectStore(MEDIA_STORE_NAME).clear()
          }
          if (db.objectStoreNames.contains(TURNS_STORE_NAME)) {
            tx.objectStore(TURNS_STORE_NAME).clear()
          }
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
        })
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(LEGACY_LS_KEY)
      } catch {
        // ignore
      }
    }
  })
}

export function exportPetBackupJson(state: PetAppState): string {
  const safeCopy: PetAppState = {
    ...state,
    settings: {
      ...state.settings,
      geminiApiKey: '',
      compatApiKey: '',
    },
    turns: state.turns.filter((t) => !t.isPending),
  }
  return JSON.stringify(safeCopy, null, 2)
}

/**
 * Full backup export that pulls all historical turns from IndexedDB v3 `chat_turns`
 * so paginated older turns are never omitted from user backups.
 */
export async function exportPetBackupJsonAsync(state: PetAppState): Promise<string> {
  const storedTurns = await loadAllChatTurnsAsync()
  const mergedTurns = storedTurns.length >= state.turns.length ? storedTurns : state.turns
  return exportPetBackupJson({ ...state, turns: mergedTurns })
}

export function parsePetBackupJson(
  rawText: string,
  currentSettings: PetAppState['settings']
): PetAppState {
  const parsed = JSON.parse(rawText) as Partial<PetAppState>
  if (!parsed || typeof parsed !== 'object' || !parsed.pet) {
    throw new Error('備份檔格式不正確，找不到 Aibo 的資料。')
  }
  const merged = mergeWithDefaults(parsed)
  merged.settings = {
    ...merged.settings,
    geminiApiKey: merged.settings.geminiApiKey || currentSettings.geminiApiKey,
    compatApiKey: merged.settings.compatApiKey || currentSettings.compatApiKey,
  }
  return merged
}
