/** Persisted user settings with a tiny subscribe/store helper (no external deps). */
import { sound } from './audio'

export type ControlScheme = 'pe' | 'floating'

export interface Settings {
  scheme: ControlScheme
  /** Camera sensitivity multiplier, 0.4 .. 2.4 */
  sensitivity: number
  /** Render distance in chunks, 2 .. 8 */
  renderDistance: number
  shadows: boolean
  fog: boolean
  sound: boolean
  /** Camera field of view in degrees. */
  fov: number
}

const STORAGE_KEY = 'voxelcraft:settings:v1'

export const DEFAULT_SETTINGS: Settings = {
  scheme: 'pe',
  sensitivity: 1,
  renderDistance: 4,
  shadows: false,
  fog: true,
  sound: true,
  fov: 72,
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<Settings>
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      sensitivity: clamp(parsed.sensitivity ?? DEFAULT_SETTINGS.sensitivity, 0.4, 2.4),
      renderDistance: clamp(Math.round(parsed.renderDistance ?? DEFAULT_SETTINGS.renderDistance), 2, 8),
      fov: clamp(parsed.fov ?? DEFAULT_SETTINGS.fov, 55, 100),
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min
}

type Listener = (settings: Settings) => void

class SettingsStore {
  private state: Settings = load()
  private listeners = new Set<Listener>()

  get(): Settings {
    return this.state
  }

  set(patch: Partial<Settings>): Settings {
    const next: Settings = { ...this.state, ...patch }
    next.sensitivity = clamp(next.sensitivity, 0.4, 2.4)
    next.renderDistance = clamp(Math.round(next.renderDistance), 2, 8)
    next.fov = clamp(next.fov, 55, 100)
    this.state = next
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* storage may be unavailable */
    }
    if (patch.sound !== undefined) sound.setEnabled(next.sound)
    if (patch.scheme !== undefined) sound.setEnabled(next.sound)
    for (const listener of this.listeners) listener(next)
    return next
  }

  reset(): Settings {
    return this.set({ ...DEFAULT_SETTINGS })
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

export const settingsStore = new SettingsStore()
