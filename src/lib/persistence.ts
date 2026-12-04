import {
  createWorld as remoteCreateWorld,
  deleteWorld as remoteDeleteWorld,
  listWorlds as remoteListWorlds,
  loadPlayerState as remoteLoadPlayerState,
  savePlayerState as remoteSavePlayerState,
  saveWorldBlocks as remoteSaveWorldBlocks,
  saveWorldMode as remoteSaveWorldMode,
  saveWorldTime as remoteSaveWorldTime,
  supabase,
  supabaseConfigured,
  type GameMode,
  type PlayerStateRow,
  type WorldRow,
} from './supabase';
import { kvDelete, kvGet, kvGetAll, kvSet } from './storage';

/**
 * Unified online/offline persistence.
 *
 * - Every save is written to local storage first (IndexedDB), so progress is never lost.
 * - For cloud worlds we then try Supabase; failures mark the local copy `pendingSync`
 *   and the next successful save pushes everything again.
 * - Worlds created without a connection get a `local-` id and live only on the device
 *   until they are uploaded from the menu.
 */

export interface LocalWorld extends WorldRow {
  /** True when the world exists only on this device. */
  local: boolean;
  /** Cloud world with unsynced local changes. */
  pendingSync?: boolean;
}

const LOCAL_PREFIX = 'local-';
export const isLocalWorldId = (id: string): boolean => id.startsWith(LOCAL_PREFIX);

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

/** Quick connectivity probe against Supabase with a short timeout. */
export async function probeCloud(): Promise<boolean> {
  if (!supabaseConfigured || !isOnline()) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const { error } = await supabase.from('worlds').select('id').limit(1).abortSignal(ctrl.signal);
    clearTimeout(timer);
    return !error;
  } catch {
    return false;
  }
}

const playerKey = (worldId: string, name: string) => `${worldId}::${name}`;

async function cacheWorld(w: WorldRow, extra: Partial<LocalWorld> = {}): Promise<LocalWorld> {
  const existing = await kvGet<LocalWorld>('worlds', w.id);
  const merged: LocalWorld = { ...(existing ?? {}), ...w, local: isLocalWorldId(w.id), ...extra } as LocalWorld;
  await kvSet('worlds', w.id, merged);
  return merged;
}

export interface WorldList {
  worlds: LocalWorld[];
  online: boolean;
  error: string | null;
}

export async function listAllWorlds(): Promise<WorldList> {
  const local = await kvGetAll<LocalWorld>('worlds');
  let remote: WorldRow[] = [];
  let online = false;
  let error: string | null = null;
  if (supabaseConfigured && isOnline()) {
    try {
      remote = await remoteListWorlds();
      online = true;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const byId = new Map<string, LocalWorld>();
  for (const w of local) byId.set(w.id, w);
  if (online) {
    for (const w of remote) {
      const cached = byId.get(w.id);
      // Prefer the local copy when it has unsynced changes
      if (cached?.pendingSync) continue;
      byId.set(w.id, { ...(cached ?? {}), ...w, local: false } as LocalWorld);
    }
    // Drop cached cloud worlds that were deleted elsewhere (and have no pending edits)
    const remoteIds = new Set(remote.map((w) => w.id));
    for (const w of local) {
      if (!w.local && !w.pendingSync && !remoteIds.has(w.id)) {
        byId.delete(w.id);
        void kvDelete('worlds', w.id);
      }
    }
  }
  const worlds = Array.from(byId.values()).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
  return { worlds, online, error };
}

export async function createWorld(name: string, seed: number, mode: GameMode, preferCloud: boolean): Promise<LocalWorld> {
  if (preferCloud && supabaseConfigured && isOnline()) {
    try {
      const w = await remoteCreateWorld(name, seed, mode);
      return cacheWorld(w);
    } catch {
      // fall through to local
    }
  }
  const now = new Date().toISOString();
  const w: WorldRow = {
    id: LOCAL_PREFIX + uuid(),
    name,
    seed,
    modified_blocks: {},
    block_entities: {},
    game_mode: mode,
    time_of_day: 0.1,
    updated_at: now,
  };
  return cacheWorld(w, { local: true });
}

/** Upload a device-only world to the cloud; returns the new cloud world. */
export async function uploadLocalWorld(w: LocalWorld, playerName: string): Promise<LocalWorld> {
  const created = await remoteCreateWorld(w.name, w.seed, w.game_mode);
  await remoteSaveWorldBlocks(created.id, w.modified_blocks, w.block_entities);
  await remoteSaveWorldTime(created.id, w.time_of_day);
  const state = await kvGet<PlayerStateRow>('players', playerKey(w.id, playerName));
  if (state) {
    await remoteSavePlayerState({ ...state, world_id: created.id });
    await kvSet('players', playerKey(created.id, playerName), { ...state, world_id: created.id });
  }
  await kvDelete('worlds', w.id);
  return cacheWorld({ ...created, modified_blocks: w.modified_blocks, block_entities: w.block_entities, time_of_day: w.time_of_day });
}

export async function deleteWorld(w: LocalWorld): Promise<void> {
  await kvDelete('worlds', w.id);
  if (!w.local && supabaseConfigured && isOnline()) {
    try {
      await remoteDeleteWorld(w.id);
    } catch {
      // Best effort – the cached copy is gone either way
    }
  }
}

/** Fetch a cloud world by id (for joining by ID). */
export async function fetchWorldById(id: string): Promise<LocalWorld | null> {
  const { data, error } = await supabase
    .from('worlds')
    .select('id,name,seed,updated_at,modified_blocks,block_entities,game_mode,time_of_day')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return cacheWorld(data as WorldRow);
}

/** Latest known world data (cloud if reachable, otherwise the cached copy). */
export async function loadWorld(w: LocalWorld): Promise<LocalWorld> {
  const cached = await kvGet<LocalWorld>('worlds', w.id);
  if (w.local || cached?.pendingSync || !supabaseConfigured || !isOnline()) return cached ?? w;
  try {
    const fresh = await fetchWorldById(w.id);
    return fresh ?? cached ?? w;
  } catch {
    return cached ?? w;
  }
}

export async function loadPlayer(worldId: string, name: string): Promise<PlayerStateRow | null> {
  const local = await kvGet<PlayerStateRow>('players', playerKey(worldId, name));
  if (isLocalWorldId(worldId) || !supabaseConfigured || !isOnline()) return local;
  try {
    const remote = await remoteLoadPlayerState(worldId, name);
    if (!remote) return local;
    if (local && local.updated_at > remote.updated_at) return local;
    await kvSet('players', playerKey(worldId, name), remote);
    return remote;
  } catch {
    return local;
  }
}

export interface SavePayload {
  world: LocalWorld;
  playerName: string;
  position: PlayerStateRow['position'];
  inventory: PlayerStateRow['inventory'];
  health: number;
  hunger: number;
  modified: WorldRow['modified_blocks'];
  entities: WorldRow['block_entities'];
  timeOfDay: number;
  worldDirty: boolean;
}

export interface SaveResult {
  cloud: boolean;
  error: string | null;
}

export async function saveAll(p: SavePayload): Promise<SaveResult> {
  const now = new Date().toISOString();
  const state: PlayerStateRow = {
    id: p.world.id + ':' + p.playerName,
    world_id: p.world.id,
    player_name: p.playerName,
    position: p.position,
    inventory: p.inventory,
    health: p.health,
    hunger: p.hunger,
    updated_at: now,
  };
  const cached = await kvGet<LocalWorld>('worlds', p.world.id);
  const mustSyncWorld = p.worldDirty || cached?.pendingSync === true;
  const worldRecord: LocalWorld = {
    ...p.world,
    modified_blocks: p.modified,
    block_entities: p.entities,
    time_of_day: p.timeOfDay,
    updated_at: now,
    local: p.world.local,
    pendingSync: p.world.local ? false : mustSyncWorld,
  };
  // 1. Local first – never lose progress
  await kvSet('players', playerKey(p.world.id, p.playerName), state);
  await kvSet('worlds', p.world.id, worldRecord);
  if (p.world.local || !supabaseConfigured) return { cloud: false, error: null };
  if (!isOnline()) return { cloud: false, error: 'Нет сети — сохранено локально' };
  // 2. Cloud
  try {
    const tasks: Promise<void>[] = [
      remoteSavePlayerState({
        world_id: p.world.id,
        player_name: p.playerName,
        position: p.position,
        inventory: p.inventory,
        health: p.health,
        hunger: p.hunger,
      }),
      remoteSaveWorldTime(p.world.id, p.timeOfDay),
    ];
    if (mustSyncWorld) tasks.push(remoteSaveWorldBlocks(p.world.id, p.modified, p.entities));
    await Promise.all(tasks);
    await kvSet('worlds', p.world.id, { ...worldRecord, pendingSync: false });
    return { cloud: true, error: null };
  } catch (e) {
    return { cloud: false, error: `Облако недоступно — сохранено локально (${(e as Error).message})` };
  }
}

export async function saveMode(w: LocalWorld, mode: GameMode): Promise<void> {
  const cached = await kvGet<LocalWorld>('worlds', w.id);
  await kvSet('worlds', w.id, { ...(cached ?? w), game_mode: mode });
  if (!w.local && supabaseConfigured && isOnline()) {
    try {
      await remoteSaveWorldMode(w.id, mode);
    } catch {
      await kvSet('worlds', w.id, { ...(cached ?? w), game_mode: mode, pendingSync: true });
    }
  }
}
