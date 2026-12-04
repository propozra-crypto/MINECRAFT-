/**
 * IndexedDB fallback so the sandbox is fully playable without Supabase:
 * worlds (with their block diff) and the latest player state per world.
 */
import type { WorldRow } from './supabase'

const DB_NAME = 'voxelcraft'
const DB_VERSION = 1
const WORLDS = 'worlds'
const PLAYERS = 'players'

export interface LocalPlayerRecord {
  world_id: string
  position: { x: number; y: number; z: number; yaw: number; pitch: number }
  inventory: { hotbar: number[]; selected: number }
  health: number
  hunger: number
  updated_at: string
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(WORLDS)) db.createObjectStore(WORLDS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(PLAYERS)) db.createObjectStore(PLAYERS, { keyPath: 'world_id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB недоступен'))
  })
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (objectStore: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(store, mode)
        const request = run(transaction.objectStore(store))
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('Ошибка IndexedDB'))
        transaction.oncomplete = () => db.close()
      }),
  )
}

export function newLocalId(): string {
  return 'local-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36)
}

export async function listLocalWorlds(): Promise<WorldRow[]> {
  try {
    const rows = await tx<WorldRow[]>(WORLDS, 'readonly', (store) => store.getAll() as IDBRequest<WorldRow[]>)
    return rows.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
  } catch {
    return []
  }
}

export async function saveLocalWorld(row: WorldRow): Promise<void> {
  await tx(WORLDS, 'readwrite', (store) => store.put(row))
}

export async function deleteLocalWorld(id: string): Promise<void> {
  await tx(WORLDS, 'readwrite', (store) => store.delete(id))
  await tx(PLAYERS, 'readwrite', (store) => store.delete(id))
}

export async function saveLocalPlayer(record: LocalPlayerRecord): Promise<void> {
  await tx(PLAYERS, 'readwrite', (store) => store.put(record))
}

export async function loadLocalPlayer(worldId: string): Promise<LocalPlayerRecord | null> {
  try {
    const record = await tx<LocalPlayerRecord | undefined>(PLAYERS, 'readonly', (store) => store.get(worldId))
    return record ?? null
  } catch {
    return null
  }
}
