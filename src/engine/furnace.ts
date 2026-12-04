import type { InventorySlot } from './blocks';
import { emptySlot } from './inventory';
import { fuelValue, maxStackOf } from './items';
import { SMELTING, SMELT_TIME } from './recipes';

export interface FurnaceState {
  input: InventorySlot;
  fuel: InventorySlot;
  output: InventorySlot;
  /** Seconds of smelting done on the current item. */
  progress: number;
  /** Seconds of burn time left. */
  burnLeft: number;
  /** Total burn time of the last consumed fuel item (for the UI flame). */
  burnTotal: number;
}

export const createFurnace = (): FurnaceState => ({
  input: emptySlot(),
  fuel: emptySlot(),
  output: emptySlot(),
  progress: 0,
  burnLeft: 0,
  burnTotal: 0,
});

export function canSmelt(f: FurnaceState): boolean {
  if (f.input.count === 0) return false;
  const result = SMELTING[f.input.id];
  if (!result) return false;
  if (f.output.count === 0) return true;
  return f.output.id === result && f.output.count < maxStackOf(result);
}

/** Advance the furnace simulation. Returns true when an item finished smelting. */
export function tickFurnace(f: FurnaceState, dt: number): boolean {
  let finished = false;
  const smeltable = canSmelt(f);
  if (f.burnLeft > 0) {
    f.burnLeft = Math.max(0, f.burnLeft - dt);
  }
  if (smeltable) {
    if (f.burnLeft <= 0 && f.fuel.count > 0) {
      const v = fuelValue(f.fuel.id);
      if (v > 0) {
        f.fuel.count -= 1;
        if (f.fuel.count === 0) f.fuel.id = 0;
        f.burnLeft = v;
        f.burnTotal = v;
      }
    }
    if (f.burnLeft > 0) {
      f.progress += dt;
      if (f.progress >= SMELT_TIME) {
        f.progress = 0;
        const result = SMELTING[f.input.id];
        f.input.count -= 1;
        if (f.input.count === 0) f.input.id = 0;
        if (f.output.count === 0) {
          f.output.id = result;
          f.output.count = 1;
        } else {
          f.output.count += 1;
        }
        finished = true;
      }
    } else {
      f.progress = Math.max(0, f.progress - dt * 2);
    }
  } else {
    f.progress = 0;
  }
  return finished;
}

export function isFurnaceEmpty(f: FurnaceState): boolean {
  return f.input.count === 0 && f.fuel.count === 0 && f.output.count === 0 && f.burnLeft <= 0;
}

export function serialiseFurnace(f: FurnaceState): FurnaceState {
  return {
    input: { ...f.input },
    fuel: { ...f.fuel },
    output: { ...f.output },
    progress: Math.round(f.progress * 100) / 100,
    burnLeft: Math.round(f.burnLeft * 100) / 100,
    burnTotal: f.burnTotal,
  };
}

export function deserialiseFurnace(raw: unknown): FurnaceState {
  const f = createFurnace();
  if (!raw || typeof raw !== 'object') return f;
  const r = raw as Partial<FurnaceState>;
  const slot = (s: Partial<InventorySlot> | undefined): InventorySlot =>
    s && typeof s.id === 'number' && typeof s.count === 'number' && s.count > 0 ? { id: s.id, count: s.count } : emptySlot();
  f.input = slot(r.input);
  f.fuel = slot(r.fuel);
  f.output = slot(r.output);
  f.progress = typeof r.progress === 'number' ? r.progress : 0;
  f.burnLeft = typeof r.burnLeft === 'number' ? r.burnLeft : 0;
  f.burnTotal = typeof r.burnTotal === 'number' ? r.burnTotal : 0;
  return f;
}
