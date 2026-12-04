export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 80;
export const WATER_LEVEL = 25;

export const enum Block {
  Air = 0,
  Grass = 1,
  Dirt = 2,
  Stone = 3,
  Sand = 4,
  Log = 5,
  Leaves = 6,
  Water = 7,
  Snow = 8,
  Cactus = 9,
  CoalOre = 10,
  IronOre = 11,
  GoldOre = 12,
  DiamondOre = 13,
  Bedrock = 14,
  Planks = 15,
  Gravel = 16,
  Cobblestone = 17,
  Sandstone = 18,
  Glass = 19,
}

export const BLOCK_COUNT = 20;

/** Texture tile indices in the atlas (16 tiles per row). */
export const enum Tile {
  GrassTop = 0,
  GrassSide = 1,
  Dirt = 2,
  Stone = 3,
  Sand = 4,
  LogSide = 5,
  LogTop = 6,
  Leaves = 7,
  Water = 8,
  Snow = 9,
  SnowSide = 10,
  CactusSide = 11,
  CactusTop = 12,
  CoalOre = 13,
  IronOre = 14,
  GoldOre = 15,
  DiamondOre = 16,
  Bedrock = 17,
  Planks = 18,
  Gravel = 19,
  Cobblestone = 20,
  Sandstone = 21,
  SandstoneTop = 22,
  Glass = 23,
}

export const ATLAS_TILES_PER_ROW = 16;
export const ATLAS_TILE_PX = 16;

export type SoundSurface = 'grass' | 'stone' | 'sand' | 'wood' | 'none';

export interface BlockDef {
  name: string;
  /** Tile per face: [+x, -x, +y, -y, +z, -z] */
  faces: [number, number, number, number, number, number];
  solid: boolean; // collides with player
  opaque: boolean; // culls neighbor faces
  liquid: boolean;
  /** Seconds to break with bare hands. Infinity = unbreakable. */
  hardness: number;
  surface: SoundSurface;
  /** Block id dropped when broken (0 = nothing). */
  drop: number;
  /** Can be placed from inventory */
  placeable: boolean;
}

const f = (a: number, b = a, c = a, d = c, e = a, g = a): [number, number, number, number, number, number] => [
  a, b, c, d, e, g,
];

export const BLOCKS: BlockDef[] = [
  { name: 'Воздух', faces: f(0), solid: false, opaque: false, liquid: false, hardness: 0, surface: 'none', drop: 0, placeable: false },
  { name: 'Трава', faces: [Tile.GrassSide, Tile.GrassSide, Tile.GrassTop, Tile.Dirt, Tile.GrassSide, Tile.GrassSide], solid: true, opaque: true, liquid: false, hardness: 0.9, surface: 'grass', drop: Block.Dirt, placeable: true },
  { name: 'Земля', faces: f(Tile.Dirt), solid: true, opaque: true, liquid: false, hardness: 0.75, surface: 'grass', drop: Block.Dirt, placeable: true },
  { name: 'Камень', faces: f(Tile.Stone), solid: true, opaque: true, liquid: false, hardness: 2.2, surface: 'stone', drop: Block.Cobblestone, placeable: true },
  { name: 'Песок', faces: f(Tile.Sand), solid: true, opaque: true, liquid: false, hardness: 0.75, surface: 'sand', drop: Block.Sand, placeable: true },
  { name: 'Дуб', faces: [Tile.LogSide, Tile.LogSide, Tile.LogTop, Tile.LogTop, Tile.LogSide, Tile.LogSide], solid: true, opaque: true, liquid: false, hardness: 2.0, surface: 'wood', drop: Block.Log, placeable: true },
  { name: 'Листва', faces: f(Tile.Leaves), solid: true, opaque: true, liquid: false, hardness: 0.35, surface: 'grass', drop: Block.Leaves, placeable: true },
  { name: 'Вода', faces: f(Tile.Water), solid: false, opaque: false, liquid: true, hardness: Infinity, surface: 'none', drop: 0, placeable: false },
  { name: 'Снег', faces: [Tile.SnowSide, Tile.SnowSide, Tile.Snow, Tile.Dirt, Tile.SnowSide, Tile.SnowSide], solid: true, opaque: true, liquid: false, hardness: 0.8, surface: 'sand', drop: Block.Dirt, placeable: true },
  { name: 'Кактус', faces: [Tile.CactusSide, Tile.CactusSide, Tile.CactusTop, Tile.CactusTop, Tile.CactusSide, Tile.CactusSide], solid: true, opaque: true, liquid: false, hardness: 0.6, surface: 'grass', drop: Block.Cactus, placeable: true },
  { name: 'Угольная руда', faces: f(Tile.CoalOre), solid: true, opaque: true, liquid: false, hardness: 3.5, surface: 'stone', drop: Block.CoalOre, placeable: true },
  { name: 'Железная руда', faces: f(Tile.IronOre), solid: true, opaque: true, liquid: false, hardness: 4.0, surface: 'stone', drop: Block.IronOre, placeable: true },
  { name: 'Золотая руда', faces: f(Tile.GoldOre), solid: true, opaque: true, liquid: false, hardness: 4.5, surface: 'stone', drop: Block.GoldOre, placeable: true },
  { name: 'Алмазная руда', faces: f(Tile.DiamondOre), solid: true, opaque: true, liquid: false, hardness: 5.0, surface: 'stone', drop: Block.DiamondOre, placeable: true },
  { name: 'Бедрок', faces: f(Tile.Bedrock), solid: true, opaque: true, liquid: false, hardness: Infinity, surface: 'stone', drop: 0, placeable: false },
  { name: 'Доски', faces: f(Tile.Planks), solid: true, opaque: true, liquid: false, hardness: 2.0, surface: 'wood', drop: Block.Planks, placeable: true },
  { name: 'Гравий', faces: f(Tile.Gravel), solid: true, opaque: true, liquid: false, hardness: 0.9, surface: 'sand', drop: Block.Gravel, placeable: true },
  { name: 'Булыжник', faces: f(Tile.Cobblestone), solid: true, opaque: true, liquid: false, hardness: 2.5, surface: 'stone', drop: Block.Cobblestone, placeable: true },
  { name: 'Песчаник', faces: [Tile.Sandstone, Tile.Sandstone, Tile.SandstoneTop, Tile.SandstoneTop, Tile.Sandstone, Tile.Sandstone], solid: true, opaque: true, liquid: false, hardness: 1.2, surface: 'stone', drop: Block.Sandstone, placeable: true },
  { name: 'Стекло', faces: f(Tile.Glass), solid: true, opaque: false, liquid: false, hardness: 0.4, surface: 'stone', drop: 0, placeable: true },
];

export const isSolid = (id: number): boolean => BLOCKS[id]?.solid ?? false;
export const isOpaque = (id: number): boolean => BLOCKS[id]?.opaque ?? false;
export const isLiquid = (id: number): boolean => BLOCKS[id]?.liquid ?? false;

export const blockIndex = (x: number, y: number, z: number): number =>
  (x * CHUNK_SIZE + z) * CHUNK_HEIGHT + y;

export const chunkKey = (cx: number, cz: number): string => `${cx},${cz}`;

export interface InventorySlot {
  id: number;
  count: number;
}

export const DEFAULT_INVENTORY: InventorySlot[] = [
  { id: Block.Dirt, count: 64 },
  { id: Block.Cobblestone, count: 64 },
  { id: Block.Planks, count: 64 },
  { id: Block.Sand, count: 32 },
  { id: Block.Glass, count: 32 },
  { id: Block.Log, count: 16 },
  { id: Block.Leaves, count: 32 },
  { id: Block.Sandstone, count: 32 },
  { id: Block.Snow, count: 16 },
];
