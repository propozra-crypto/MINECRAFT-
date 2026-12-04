import { createClient } from '@supabase/supabase-js';
import type { InventorySlot } from '../engine/blocks';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase = createClient(SUPABASE_URL || 'https://invalid.supabase.co', SUPABASE_ANON_KEY || 'anon', {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Modified blocks are stored as a flat map "x,y,z" -> block id. */
export type ModifiedBlocks = Record<string, number>;

export type GameMode = 'survival' | 'creative';

/** Block entities (furnaces) keyed by "x,y,z". */
export type BlockEntities = Record<string, unknown>;

export interface WorldRow {
  id: string;
  name: string;
  seed: number;
  modified_blocks: ModifiedBlocks;
  block_entities: BlockEntities;
  game_mode: GameMode;
  time_of_day: number;
  updated_at: string;
}

const WORLD_COLUMNS = 'id,name,seed,updated_at,modified_blocks,block_entities,game_mode,time_of_day';

export interface PlayerPosition {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface PlayerStateRow {
  id: string;
  world_id: string;
  player_name: string;
  position: PlayerPosition;
  inventory: InventorySlot[];
  health: number;
  hunger: number;
  updated_at: string;
}

export async function listWorlds(): Promise<WorldRow[]> {
  const { data, error } = await supabase
    .from('worlds')
    .select(WORLD_COLUMNS)
    .order('updated_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as WorldRow[];
}

export async function createWorld(name: string, seed: number, gameMode: GameMode): Promise<WorldRow> {
  const { data, error } = await supabase
    .from('worlds')
    .insert({ name, seed, modified_blocks: {}, block_entities: {}, game_mode: gameMode, time_of_day: 0.1 })
    .select(WORLD_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as WorldRow;
}

export async function deleteWorld(id: string): Promise<void> {
  const { error } = await supabase.from('worlds').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function saveWorldBlocks(id: string, modified: ModifiedBlocks, entities: BlockEntities): Promise<void> {
  const { error } = await supabase
    .from('worlds')
    .update({ modified_blocks: modified, block_entities: entities, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

export async function saveWorldTime(id: string, timeOfDay: number): Promise<void> {
  const { error } = await supabase.from('worlds').update({ time_of_day: timeOfDay }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function saveWorldMode(id: string, gameMode: GameMode): Promise<void> {
  const { error } = await supabase.from('worlds').update({ game_mode: gameMode }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function loadPlayerState(worldId: string, playerName: string): Promise<PlayerStateRow | null> {
  const { data, error } = await supabase
    .from('player_states')
    .select('*')
    .eq('world_id', worldId)
    .eq('player_name', playerName)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as PlayerStateRow | null) ?? null;
}

export async function savePlayerState(state: Omit<PlayerStateRow, 'id' | 'updated_at'>): Promise<void> {
  const { error } = await supabase
    .from('player_states')
    .upsert({ ...state, updated_at: new Date().toISOString() }, { onConflict: 'world_id,player_name' });
  if (error) throw new Error(error.message);
}
