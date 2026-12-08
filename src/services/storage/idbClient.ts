import { decodeMediaFromIdb } from './mediaCodec'

export const DB_NAME = 'aibo_pet_db'
export const DB_VERSION = 3
export const STORE_NAME = 'state'
export const MEDIA_STORE_NAME = 'media'
export const TURNS_STORE_NAME = 'chat_turns'
export const TURNS_TIME_INDEX = 'by_createdAt'
export const STATE_KEY = 'main_v2'

let cachedDbPromise: Promise<IDBDatabase | null> | null = null
export const persistedMediaKeys = new Set<string>()
let gcCounter = 0
let turnsOpQueue: Promise<void> = Promise.resolve()

export function enqueueTurnsOp(op: () => Promise<void>): Promise<void> {
  const next = turnsOpQueue.then(op, op)
  turnsOpQueue = next.catch(() => {})
  return next
}

export function shouldRunMediaGc(currentEntriesSize: number): boolean {
  return persistedMediaKeys.size > currentEntriesSize + 40 || ++gcCounter % 25 === 0
}

export function resetStorageCacheForTests(): void {
  cachedDbPromise = null
  persistedMediaKeys.clear()
  gcCounter = 0
  turnsOpQueue = Promise.resolve()
}

export function openDb(): Promise<IDBDatabase | null> {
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

export async function fetchMediaMapFromDb(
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
