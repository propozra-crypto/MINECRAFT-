import { Block, Item, type InventorySlot } from './blocks';

export interface ShapedRecipe {
  kind: 'shaped';
  /** Rows of keys; ' ' = empty. */
  pattern: string[];
  keys: Record<string, number>;
  result: InventorySlot;
}

export interface ShapelessRecipe {
  kind: 'shapeless';
  ingredients: number[];
  result: InventorySlot;
}

export type Recipe = ShapedRecipe | ShapelessRecipe;

const shaped = (pattern: string[], keys: Record<string, number>, id: number, count = 1): ShapedRecipe => ({
  kind: 'shaped',
  pattern,
  keys,
  result: { id, count },
});
const shapeless = (ingredients: number[], id: number, count = 1): ShapelessRecipe => ({
  kind: 'shapeless',
  ingredients,
  result: { id, count },
});

const TOOL_MATERIALS: [number, number, number, number, number][] = [
  // material, pickaxe, axe, shovel, sword
  [Block.Planks, Item.WoodPickaxe, Item.WoodAxe, Item.WoodShovel, Item.WoodSword],
  [Block.Cobblestone, Item.StonePickaxe, Item.StoneAxe, Item.StoneShovel, Item.StoneSword],
  [Item.IronIngot, Item.IronPickaxe, Item.IronAxe, Item.IronShovel, Item.IronSword],
  [Item.Diamond, Item.DiamondPickaxe, Item.DiamondAxe, Item.DiamondShovel, Item.DiamondSword],
];

export const RECIPES: Recipe[] = [
  shapeless([Block.Log], Block.Planks, 4),
  shaped(['P', 'P'], { P: Block.Planks }, Item.Stick, 4),
  shaped(['PP', 'PP'], { P: Block.Planks }, Block.CraftingTable),
  shaped(['CCC', 'C C', 'CCC'], { C: Block.Cobblestone }, Block.Furnace),
  shaped(['C', 'S'], { C: Item.Coal, S: Item.Stick }, Block.Torch, 4),
  shaped(['SS', 'SS'], { S: Block.Sand }, Block.Sandstone),
  shaped(['GG', 'GG'], { G: Block.Gravel }, Block.Cobblestone),
  shapeless([Block.Sandstone], Block.Sand, 4),
  ...TOOL_MATERIALS.flatMap(([m, pick, axe, shovel, sword]) => [
    shaped(['MMM', ' S ', ' S '], { M: m, S: Item.Stick }, pick),
    shaped(['MM', 'MS', ' S'], { M: m, S: Item.Stick }, axe),
    shaped(['MM', 'SM', 'S '], { M: m, S: Item.Stick }, axe),
    shaped(['M', 'S', 'S'], { M: m, S: Item.Stick }, shovel),
    shaped(['M', 'M', 'S'], { M: m, S: Item.Stick }, sword),
  ]),
];

/** Trim a square grid (row-major, size×size) to its bounding box of non-empty cells. */
function trimGrid(grid: number[], size: number): { cells: number[]; w: number; h: number } | null {
  let minX = size;
  let minY = size;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y * size + x] !== 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const cells: number[] = [];
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) cells.push(grid[y * size + x]);
  return { cells, w, h };
}

/** Find the recipe matching the given crafting grid (ids only; 0 = empty). */
export function matchRecipe(grid: InventorySlot[], size: number): Recipe | null {
  const ids = grid.map((s) => (s.count > 0 ? s.id : 0));
  const trimmed = trimGrid(ids, size);
  if (!trimmed) return null;
  const nonEmpty = ids.filter((i) => i !== 0).sort((a, b) => a - b);

  for (const r of RECIPES) {
    if (r.kind === 'shapeless') {
      if (r.ingredients.length !== nonEmpty.length) continue;
      const want = [...r.ingredients].sort((a, b) => a - b);
      if (want.every((id, i) => id === nonEmpty[i])) return r;
      continue;
    }
    const h = r.pattern.length;
    const w = Math.max(...r.pattern.map((row) => row.length));
    if (w !== trimmed.w || h !== trimmed.h) continue;
    let ok = true;
    for (let y = 0; y < h && ok; y++) {
      for (let x = 0; x < w; x++) {
        const ch = r.pattern[y][x] ?? ' ';
        const want = ch === ' ' ? 0 : r.keys[ch];
        if (trimmed.cells[y * w + x] !== want) {
          ok = false;
          break;
        }
      }
    }
    if (ok) return r;
  }
  return null;
}

/* ---------------- Smelting ---------------- */

export const SMELTING: Record<number, number> = {
  [Block.IronOre]: Item.IronIngot,
  [Block.GoldOre]: Item.GoldIngot,
  [Block.Sand]: Block.Glass,
  [Item.RawMeat]: Item.CookedMeat,
  [Block.Cobblestone]: Block.Stone,
  [Block.Log]: Item.Coal,
};

export const SMELT_TIME = 10; // seconds per item
