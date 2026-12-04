/**
 * Block registry.
 * IDs are stable: they are persisted inside `worlds.modified_blocks`, so never
 * renumber an existing entry - only append new ones at the end.
 */

export const enum Block {
  Air = 0,
  Grass = 1,
  Dirt = 2,
  Stone = 3,
  Cobblestone = 4,
  Sand = 5,
  Sandstone = 6,
  Water = 7,
  Snow = 8,
  Bedrock = 9,
  OakLog = 10,
  OakLeaves = 11,
  Cactus = 12,
  CoalOre = 13,
  IronOre = 14,
  GoldOre = 15,
  DiamondOre = 16,
  Glass = 17,
  Planks = 18,
  Gravel = 19,
  SnowStone = 20,
  Ice = 21,
}

export type SoundMaterial = 'grass' | 'stone' | 'sand' | 'wood' | 'water' | 'leaves'

export interface BlockDef {
  id: Block
  /** Display name (Russian UI). */
  name: string
  /** Tile indices in the procedurally generated atlas. */
  top: number
  bottom: number
  side: number
  /** Player collides with it. */
  solid: boolean
  /** Lets light/faces through: neighbours render their facing quads. */
  transparent: boolean
  /** Player can swim / is slowed inside. */
  liquid: boolean
  /** Cannot be broken by the player. */
  unbreakable: boolean
  /** Base break time in seconds with bare hands. */
  hardness: number
  material: SoundMaterial
  /** Receives ambient occlusion shading from neighbours. */
  occludes: boolean
}

// Atlas tile indices (8 columns x 4 rows -> 32 tiles of 16x16 px).
export const TILE = {
  grassTop: 0,
  grassSide: 1,
  dirt: 2,
  stone: 3,
  cobblestone: 4,
  sand: 5,
  sandstoneTop: 6,
  sandstoneSide: 7,
  water: 8,
  snow: 9,
  snowSide: 10,
  bedrock: 11,
  logSide: 12,
  logTop: 13,
  leaves: 14,
  cactusSide: 15,
  cactusTop: 16,
  coalOre: 17,
  ironOre: 18,
  goldOre: 19,
  diamondOre: 20,
  glass: 21,
  planks: 22,
  gravel: 23,
  snowStone: 24,
  ice: 25,
} as const

function def(
  id: Block,
  name: string,
  tile: { top: number; bottom?: number; side?: number },
  opts: Partial<Omit<BlockDef, 'id' | 'name' | 'top' | 'bottom' | 'side'>> = {},
): BlockDef {
  return {
    id,
    name,
    top: tile.top,
    bottom: tile.bottom ?? tile.top,
    side: tile.side ?? tile.top,
    solid: true,
    transparent: false,
    liquid: false,
    unbreakable: false,
    hardness: 0.4,
    material: 'stone',
    occludes: true,
    ...opts,
  }
}

export const BLOCKS: BlockDef[] = [
  def(Block.Air, 'Воздух', { top: 0 }, { solid: false, transparent: true, hardness: 0, occludes: false }),
  def(Block.Grass, 'Трава', { top: TILE.grassTop, bottom: TILE.dirt, side: TILE.grassSide }, {
    hardness: 0.5,
    material: 'grass',
  }),
  def(Block.Dirt, 'Земля', { top: TILE.dirt }, { hardness: 0.45, material: 'grass' }),
  def(Block.Stone, 'Камень', { top: TILE.stone }, { hardness: 1.4, material: 'stone' }),
  def(Block.Cobblestone, 'Булыжник', { top: TILE.cobblestone }, { hardness: 1.5, material: 'stone' }),
  def(Block.Sand, 'Песок', { top: TILE.sand }, { hardness: 0.4, material: 'sand' }),
  def(Block.Sandstone, 'Песчаник', { top: TILE.sandstoneTop, side: TILE.sandstoneSide }, {
    hardness: 1.2,
    material: 'stone',
  }),
  def(Block.Water, 'Вода', { top: TILE.water }, {
    solid: false,
    transparent: true,
    liquid: true,
    hardness: 0,
    material: 'water',
    occludes: false,
  }),
  def(Block.Snow, 'Снег', { top: TILE.snow, side: TILE.snowSide, bottom: TILE.dirt }, {
    hardness: 0.25,
    material: 'sand',
  }),
  def(Block.Bedrock, 'Бедрок', { top: TILE.bedrock }, {
    unbreakable: true,
    hardness: Infinity,
    material: 'stone',
  }),
  def(Block.OakLog, 'Дубовое бревно', { top: TILE.logTop, side: TILE.logSide }, {
    hardness: 1.1,
    material: 'wood',
  }),
  // Leaves keep their neighbours' faces visible but are drawn in the opaque
  // pass: their pixels are fully opaque, which avoids sorting artefacts.
  def(Block.OakLeaves, 'Листва', { top: TILE.leaves }, {
    hardness: 0.25,
    transparent: false,
    material: 'leaves',
    occludes: false,
  }),
  def(Block.Cactus, 'Кактус', { top: TILE.cactusTop, side: TILE.cactusSide }, {
    hardness: 0.5,
    material: 'grass',
  }),
  def(Block.CoalOre, 'Угольная руда', { top: TILE.coalOre }, { hardness: 1.8, material: 'stone' }),
  def(Block.IronOre, 'Железная руда', { top: TILE.ironOre }, { hardness: 2.2, material: 'stone' }),
  def(Block.GoldOre, 'Золотая руда', { top: TILE.goldOre }, { hardness: 2.6, material: 'stone' }),
  def(Block.DiamondOre, 'Алмазная руда', { top: TILE.diamondOre }, { hardness: 3.2, material: 'stone' }),
  def(Block.Glass, 'Стекло', { top: TILE.glass }, {
    hardness: 0.35,
    transparent: true,
    material: 'stone',
    occludes: false,
  }),
  def(Block.Planks, 'Доски', { top: TILE.planks }, { hardness: 0.9, material: 'wood' }),
  def(Block.Gravel, 'Гравий', { top: TILE.gravel }, { hardness: 0.6, material: 'sand' }),
  def(Block.SnowStone, 'Заснеженный камень', { top: TILE.snowStone, side: TILE.snowSide }, {
    hardness: 1.3,
    material: 'stone',
  }),
  def(Block.Ice, 'Лёд', { top: TILE.ice }, {
    hardness: 0.5,
    transparent: true,
    material: 'water',
    occludes: false,
  }),
]

export function blockDef(id: number): BlockDef {
  return BLOCKS[id] ?? BLOCKS[0]
}

export const isSolidBlock = (id: number): boolean => BLOCKS[id]?.solid ?? false
export const isTransparentBlock = (id: number): boolean => BLOCKS[id]?.transparent ?? true
export const isLiquidBlock = (id: number): boolean => BLOCKS[id]?.liquid ?? false
export const isOccluding = (id: number): boolean => (BLOCKS[id]?.occludes ?? false) && id !== Block.Air

/** Blocks available in the hotbar (8 slots, drawn as pixel icons). */
export const HOTBAR: Block[] = [
  Block.Grass,
  Block.Dirt,
  Block.Stone,
  Block.Cobblestone,
  Block.Sand,
  Block.OakLog,
  Block.Planks,
  Block.Glass,
]

export const ATLAS_COLUMNS = 8
export const ATLAS_ROWS = 4
export const ATLAS_TILE = 16
