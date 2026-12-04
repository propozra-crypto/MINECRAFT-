import * as THREE from 'three';
import { Block, CHUNK_HEIGHT, CHUNK_SIZE, blockIndex, chunkKey } from './blocks';
import type { ChunkMeshResult, MeshBuffers } from './mesher';
import type { BlockMod, WorkerRequest, WorkerResponse } from '../workers/chunk.worker';
import type { ModifiedBlocks } from '../lib/supabase';
import ChunkWorker from '../workers/chunk.worker?worker';

interface Chunk {
  cx: number;
  cz: number;
  blocks: Uint8Array | null;
  opaque: THREE.Mesh | null;
  water: THREE.Mesh | null;
  group: THREE.Group;
}

const WORKER_COUNT = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));

/** Warm torch glow colour (linear space). */
const TORCH_COLOR = 'vec3(1.0, 0.72, 0.38)';

/**
 * Extends a Lambert material with a per-vertex `torchLight` attribute that adds
 * warm emissive light independent of the sun, so torches glow at night.
 */
function withTorchLight<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float torchLight;\nvarying float vTorch;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTorch = torchLight;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTorch;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * ${TORCH_COLOR} * vTorch * 1.15;`,
      );
  };
  material.customProgramCacheKey = () => 'torchLight';
  return material;
}

export class World {
  readonly scene: THREE.Scene;
  readonly seed: number;
  private readonly chunks = new Map<string, Chunk>();
  private readonly pending = new Set<string>();
  /** key -> Map<blockIndex, id>; the authoritative record of player edits. */
  private readonly mods = new Map<string, Map<number, number>>();
  private readonly workers: Worker[] = [];
  private readonly opaqueMaterial: THREE.Material;
  private readonly waterMaterial: THREE.Material;
  private renderDistance = 4;
  private shadows = true;
  private lastCenter = { cx: Number.NaN, cz: Number.NaN };
  private disposed = false;
  dirty = false;
  /** Invoked for local edits (not for edits applied from the network). */
  onLocalChange: ((x: number, y: number, z: number, id: number) => void) | null = null;

  constructor(scene: THREE.Scene, seed: number, atlas: THREE.Texture, modified: ModifiedBlocks) {
    this.scene = scene;
    this.seed = seed;
    this.opaqueMaterial = withTorchLight(
      new THREE.MeshLambertMaterial({
        map: atlas,
        vertexColors: true,
        alphaTest: 0.5,
        side: THREE.FrontSide,
      }),
    );
    this.waterMaterial = withTorchLight(
      new THREE.MeshLambertMaterial({
        map: atlas,
        vertexColors: true,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    for (const [k, id] of Object.entries(modified)) {
      const [x, y, z] = k.split(',').map(Number);
      this.recordMod(x, y, z, id);
    }

    for (let i = 0; i < WORKER_COUNT; i++) {
      const w = new ChunkWorker();
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => this.onWorkerMessage(ev.data);
      const init: WorkerRequest = { type: 'init', seed };
      w.postMessage(init);
      this.workers.push(w);
    }
  }

  private workerFor(cx: number, cz: number): Worker {
    // Deterministic distribution so setBlock messages reach the worker owning that chunk.
    // All workers share the same generator, but each keeps its own cache; we route by chunk.
    const h = Math.abs((cx * 73856093) ^ (cz * 19349663));
    return this.workers[h % this.workers.length];
  }

  setRenderDistance(d: number): void {
    if (d !== this.renderDistance) {
      this.renderDistance = d;
      this.lastCenter = { cx: Number.NaN, cz: Number.NaN };
    }
  }

  setShadows(on: boolean): void {
    this.shadows = on;
    for (const c of this.chunks.values()) {
      if (c.opaque) {
        c.opaque.castShadow = on;
        c.opaque.receiveShadow = on;
      }
    }
  }

  private recordMod(x: number, y: number, z: number, id: number): void {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const key = chunkKey(cx, cz);
    let m = this.mods.get(key);
    if (!m) {
      m = new Map();
      this.mods.set(key, m);
    }
    m.set(blockIndex(x - cx * CHUNK_SIZE, y, z - cz * CHUNK_SIZE), id);
  }

  /** Serialise edits for persistence. */
  exportMods(): ModifiedBlocks {
    const out: ModifiedBlocks = {};
    for (const [key, m] of this.mods) {
      const [cx, cz] = key.split(',').map(Number);
      for (const [idx, id] of m) {
        const y = idx % CHUNK_HEIGHT;
        const rest = (idx - y) / CHUNK_HEIGHT;
        const lz = rest % CHUNK_SIZE;
        const lx = (rest - lz) / CHUNK_SIZE;
        out[`${cx * CHUNK_SIZE + lx},${y},${cz * CHUNK_SIZE + lz}`] = id;
      }
    }
    return out;
  }

  /** Update loaded chunk set around the player. Call every frame; cheap when unchanged. */
  update(px: number, pz: number): void {
    const cx = Math.floor(px / CHUNK_SIZE);
    const cz = Math.floor(pz / CHUNK_SIZE);
    if (cx === this.lastCenter.cx && cz === this.lastCenter.cz) return;
    this.lastCenter = { cx, cz };
    const r = this.renderDistance;

    // Unload far chunks (hysteresis of +1 to avoid thrashing at borders)
    for (const [key, chunk] of this.chunks) {
      const dx = chunk.cx - cx;
      const dz = chunk.cz - cz;
      if (dx * dx + dz * dz > (r + 1) * (r + 1)) {
        this.disposeChunk(chunk);
        this.chunks.delete(key);
        this.pending.delete(key);
        const msg: WorkerRequest = { type: 'unload', cx: chunk.cx, cz: chunk.cz };
        this.workerFor(chunk.cx, chunk.cz).postMessage(msg);
      }
    }

    // Load near chunks, closest first
    const toLoad: [number, number, number][] = [];
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (dx * dx + dz * dz > r * r + 1) continue;
        const key = chunkKey(cx + dx, cz + dz);
        if (this.chunks.has(key) || this.pending.has(key)) continue;
        toLoad.push([dx * dx + dz * dz, cx + dx, cz + dz]);
      }
    }
    toLoad.sort((a, b) => a[0] - b[0]);
    for (const [, lx, lz] of toLoad) {
      const key = chunkKey(lx, lz);
      this.pending.add(key);
      const mods: Record<string, BlockMod[]> = {};
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const nk = chunkKey(lx + dx, lz + dz);
          const modMap = this.mods.get(nk);
          if (modMap && modMap.size > 0) mods[nk] = Array.from(modMap.entries());
        }
      }
      const msg: WorkerRequest = { type: 'load', cx: lx, cz: lz, mods };
      this.workerFor(lx, lz).postMessage(msg);
    }
  }

  private onWorkerMessage(msg: WorkerResponse): void {
    if (this.disposed) return;
    const key = chunkKey(msg.cx, msg.cz);
    if (msg.type === 'chunk') {
      if (!this.pending.has(key)) return; // unloaded before arriving
      this.pending.delete(key);
      const group = new THREE.Group();
      group.position.set(msg.cx * CHUNK_SIZE, 0, msg.cz * CHUNK_SIZE);
      const chunk: Chunk = { cx: msg.cx, cz: msg.cz, blocks: msg.blocks, opaque: null, water: null, group };
      this.scene.add(group);
      this.chunks.set(key, chunk);
      this.applyMesh(chunk, msg.mesh);
    } else if (msg.type === 'mesh') {
      const chunk = this.chunks.get(key);
      if (!chunk) return;
      this.applyMesh(chunk, msg.mesh);
    }
  }

  private buildGeometry(b: MeshBuffers): THREE.BufferGeometry | null {
    if (b.indices.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(b.uvs, 2));
    g.setAttribute('color', new THREE.BufferAttribute(b.colors, 3));
    g.setAttribute('torchLight', new THREE.BufferAttribute(b.torch, 1));
    g.setIndex(new THREE.BufferAttribute(b.indices, 1));
    g.computeBoundingSphere();
    return g;
  }

  private applyMesh(chunk: Chunk, mesh: ChunkMeshResult): void {
    if (chunk.opaque) {
      chunk.group.remove(chunk.opaque);
      chunk.opaque.geometry.dispose();
      chunk.opaque = null;
    }
    if (chunk.water) {
      chunk.group.remove(chunk.water);
      chunk.water.geometry.dispose();
      chunk.water = null;
    }
    const og = this.buildGeometry(mesh.opaque);
    if (og) {
      const m = new THREE.Mesh(og, this.opaqueMaterial);
      m.castShadow = this.shadows;
      m.receiveShadow = this.shadows;
      m.matrixAutoUpdate = false;
      chunk.group.add(m);
      chunk.opaque = m;
    }
    const wg = this.buildGeometry(mesh.water);
    if (wg) {
      const m = new THREE.Mesh(wg, this.waterMaterial);
      m.renderOrder = 10;
      m.matrixAutoUpdate = false;
      chunk.group.add(m);
      chunk.water = m;
    }
  }

  private disposeChunk(chunk: Chunk): void {
    this.scene.remove(chunk.group);
    chunk.opaque?.geometry.dispose();
    chunk.water?.geometry.dispose();
  }

  getBlock(x: number, y: number, z: number): number {
    if (y < 0 || y >= CHUNK_HEIGHT) return Block.Air;
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.blocks) return Block.Air;
    return chunk.blocks[blockIndex(x - cx * CHUNK_SIZE, y, z - cz * CHUNK_SIZE)];
  }

  isChunkLoaded(x: number, z: number): boolean {
    return this.chunks.has(chunkKey(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)));
  }

  setBlock(x: number, y: number, z: number, id: number, fromNetwork = false): boolean {
    if (y < 0 || y >= CHUNK_HEIGHT) return false;
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.blocks) return false;
    const idx = blockIndex(x - cx * CHUNK_SIZE, y, z - cz * CHUNK_SIZE);
    if (chunk.blocks[idx] === id) return false;
    const wasTorch = chunk.blocks[idx] === Block.Torch;
    chunk.blocks[idx] = id;
    this.recordMod(x, y, z, id);
    this.dirty = true;
    if (!fromNetwork && this.onLocalChange) this.onLocalChange(x, y, z, id);
    // Every worker keeps its own cache, so broadcast to keep all of them coherent
    const msg: WorkerRequest = { type: 'setBlock', x, y, z, id, wasTorch };
    for (const w of this.workers) w.postMessage(msg);
    return true;
  }

  /** Highest non-air, non-water block at column; used for spawning. */
  surfaceHeight(x: number, z: number): number {
    for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
      const b = this.getBlock(x, y, z);
      if (b !== Block.Air && b !== Block.Water) return y;
    }
    return 0;
  }

  get loadedChunkCount(): number {
    return this.chunks.size;
  }

  dispose(): void {
    this.disposed = true;
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    for (const w of this.workers) w.terminate();
    this.opaqueMaterial.dispose();
    this.waterMaterial.dispose();
  }
}
