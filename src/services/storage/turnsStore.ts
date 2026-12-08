import type { ChatTurn } from '../../types/pet'
import { INITIAL_LOADED_TURNS, MAX_STORED_TURNS } from './defaults'
import {
  enqueueTurnsOp,
  fetchMediaMapFromDb,
  MEDIA_STORE_NAME,
  openDb,
  persistedMediaKeys,
  TURNS_STORE_NAME,
  TURNS_TIME_INDEX,
} from './idbClient'
import {
  collectTurnMediaRefKeys,
  dehydrateTurnMedia,
  encodeMediaForIdb,
  hydrateTurnMedia,
} from './mediaCodec'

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
 * Replaces the full `chat_turns` store (used for v2->v3 migration, backup import, and archiving).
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
