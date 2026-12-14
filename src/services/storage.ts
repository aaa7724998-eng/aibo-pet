import type { ChatTurn, PetAppState } from '../types/pet'
import {
  CURRENT_VERSION,
  INITIAL_LOADED_TURNS,
  LEGACY_LS_KEY,
  MAX_STORED_TURNS,
  createInitialPetState,
  mergeWithDefaults,
  pruneDailyLogs,
} from './storage/defaults'
import {
  STATE_KEY,
  STORE_NAME,
  MEDIA_STORE_NAME,
  TURNS_STORE_NAME,
  enqueueTurnsOp,
  fetchMediaMapFromDb,
  openDb,
  persistedMediaKeys,
  shouldRunMediaGc,
} from './storage/idbClient'
import {
  collectMediaRefKeys,
  collectTurnMediaRefKeys,
  dehydrateStateMedia,
  encodeMediaForIdb,
  hydrateStateMedia,
} from './storage/mediaCodec'
import { loadRecentChatTurnsAsync, syncChatTurnsStoreAsync } from './storage/turnsStore'

export {
  CURRENT_MEMORY_RULE_VERSION,
  INITIAL_LOADED_TURNS,
  MAX_STORED_TURNS,
  MEDIA_REF_PREFIX,
  createInitialPetState,
  getLocalDateKey,
  mergeWithDefaults,
  pruneDailyLogs,
} from './storage/defaults'
export {
  base64ToBlob,
  blobToBase64,
  blobToDataUrl,
  collectMediaRefKeys,
  collectTurnMediaRefKeys,
  dataUrlToBlob,
  dehydrateStateMedia,
  dehydrateTurnMedia,
  hydrateStateMedia,
  hydrateTurnMedia,
} from './storage/mediaCodec'
export { resetStorageCacheForTests } from './storage/idbClient'
export {
  clearChatTurnsAsync,
  loadAllChatTurnsAsync,
  loadLikedChatTurnsAsync,
  loadOlderChatTurnsAsync,
  loadRecentChatTurnsAsync,
  syncChatTurnsStoreAsync,
  upsertChatTurnAsync,
} from './storage/turnsStore'
export {
  exportPetBackupJson,
  exportPetBackupJsonAsync,
  parsePetBackupJson,
} from './storage/backup'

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
        const metaTarget: PetAppState = hasTurnsStore
          ? { ...cleanState, turns: [] }
          : cleanState
        const { lightState, mediaEntries } = dehydrateStateMedia(metaTarget)

        let allReferencedMediaKeys: Set<string> | null = null
        const shouldGc = shouldRunMediaGc(mediaEntries.size)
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
