import {
  ATLAS_TILES_PER_ROW,
  BLOCKS,
  Block,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
} from './blocks';

export interface MeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  /** Per-vertex warm light from nearby torches, 0..1. */
  torch: Float32Array;
  indices: Uint32Array;
}

/** Torch light reach in blocks. */
export const TORCH_RADIUS = 7;

export type TorchList = Array<[number, number, number]>;

function torchLightAt(torches: TorchList, x: number, y: number, z: number): number {
  let best = 0;
  for (let i = 0; i < torches.length; i++) {
    const t = torches[i];
    const dx = x - t[0] - 0.5;
    const dy = y - t[1] - 0.6;
    const dz = z - t[2] - 0.5;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d >= TORCH_RADIUS) continue;
    const v = 1 - d / TORCH_RADIUS;
    const l = v * v;
    if (l > best) best = l;
  }
  return best;
}

export interface ChunkMeshResult {
  opaque: MeshBuffers;
  water: MeshBuffers;
}

export type BlockGetter = (x: number, y: number, z: number) => number;

// Face definitions: dir, 4 corner offsets (CCW from outside), per-face brightness
// Vertex order for each face is chosen so that UVs map consistently.
interface FaceDef {
  dir: [number, number, number];
  corners: [number, number, number][];
  uv: [number, number][];
  shade: number;
}

const FACES: FaceDef[] = [
  // +X
  { dir: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.8 },
  // -X
  { dir: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.8 },
  // +Y
  { dir: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 1.0 },
  // -Y
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.5 },
  // +Z
  { dir: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.65 },
  // -Z
  { dir: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.65 },
];

// For ambient occlusion we need, per face and per corner, the two side neighbors and the corner neighbor.
// Precompute offsets relative to the block for each face corner.
const AO_OFFSETS: [number, number, number][][][] = FACES.map((face) =>
  face.corners.map((c) => {
    const d = face.dir;
    // Tangent axes: the two axes not equal to the face normal axis
    const axisN = d[0] !== 0 ? 0 : d[1] !== 0 ? 1 : 2;
    const a1 = (axisN + 1) % 3;
    const a2 = (axisN + 2) % 3;
    const s1 = c[a1] === 1 ? 1 : -1;
    const s2 = c[a2] === 1 ? 1 : -1;
    const base: [number, number, number] = [d[0], d[1], d[2]];
    const side1: [number, number, number] = [...base];
    side1[a1] += s1;
    const side2: [number, number, number] = [...base];
    side2[a2] += s2;
    const corner: [number, number, number] = [...base];
    corner[a1] += s1;
    corner[a2] += s2;
    return [side1, side2, corner];
  }),
);

const AO_LEVELS = [0.45, 0.65, 0.82, 1.0];
const TILE_UV = 1 / ATLAS_TILES_PER_ROW;
const UV_EPS = 0.0005;

class GrowBuffer {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  torch: number[] = [];
  indices: number[] = [];
  vertexCount = 0;

  toBuffers(): MeshBuffers {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      colors: new Float32Array(this.colors),
      torch: new Float32Array(this.torch),
      indices: new Uint32Array(this.indices),
    };
  }
}

function occludes(id: number): boolean {
  return id !== Block.Air && BLOCKS[id].opaque;
}

function shouldRenderFace(id: number, neighbor: number): boolean {
  if (neighbor === Block.Air) return true;
  const n = BLOCKS[neighbor];
  if (n.opaque) return false;
  // Transparent neighbor: hide shared faces between identical blocks (glass-glass, water-water)
  return neighbor !== id;
}

/** Torch: a thin 2px-wide post rendered as a small box using the centre strip of the torch tile. */
function emitTorch(target: GrowBuffer, x: number, y: number, z: number): void {
  // Torches are drawn at full brightness and fully lit by themselves
  const tile = BLOCKS[Block.Torch].faces[0];
  const tu = (tile % ATLAS_TILES_PER_ROW) * TILE_UV;
  const tv = 1 - (Math.floor(tile / ATLAS_TILES_PER_ROW) + 1) * TILE_UV;
  const px = TILE_UV / 16;
  const hw = 1 / 16;
  const h = 14 / 16;
  const cx = x + 0.5;
  const cz = z + 0.5;
  for (let f = 0; f < 6; f++) {
    const face = FACES[f];
    if (f === 3) continue; // bottom never visible
    const base = target.vertexCount;
    for (let v = 0; v < 4; v++) {
      const c = face.corners[v];
      target.positions.push(cx + (c[0] - 0.5) * hw * 2, y + c[1] * h, cz + (c[2] - 0.5) * hw * 2);
      target.normals.push(face.dir[0], face.dir[1], face.dir[2]);
      let u: number;
      let vv: number;
      if (f === 2) {
        // top: flame pixels (rows 1-2 of the tile, columns 7-8)
        u = tu + (7 + face.uv[v][0] * 2) * px;
        vv = tv + (13 + face.uv[v][1] * 2) * px;
      } else {
        u = tu + (7 + face.uv[v][0] * 2) * px;
        vv = tv + (face.uv[v][1] === 0 ? 0 : 14) * px;
      }
      target.uvs.push(u, vv);
      target.colors.push(1, 1, 1);
      target.torch.push(1);
    }
    target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    target.vertexCount += 4;
  }
}

export function meshChunk(getBlock: BlockGetter, torches: TorchList = []): ChunkMeshResult {
  const opaque = new GrowBuffer();
  const water = new GrowBuffer();
  const hasTorches = torches.length > 0;

  for (let x = 0; x < CHUNK_SIZE; x++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        const id = getBlock(x, y, z);
        if (id === Block.Air) continue;
        if (id === Block.Torch) {
          emitTorch(opaque, x, y, z);
          continue;
        }
        const def = BLOCKS[id];
        const isWater = def.liquid;
        const target = isWater ? water : opaque;
        const waterTopLowered = isWater && getBlock(x, y + 1, z) !== Block.Water;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nx = x + face.dir[0];
          const ny = y + face.dir[1];
          const nz = z + face.dir[2];
          const neighbor = ny < 0 || ny >= CHUNK_HEIGHT ? Block.Air : getBlock(nx, ny, nz);
          if (ny < 0) continue; // never render the bottom of the world
          if (!shouldRenderFace(id, neighbor)) continue;

          const tile = def.faces[f];
          const tu = (tile % ATLAS_TILES_PER_ROW) * TILE_UV;
          const tv = 1 - (Math.floor(tile / ATLAS_TILES_PER_ROW) + 1) * TILE_UV;

          const base = target.vertexCount;
          const aoVals = [0, 0, 0, 0];
          for (let v = 0; v < 4; v++) {
            const c = face.corners[v];
            let cy = y + c[1];
            if (waterTopLowered && c[1] === 1) cy = y + 0.875;
            target.positions.push(x + c[0], cy, z + c[2]);
            target.normals.push(face.dir[0], face.dir[1], face.dir[2]);
            const u = tu + (face.uv[v][0] === 0 ? UV_EPS : TILE_UV - UV_EPS);
            const vv = tv + (face.uv[v][1] === 0 ? UV_EPS : TILE_UV - UV_EPS);
            target.uvs.push(u, vv);

            let ao = 3;
            if (!isWater) {
              const [o1, o2, o3] = AO_OFFSETS[f][v];
              const s1 = occludes(getBlock(x + o1[0], y + o1[1], z + o1[2])) ? 1 : 0;
              const s2 = occludes(getBlock(x + o2[0], y + o2[1], z + o2[2])) ? 1 : 0;
              const s3 = occludes(getBlock(x + o3[0], y + o3[1], z + o3[2])) ? 1 : 0;
              ao = s1 && s2 ? 0 : 3 - (s1 + s2 + s3);
            }
            aoVals[v] = ao;
            const light = def.glow ? 1 : face.shade * AO_LEVELS[ao];
            target.colors.push(light, light, light);
            target.torch.push(hasTorches ? torchLightAt(torches, x + c[0], cy, z + c[2]) * AO_LEVELS[ao] : 0);
          }
          // Flip quad diagonal to avoid AO anisotropy artifacts
          if (aoVals[0] + aoVals[2] > aoVals[1] + aoVals[3]) {
            target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
          } else {
            target.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
          }
          target.vertexCount += 4;
        }
      }
    }
  }

  return { opaque: opaque.toBuffers(), water: water.toBuffers() };
}
