import { HOTBAR_SIZE, INVENTORY_SIZE, type InventorySlot } from './blocks';
import { maxStackOf } from './items';

export const emptySlot = (): InventorySlot => ({ id: 0, count: 0 });

export function normaliseSlots(input: unknown, size: number): InventorySlot[] {
  const out: InventorySlot[] = [];
  if (Array.isArray(input)) {
    for (const raw of input) {
      const s = raw as Partial<InventorySlot> | null;
      if (s && typeof s.id === 'number' && typeof s.count === 'number' && s.id > 0 && s.count > 0) {
        out.push({ id: s.id, count: Math.min(maxStackOf(s.id), Math.floor(s.count)) });
      } else {
        out.push(emptySlot());
      }
    }
  }
  while (out.length < size) out.push(emptySlot());
  return out.slice(0, size);
}

export class Inventory {
  slots: InventorySlot[];

  constructor(initial?: unknown) {
    this.slots = normaliseSlots(initial, INVENTORY_SIZE);
  }

  get hotbar(): InventorySlot[] {
    return this.slots.slice(0, HOTBAR_SIZE);
  }

  /** Add items; returns the amount that did not fit. */
  add(id: number, count: number): number {
    if (id === 0 || count <= 0) return 0;
    const max = maxStackOf(id);
    let left = count;
    // Fill existing stacks (hotbar first for convenience)
    for (const s of this.slots) {
      if (left === 0) break;
      if (s.id === id && s.count < max) {
        const take = Math.min(max - s.count, left);
        s.count += take;
        left -= take;
      }
    }
    for (const s of this.slots) {
      if (left === 0) break;
      if (s.count === 0) {
        const take = Math.min(max, left);
        s.id = id;
        s.count = take;
        left -= take;
      }
    }
    return left;
  }

  /** Remove up to `count` of an item anywhere in the inventory; returns amount removed. */
  remove(id: number, count: number): number {
    let left = count;
    for (const s of this.slots) {
      if (left === 0) break;
      if (s.id === id && s.count > 0) {
        const take = Math.min(s.count, left);
        s.count -= take;
        left -= take;
        if (s.count === 0) s.id = 0;
      }
    }
    return count - left;
  }

  count(id: number): number {
    let n = 0;
    for (const s of this.slots) if (s.id === id) n += s.count;
    return n;
  }

  /** Decrement a specific slot. */
  consume(index: number, count = 1): void {
    const s = this.slots[index];
    if (!s) return;
    s.count = Math.max(0, s.count - count);
    if (s.count === 0) s.id = 0;
  }

  clone(): InventorySlot[] {
    return this.slots.map((s) => ({ ...s }));
  }
}

/**
 * Interaction between a "held" stack and a slot, mobile tap-style:
 * - held empty & slot has items → pick up (all or half)
 * - held has items & slot empty/same id → place (all or one)
 * - otherwise swap
 * `filter` can reject placing some ids into this slot.
 */
export function tapSlot(
  held: InventorySlot,
  slot: InventorySlot,
  mode: 'all' | 'single',
  filter?: (id: number) => boolean,
): void {
  if (held.count === 0) {
    if (slot.count === 0) return;
    const take = mode === 'single' ? Math.ceil(slot.count / 2) : slot.count;
    held.id = slot.id;
    held.count = take;
    slot.count -= take;
    if (slot.count === 0) slot.id = 0;
    return;
  }
  if (filter && !filter(held.id)) return;
  const max = maxStackOf(held.id);
  if (slot.count === 0 || slot.id === held.id) {
    const space = max - (slot.count === 0 ? 0 : slot.count);
    if (space <= 0) return;
    const put = mode === 'single' ? 1 : Math.min(space, held.count);
    slot.id = held.id;
    slot.count = (slot.count || 0) + put;
    held.count -= put;
    if (held.count === 0) held.id = 0;
    return;
  }
  if (filter && !filter(held.id)) return;
  // swap
  const tmpId = slot.id;
  const tmpCount = slot.count;
  slot.id = held.id;
  slot.count = held.count;
  held.id = tmpId;
  held.count = tmpCount;
}
