import { Block, CHUNK_HEIGHT, CHUNK_SIZE, WATER_LEVEL, blockIndex } from './blocks';
import { SimplexNoise, hash2, hash3 } from './noise';

export const enum Biome {
  Forest = 0,
  Desert = 1,
  Mountains = 2,
}

export interface ColumnInfo {
  height: number;
  biome: Biome;
}

const SNOW_LINE = 54;
const TREE_MARGIN = 3;

export class TerrainGenerator {
  private readonly seed: number;
  private readonly continental: SimplexNoise;
  private readonly detail: SimplexNoise;
  private readonly mountain: SimplexNoise;
  private readonly temperature: SimplexNoise;
  private readonly humidity: SimplexNoise;
  private readonly cave1: SimplexNoise;
  private readonly cave2: SimplexNoise;
  private readonly cheese: SimplexNoise;
  private readonly ore: SimplexNoise;

  constructor(seed: number) {
    this.seed = seed | 0;
    this.continental = new SimplexNoise(seed * 7 + 1);
    this.detail = new SimplexNoise(seed * 7 + 2);
    this.mountain = new SimplexNoise(seed * 7 + 3);
    this.temperature = new SimplexNoise(seed * 7 + 4);
    this.humidity = new SimplexNoise(seed * 7 + 5);
    this.cave1 = new SimplexNoise(seed * 7 + 6);
    this.cave2 = new SimplexNoise(seed * 7 + 7);
    this.cheese = new SimplexNoise(seed * 7 + 8);
    this.ore = new SimplexNoise(seed * 7 + 9);
  }

  column(x: number, z: number): ColumnInfo {
    const cont = this.continental.fbm2D(x / 260, z / 260, 4);
    const det = this.detail.fbm2D(x / 48, z / 48, 3);
    const m = this.mountain.fbm2D(x / 170 + 100, z / 170 + 100, 4);
    // Smooth mountain mask: 0 in lowlands, 1 in mountain regions
    const mask = Math.min(1, Math.max(0, (m - 0.12) / 0.4));
    const ridge = 1 - Math.abs(this.mountain.noise2D(x / 60 + 300, z / 60 + 300));
    let height = 28 + cont * 11 + det * 4;
    height += mask * mask * (22 + ridge * 18);
    height = Math.floor(Math.min(CHUNK_HEIGHT - 2, Math.max(4, height)));

    const temp = this.temperature.fbm2D(x / 320 + 500, z / 320 + 500, 2);
    const hum = this.humidity.fbm2D(x / 280 - 500, z / 280 - 500, 2);

    let biome = Biome.Forest;
    if (mask > 0.55 || height > 48) biome = Biome.Mountains;
    else if (temp > 0.15 && hum < 0.1) biome = Biome.Desert;
    return { height, biome };
  }

  private isCave(x: number, y: number, z: number): boolean {
    const a = this.cave1.noise3D(x / 34, y / 18, z / 34);
    const b = this.cave2.noise3D(x / 34 + 77, y / 18 + 77, z / 34 + 77);
    if (a * a + b * b < 0.018) return true;
    const c = this.cheese.noise3D(x / 26, y / 14, z / 26);
    return c > 0.64;
  }

  private oreAt(x: number, y: number, z: number): number {
    const n = this.ore.noise3D(x / 6.5, y / 6.5, z / 6.5);
    if (y < 14 && n > 0.9 && hash3(x, y, z, this.seed + 11) < 0.6) return Block.DiamondOre;
    if (y < 24 && n < -0.9) return Block.GoldOre;
    const n2 = this.ore.noise3D(x / 7 + 200, y / 7, z / 7 + 200);
    if (y < 44 && n2 > 0.87) return Block.IronOre;
    if (y < 64 && n2 < -0.83) return Block.CoalOre;
    const g = this.ore.noise3D(x / 11 - 300, y / 11, z / 11 - 300);
    if (g > 0.85) return Block.Gravel;
    return Block.Stone;
  }

  /** Returns true if a tree trunk originates at world column (x, z). */
  private treeAt(x: number, z: number, biome: Biome, height: number): number {
    if (biome !== Biome.Forest || height <= WATER_LEVEL + 1) return 0;
    const h = hash2(x, z, this.seed + 31);
    if (h > 0.026) return 0;
    // Local maximum test to avoid overlapping trees
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (dx === 0 && dz === 0) continue;
        if (hash2(x + dx, z + dz, this.seed + 31) < h) return 0;
      }
    }
    return 4 + Math.floor(hash2(x, z, this.seed + 32) * 3); // trunk height 4..6
  }

  private cactusAt(x: number, z: number, biome: Biome, height: number): number {
    if (biome !== Biome.Desert || height <= WATER_LEVEL + 1) return 0;
    const h = hash2(x, z, this.seed + 41);
    if (h > 0.006) return 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dz === 0) continue;
        if (hash2(x + dx, z + dz, this.seed + 41) < h) return 0;
      }
    }
    return 2 + Math.floor(hash2(x, z, this.seed + 42) * 2);
  }

  generateChunk(cx: number, cz: number): Uint8Array {
    const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT);
    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;
    const columns: ColumnInfo[] = new Array(CHUNK_SIZE * CHUNK_SIZE);

    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        const col = this.column(wx, wz);
        columns[lx * CHUNK_SIZE + lz] = col;
        const { height, biome } = col;
        const base = blockIndex(lx, 0, lz);

        const nearWater = height <= WATER_LEVEL + 1;
        let topBlock: number;
        let fillBlock: number;
        let fillDepth = 3;
        if (biome === Biome.Desert || nearWater) {
          topBlock = Block.Sand;
          fillBlock = Block.Sand;
          fillDepth = biome === Biome.Desert ? 5 : 3;
        } else if (biome === Biome.Mountains) {
          if (height >= SNOW_LINE) {
            topBlock = Block.Snow;
            fillBlock = Block.Stone;
            fillDepth = 1;
          } else if (height > 44) {
            topBlock = Block.Stone;
            fillBlock = Block.Stone;
            fillDepth = 0;
          } else {
            topBlock = Block.Grass;
            fillBlock = Block.Dirt;
          }
        } else {
          topBlock = Block.Grass;
          fillBlock = Block.Dirt;
        }

        for (let y = 0; y <= height; y++) {
          let id: number;
          if (y === 0 || (y < 4 && hash3(wx, y, wz, this.seed) < 0.6 - y * 0.15)) {
            id = Block.Bedrock;
          } else if (y === height) {
            id = topBlock;
          } else if (y > height - 1 - fillDepth) {
            id = fillBlock;
            if (biome === Biome.Desert && y < height - 2) id = Block.Sandstone;
          } else {
            id = this.oreAt(wx, y, wz);
          }
          if (id !== Block.Bedrock && y < WATER_LEVEL && y > 3) {
            const protectWater = height <= WATER_LEVEL + 1 && y >= height - 3;
            if (!protectWater && this.isCave(wx, y, wz)) id = Block.Air;
          }
          blocks[base + y] = id;
        }
        for (let y = height + 1; y <= WATER_LEVEL; y++) blocks[base + y] = Block.Water;
      }
    }

    // Vegetation, including trees whose trunk lies in neighboring chunks
    for (let lx = -TREE_MARGIN; lx < CHUNK_SIZE + TREE_MARGIN; lx++) {
      for (let lz = -TREE_MARGIN; lz < CHUNK_SIZE + TREE_MARGIN; lz++) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        const inside = lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE;
        const col = inside ? columns[lx * CHUNK_SIZE + lz] : this.column(wx, wz);
        const trunk = this.treeAt(wx, wz, col.biome, col.height);
        if (trunk > 0) {
          this.placeTree(blocks, lx, col.height + 1, lz, trunk);
          continue;
        }
        if (inside) {
          const cactus = this.cactusAt(wx, wz, col.biome, col.height);
          if (cactus > 0) {
            const base = blockIndex(lx, 0, lz);
            for (let i = 1; i <= cactus && col.height + i < CHUNK_HEIGHT; i++) {
              blocks[base + col.height + i] = Block.Cactus;
            }
          }
        }
      }
    }
    return blocks;
  }

  private placeTree(blocks: Uint8Array, lx: number, y0: number, lz: number, trunk: number): void {
    const set = (x: number, y: number, z: number, id: number, overwrite: boolean) => {
      if (x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE || y < 0 || y >= CHUNK_HEIGHT) return;
      const idx = blockIndex(x, y, z);
      if (overwrite || blocks[idx] === Block.Air) blocks[idx] = id;
    };
    const top = y0 + trunk - 1;
    // Leaves: two wide layers, then a narrower cap
    for (let y = top - 2; y <= top + 1; y++) {
      const r = y >= top ? 1 : 2;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) === r && Math.abs(dz) === r && (r === 2 || y === top + 1)) {
            if (hash3(lx + dx, y, lz + dz, this.seed) < 0.5) continue;
          }
          set(lx + dx, y, lz + dz, Block.Leaves, false);
        }
      }
    }
    set(lx, top + 2, lz, Block.Leaves, false);
    for (let y = y0; y <= top; y++) set(lx, y, lz, Block.Log, true);
  }
}
