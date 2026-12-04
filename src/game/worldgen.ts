/**
 * Pure, dependency-free world generation.
 * Runs identically on the main thread and inside the chunk workers, so a chunk
 * can always be regenerated deterministically from (seed, cx, cz).
 */
import { Block } from './blocks'
import { CHUNK_SIZE, SEA_LEVEL, WORLD_HEIGHT, chunkIndex } from './constants'
import { clamp, fbm2, fbm3, hash2i, hash3i, mulberry32, noise2, ridged2, smoothstep } from './noise'

export type Biome = 'forest' | 'plains' | 'desert' | 'mountains' | 'ocean' | 'beach'

export interface BiomeSample {
  biome: Biome
  /** Surface height (topmost solid block). */
  height: number
  /** Temperature/noise used for blending. */
  moisture: number
  temperature: number
}

const ORE_VEINS: { block: Block; yMin: number; yMax: number; minSize: number; maxSize: number; perChunk: number }[] = [
  { block: Block.CoalOre, yMin: 4, yMax: 58, minSize: 7, maxSize: 14, perChunk: 16 },
  { block: Block.IronOre, yMin: 3, yMax: 44, minSize: 5, maxSize: 10, perChunk: 11 },
  { block: Block.GoldOre, yMin: 2, yMax: 26, minSize: 4, maxSize: 8, perChunk: 5 },
  { block: Block.DiamondOre, yMin: 1, yMax: 15, minSize: 3, maxSize: 6, perChunk: 3 },
]

/** Sampled once per chunk column and cached. */
const biomeCache = new Map<string, BiomeSample>()

export function clearBiomeCache() {
  biomeCache.clear()
}

export function sampleColumn(seed: number, wx: number, wz: number): BiomeSample {
  const key = seed + ':' + wx + ',' + wz
  const cached = biomeCache.get(key)
  if (cached) return cached

  const continent = fbm2(wx * 0.0045, wz * 0.0045, 4, seed + 11)
  const hills = fbm2(wx * 0.021, wz * 0.021, 4, seed + 27)
  const ridges = ridged2(wx * 0.0075, wz * 0.0075, 4, seed + 53)
  const temperature = fbm2(wx * 0.0032, wz * 0.0032, 3, seed + 101)
  const moisture = fbm2(wx * 0.0055, wz * 0.0055, 3, seed + 211)

  const mountainMask = smoothstep(0.5, 0.74, ridges) * smoothstep(0.34, 0.58, continent)
  // Base range ~17..46 so oceans, beaches and plains all exist near sea level.
  const baseHeight = 11 + continent * 24 + hills * 8
  const height = Math.round(clamp(baseHeight + mountainMask * 32, 3, WORLD_HEIGHT - 8))

  let biome: Biome
  if (height <= SEA_LEVEL - 1) {
    biome = 'ocean'
  } else if (height <= SEA_LEVEL + 1 && continent < 0.52) {
    biome = 'beach'
  } else if (height > SEA_LEVEL + 20) {
    biome = 'mountains'
  } else if (temperature > 0.6 && moisture < 0.44) {
    biome = 'desert'
  } else if (moisture > 0.5) {
    biome = 'forest'
  } else {
    biome = 'plains'
  }

  const sample: BiomeSample = { biome, height, moisture, temperature }
  if (biomeCache.size > 60000) biomeCache.clear()
  biomeCache.set(key, sample)
  return sample
}

function heightOnly(seed: number, wx: number, wz: number): number {
  return sampleColumn(seed, wx, wz).height
}

/** 3D cave carving test. Two overlapping noise fields create worms and caverns. */
function isCave(seed: number, x: number, y: number, z: number): boolean {
  if (y < 3) return false
  const worm = fbm3(x * 0.033, y * 0.055, z * 0.033, 3, seed + 977)
  const cavern = fbm3(x * 0.018, y * 0.038, z * 0.018, 2, seed + 1337)
  // Narrow tunnels in the upper crust, wide caverns deeper down.
  const depthFactor = smoothstep(48, 12, y)
  const wormThreshold = 0.63 - depthFactor * 0.05
  const cavernThreshold = 0.7 - depthFactor * 0.055
  return worm > wormThreshold || cavern > cavernThreshold
}

function surfaceBlockFor(biome: Biome, height: number, slopeHint: number): Block {
  switch (biome) {
    case 'desert':
      return Block.Sand
    case 'beach':
      return Block.Sand
    case 'ocean':
      return height < SEA_LEVEL - 4 ? Block.Gravel : Block.Sand
    case 'mountains':
      if (height > 58) return Block.Snow
      return slopeHint > 0.62 ? Block.SnowStone : Block.Stone
    default:
      return Block.Grass
  }
}

/**
 * Generate one chunk into a flat Uint8Array laid out by chunkIndex().
 * `neighborHeight` is a function used for tree/decoration spill-over checks.
 */
export function generateChunk(seed: number, cx: number, cz: number): Uint8Array {
  const data = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT)
  const originX = cx * CHUNK_SIZE
  const originZ = cz * CHUNK_SIZE

  // ---- terrain columns -----------------------------------------------------
  for (let z = 0; z < CHUNK_SIZE; z++) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      const wx = originX + x
      const wz = originZ + z
      const sample = sampleColumn(seed, wx, wz)
      const height = sample.height
      const slope = Math.abs(height - heightOnly(seed, wx + 1, wz)) + Math.abs(height - heightOnly(seed, wx, wz + 1))
      const top = surfaceBlockFor(sample.biome, height, slope > 3 ? 0.7 : 0.2)

      for (let y = 0; y <= height; y++) {
        let block: Block
        if (y === 0) {
          block = Block.Bedrock
        } else if (y < 3 && hash3i(wx, y, wz, seed + 7) > 0.45) {
          block = Block.Bedrock
        } else if (y === height) {
          block = top
        } else if (y > height - 4) {
          block =
            sample.biome === 'desert' || sample.biome === 'beach'
              ? y === height - 1
                ? Block.Sandstone
                : Block.Sand
              : top === Block.Sand
                ? Block.Sand
                : top === Block.Grass
                  ? Block.Dirt
                  : Block.Stone
        } else {
          block = Block.Stone
        }

        if (block === Block.Stone && isCave(seed, wx, y, wz)) {
          block = Block.Air
        }
        data[chunkIndex(x, y, z)] = block
      }

      // Water fills every air block below the sea surface (the surface plane is
      // exactly Y = SEA_LEVEL = 25). Cold biomes freeze the top layer.
      for (let y = height + 1; y < SEA_LEVEL; y++) {
        if (data[chunkIndex(x, y, z)] === Block.Air) {
          const freezing = sample.temperature < 0.22 && y === SEA_LEVEL - 1
          data[chunkIndex(x, y, z)] = freezing ? Block.Ice : Block.Water
        }
      }

      // Snow caps above the tree line.
      if (sample.biome === 'mountains' && height > 52) {
        for (let y = height; y > height - 3; y--) {
          const idx = chunkIndex(x, y, z)
          if (data[idx] === Block.Stone || data[idx] === Block.SnowStone) data[idx] = Block.Snow
        }
      }
    }
  }

  // ---- ore veins -----------------------------------------------------------
  for (const vein of ORE_VEINS) {
    const rand = mulberry32(
      (Math.imul(cx, 0x9e3779b1) ^ Math.imul(cz, 0x85ebca6b) ^ Math.imul(vein.block, 0xc2b2ae35) ^ seed) | 0,
    )
    for (let i = 0; i < vein.perChunk; i++) {
      const sx = Math.floor(rand() * CHUNK_SIZE)
      const sz = Math.floor(rand() * CHUNK_SIZE)
      const yRange = vein.yMax - vein.yMin
      const sy = vein.yMin + Math.floor(rand() * yRange)
      const size = vein.minSize + Math.floor(rand() * (vein.maxSize - vein.minSize + 1))
      let ox = sx
      let oy = sy
      let oz = sz
      for (let step = 0; step < size; step++) {
        if (ox >= 0 && ox < CHUNK_SIZE && oz >= 0 && oz < CHUNK_SIZE && oy > 0 && oy < WORLD_HEIGHT) {
          const idx = chunkIndex(ox, oy, oz)
          if (data[idx] === Block.Stone) data[idx] = vein.block
        }
        const dir = Math.floor(rand() * 6)
        if (dir === 0) ox += 1
        else if (dir === 1) ox -= 1
        else if (dir === 2) oy += 1
        else if (dir === 3) oy -= 1
        else if (dir === 4) oz += 1
        else oz -= 1
      }
    }
  }

  // ---- decorations: trees, cacti, boulders --------------------------------
  // Decorations are placed in a 2-block margin around the chunk so that trees
  // rooted in a neighbouring chunk still reach into this one.
  const margin = 3
  for (let dz = -margin; dz < CHUNK_SIZE + margin; dz++) {
    for (let dx = -margin; dx < CHUNK_SIZE + margin; dx++) {
      const wx = originX + dx
      const wz = originZ + dz
      const sample = sampleColumn(seed, wx, wz)
      const r = hash2i(wx, wz, seed + 501)
      const inChunk = dx >= 0 && dx < CHUNK_SIZE && dz >= 0 && dz < CHUNK_SIZE

      if (sample.biome === 'desert') {
        if (r > 0.975 && inChunk) {
          const h = 2 + Math.floor(hash2i(wx, wz, seed + 77) * 3)
          for (let i = 1; i <= h; i++) {
            const y = sample.height + i
            if (y < WORLD_HEIGHT) data[chunkIndex(dx, y, dz)] = Block.Cactus
          }
        }
        continue
      }

      if (sample.biome === 'mountains' || sample.biome === 'ocean' || sample.biome === 'beach') continue

      const density = sample.biome === 'forest' ? 0.965 : 0.994
      if (r <= density) continue

      const trunk = 4 + Math.floor(hash2i(wx, wz, seed + 91) * 3)
      const leafRadius = sample.biome === 'forest' ? 2 : 2
      const baseY = sample.height + 1

      for (let ly = -leafRadius; ly <= leafRadius; ly++) {
        for (let lz = -leafRadius; lz <= leafRadius; lz++) {
          for (let lx = -leafRadius; lx <= leafRadius; lx++) {
            const dist = lx * lx + lz * lz + ly * ly * 1.4
            if (dist > leafRadius * leafRadius * 1.35) continue
            const y = baseY + trunk - 1 + ly
            const x = dx + lx
            const z = dz + lz
            if (x < 0 || z < 0 || x >= CHUNK_SIZE || z >= CHUNK_SIZE) continue
            if (y < 0 || y >= WORLD_HEIGHT) continue
            const idx = chunkIndex(x, y, z)
            if (data[idx] === Block.Air) data[idx] = Block.OakLeaves
          }
        }
      }

      for (let i = 0; i < trunk; i++) {
        const y = baseY + i
        if (y >= WORLD_HEIGHT) break
        const x = dx
        const z = dz
        if (x < 0 || z < 0 || x >= CHUNK_SIZE || z >= CHUNK_SIZE) continue
        data[chunkIndex(x, y, z)] = Block.OakLog
      }
      // Keep the very top of the canopy filled.
      const topY = baseY + trunk
      for (let lz = -1; lz <= 1; lz++) {
        for (let lx = -1; lx <= 1; lx++) {
          const x = dx + lx
          const z = dz + lz
          if (x < 0 || z < 0 || x >= CHUNK_SIZE || z >= CHUNK_SIZE) continue
          if (topY < WORLD_HEIGHT && data[chunkIndex(x, topY, z)] === Block.Air) {
            data[chunkIndex(x, topY, z)] = Block.OakLeaves
          }
        }
      }
    }
  }

  return data
}

/** Highest non-air, non-liquid block in a column, or -1. */
export function columnTop(data: Uint8Array, x: number, z: number): number {
  for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
    const b = data[chunkIndex(x, y, z)]
    if (b !== Block.Air && b !== Block.Water && b !== Block.Ice) return y
  }
  return -1
}

/** Find a safe spawn point near the origin: grass/plains land above sea level. */
export function findSpawn(seed: number): { x: number; y: number; z: number } {
  for (let radius = 0; radius < 160; radius += 4) {
    const steps = radius === 0 ? 1 : Math.max(8, Math.floor(radius * 0.7))
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2
      const wx = Math.round(Math.cos(angle) * radius)
      const wz = Math.round(Math.sin(angle) * radius)
      const s = sampleColumn(seed, wx, wz)
      if (s.biome === 'ocean' || s.height <= SEA_LEVEL + 1) continue
      if (s.biome === 'mountains') continue
      return { x: wx + 0.5, y: s.height + 1.2, z: wz + 0.5 }
    }
  }
  return { x: 0.5, y: SEA_LEVEL + 12, z: 0.5 }
}

export { noise2 }
