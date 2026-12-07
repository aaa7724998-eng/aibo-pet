import { DEFAULT_SETTINGS } from '../config/models'
import type { ChatImage, PetAppState } from '../types/pet'

const DB_NAME = 'aibo_pet_db'
const DB_VERSION = 2
const STORE_NAME = 'state'
const MEDIA_STORE_NAME = 'media'
const STATE_KEY = 'main_v2'
const LEGACY_LS_KEY = 'aibo_pet_state_v1'
const CURRENT_VERSION = 4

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
      ? raw.turns.filter((t) => !t.isPending).slice(-120)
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
    resonance: {
      ...(base.resonance ?? {}),
      ...(raw.resonance ?? {}),
    },
    chatArchives: Array.isArray(raw.chatArchives) ? raw.chatArchives.slice(0, 30) : [],
  }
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

  const lightTurns = state.turns.map((turn) => {
    if (!turn.images || turn.images.length === 0) return turn
    const lightImages: ChatImage[] = turn.images.map((img) => {
      if (!img.base64 || img.base64.startsWith(MEDIA_REF_PREFIX)) return img
      const b64Key = `img:${img.id}:b64`
      mediaEntries.set(b64Key, img.base64)

      const canonicalPreview = `data:${img.mimeType};base64,${img.base64}`
      let previewRef = MEDIA_RECONSTRUCT_PREVIEW
      if (img.previewUrl && img.previewUrl !== canonicalPreview && !img.previewUrl.startsWith(MEDIA_REF_PREFIX)) {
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
  })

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
  const keys: string[] = []
  for (const turn of state.turns ?? []) {
    for (const img of turn.images ?? []) {
      if (img.base64?.startsWith(MEDIA_REF_PREFIX)) {
        keys.push(img.base64.slice(MEDIA_REF_PREFIX.length))
      }
      if (img.previewUrl?.startsWith(MEDIA_REF_PREFIX)) {
        keys.push(img.previewUrl.slice(MEDIA_REF_PREFIX.length))
      }
    }
  }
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
  const hydratedTurns = state.turns.map((turn) => {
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
  })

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

export function resetStorageCacheForTests(): void {
  cachedDbPromise = null
  persistedMediaKeys.clear()
  gcCounter = 0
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

export async function loadPetStateAsync(): Promise<PetAppState> {
  const db = await openDb()
  if (db) {
    try {
      const hasMediaStore = db.objectStoreNames.contains(MEDIA_STORE_NAME)
      const storeNames = hasMediaStore ? [STORE_NAME, MEDIA_STORE_NAME] : [STORE_NAME]
      const persisted = await new Promise<Partial<PetAppState> | null>((resolve) => {
        const tx = db.transaction(storeNames, 'readonly')
        const req = tx.objectStore(STORE_NAME).get(STATE_KEY)
        req.onsuccess = () => resolve((req.result as Partial<PetAppState>) ?? null)
        req.onerror = () => resolve(null)
      })

      if (persisted) {
        const merged = mergeWithDefaults(persisted)
        const refKeys = collectMediaRefKeys(merged)
        if (hasMediaStore && refKeys.length > 0) {
          const mediaMap = await new Promise<Map<string, string>>((resolve) => {
            const out = new Map<string, string>()
            const tx = db.transaction(MEDIA_STORE_NAME, 'readonly')
            const store = tx.objectStore(MEDIA_STORE_NAME)
            for (const key of refKeys) {
              const req = store.get(key)
              req.onsuccess = () => {
                if (typeof req.result === 'string') {
                  out.set(key, req.result)
                  persistedMediaKeys.add(key)
                }
              }
            }
            tx.oncomplete = () => resolve(out)
            tx.onerror = () => resolve(out)
          })
          return hydrateStateMedia(merged, mediaMap)
        }
        return merged
      }
    } catch {
      // fall through to legacy localStorage
    }
  }
  return loadPetStateSyncFallback()
}

export async function savePetStateAsync(state: PetAppState): Promise<void> {
  const cleanState: PetAppState = {
    ...state,
    version: CURRENT_VERSION,
    turns: state.turns.filter((t) => !t.isPending).slice(-120),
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
      if (hasMediaStore) {
        const { lightState, mediaEntries } = dehydrateStateMedia(cleanState)
        const newKeysToWrite: Array<[string, string]> = []
        for (const [k, v] of mediaEntries.entries()) {
          if (!persistedMediaKeys.has(k)) {
            newKeysToWrite.push([k, v])
          }
        }

        const shouldGc =
          persistedMediaKeys.size > mediaEntries.size || (++gcCounter % 20 === 0)

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([STORE_NAME, MEDIA_STORE_NAME], 'readwrite')
          const stateStore = tx.objectStore(STORE_NAME)
          const mediaStore = tx.objectStore(MEDIA_STORE_NAME)

          for (const [k, v] of newKeysToWrite) {
            mediaStore.put(v, k)
          }

          if (shouldGc) {
            const keysReq = mediaStore.getAllKeys()
            keysReq.onsuccess = () => {
              for (const rawKey of keysReq.result) {
                const key = String(rawKey)
                if (!mediaEntries.has(key)) {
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
  persistedMediaKeys.clear()
  const db = await openDb()
  if (db) {
    try {
      const hasMediaStore = db.objectStoreNames.contains(MEDIA_STORE_NAME)
      const stores = hasMediaStore ? [STORE_NAME, MEDIA_STORE_NAME] : [STORE_NAME]
      await new Promise<void>((resolve) => {
        const tx = db.transaction(stores, 'readwrite')
        tx.objectStore(STORE_NAME).delete(STATE_KEY)
        if (hasMediaStore) {
          tx.objectStore(MEDIA_STORE_NAME).clear()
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

export function parsePetBackupJson(rawText: string, currentSettings: PetAppState['settings']): PetAppState {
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
