import { BLOCKS, Block, ITEM_ID_BASE, Item, MAX_STACK, type ToolType } from './blocks';

export type ToolMaterial = 'wood' | 'stone' | 'iron' | 'diamond';

export interface ItemDef {
  name: string;
  maxStack: number;
  tool?: { type: ToolType; tier: number; speed: number };
  /** Hunger points restored when eaten. */
  food?: number;
  /** Burn time in seconds when used as furnace fuel. */
  fuel?: number;
  material?: ToolMaterial;
}

const TIERS: Record<ToolMaterial, { tier: number; speed: number; label: string }> = {
  wood: { tier: 1, speed: 2, label: 'Деревянн' },
  stone: { tier: 2, speed: 4, label: 'Каменн' },
  iron: { tier: 3, speed: 6, label: 'Железн' },
  diamond: { tier: 4, speed: 8, label: 'Алмазн' },
};

const TOOL_NAMES: Record<Exclude<ToolType, 'none'>, [string, string]> = {
  pickaxe: ['ая кирка', 'ая кирка'],
  axe: ['ый топор', 'ый топор'],
  shovel: ['ая лопата', 'ая лопата'],
  sword: ['ый меч', 'ый меч'],
};

function tool(type: Exclude<ToolType, 'none'>, material: ToolMaterial): ItemDef {
  const t = TIERS[material];
  return {
    name: t.label + TOOL_NAMES[type][0],
    maxStack: 1,
    tool: { type, tier: t.tier, speed: t.speed },
    material,
    fuel: material === 'wood' ? 10 : undefined,
  };
}

const ITEMS: Record<number, ItemDef> = {
  [Item.Stick]: { name: 'Палка', maxStack: 64, fuel: 5 },
  [Item.Coal]: { name: 'Уголь', maxStack: 64, fuel: 80 },
  [Item.IronIngot]: { name: 'Железный слиток', maxStack: 64 },
  [Item.GoldIngot]: { name: 'Золотой слиток', maxStack: 64 },
  [Item.Diamond]: { name: 'Алмаз', maxStack: 64 },
  [Item.RawMeat]: { name: 'Сырое мясо', maxStack: 64, food: 3 },
  [Item.CookedMeat]: { name: 'Жареное мясо', maxStack: 64, food: 8 },
  [Item.Apple]: { name: 'Яблоко', maxStack: 64, food: 4 },
  [Item.WoodPickaxe]: tool('pickaxe', 'wood'),
  [Item.WoodAxe]: tool('axe', 'wood'),
  [Item.WoodShovel]: tool('shovel', 'wood'),
  [Item.WoodSword]: tool('sword', 'wood'),
  [Item.StonePickaxe]: tool('pickaxe', 'stone'),
  [Item.StoneAxe]: tool('axe', 'stone'),
  [Item.StoneShovel]: tool('shovel', 'stone'),
  [Item.StoneSword]: tool('sword', 'stone'),
  [Item.IronPickaxe]: tool('pickaxe', 'iron'),
  [Item.IronAxe]: tool('axe', 'iron'),
  [Item.IronShovel]: tool('shovel', 'iron'),
  [Item.IronSword]: tool('sword', 'iron'),
  [Item.DiamondPickaxe]: tool('pickaxe', 'diamond'),
  [Item.DiamondAxe]: tool('axe', 'diamond'),
  [Item.DiamondShovel]: tool('shovel', 'diamond'),
  [Item.DiamondSword]: tool('sword', 'diamond'),
};

/** Fuel values for blocks usable as fuel. */
const BLOCK_FUEL: Record<number, number> = {
  [Block.Planks]: 15,
  [Block.Log]: 15,
  [Block.CraftingTable]: 15,
  [Block.Leaves]: 2,
};

export function getItemDef(id: number): ItemDef {
  if (id >= ITEM_ID_BASE) {
    const def = ITEMS[id];
    if (def) return def;
    return { name: '???', maxStack: 1 };
  }
  const b = BLOCKS[id];
  return { name: b ? b.name : '???', maxStack: MAX_STACK, fuel: BLOCK_FUEL[id] };
}

export function itemName(id: number): string {
  return getItemDef(id).name;
}

export function maxStackOf(id: number): number {
  return getItemDef(id).maxStack;
}

export function fuelValue(id: number): number {
  return getItemDef(id).fuel ?? 0;
}

export function foodValue(id: number): number {
  return getItemDef(id).food ?? 0;
}

/** All items shown in the creative catalogue, in display order. */
export const CREATIVE_CATALOGUE: number[] = [
  Block.Grass, Block.Dirt, Block.Stone, Block.Cobblestone, Block.Sand, Block.Sandstone, Block.Gravel, Block.Snow,
  Block.Log, Block.Planks, Block.Leaves, Block.Cactus, Block.Glass, Block.Torch, Block.CraftingTable, Block.Furnace,
  Block.CoalOre, Block.IronOre, Block.GoldOre, Block.DiamondOre, Block.Bedrock,
  Item.Stick, Item.Coal, Item.IronIngot, Item.GoldIngot, Item.Diamond, Item.Apple, Item.RawMeat, Item.CookedMeat,
  Item.WoodPickaxe, Item.WoodAxe, Item.WoodShovel, Item.WoodSword,
  Item.StonePickaxe, Item.StoneAxe, Item.StoneShovel, Item.StoneSword,
  Item.IronPickaxe, Item.IronAxe, Item.IronShovel, Item.IronSword,
  Item.DiamondPickaxe, Item.DiamondAxe, Item.DiamondShovel, Item.DiamondSword,
];

/**
 * Seconds needed to break `blockId` holding `heldId`.
 * Returns { time, drops } where drops=false means the block yields nothing (wrong tool tier).
 */
export function breakTime(blockId: number, heldId: number): { time: number; drops: boolean } {
  const b = BLOCKS[blockId];
  if (!b || !Number.isFinite(b.hardness)) return { time: Infinity, drops: false };
  const held = getItemDef(heldId).tool;
  let speed = 1;
  let tier = 0;
  if (held && held.type === b.tool) {
    speed = held.speed;
    tier = held.tier;
  } else if (held && held.type === 'sword') {
    speed = 1.5;
  }
  const drops = tier >= b.minTier;
  // Without the right tool tier blocks are much slower to break (like vanilla)
  const penalty = drops ? 1 : 3.3;
  return { time: (b.hardness * penalty) / speed, drops };
}
