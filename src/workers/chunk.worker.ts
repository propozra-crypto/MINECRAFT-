/// <reference lib="webworker" />
import { Block, CHUNK_HEIGHT, CHUNK_SIZE, blockIndex, chunkKey } from '../engine/blocks';
import { meshChunk, TORCH_RADIUS, type ChunkMeshResult, type TorchList } from '../engine/mesher';
import { TerrainGenerator } from '../engine/terrain';

export type BlockMod = [index: number, id: number];

export type WorkerRequest =
  | { type: 'init'; seed: number }
  | { type: 'load'; cx: number; cz: number; mods: Record<string, BlockMod[]> }
  | { type: 'setBlock'; x: number; y: number; z: number; id: number; wasTorch: boolean }
  | { type: 'unload'; cx: number; cz: number };

export type WorkerResponse =
  | { type: 'chunk'; cx: number; cz: number; blocks: Uint8Array; mesh: ChunkMeshResult }
  | { type: 'mesh'; cx: number; cz: number; mesh: ChunkMeshResult };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let generator: TerrainGenerator | null = null;
const cache = new Map<string, Uint8Array>();
/** Chunks that were explicitly loaded by the main thread (as opposed to generated as neighbors). */
const loaded = new Set<string>();
/** Player edits known to this worker, applied whenever a chunk is (re)generated. */
const knownMods = new Map<string, Map<number, number>>();

function getChunkData(cx: number, cz: number): Uint8Array {
  const key = chunkKey(cx, cz);
  let data = cache.get(key);
  if (!data) {
    if (!generator) throw new Error('Worker not initialised');
    data = generator.generateChunk(cx, cz);
    const mods = knownMods.get(key);
    if (mods) for (const [index, id] of mods) data[index] = id;
    cache.set(key, data);
  }
  return data;
}

function buildMesh(cx: number, cz: number): ChunkMeshResult {
  const center = getChunkData(cx, cz);
  const px = getChunkData(cx + 1, cz);
  const nx = getChunkData(cx - 1, cz);
  const pz = getChunkData(cx, cz + 1);
  const nz = getChunkData(cx, cz - 1);
  // Diagonal neighbours are needed only for AO on chunk corners
  const pxpz = getChunkData(cx + 1, cz + 1);
  const pxnz = getChunkData(cx + 1, cz - 1);
  const nxpz = getChunkData(cx - 1, cz + 1);
  const nxnz = getChunkData(cx - 1, cz - 1);

  const getBlock = (x: number, y: number, z: number): number => {
    if (y < 0 || y >= CHUNK_HEIGHT) return 0;
    if (x >= 0 && x < CHUNK_SIZE && z >= 0 && z < CHUNK_SIZE) return center[blockIndex(x, y, z)];
    let data: Uint8Array;
    if (x < 0) {
      data = z < 0 ? nxnz : z >= CHUNK_SIZE ? nxpz : nx;
    } else if (x >= CHUNK_SIZE) {
      data = z < 0 ? pxnz : z >= CHUNK_SIZE ? pxpz : px;
    } else {
      data = z < 0 ? nz : pz;
    }
    const lx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    return data[blockIndex(lx, y, lz)];
  };

  // Collect torches in this chunk and its neighbours that can light this chunk's vertices
  const torches: TorchList = [];
  const neighbours: [Uint8Array, number, number][] = [
    [center, 0, 0], [px, 1, 0], [nx, -1, 0], [pz, 0, 1], [nz, 0, -1],
    [pxpz, 1, 1], [pxnz, 1, -1], [nxpz, -1, 1], [nxnz, -1, -1],
  ];
  for (const [data, ox, oz] of neighbours) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      const wx = x + ox * CHUNK_SIZE;
      if (wx < -TORCH_RADIUS || wx > CHUNK_SIZE + TORCH_RADIUS) continue;
      for (let z = 0; z < CHUNK_SIZE; z++) {
        const wz = z + oz * CHUNK_SIZE;
        if (wz < -TORCH_RADIUS || wz > CHUNK_SIZE + TORCH_RADIUS) continue;
        const base = blockIndex(x, 0, z);
        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          if (data[base + y] === Block.Torch) torches.push([wx, y, wz]);
        }
      }
    }
  }
  return meshChunk(getBlock, torches);
}

function transferables(mesh: ChunkMeshResult): Transferable[] {
  return [
    mesh.opaque.positions.buffer,
    mesh.opaque.normals.buffer,
    mesh.opaque.uvs.buffer,
    mesh.opaque.colors.buffer,
    mesh.opaque.torch.buffer,
    mesh.opaque.indices.buffer,
    mesh.water.positions.buffer,
    mesh.water.normals.buffer,
    mesh.water.uvs.buffer,
    mesh.water.colors.buffer,
    mesh.water.torch.buffer,
    mesh.water.indices.buffer,
  ].map((b) => b as ArrayBuffer);
}

function sendMesh(cx: number, cz: number): void {
  const mesh = buildMesh(cx, cz);
  const msg: WorkerResponse = { type: 'mesh', cx, cz, mesh };
  ctx.postMessage(msg, transferables(mesh));
}

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'init': {
      generator = new TerrainGenerator(msg.seed);
      cache.clear();
      loaded.clear();
      break;
    }
    case 'load': {
      for (const [key, list] of Object.entries(msg.mods)) {
        const m = new Map<number, number>(list);
        knownMods.set(key, m);
        const cached = cache.get(key);
        if (cached) for (const [index, id] of m) cached[index] = id;
      }
      const data = getChunkData(msg.cx, msg.cz);
      loaded.add(chunkKey(msg.cx, msg.cz));
      const mesh = buildMesh(msg.cx, msg.cz);
      const copy = new Uint8Array(data); // keep cache copy, transfer a clone
      const out: WorkerResponse = { type: 'chunk', cx: msg.cx, cz: msg.cz, blocks: copy, mesh };
      ctx.postMessage(out, [copy.buffer as ArrayBuffer, ...transferables(mesh)]);
      break;
    }
    case 'setBlock': {
      const cx = Math.floor(msg.x / CHUNK_SIZE);
      const cz = Math.floor(msg.z / CHUNK_SIZE);
      const lx = msg.x - cx * CHUNK_SIZE;
      const lz = msg.z - cz * CHUNK_SIZE;
      const key = chunkKey(cx, cz);
      const index = blockIndex(lx, msg.y, lz);
      let mods = knownMods.get(key);
      if (!mods) {
        mods = new Map();
        knownMods.set(key, mods);
      }
      mods.set(index, msg.id);
      const cached = cache.get(key);
      if (!cached) break; // nothing meshed against this chunk here
      cached[index] = msg.id;
      const dirty = new Set<string>([chunkKey(cx, cz)]);
      if (msg.id === Block.Torch || msg.wasTorch) {
        // Torch light reaches into neighbouring chunks: remesh those within the light radius
        const xs = [lx < TORCH_RADIUS ? -1 : 0, 0, lx >= CHUNK_SIZE - TORCH_RADIUS ? 1 : 0];
        const zs = [lz < TORCH_RADIUS ? -1 : 0, 0, lz >= CHUNK_SIZE - TORCH_RADIUS ? 1 : 0];
        for (const dx of xs) for (const dz of zs) dirty.add(chunkKey(cx + dx, cz + dz));
      }
      if (lx === 0) dirty.add(chunkKey(cx - 1, cz));
      if (lx === CHUNK_SIZE - 1) dirty.add(chunkKey(cx + 1, cz));
      if (lz === 0) dirty.add(chunkKey(cx, cz - 1));
      if (lz === CHUNK_SIZE - 1) dirty.add(chunkKey(cx, cz + 1));
      if (lx === 0 && lz === 0) dirty.add(chunkKey(cx - 1, cz - 1));
      if (lx === 0 && lz === CHUNK_SIZE - 1) dirty.add(chunkKey(cx - 1, cz + 1));
      if (lx === CHUNK_SIZE - 1 && lz === 0) dirty.add(chunkKey(cx + 1, cz - 1));
      if (lx === CHUNK_SIZE - 1 && lz === CHUNK_SIZE - 1) dirty.add(chunkKey(cx + 1, cz + 1));
      for (const key of dirty) {
        if (!loaded.has(key)) continue;
        const [kx, kz] = key.split(',').map(Number);
        sendMesh(kx, kz);
      }
      break;
    }
    case 'unload': {
      const key = chunkKey(msg.cx, msg.cz);
      loaded.delete(key);
      // Keep data only while some loaded chunk neighbours it; otherwise free memory
      let needed = false;
      for (let dx = -1; dx <= 1 && !needed; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (loaded.has(chunkKey(msg.cx + dx, msg.cz + dz))) {
            needed = true;
            break;
          }
        }
      }
      if (!needed) cache.delete(key);
      break;
    }
  }
};
