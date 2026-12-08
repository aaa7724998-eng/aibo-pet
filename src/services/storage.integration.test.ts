// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installMockIndexedDb } from './idbTestHelper'
import {
  clearPetStorageAsync,
  createInitialPetState,
  exportPetBackupJsonAsync,
  loadAllChatTurnsAsync,
  loadLikedChatTurnsAsync,
  loadOlderChatTurnsAsync,
  loadPetStateWithMetaAsync,
  resetStorageCacheForTests,
  savePetStateAsync,
  syncChatTurnsStoreAsync,
  upsertChatTurnAsync,
} from './storage'
import type { ChatTurn } from '../types/pet'

function makeTurn(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  createdAt: number,
  extra?: Partial<ChatTurn>
): ChatTurn {
  return {
    id,
    role,
    bubbles: [text],
    createdAt,
    ...extra,
  }
}

describe('IndexedDB v3 storage integration', () => {
  let restoreIdb: () => void

  beforeEach(() => {
    window.localStorage.clear()
    restoreIdb = installMockIndexedDb()
  })

  afterEach(() => {
    restoreIdb()
  })

  it('awaits v2 -> v3 chat_turns migration during loadPetStateWithMetaAsync so subsequent loadAllChatTurnsAsync sees all turns immediately', async () => {
    // Seed a legacy v2 IndexedDB (aibo_store only, inline turns, no chat_turns store)
    const legacyState = createInitialPetState(1_700_000_000_000)
    legacyState.turns = [
      makeTurn('m1', 'user', '嗨 Aibo', 1000),
      makeTurn('m2', 'assistant', '嗨嗨，我在這裡', 2000),
      makeTurn('m3', 'user', '記得這句', 3000),
    ]

    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('aibo_pet_db', 2)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('state')) {
          db.createObjectStore('state')
        }
      }
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('state', 'readwrite')
        tx.objectStore('state').put(legacyState, 'main_v2')
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })

    resetStorageCacheForTests()

    const { state, totalStoredTurns } = await loadPetStateWithMetaAsync()
    expect(totalStoredTurns).toBe(3)
    expect(state.turns.map((t) => t.id)).toEqual(['m1', 'm2', 'm3'])

    const allStored = await loadAllChatTurnsAsync()
    expect(allStored.map((t) => t.id)).toEqual(['m1', 'm2', 'm3'])
  })

  it('serializes concurrent syncChatTurnsStoreAsync and upsertChatTurnAsync via turnsOpQueue without clear/put races', async () => {
    const t1 = makeTurn('t1', 'user', '早安', 1000)
    const t2 = makeTurn('t2', 'assistant', '早安安', 2000)
    const t3 = makeTurn('t3', 'user', '不要被覆蓋掉', 3000)

    await Promise.all([syncChatTurnsStoreAsync([t1, t2]), upsertChatTurnAsync(t3)])
    const afterSyncThenUpsert = await loadAllChatTurnsAsync()
    expect(afterSyncThenUpsert.map((t) => t.id)).toEqual(['t1', 't2', 't3'])

    const t4 = makeTurn('t4', 'user', '新紀錄', 4000)
    await Promise.all([upsertChatTurnAsync(t3), syncChatTurnsStoreAsync([t4])])
    const afterUpsertThenSync = await loadAllChatTurnsAsync()
    expect(afterUpsertThenSync.map((t) => t.id)).toEqual(['t4'])

    await Promise.all([upsertChatTurnAsync(t1), clearPetStorageAsync()])
    const afterClear = await loadAllChatTurnsAsync()
    expect(afterClear).toEqual([])
  })

  it('paginates older turns sharing the exact same createdAt millisecond without skipping or duplicating', async () => {
    const turns = [
      makeTurn('t1', 'user', '最早', 1000),
      makeTurn('t2', 'user', '同毫秒1', 2000),
      makeTurn('t3', 'assistant', '同毫秒2', 2000),
      makeTurn('t4', 'user', '同毫秒3', 2000),
      makeTurn('t5', 'assistant', '最新', 3000),
    ]
    await syncChatTurnsStoreAsync(turns)

    // Visible newest turns start at t4 (createdAt = 2000)
    const loadedIds = new Set(['t4', 't5'])
    const page1 = await loadOlderChatTurnsAsync(2000, 2, loadedIds)
    expect(page1.hasMore).toBe(true)
    expect(page1.turns.map((t) => t.id)).toHaveLength(2)
    for (const t of page1.turns) loadedIds.add(t.id)

    const oldestAfterPage1 = page1.turns[0]
    const page2 = await loadOlderChatTurnsAsync(oldestAfterPage1.createdAt, 2, loadedIds)
    expect(page2.hasMore).toBe(false)
    for (const t of page2.turns) loadedIds.add(t.id)

    expect(Array.from(loadedIds).sort()).toEqual(['t1', 't2', 't3', 't4', 't5'])
  })

  it('loads starred liked turns + preceding user context beyond the initial 80-turn window', async () => {
    const allTurns: ChatTurn[] = []
    for (let i = 0; i < 100; i++) {
      const role = i % 2 === 0 ? 'user' : 'assistant'
      allTurns.push(
        makeTurn(`turn-${i}`, role, `對話內容 ${i}`, 1_700_000_000_000 + i * 1000, {
          liked: i === 5,
        })
      )
    }
    await syncChatTurnsStoreAsync(allTurns)

    const likedSubset = await loadLikedChatTurnsAsync()
    expect(likedSubset.map((t) => t.id)).toEqual(['turn-4', 'turn-5'])
  })

  it('exports full chat history (>80 turns) in exportPetBackupJsonAsync even when memory state is paginated', async () => {
    const allTurns: ChatTurn[] = Array.from({ length: 100 }, (_, i) =>
      makeTurn(`b-${i}`, i % 2 === 0 ? 'user' : 'assistant', `歷史 ${i}`, 1_700_000_000_000 + i * 100)
    )
    const state = createInitialPetState(1_700_000_000_000)
    state.turns = allTurns.slice(-80)
    await savePetStateAsync(state)
    await syncChatTurnsStoreAsync(allTurns)

    const json = await exportPetBackupJsonAsync(state)
    const parsed = JSON.parse(json) as { turns: ChatTurn[] }
    expect(parsed.turns).toHaveLength(100)
    expect(parsed.turns[0].id).toBe('b-0')
    expect(parsed.turns[99].id).toBe('b-99')
  })
})
