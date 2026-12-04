import { DEFAULT_SETTINGS } from '../config/models'
import type { PetAppState } from '../types/pet'

const DB_NAME = 'aibo_pet_db'
const STORE_NAME = 'state'
const STATE_KEY = 'main_v2'
const LEGACY_LS_KEY = 'aibo_pet_state_v1'
const CURRENT_VERSION = 3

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
    },
    pomodoro: {
      dateKey: todayKey,
      todaySessions: 0,
      todayMinutes: 0,
      focusPresetMin: 25,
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
  const hydration =
    rawHydration && rawHydration.dateKey === todayKey
      ? { ...base.hydration, ...rawHydration }
      : { ...base.hydration, goalMl: rawHydration?.goalMl ?? base.hydration.goalMl, dateKey: todayKey }

  const rawPomodoro = raw.pomodoro
  const pomodoro =
    rawPomodoro && rawPomodoro.dateKey === todayKey
      ? { ...base.pomodoro, ...rawPomodoro }
      : {
          ...base.pomodoro,
          focusPresetMin: rawPomodoro?.focusPresetMin ?? base.pomodoro.focusPresetMin,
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

  return {
    version: CURRENT_VERSION,
    settings: {
      ...base.settings,
      ...(raw.settings ?? {}),
    },
    pet: {
      ...base.pet,
      ...(raw.pet ?? {}),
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
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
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
      const persisted = await new Promise<Partial<PetAppState> | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const req = tx.objectStore(STORE_NAME).get(STATE_KEY)
        req.onsuccess = () => resolve((req.result as Partial<PetAppState>) ?? null)
        req.onerror = () => resolve(null)
      })
      if (persisted) {
        return mergeWithDefaults(persisted)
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
  const db = await openDb()
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).delete(STATE_KEY)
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
