import { resetStorageCacheForTests } from './storage'

interface StoreSchema {
  keyPath?: string
  data: Map<IDBValidKey, unknown>
  indexes: Map<string, { keyPath: string }>
}

interface KeyRangeLike {
  upper?: unknown
  upperOpen?: boolean
  includes(val: unknown): boolean
}

function makeObjectStoreNames(stores: Map<string, StoreSchema>): DOMStringList {
  const list = Array.from(stores.keys())
  return {
    length: list.length,
    contains: (name: string) => stores.has(name),
    item: (index: number) => Array.from(stores.keys())[index] ?? null,
    [Symbol.iterator]: () => stores.keys(),
  } as unknown as DOMStringList
}

function getRecordKey(schema: StoreSchema, value: unknown, explicitKey?: IDBValidKey): IDBValidKey {
  if (explicitKey !== undefined) return explicitKey
  if (schema.keyPath && value && typeof value === 'object') {
    return (value as Record<string, unknown>)[schema.keyPath] as IDBValidKey
  }
  throw new Error('Mock IDB put missing key')
}

function makeRequest<T = unknown>() {
  const req: {
    result: T
    error: DOMException | null
    onsuccess: ((ev: Event) => void) | null
    onerror: ((ev: Event) => void) | null
  } = {
    result: undefined as unknown as T,
    error: null,
    onsuccess: null,
    onerror: null,
  }
  return req
}

export function installMockIndexedDb(): () => void {
  const origIndexedDb = globalThis.indexedDB
  const origKeyRange = globalThis.IDBKeyRange

  const dbs = new Map<string, { version: number; stores: Map<string, StoreSchema> }>()

  const MockIDBKeyRange = {
    upperBound(upper: unknown, open = false): KeyRangeLike {
      return {
        upper,
        upperOpen: open,
        includes(val: unknown) {
          if (typeof val !== 'number' || typeof upper !== 'number') return false
          return open ? val < upper : val <= upper
        },
      }
    },
  }

  function createDbWrapper(dbEntry: { version: number; stores: Map<string, StoreSchema> }): IDBDatabase {
    const db = {
      get version() {
        return dbEntry.version
      },
      get objectStoreNames() {
        return makeObjectStoreNames(dbEntry.stores)
      },
      createObjectStore(name: string, options?: IDBObjectStoreParameters) {
        let schema = dbEntry.stores.get(name)
        if (!schema) {
          schema = {
            keyPath: typeof options?.keyPath === 'string' ? options.keyPath : undefined,
            data: new Map(),
            indexes: new Map(),
          }
          dbEntry.stores.set(name, schema)
        }
        return makeObjectStoreHandle(schema, () => {})
      },
      transaction(_storeNames: string | string[], _mode?: IDBTransactionMode) {
        let pendingOps = 0
        let completionScheduled = false
        const tx: {
          error: DOMException | null
          oncomplete: (() => void) | null
          onerror: (() => void) | null
          onabort: (() => void) | null
          objectStore: (name: string) => unknown
        } = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(name: string) {
            const schema = dbEntry.stores.get(name)
            if (!schema) throw new Error(`Mock IDB store "${name}" does not exist`)
            return makeObjectStoreHandle(schema, scheduleOp)
          },
        }

        function maybeComplete() {
          if (pendingOps === 0 && !completionScheduled) {
            completionScheduled = true
            queueMicrotask(() => {
              if (pendingOps === 0) {
                tx.oncomplete?.()
              } else {
                completionScheduled = false
              }
            })
          }
        }

        function scheduleOp(fn: () => void) {
          pendingOps++
          completionScheduled = false
          queueMicrotask(() => {
            try {
              fn()
            } finally {
              pendingOps--
              maybeComplete()
            }
          })
        }

        return tx as unknown as IDBTransaction
      },
      close() {},
    }
    return db as unknown as IDBDatabase
  }

  function makeObjectStoreHandle(
    schema: StoreSchema,
    scheduleOp: (fn: () => void) => void
  ): Record<string, unknown> {
    return {
      createIndex(name: string, keyPath: string) {
        schema.indexes.set(name, { keyPath })
        return {}
      },
      get(key: IDBValidKey) {
        const req = makeRequest()
        scheduleOp(() => {
          req.result = schema.data.get(key)
          req.onsuccess?.({ target: req } as unknown as Event)
        })
        return req
      },
      put(value: unknown, key?: IDBValidKey) {
        const req = makeRequest()
        scheduleOp(() => {
          const resolvedKey = getRecordKey(schema, value, key)
          schema.data.set(resolvedKey, structuredClone(value))
          req.result = resolvedKey
          req.onsuccess?.({ target: req } as unknown as Event)
        })
        return req
      },
      delete(key: IDBValidKey) {
        const req = makeRequest()
        scheduleOp(() => {
          schema.data.delete(key)
          req.result = undefined
          req.onsuccess?.({ target: req } as unknown as Event)
        })
        return req
      },
      clear() {
        const req = makeRequest()
        scheduleOp(() => {
          schema.data.clear()
          req.result = undefined
          req.onsuccess?.({ target: req } as unknown as Event)
        })
        return req
      },
      count() {
        const req = makeRequest<number>()
        scheduleOp(() => {
          req.result = schema.data.size
          req.onsuccess?.({ target: req } as unknown as Event)
        })
        return req
      },
      getAllKeys() {
        const req = makeRequest<IDBValidKey[]>()
        scheduleOp(() => {
          req.result = Array.from(schema.data.keys())
          req.onsuccess?.({ target: req } as unknown as Event)
        })
        return req
      },
      index(indexName: string) {
        const idx = schema.indexes.get(indexName)
        if (!idx) throw new Error(`Mock IDB index "${indexName}" not found`)
        const getSortedEntries = () =>
          Array.from(schema.data.entries()).sort(([, a], [, b]) => {
            const va = Number((a as Record<string, unknown>)[idx.keyPath] ?? 0)
            const vb = Number((b as Record<string, unknown>)[idx.keyPath] ?? 0)
            return va - vb
          })
        return {
          getAll() {
            const req = makeRequest<unknown[]>()
            scheduleOp(() => {
              req.result = getSortedEntries().map(([, val]) => structuredClone(val))
              req.onsuccess?.({ target: req } as unknown as Event)
            })
            return req
          },
          openCursor(range?: KeyRangeLike | null, direction?: IDBCursorDirection) {
            const req = makeRequest<{
              value: unknown
              key: unknown
              primaryKey: IDBValidKey
              continue: () => void
            } | null>()
            const entries = getSortedEntries().filter(([, val]) => {
              if (!range) return true
              const kVal = (val as Record<string, unknown>)[idx.keyPath]
              return range.includes(kVal)
            })
            if (direction === 'prev') entries.reverse()
            let pos = 0

            const step = () => {
              if (pos >= entries.length) {
                req.result = null
                req.onsuccess?.({ target: req } as unknown as Event)
                return
              }
              const [primaryKey, val] = entries[pos++]
              req.result = {
                value: structuredClone(val),
                key: (val as Record<string, unknown>)[idx.keyPath],
                primaryKey,
                continue() {
                  scheduleOp(step)
                },
              }
              req.onsuccess?.({ target: req } as unknown as Event)
            }

            scheduleOp(step)
            return req
          },
        }
      },
    }
  }

  const mockIndexedDb = {
    open(name: string, version = 1) {
      const req = makeRequest<IDBDatabase>() as ReturnType<typeof makeRequest<IDBDatabase>> & {
        onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null
      }
      req.onupgradeneeded = null
      queueMicrotask(() => {
        let entry = dbs.get(name)
        const oldVersion = entry?.version ?? 0
        if (!entry) {
          entry = { version, stores: new Map() }
          dbs.set(name, entry)
        }
        const db = createDbWrapper(entry)
        req.result = db
        if (version > oldVersion) {
          entry.version = version
          req.onupgradeneeded?.({
            target: req,
            oldVersion,
            newVersion: version,
          } as unknown as IDBVersionChangeEvent)
        }
        req.onsuccess?.({ target: req } as unknown as Event)
      })
      return req as unknown as IDBOpenDBRequest
    },
  }

  resetStorageCacheForTests()
  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIndexedDb,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'IDBKeyRange', {
    value: MockIDBKeyRange,
    configurable: true,
    writable: true,
  })

  return () => {
    resetStorageCacheForTests()
    Object.defineProperty(globalThis, 'indexedDB', {
      value: origIndexedDb,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      value: origKeyRange,
      configurable: true,
      writable: true,
    })
  }
}
