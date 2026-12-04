/**
 * Procedural pixel-art texture atlas (16x16 px tiles drawn on an HTML5 canvas).
 * No image assets are shipped with the game - every tile is painted here.
 *
 * Layout: 8 columns x 4 rows of 16px tiles. Each tile is surrounded by a 1px
 * border that repeats its edge pixels, which prevents mipmap bleeding between
 * neighbouring tiles at distance.
 */
import * as THREE from 'three'
import { ATLAS_COLUMNS, ATLAS_ROWS, ATLAS_TILE, TILE } from './blocks'
import { mulberry32 } from './noise'

export const PADDING = 1
export const CELL = ATLAS_TILE + PADDING * 2
export const ATLAS_WIDTH = ATLAS_COLUMNS * CELL
export const ATLAS_HEIGHT = ATLAS_ROWS * CELL

/** Normalised UV rect for a tile index: [u0, v0, u1, v1] with v pointing up. */
export function uvRect(tile: number): [number, number, number, number] {
  const col = tile % ATLAS_COLUMNS
  const row = Math.floor(tile / ATLAS_COLUMNS)
  const u0 = (col * CELL + PADDING) / ATLAS_WIDTH
  const u1 = (col * CELL + PADDING + ATLAS_TILE) / ATLAS_WIDTH
  // Canvas rows run downwards, texture v runs upwards (three flipY = true).
  const vTop = (row * CELL + PADDING) / ATLAS_HEIGHT
  const vBottom = (row * CELL + PADDING + ATLAS_TILE) / ATLAS_HEIGHT
  return [u0, 1 - vBottom, u1, 1 - vTop]
}

type RGBA = [number, number, number, number]
type Painter = (px: (x: number, y: number, c: RGBA) => void, rand: () => number) => void

const rgba = (r: number, g: number, b: number, a = 255): RGBA => [r, g, b, a]

function shift(c: RGBA, amount: number, alpha?: number): RGBA {
  return [
    Math.max(0, Math.min(255, c[0] + amount)),
    Math.max(0, Math.min(255, c[1] + amount)),
    Math.max(0, Math.min(255, c[2] + amount)),
    alpha ?? c[3],
  ]
}

/** Fill every pixel with a base colour plus per-pixel grain. */
function grain(base: RGBA, spread: number, rand: () => number): Painter {
  return (px) => {
    for (let y = 0; y < ATLAS_TILE; y++) {
      for (let x = 0; x < ATLAS_TILE; x++) {
        const d = Math.round((rand() - 0.5) * spread)
        px(x, y, shift(base, d))
      }
    }
  }
}

/** Scatter a handful of soft blobs (ores, gravel, snow patches). */
function blobs(colors: RGBA[], count: number, size: number): Painter {
  return (px, rand) => {
    for (let i = 0; i < count; i++) {
      const cx = Math.floor(rand() * ATLAS_TILE)
      const cy = Math.floor(rand() * ATLAS_TILE)
      const c = colors[Math.floor(rand() * colors.length)]
      const r = 1 + rand() * size
      for (let y = -Math.ceil(r); y <= Math.ceil(r); y++) {
        for (let x = -Math.ceil(r); x <= Math.ceil(r); x++) {
          if (x * x + y * y > r * r) continue
          const gx = (cx + x + ATLAS_TILE) % ATLAS_TILE
          const gy = (cy + y + ATLAS_TILE) % ATLAS_TILE
          px(gx, gy, shift(c, Math.round((rand() - 0.5) * 18)))
        }
      }
    }
  }
}

const DIRT_BASE = rgba(134, 96, 67)
const GRASS_BASE = rgba(94, 157, 63)
const STONE_BASE = rgba(128, 128, 128)
const SAND_BASE = rgba(219, 207, 163)
const SNOW_BASE = rgba(240, 248, 252)

const PAINTERS: Record<number, Painter> = {
  [TILE.grassTop]: (px, rand) => {
    grain(GRASS_BASE, 46, rand)(px, rand)
    for (let i = 0; i < 34; i++) {
      const x = Math.floor(rand() * ATLAS_TILE)
      const y = Math.floor(rand() * ATLAS_TILE)
      px(x, y, shift(GRASS_BASE, rand() > 0.5 ? 26 : -28))
    }
  },
  [TILE.grassSide]: (px, rand) => {
    grain(DIRT_BASE, 34, rand)(px, rand)
    for (let x = 0; x < ATLAS_TILE; x++) {
      const depth = 3 + Math.floor(rand() * 3)
      for (let y = 0; y < depth; y++) {
        px(x, y, shift(GRASS_BASE, Math.round((rand() - 0.5) * 40)))
      }
      if (rand() > 0.6) px(x, depth, shift(GRASS_BASE, -34))
    }
  },
  [TILE.dirt]: (px, rand) => {
    grain(DIRT_BASE, 40, rand)(px, rand)
    blobs([rgba(108, 74, 50), rgba(158, 116, 82)], 10, 1.6)(px, rand)
  },
  [TILE.stone]: (px, rand) => {
    grain(STONE_BASE, 34, rand)(px, rand)
    blobs([rgba(104, 104, 104), rgba(150, 150, 150)], 9, 2)(px, rand)
  },
  [TILE.cobblestone]: (px, rand) => {
    grain(rgba(112, 112, 112), 22, rand)(px, rand)
    const cells = [2, 6, 10, 14]
    for (const cy of cells) {
      for (const cx of cells) {
        const w = 2 + Math.floor(rand() * 2)
        const h = 2 + Math.floor(rand() * 2)
        const base = rgba(126 + Math.floor(rand() * 34), 126 + Math.floor(rand() * 30), 126 + Math.floor(rand() * 30))
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const gx = (cx + x) % ATLAS_TILE
            const gy = (cy + y) % ATLAS_TILE
            px(gx, gy, shift(base, Math.round((rand() - 0.5) * 22)))
          }
        }
      }
    }
  },
  [TILE.sand]: (px, rand) => {
    grain(SAND_BASE, 26, rand)(px, rand)
    blobs([rgba(236, 227, 188), rgba(196, 180, 132)], 14, 1.2)(px, rand)
  },
  [TILE.sandstoneTop]: (px, rand) => {
    grain(rgba(224, 212, 172), 18, rand)(px, rand)
  },
  [TILE.sandstoneSide]: (px, rand) => {
    grain(rgba(219, 205, 162), 16, rand)(px, rand)
    for (let y = 3; y < ATLAS_TILE; y += 5) {
      for (let x = 0; x < ATLAS_TILE; x++) px(x, y, shift(rgba(196, 180, 136), Math.round((rand() - 0.5) * 12)))
    }
  },
  [TILE.water]: (px, rand) => {
    for (let y = 0; y < ATLAS_TILE; y++) {
      for (let x = 0; x < ATLAS_TILE; x++) {
        const wave = Math.sin((x + y * 0.6) * 0.9) * 8 + Math.sin(x * 0.4 - y * 0.7) * 6
        const base = rgba(52, 110, 200, 190)
        px(x, y, shift(base, Math.round(wave + (rand() - 0.5) * 10), 190))
      }
    }
    for (let i = 0; i < 12; i++) {
      const x = Math.floor(rand() * ATLAS_TILE)
      const y = Math.floor(rand() * ATLAS_TILE)
      px(x, y, rgba(120, 178, 240, 205))
    }
  },
  [TILE.snow]: (px, rand) => {
    grain(SNOW_BASE, 14, rand)(px, rand)
    blobs([rgba(214, 231, 244)], 8, 1.4)(px, rand)
  },
  [TILE.snowSide]: (px, rand) => {
    grain(DIRT_BASE, 30, rand)(px, rand)
    for (let x = 0; x < ATLAS_TILE; x++) {
      const depth = 4 + Math.floor(rand() * 3)
      for (let y = 0; y < depth; y++) px(x, y, shift(SNOW_BASE, Math.round((rand() - 0.5) * 16)))
    }
  },
  [TILE.bedrock]: (px, rand) => {
    grain(rgba(62, 62, 62), 40, rand)(px, rand)
    blobs([rgba(28, 28, 28), rgba(96, 96, 96), rgba(44, 44, 44)], 16, 2.3)(px, rand)
  },
  [TILE.logSide]: (px, rand) => {
    for (let x = 0; x < ATLAS_TILE; x++) {
      const stripe = Math.sin(x * 1.7) * 12
      for (let y = 0; y < ATLAS_TILE; y++) {
        const base = rgba(106, 78, 46)
        px(x, y, shift(base, Math.round(stripe + (rand() - 0.5) * 16)))
      }
    }
    for (let i = 0; i < 4; i++) {
      const x = 2 + Math.floor(rand() * 12)
      for (let y = 0; y < ATLAS_TILE; y++) px(x, y, rgba(78, 56, 32))
    }
  },
  [TILE.logTop]: (px, rand) => {
    const cx = 7.5
    const cy = 7.5
    for (let y = 0; y < ATLAS_TILE; y++) {
      for (let x = 0; x < ATLAS_TILE; x++) {
        const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)
        const ring = Math.sin(d * 2.4) > 0 ? 14 : -10
        px(x, y, shift(rgba(158, 122, 74), Math.round(ring + (rand() - 0.5) * 10)))
      }
    }
    for (let i = 0; i < ATLAS_TILE; i++) {
      px(i, 0, rgba(96, 70, 42))
      px(0, i, rgba(96, 70, 42))
      px(i, ATLAS_TILE - 1, rgba(96, 70, 42))
      px(ATLAS_TILE - 1, i, rgba(96, 70, 42))
    }
  },
  [TILE.leaves]: (px, rand) => {
    const base = rgba(56, 118, 44)
    grain(base, 44, rand)(px, rand)
    for (let i = 0; i < 26; i++) {
      const x = Math.floor(rand() * ATLAS_TILE)
      const y = Math.floor(rand() * ATLAS_TILE)
      px(x, y, shift(base, rand() > 0.5 ? 40 : -34))
    }
  },
  [TILE.cactusSide]: (px, rand) => {
    for (let x = 0; x < ATLAS_TILE; x++) {
      for (let y = 0; y < ATLAS_TILE; y++) {
        const rib = x % 5 === 0 ? -26 : x % 5 === 2 ? 18 : 0
        px(x, y, shift(rgba(72, 138, 56), Math.round(rib + (rand() - 0.5) * 12)))
      }
    }
    for (let y = 1; y < ATLAS_TILE; y += 4) {
      px(1, y, rgba(232, 236, 196))
      px(9, (y + 2) % ATLAS_TILE, rgba(232, 236, 196))
      px(14, y, rgba(232, 236, 196))
    }
  },
  [TILE.cactusTop]: (px, rand) => {
    for (let y = 0; y < ATLAS_TILE; y++) {
      for (let x = 0; x < ATLAS_TILE; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5))
        const c = d > 6 ? rgba(52, 104, 42) : d > 3 ? rgba(80, 150, 62) : rgba(104, 176, 82)
        px(x, y, shift(c, Math.round((rand() - 0.5) * 12)))
      }
    }
  },
  [TILE.coalOre]: (px, rand) => {
    grain(STONE_BASE, 30, rand)(px, rand)
    blobs([rgba(34, 34, 34), rgba(20, 20, 20), rgba(58, 58, 58)], 7, 2)(px, rand)
  },
  [TILE.ironOre]: (px, rand) => {
    grain(STONE_BASE, 30, rand)(px, rand)
    blobs([rgba(198, 160, 124), rgba(216, 182, 148), rgba(160, 124, 96)], 7, 1.9)(px, rand)
  },
  [TILE.goldOre]: (px, rand) => {
    grain(STONE_BASE, 30, rand)(px, rand)
    blobs([rgba(238, 199, 66), rgba(255, 226, 120), rgba(196, 154, 34)], 7, 1.8)(px, rand)
  },
  [TILE.diamondOre]: (px, rand) => {
    grain(STONE_BASE, 30, rand)(px, rand)
    blobs([rgba(94, 226, 226), rgba(158, 244, 244), rgba(52, 178, 190)], 7, 1.8)(px, rand)
  },
  [TILE.glass]: (px) => {
    for (let y = 0; y < ATLAS_TILE; y++) {
      for (let x = 0; x < ATLAS_TILE; x++) px(x, y, rgba(206, 234, 246, 40))
    }
    for (let i = 0; i < ATLAS_TILE; i++) {
      const frame = rgba(214, 240, 250, 215)
      px(i, 0, frame)
      px(0, i, frame)
      px(i, ATLAS_TILE - 1, frame)
      px(ATLAS_TILE - 1, i, frame)
    }
    for (let i = 0; i < 6; i++) {
      px(3 + i, 10 - i, rgba(255, 255, 255, 170))
      px(9 + i, 13 - i, rgba(255, 255, 255, 110))
    }
  },
  [TILE.planks]: (px, rand) => {
    for (let y = 0; y < ATLAS_TILE; y++) {
      const row = Math.floor(y / 4)
      const seam = row % 2 === 0 ? 5 : 11
      for (let x = 0; x < ATLAS_TILE; x++) {
        let c = rgba(176, 138, 88)
        if (y % 4 === 3) c = rgba(126, 96, 58)
        else if (x === seam) c = rgba(140, 108, 68)
        px(x, y, shift(c, Math.round((rand() - 0.5) * 16)))
      }
    }
  },
  [TILE.gravel]: (px, rand) => {
    grain(rgba(140, 132, 126), 26, rand)(px, rand)
    blobs([rgba(98, 94, 90), rgba(174, 168, 162), rgba(120, 112, 106)], 16, 1.7)(px, rand)
  },
  [TILE.snowStone]: (px, rand) => {
    grain(rgba(214, 222, 232), 22, rand)(px, rand)
    blobs([rgba(176, 188, 202), rgba(244, 250, 255)], 10, 1.8)(px, rand)
  },
  [TILE.ice]: (px, rand) => {
    for (let y = 0; y < ATLAS_TILE; y++) {
      for (let x = 0; x < ATLAS_TILE; x++) {
        const streak = Math.sin(x * 1.1 + y * 0.5) * 10
        px(x, y, shift(rgba(160, 210, 242, 190), Math.round(streak + (rand() - 0.5) * 8), 190))
      }
    }
    for (let i = 0; i < 10; i++) {
      const x = Math.floor(rand() * ATLAS_TILE)
      const y = Math.floor(rand() * ATLAS_TILE)
      px(x, y, rgba(226, 246, 255, 210))
    }
  },
}

/** Paint a single tile into an ImageData buffer with edge padding. */
function paintTile(ctx: CanvasRenderingContext2D, tile: number, painter: Painter) {
  const col = tile % ATLAS_COLUMNS
  const row = Math.floor(tile / ATLAS_COLUMNS)
  const ox = col * CELL
  const oy = row * CELL
  const image = ctx.createImageData(ATLAS_TILE, ATLAS_TILE)
  const rand = mulberry32(0x9e3779b9 ^ (tile * 2654435761))

  const set = (x: number, y: number, c: RGBA) => {
    if (x < 0 || y < 0 || x >= ATLAS_TILE || y >= ATLAS_TILE) return
    const i = (y * ATLAS_TILE + x) * 4
    image.data[i] = c[0]
    image.data[i + 1] = c[1]
    image.data[i + 2] = c[2]
    image.data[i + 3] = c[3]
  }

  painter(set, rand)
  ctx.putImageData(image, ox + PADDING, oy + PADDING)

  // Extrude the 1px border so mipmaps never sample a neighbouring tile.
  const bx = ox + PADDING
  const by = oy + PADDING
  const size = ATLAS_TILE
  const edge = (sx: number, sy: number, dx: number, dy: number) => {
    const src = ctx.getImageData(bx + sx, by + sy, 1, 1)
    ctx.putImageData(src, bx + dx, by + dy)
  }
  for (let i = 0; i < size; i++) {
    edge(i, 0, i, -1)
    edge(i, size - 1, i, size)
    edge(0, i, -1, i)
    edge(size - 1, i, size, i)
  }
  edge(0, 0, -1, -1)
  edge(size - 1, 0, size, -1)
  edge(0, size - 1, -1, size)
  edge(size - 1, size - 1, size, size)
}

let cachedAtlas: THREE.Texture | null = null
let cachedCanvas: HTMLCanvasElement | null = null

/** Build (once) the atlas canvas used both by Three.js and by the UI icons. */
export function getAtlasCanvas(): HTMLCanvasElement {
  if (cachedCanvas) return cachedCanvas
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS_WIDTH
  canvas.height = ATLAS_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas is not available')
  ctx.clearRect(0, 0, ATLAS_WIDTH, ATLAS_HEIGHT)

  const maxTile = ATLAS_COLUMNS * ATLAS_ROWS
  for (let tile = 0; tile < maxTile; tile++) {
    const painter = PAINTERS[tile] ?? grain(rgba(255, 0, 255), 0, mulberry32(tile))
    paintTile(ctx, tile, painter)
  }
  cachedCanvas = canvas
  return canvas
}

export function getAtlasTexture(): THREE.Texture {
  if (cachedAtlas) return cachedAtlas
  const texture = new THREE.CanvasTexture(getAtlasCanvas())
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  texture.needsUpdate = true
  cachedAtlas = texture
  return texture
}

/** Small DOM canvas with a single block's icon, used by the hotbar UI. */
export function tileToDataUrl(tile: number): string {
  const atlas = getAtlasCanvas()
  const col = tile % ATLAS_COLUMNS
  const row = Math.floor(tile / ATLAS_COLUMNS)
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS_TILE
  canvas.height = ATLAS_TILE
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(
    atlas,
    col * CELL + PADDING,
    row * CELL + PADDING,
    ATLAS_TILE,
    ATLAS_TILE,
    0,
    0,
    ATLAS_TILE,
    ATLAS_TILE,
  )
  return canvas.toDataURL('image/png')
}
