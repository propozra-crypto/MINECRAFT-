/// <reference lib="webworker" />
/**
 * Chunk worker: generates and meshes chunks away from the render thread.
 * Neighbour chunk data is cached inside the worker so boundary faces can be
 * culled without asking the main thread for anything.
 */
import { PAD, PaddedVolume, meshChunk, type ChunkMeshData } from './mesher'
import { generateChunk } from './worldgen'
import { CHUNK_SIZE, WORLD_HEIGHT, chunkIndex, chunkKey } from './constants'

export interface GenerateRequest {
  type: 'generate'
  id: number
  seed: number
  cx: number
  cz: number
  /** Raw block overrides coming from Supabase (world position key -> id). */
  edits: [number, number, number, number][]
}

export interface RemeshRequest {
  type: 'remesh'
  id: number
  seed: number
  cx: number
  cz: number
  data: Uint8Array
  /** Edited blocks of the 8 surrounding chunks so borders stay correct. */
  neighborEdits: [number, number, number, number][]
}

export type WorkerRequest = GenerateRequest | RemeshRequest

export interface MeshPayload {
  positions: ArrayBuffer
  normals: ArrayBuffer
  uvs: ArrayBuffer
  colors: ArrayBuffer
  indices: ArrayBuffer
}

export interface WorkerResponse {
  type: 'chunk'
  id: number
  cx: number
  cz: number
  data: ArrayBuffer
  opaque: MeshPayload
  transparent: MeshPayload
}

const chunkCache = new Map<string, Uint8Array>()
const MAX_CACHE = 220
let currentSeed = Number.NaN

function remember(key: string, data: Uint8Array) {
  chunkCache.set(key, data)
  if (chunkCache.size > MAX_CACHE) {
    const firstKey = chunkCache.keys().next().value
    if (firstKey !== undefined) chunkCache.delete(firstKey)
  }
}

function getChunk(seed: number, cx: number, cz: number): Uint8Array {
  const key = chunkKey(cx, cz)
  const hit = chunkCache.get(key)
  if (hit) return hit
  const data = generateChunk(seed, cx, cz)
  remember(key, data)
  return data
}

function applyEdits(data: Uint8Array, cx: number, cz: number, edits: [number, number, number, number][]) {
  if (edits.length === 0) return
  const ox = cx * CHUNK_SIZE
  const oz = cz * CHUNK_SIZE
  for (const [wx, wy, wz, blockId] of edits) {
    const lx = wx - ox
    const lz = wz - oz
    if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE) continue
    if (wy < 0 || wy >= WORLD_HEIGHT) continue
    data[chunkIndex(lx, wy, lz)] = blockId
  }
}

function toPayload(buffers: ChunkMeshData['opaque']): MeshPayload {
  return {
    positions: buffers.positions.buffer as ArrayBuffer,
    normals: buffers.normals.buffer as ArrayBuffer,
    uvs: buffers.uvs.buffer as ArrayBuffer,
    colors: buffers.colors.buffer as ArrayBuffer,
    indices: buffers.indices.buffer as ArrayBuffer,
  }
}

function buildResult(id: number, cx: number, cz: number, seed: number, data: Uint8Array): WorkerResponse {
  if (seed !== currentSeed) {
    currentSeed = seed
    chunkCache.clear()
  }
  remember(chunkKey(cx, cz), data)

  // Build the padded volume: the chunk itself + a 1 block ring from neighbours.
  const volume = new PaddedVolume()
  for (let pz = -PAD; pz < CHUNK_SIZE + PAD; pz++) {
    for (let px = -PAD; px < CHUNK_SIZE + PAD; px++) {
      const inside = px >= 0 && px < CHUNK_SIZE && pz >= 0 && pz < CHUNK_SIZE
      let source: Uint8Array
      let lx: number
      let lz: number
      if (inside) {
        source = data
        lx = px
        lz = pz
      } else {
        const ncx = cx + Math.floor(px / CHUNK_SIZE)
        const ncz = cz + Math.floor(pz / CHUNK_SIZE)
        source = getChunk(seed, ncx, ncz)
        lx = px - Math.floor(px / CHUNK_SIZE) * CHUNK_SIZE
        lz = pz - Math.floor(pz / CHUNK_SIZE) * CHUNK_SIZE
      }
      const from = chunkIndex(lx, 0, lz)
      const to = volume.index(px, 0, pz)
      volume.data.set(source.subarray(from, from + WORLD_HEIGHT), to)
    }
  }

  const mesh = meshChunk({ volume, cx, cz })

  // Copy out of the source buffer so it can be transferred safely.
  const dataCopy = data.slice()
  return {
    type: 'chunk',
    id,
    cx,
    cz,
    data: dataCopy.buffer,
    opaque: toPayload(mesh.opaque),
    transparent: toPayload(mesh.transparent),
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data
  if (msg.type === 'generate') {
    const data = generateChunk(msg.seed, msg.cx, msg.cz)
    applyEdits(data, msg.cx, msg.cz, msg.edits)
    const result = buildResult(msg.id, msg.cx, msg.cz, msg.seed, data)
    ;(self as unknown as Worker).postMessage(result, [
      result.data,
      result.opaque.positions,
      result.opaque.normals,
      result.opaque.uvs,
      result.opaque.colors,
      result.opaque.indices,
      result.transparent.positions,
      result.transparent.normals,
      result.transparent.uvs,
      result.transparent.colors,
      result.transparent.indices,
    ])
    return
  }

  if (msg.type === 'remesh') {
    const data = new Uint8Array(msg.data)
    applyEdits(data, msg.cx, msg.cz, msg.neighborEdits)
    // Invalidate worker-side cache entries touched by the edits.
    for (const [wx, wy, wz, blockId] of msg.neighborEdits) {
      const ncx = Math.floor(wx / CHUNK_SIZE)
      const ncz = Math.floor(wz / CHUNK_SIZE)
      if (ncx === msg.cx && ncz === msg.cz) continue
      const key = chunkKey(ncx, ncz)
      const cached = chunkCache.get(key)
      if (cached) {
        const lx = wx - ncx * CHUNK_SIZE
        const lz = wz - ncz * CHUNK_SIZE
        if (wy >= 0 && wy < WORLD_HEIGHT) cached[chunkIndex(lx, wy, lz)] = blockId
      }
    }
    const result = buildResult(msg.id, msg.cx, msg.cz, msg.seed, data)
    ;(self as unknown as Worker).postMessage(result, [
      result.data,
      result.opaque.positions,
      result.opaque.normals,
      result.opaque.uvs,
      result.opaque.colors,
      result.opaque.indices,
      result.transparent.positions,
      result.transparent.normals,
      result.transparent.uvs,
      result.transparent.colors,
      result.transparent.indices,
    ])
  }
}
