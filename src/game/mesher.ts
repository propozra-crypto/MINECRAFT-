/**
 * Chunk mesher.
 *
 * For every block face that actually touches a non-occluding neighbour a quad is
 * emitted, with per-vertex ambient occlusion baked into the vertex colour. That
 * keeps hidden geometry off the GPU entirely: a solid 16x16x80 chunk typically
 * produces a few hundred quads instead of ~500k triangles.
 */
import { BLOCKS, Block, isOccluding } from './blocks'
import { CHUNK_SIZE, WORLD_HEIGHT } from './constants'
import { uvRect } from './textures'

export interface MeshBuffers {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  colors: Float32Array
  indices: Uint32Array
}

export interface ChunkMeshData {
  opaque: MeshBuffers
  /** Water, glass, ice, leaves - drawn with blending / alpha test. */
  transparent: MeshBuffers
  /** Face centre positions used by the physics raycast (block picking). */
  nonEmpty: boolean
}

interface FaceDef {
  /** Direction the face points to. */
  dir: [number, number, number]
  normal: [number, number, number]
  /** Corner offsets in block space, counter-clockwise seen from outside. */
  corners: [number, number, number][]
  /** UV of each corner (matches `corners`). */
  uvs: [number, number][]
}

const FACES: FaceDef[] = [
  {
    dir: [1, 0, 0],
    normal: [1, 0, 0],
    corners: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
    uvs: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ],
  },
  {
    dir: [-1, 0, 0],
    normal: [-1, 0, 0],
    corners: [
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
      [0, 0, 0],
    ],
    uvs: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ],
  },
  {
    dir: [0, 1, 0],
    normal: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  },
  {
    dir: [0, -1, 0],
    normal: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  },
  {
    dir: [0, 0, 1],
    normal: [0, 0, 1],
    corners: [
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
      [0, 0, 1],
    ],
    uvs: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ],
  },
  {
    dir: [0, 0, -1],
    normal: [0, 0, -1],
    corners: [
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
    ],
    uvs: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ],
  },
]

/** Ambient occlusion multiplier per occlusion count (0 = fully open). */
const AO_LEVELS = [1, 0.78, 0.6, 0.47]
/** Reused per quad to avoid 6 allocations per face. */
const AO_CACHE = [new Float32Array(4)]

class BufferBuilder {
  positions: number[] = []
  normals: number[] = []
  uvs: number[] = []
  colors: number[] = []
  indices: number[] = []
  quadCount = 0

  reset() {
    this.positions.length = 0
    this.normals.length = 0
    this.uvs.length = 0
    this.colors.length = 0
    this.indices.length = 0
    this.quadCount = 0
  }

  toBuffers(): MeshBuffers {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      colors: new Float32Array(this.colors),
      indices: new Uint32Array(this.indices),
    }
  }
}

/**
 * Padded block buffer: 18 x 18 columns around the chunk, all WORLD_HEIGHT tall.
 * Copying neighbours once turns every neighbour lookup into a flat array read,
 * which is several times faster than calling back into the chunk map.
 */
const PAD = 1
const PADDED_SIZE = CHUNK_SIZE + PAD * 2
const STRIDE_Z = WORLD_HEIGHT
const STRIDE_Y = 1
const STRIDE_X = PADDED_SIZE * WORLD_HEIGHT
/** Face neighbour offsets in the flat padded array. */
const FACE_OFFSETS = [STRIDE_X, -STRIDE_X, 1, -1, STRIDE_Z, -STRIDE_Z]

export class PaddedVolume {
  readonly data: Uint8Array

  constructor() {
    this.data = new Uint8Array(PADDED_SIZE * PADDED_SIZE * WORLD_HEIGHT)
  }

  index(x: number, y: number, z: number): number {
    return ((x + PAD) * PADDED_SIZE + (z + PAD)) * WORLD_HEIGHT + y
  }

  set(x: number, y: number, z: number, block: number) {
    this.data[this.index(x, y, z)] = block
  }

  get(x: number, y: number, z: number): number {
    return this.data[this.index(x, y, z)]
  }
}

export interface MesherInput {
  /** Padded volume with the chunk at [0..15] and one block border around it. */
  volume: PaddedVolume
  /** Chunk coordinates, used only to place the resulting mesh. */
  cx: number
  cz: number
}

function faceTile(blockId: Block, faceIndex: number): number {
  const def = BLOCKS[blockId]
  if (faceIndex === 2) return def.top
  if (faceIndex === 3) return def.bottom
  return def.side
}

export function meshChunk(input: MesherInput): ChunkMeshData {
  const { volume, cx, cz } = input
  void cx
  void cz
  const block = volume.data
  const opaque = new BufferBuilder()
  const transparent = new BufferBuilder()

  // Pre-computed per-corner offsets for ambient occlusion (constant per face).
  const cornerOffsets: number[][] = []

  for (let f = 0; f < 6; f++) {
    const face = FACES[f]
    const axis = face.dir[0] !== 0 ? 0 : face.dir[1] !== 0 ? 1 : 2
    const b = (axis + 1) % 3
    const c = (axis + 2) % 3
    const faceOffset = FACE_OFFSETS[f]
    const perCorner: number[] = []
    for (let v = 0; v < 4; v++) {
      const corner = face.corners[v]
      const sb = corner[b] === 0 ? -1 : 1
      const sc = corner[c] === 0 ? -1 : 1
      const stepB = b === 0 ? STRIDE_X : b === 1 ? 1 : STRIDE_Z
      const stepC = c === 0 ? STRIDE_X : c === 1 ? 1 : STRIDE_Z
      perCorner.push(faceOffset + sb * stepB, faceOffset + sc * stepC, faceOffset + sb * stepB + sc * stepC)
    }
    cornerOffsets.push(perCorner)
  }

  for (let x = 0; x < CHUNK_SIZE; x++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const columnBase = (x + PAD) * STRIDE_X + (z + PAD) * STRIDE_Z
      for (let y = 0; y < WORLD_HEIGHT; y++) {
        const idx = columnBase + y
        const blockId = block[idx]
        if (blockId === Block.Air) continue
        const def = BLOCKS[blockId]
        if (!def) continue
        const builder = def.transparent ? transparent : opaque
        const isLiquid = def.liquid
        const wantAO = !isLiquid && !def.transparent

        for (let f = 0; f < 6; f++) {
          const face = FACES[f]
          const faceOffset = FACE_OFFSETS[f]
          const neighbour = block[idx + faceOffset]

          if (neighbour === blockId) {
            if (
              blockId === Block.Water ||
              blockId === Block.Glass ||
              blockId === Block.Ice ||
              blockId === Block.OakLeaves
            ) {
              continue
            }
          }
          if (isOccluding(neighbour)) continue

          const [u0, v0, u1, v1] = uvRect(faceTile(blockId, f))
          const base = builder.positions.length / 3
          const ao = AO_CACHE[0]
          ao[0] = 1
          ao[1] = 1
          ao[2] = 1
          ao[3] = 1

          if (wantAO) {
            const offsets = cornerOffsets[f]
            for (let v = 0; v < 4; v++) {
              const o = v * 3
              const s1 = isOccluding(block[idx + offsets[o]]) ? 1 : 0
              const s2 = isOccluding(block[idx + offsets[o + 1]]) ? 1 : 0
              const cr = isOccluding(block[idx + offsets[o + 2]]) ? 1 : 0
              const level = s1 && s2 ? 3 : s1 + s2 + cr
              ao[v] = AO_LEVELS[level > 3 ? 3 : level]
            }
          }

          const tint =
            blockId === Block.Grass || blockId === Block.OakLeaves
              ? 0.94 + ((x * 7 + z * 13 + y * 3) % 5) * 0.015
              : 1
          const px = x
          const pz = z
          // Only the very top water block is lowered, so the sea surface reads
          // as a plane while submerged faces stay flush.
          const surfaceLiquid = isLiquid && y + 1 < WORLD_HEIGHT && block[idx + STRIDE_Y] !== blockId
          const shrinkBase = surfaceLiquid ? 0.12 : 0

          for (let v = 0; v < 4; v++) {
            const corner = face.corners[v]
            const shrinkTop = shrinkBase > 0 && corner[1] === 1 ? shrinkBase : 0
            builder.positions.push(px + corner[0], y + corner[1] - shrinkTop, pz + corner[2])
            builder.normals.push(face.normal[0], face.normal[1], face.normal[2])
            const [tu, tv] = face.uvs[v]
            builder.uvs.push(tu === 0 ? u0 : u1, tv === 0 ? v0 : v1)
            const shade = ao[v] * tint
            builder.colors.push(shade, shade, shade)
          }

          // Split the quad along the diagonal that keeps AO gradients smooth.
          if (ao[0] + ao[2] < ao[1] + ao[3]) {
            builder.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base)
          } else {
            builder.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
          }
          builder.quadCount++
        }
      }
    }
  }

  return {
    opaque: opaque.quadCount === 0 ? emptyBuffers() : opaque.toBuffers(),
    transparent: transparent.quadCount === 0 ? emptyBuffers() : transparent.toBuffers(),
    nonEmpty: opaque.quadCount + transparent.quadCount > 0,
  }
}

function emptyBuffers(): MeshBuffers {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    uvs: new Float32Array(0),
    colors: new Float32Array(0),
    indices: new Uint32Array(0),
  }
}

export { PAD, PADDED_SIZE }
