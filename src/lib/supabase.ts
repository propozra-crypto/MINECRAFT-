/**
 * Supabase access layer.
 *
 * Credentials come from Vite env vars (`.env` / `.env.example`) and fall back to
 * the public anon key of the project provisioned for this repository, so the app
 * is playable even before the env file is created.
 *
 * Everything degrades gracefully: if the network call fails the game keeps
 * running with a local-only world and reports the error to the UI.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const SUPABASE_URL: string =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? 'https://fnpcipdmlwvmymlwsuwc.supabase.co'

const SUPABASE_ANON_KEY: string =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZucGNpcGRtbHd2bXltbHdzdXdjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNTQ1ODksImV4cCI6MjExMTkzMDU4OX0.uzb8C7lnI59ZqvELajynokEm1shdeN9YbouhUjYiM8Q'

export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
  realtime: { params: { eventsPerSecond: 2 } },
})

export interface WorldRow {
  id: string
  name: string
  seed: number
  modified_blocks: Record<string, number>
  updated_at: string
}

export interface PlayerStateRow {
  id: string
  world_id: string
  player_name: string
  position: { x: number; y: number; z: number; yaw: number; pitch: number }
  inventory: { hotbar: number[]; selected: number }
  health: number
  hunger: number
  updated_at: string
}

export const PLAYER_NAME_KEY = 'voxelcraft:playerName'

export function getPlayerName(): string {
  try {
    const stored = localStorage.getItem(PLAYER_NAME_KEY)
    if (stored && stored.trim()) return stored.trim().slice(0, 32)
  } catch {
    /* private mode */
  }
  return 'Игрок'
}

export function setPlayerName(name: string) {
  try {
    localStorage.setItem(PLAYER_NAME_KEY, name.trim().slice(0, 32))
  } catch {
    /* ignore */
  }
}

/** All worlds, newest first. */
export async function listWorlds(): Promise<WorldRow[]> {
  const { data, error } = await supabase
    .from('worlds')
    .select('id,name,seed,modified_blocks,updated_at')
    .order('updated_at', { ascending: false })
    .limit(40)
  if (error) throw new Error(error.message)
  return (data ?? []) as WorldRow[]
}

export async function createWorld(name: string, seed: number): Promise<WorldRow> {
  const { data, error } = await supabase
    .from('worlds')
    .insert({ name, seed, modified_blocks: {} })
    .select('id,name,seed,modified_blocks,updated_at')
    .single()
  if (error) throw new Error(error.message)
  return data as WorldRow
}

export async function loadWorld(id: string): Promise<WorldRow | null> {
  const { data, error } = await supabase
    .from('worlds')
    .select('id,name,seed,modified_blocks,updated_at')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as WorldRow | null) ?? null
}

/** Persist the full diff of player-modified blocks (debounced by the caller). */
export async function saveWorldBlocks(id: string, modified: Record<string, number>): Promise<void> {
  const { error } = await supabase.from('worlds').update({ modified_blocks: modified }).eq('id', id)
  if (error) throw new Error(error.message)
}

export async function deleteWorld(id: string): Promise<void> {
  const { error } = await supabase.from('worlds').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

/**
 * Upsert the player state for (world_id, player_name). The table has no unique
 * constraint on that pair, so we look the row up first and then insert/update.
 */
export async function savePlayerState(
  worldId: string,
  playerName: string,
  position: PlayerStateRow['position'],
  inventory: PlayerStateRow['inventory'],
  health: number,
  hunger: number,
): Promise<void> {
  const payload = {
    world_id: worldId,
    player_name: playerName,
    position,
    inventory,
    health,
    hunger,
    updated_at: new Date().toISOString(),
  }
  const { data: existing, error: findError } = await supabase
    .from('player_states')
    .select('id')
    .eq('world_id', worldId)
    .eq('player_name', playerName)
    .limit(1)
  if (findError) throw new Error(findError.message)

  if (existing && existing.length > 0) {
    const { error } = await supabase
      .from('player_states')
      .update(payload)
      .eq('id', (existing[0] as { id: string }).id)
    if (error) throw new Error(error.message)
    return
  }
  const { error } = await supabase.from('player_states').insert(payload)
  if (error) throw new Error(error.message)
}

export async function loadPlayerState(worldId: string, playerName: string): Promise<PlayerStateRow | null> {
  const { data, error } = await supabase
    .from('player_states')
    .select('id,world_id,player_name,position,inventory,health,hunger,updated_at')
    .eq('world_id', worldId)
    .eq('player_name', playerName)
    .order('updated_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  return (data && data.length > 0 ? (data[0] as PlayerStateRow) : null) ?? null
}

/** Quick connectivity probe used by the main menu status badge. */
export async function pingSupabase(): Promise<boolean> {
  const { error } = await supabase.from('worlds').select('id', { count: 'exact', head: true })
  return !error
}
