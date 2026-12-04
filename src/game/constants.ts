/** World constants shared by the renderer, the workers and the UI. */

export const CHUNK_SIZE = 16
export const WORLD_HEIGHT = 80
export const SEA_LEVEL = 25
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT

/** Chunk storage layout: y is the fastest axis so a whole column is contiguous. */
export function chunkIndex(x: number, y: number, z: number): number {
  return ((x << 4) + z) * WORLD_HEIGHT + y
}

export function chunkKey(cx: number, cz: number): string {
  return cx + ',' + cz
}

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m
}

/** World space block coordinate -> chunk coordinate. */
export function toChunkCoord(world: number): number {
  return Math.floor(world / CHUNK_SIZE)
}

export const PLAYER_WIDTH = 0.6
export const PLAYER_HEIGHT = 1.8
export const PLAYER_EYE = 1.62
export const GRAVITY = -29
export const JUMP_VELOCITY = 8.4
export const WALK_SPEED = 4.4
export const SWIM_SPEED = 2.9
export const SWIM_UP_SPEED = 3.4
export const REACH_DISTANCE = 5.5
export const DEFAULT_SEA_LEVEL = SEA_LEVEL
