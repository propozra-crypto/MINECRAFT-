import * as THREE from 'three';
import { ATLAS_TILES_PER_ROW, ATLAS_TILE_PX, Tile } from './blocks';
import { mulberry32 } from './noise';

type RGB = [number, number, number];

const clamp = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

/** Pixel painter for a single 16x16 tile. */
class TilePainter {
  private readonly data: Uint8ClampedArray<ArrayBuffer>;
  constructor(private readonly rnd: () => number) {
    this.data = new Uint8ClampedArray(new ArrayBuffer(ATLAS_TILE_PX * ATLAS_TILE_PX * 4));
  }

  set(x: number, y: number, c: RGB, a = 255): void {
    const i = (y * ATLAS_TILE_PX + x) * 4;
    this.data[i] = clamp(c[0]);
    this.data[i + 1] = clamp(c[1]);
    this.data[i + 2] = clamp(c[2]);
    this.data[i + 3] = a;
  }

  get(x: number, y: number): RGB {
    const i = (y * ATLAS_TILE_PX + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2]];
  }

  /** Fill with base color plus per-pixel brightness noise. */
  noiseFill(base: RGB, variance: number, alpha = 255): void {
    for (let y = 0; y < ATLAS_TILE_PX; y++) {
      for (let x = 0; x < ATLAS_TILE_PX; x++) {
        const n = (this.rnd() - 0.5) * 2 * variance;
        this.set(x, y, [base[0] + n, base[1] + n, base[2] + n], alpha);
      }
    }
  }

  /** Scatter random speckles of a color. */
  speckle(color: RGB, count: number, variance = 0): void {
    for (let i = 0; i < count; i++) {
      const x = Math.floor(this.rnd() * ATLAS_TILE_PX);
      const y = Math.floor(this.rnd() * ATLAS_TILE_PX);
      const n = (this.rnd() - 0.5) * 2 * variance;
      this.set(x, y, [color[0] + n, color[1] + n, color[2] + n]);
    }
  }

  /** Ore blobs: small 2x2-ish clusters with highlight. */
  oreBlobs(color: RGB, highlight: RGB, count: number): void {
    for (let i = 0; i < count; i++) {
      const x = 1 + Math.floor(this.rnd() * (ATLAS_TILE_PX - 3));
      const y = 1 + Math.floor(this.rnd() * (ATLAS_TILE_PX - 3));
      this.set(x, y, color);
      this.set(x + 1, y, highlight);
      this.set(x, y + 1, highlight);
      this.set(x + 1, y + 1, color);
      if (this.rnd() < 0.5) this.set(x + 2, y + 1, color);
      if (this.rnd() < 0.5) this.set(x - 1, y, color);
    }
  }

  /** Horizontal lines (planks, sandstone layers). */
  hLine(y: number, color: RGB, x0 = 0, x1 = ATLAS_TILE_PX - 1): void {
    for (let x = x0; x <= x1; x++) this.set(x, y, color);
  }

  vLine(x: number, color: RGB, y0 = 0, y1 = ATLAS_TILE_PX - 1): void {
    for (let y = y0; y <= y1; y++) this.set(x, y, color);
  }

  /** Cobblestone-like cells using jittered grid. */
  cobble(base: RGB, dark: RGB, cell: number): void {
    this.noiseFill(base, 14);
    for (let gy = 0; gy < ATLAS_TILE_PX; gy += cell) {
      const off = Math.floor(this.rnd() * cell);
      for (let gx = 0; gx < ATLAS_TILE_PX; gx += cell) {
        const x = (gx + off) % ATLAS_TILE_PX;
        for (let i = 0; i < cell; i++) {
          this.set((x + i) % ATLAS_TILE_PX, gy, dark);
          this.set(x, (gy + i) % ATLAS_TILE_PX, dark);
        }
      }
    }
  }

  blit(ctx: CanvasRenderingContext2D, tx: number, ty: number): void {
    const img = new ImageData(this.data, ATLAS_TILE_PX, ATLAS_TILE_PX);
    ctx.putImageData(img, tx * ATLAS_TILE_PX, ty * ATLAS_TILE_PX);
  }
}

const GRASS: RGB = [96, 160, 56];
const DIRT: RGB = [128, 92, 60];
const STONE: RGB = [125, 125, 125];
const SAND: RGB = [219, 207, 160];
const WOOD: RGB = [105, 82, 50];
const WOOD_LIGHT: RGB = [165, 132, 82];
const LEAF: RGB = [52, 120, 36];
const SNOW: RGB = [240, 245, 250];
const CACTUS: RGB = [68, 128, 48];
const PLANK: RGB = [170, 136, 82];

function paintTile(tile: number, p: TilePainter): void {
  switch (tile) {
    case Tile.GrassTop:
      p.noiseFill(GRASS, 16);
      p.speckle([76, 140, 44], 24, 6);
      break;
    case Tile.GrassSide: {
      p.noiseFill(DIRT, 14);
      for (let x = 0; x < ATLAS_TILE_PX; x++) {
        const depth = 2 + (x % 3 === 0 ? 1 : 0) + (x % 5 === 0 ? 1 : 0);
        for (let y = 0; y < depth; y++) p.set(x, y, [GRASS[0] - y * 6, GRASS[1] - y * 6, GRASS[2] - y * 4]);
      }
      break;
    }
    case Tile.Dirt:
      p.noiseFill(DIRT, 16);
      p.speckle([98, 70, 44], 18, 6);
      break;
    case Tile.Stone:
      p.noiseFill(STONE, 12);
      p.speckle([100, 100, 100], 20, 8);
      p.speckle([145, 145, 145], 14, 6);
      break;
    case Tile.Sand:
      p.noiseFill(SAND, 10);
      p.speckle([200, 188, 140], 16, 6);
      break;
    case Tile.LogSide:
      p.noiseFill(WOOD, 10);
      for (let x = 0; x < ATLAS_TILE_PX; x += 3) p.vLine(x, [WOOD[0] - 22, WOOD[1] - 18, WOOD[2] - 12]);
      for (let x = 1; x < ATLAS_TILE_PX; x += 5) p.vLine(x, [WOOD[0] + 14, WOOD[1] + 12, WOOD[2] + 8], 2, 13);
      break;
    case Tile.LogTop: {
      p.noiseFill(WOOD, 8);
      for (let r = 6; r >= 0; r -= 2) {
        const c: RGB = r % 4 === 0 ? WOOD_LIGHT : [WOOD[0] - 10, WOOD[1] - 8, WOOD[2] - 6];
        for (let x = 7 - r; x <= 8 + r; x++) {
          p.set(x, 7 - r, c);
          p.set(x, 8 + r, c);
        }
        for (let y = 7 - r; y <= 8 + r; y++) {
          p.set(7 - r, y, c);
          p.set(8 + r, y, c);
        }
      }
      break;
    }
    case Tile.Leaves:
      p.noiseFill(LEAF, 18);
      p.speckle([32, 90, 24], 40, 8);
      p.speckle([80, 150, 52], 20, 8);
      break;
    case Tile.Water:
      p.noiseFill([48, 96, 200], 10, 150);
      p.speckle([90, 140, 230], 18, 6);
      break;
    case Tile.Snow:
      p.noiseFill(SNOW, 6);
      break;
    case Tile.SnowSide: {
      p.noiseFill(DIRT, 14);
      for (let x = 0; x < ATLAS_TILE_PX; x++) {
        const depth = 3 + (x % 4 === 0 ? 1 : 0);
        for (let y = 0; y < depth; y++) p.set(x, y, SNOW);
      }
      break;
    }
    case Tile.CactusSide:
      p.noiseFill(CACTUS, 8);
      for (let x = 1; x < ATLAS_TILE_PX; x += 4) p.vLine(x, [CACTUS[0] - 20, CACTUS[1] - 30, CACTUS[2] - 14]);
      for (let x = 3; x < ATLAS_TILE_PX; x += 4) p.vLine(x, [CACTUS[0] + 20, CACTUS[1] + 24, CACTUS[2] + 12]);
      p.speckle([30, 60, 24], 10);
      break;
    case Tile.CactusTop:
      p.noiseFill(CACTUS, 8);
      for (let i = 0; i < ATLAS_TILE_PX; i++) {
        p.set(i, 0, [CACTUS[0] - 20, CACTUS[1] - 30, CACTUS[2] - 14]);
        p.set(i, 15, [CACTUS[0] - 20, CACTUS[1] - 30, CACTUS[2] - 14]);
        p.set(0, i, [CACTUS[0] - 20, CACTUS[1] - 30, CACTUS[2] - 14]);
        p.set(15, i, [CACTUS[0] - 20, CACTUS[1] - 30, CACTUS[2] - 14]);
      }
      break;
    case Tile.CoalOre:
      paintTile(Tile.Stone, p);
      p.oreBlobs([28, 28, 30], [55, 55, 58], 5);
      break;
    case Tile.IronOre:
      paintTile(Tile.Stone, p);
      p.oreBlobs([200, 160, 130], [230, 200, 170], 5);
      break;
    case Tile.GoldOre:
      paintTile(Tile.Stone, p);
      p.oreBlobs([240, 200, 50], [255, 235, 120], 5);
      break;
    case Tile.DiamondOre:
      paintTile(Tile.Stone, p);
      p.oreBlobs([90, 220, 220], [180, 255, 255], 4);
      break;
    case Tile.Bedrock:
      p.noiseFill([70, 70, 70], 36);
      p.speckle([30, 30, 30], 30, 10);
      p.speckle([110, 110, 110], 20, 10);
      break;
    case Tile.Planks:
      p.noiseFill(PLANK, 8);
      for (let y = 0; y < ATLAS_TILE_PX; y += 4) p.hLine(y, [PLANK[0] - 48, PLANK[1] - 40, PLANK[2] - 26]);
      p.vLine(4, [PLANK[0] - 48, PLANK[1] - 40, PLANK[2] - 26], 1, 3);
      p.vLine(12, [PLANK[0] - 48, PLANK[1] - 40, PLANK[2] - 26], 5, 7);
      p.vLine(2, [PLANK[0] - 48, PLANK[1] - 40, PLANK[2] - 26], 9, 11);
      p.vLine(10, [PLANK[0] - 48, PLANK[1] - 40, PLANK[2] - 26], 13, 15);
      break;
    case Tile.Gravel:
      p.noiseFill([128, 124, 120], 22);
      p.speckle([90, 86, 82], 24, 10);
      p.speckle([160, 156, 150], 24, 10);
      break;
    case Tile.Cobblestone:
      p.cobble(STONE, [86, 86, 86], 4);
      break;
    case Tile.Sandstone:
      p.noiseFill(SAND, 6);
      p.hLine(0, [196, 182, 134]);
      p.hLine(5, [196, 182, 134], 3, 12);
      p.hLine(10, [196, 182, 134], 0, 8);
      p.hLine(15, [196, 182, 134]);
      break;
    case Tile.SandstoneTop:
      p.noiseFill(SAND, 6);
      p.speckle([205, 192, 146], 20, 4);
      break;
    case Tile.Glass: {
      p.noiseFill([255, 255, 255], 0, 0);
      const edge: RGB = [210, 230, 240];
      for (let i = 0; i < ATLAS_TILE_PX; i++) {
        p.set(i, 0, edge, 255);
        p.set(i, 15, edge, 255);
        p.set(0, i, edge, 255);
        p.set(15, i, edge, 255);
      }
      for (let i = 2; i < 7; i++) p.set(i, 8 - i, [235, 245, 250], 180);
      for (let i = 3; i < 10; i++) p.set(i, 13 - i, [235, 245, 250], 120);
      break;
    }
    case Tile.CraftingTop:
      paintTile(Tile.Planks, p);
      for (let i = 0; i < ATLAS_TILE_PX; i++) {
        p.set(i, 0, [90, 70, 40]);
        p.set(i, 15, [90, 70, 40]);
        p.set(0, i, [90, 70, 40]);
        p.set(15, i, [90, 70, 40]);
      }
      for (let i = 2; i < 14; i++) {
        p.set(i, 7, [120, 120, 125]);
        p.set(i, 8, [120, 120, 125]);
        p.set(7, i, [120, 120, 125]);
        p.set(8, i, [120, 120, 125]);
      }
      break;
    case Tile.CraftingSide:
      paintTile(Tile.Planks, p);
      for (let x = 0; x < ATLAS_TILE_PX; x++) p.set(x, 0, [90, 70, 40]);
      // hanging tools: saw + hammer silhouettes
      for (let y = 3; y < 10; y++) p.set(3, y, [140, 140, 145]);
      for (let x = 2; x < 6; x++) p.set(x, 10, [140, 140, 145]);
      for (let y = 3; y < 12; y++) p.set(11, y, [90, 70, 40]);
      for (let x = 9; x < 14; x++) {
        p.set(x, 3, [130, 130, 135]);
        p.set(x, 4, [130, 130, 135]);
      }
      break;
    case Tile.FurnaceSide:
      p.cobble(STONE, [86, 86, 86], 4);
      break;
    case Tile.FurnaceFront:
      p.cobble(STONE, [86, 86, 86], 4);
      for (let y = 9; y < 14; y++) for (let x = 4; x < 12; x++) p.set(x, y, [30, 25, 20]);
      for (let x = 5; x < 11; x++) {
        p.set(x, 12, [255, 170, 40]);
        p.set(x, 13, [255, 110, 20]);
      }
      p.set(6, 11, [255, 220, 90]);
      p.set(9, 11, [255, 200, 70]);
      break;
    case Tile.Torch: {
      p.noiseFill([0, 0, 0], 0, 0);
      for (let y = 6; y < 16; y++) {
        p.set(7, y, [120, 90, 50], 255);
        p.set(8, y, [100, 74, 40], 255);
      }
      for (let y = 3; y < 7; y++) {
        p.set(7, y, [255, 210, 70], 255);
        p.set(8, y, [255, 180, 40], 255);
      }
      p.set(7, 2, [255, 240, 150], 255);
      p.set(8, 2, [255, 240, 150], 255);
      p.set(7, 1, [255, 120, 30], 200);
      break;
    }
    default:
      p.noiseFill([255, 0, 255], 0);
  }
}

export interface Atlas {
  texture: THREE.Texture;
  canvas: HTMLCanvasElement;
}

export function createAtlas(): Atlas {
  const size = ATLAS_TILES_PER_ROW * ATLAS_TILE_PX;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.clearRect(0, 0, size, size);

  const tileCount = Tile.Torch + 1;
  for (let t = 0; t < tileCount; t++) {
    const painter = new TilePainter(mulberry32(1000 + t * 7919));
    paintTile(t, painter);
    painter.blit(ctx, t % ATLAS_TILES_PER_ROW, Math.floor(t / ATLAS_TILES_PER_ROW));
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return { texture, canvas };
}

/** Draw a single tile into a small canvas data URL for UI icons. */
export function tileDataURL(atlas: HTMLCanvasElement, tile: number, scale = 3): string {
  const c = document.createElement('canvas');
  c.width = ATLAS_TILE_PX * scale;
  c.height = ATLAS_TILE_PX * scale;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    atlas,
    (tile % ATLAS_TILES_PER_ROW) * ATLAS_TILE_PX,
    Math.floor(tile / ATLAS_TILES_PER_ROW) * ATLAS_TILE_PX,
    ATLAS_TILE_PX,
    ATLAS_TILE_PX,
    0,
    0,
    c.width,
    c.height,
  );
  return c.toDataURL();
}
