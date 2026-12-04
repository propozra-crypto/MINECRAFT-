export type ControlScheme = 'classic' | 'joystick';

export interface Settings {
  controlScheme: ControlScheme;
  sensitivity: number; // 0.2 .. 2.0
  renderDistance: number; // 2 .. 8 chunks
  shadows: boolean;
  fog: boolean;
  sound: boolean;
  playerName: string;
}

const KEY = 'voxel-sandbox:settings';

export const DEFAULT_SETTINGS: Settings = {
  controlScheme: 'classic',
  sensitivity: 1,
  renderDistance: 4,
  shadows: true,
  fog: true,
  sound: true,
  playerName: 'Steve',
};

type Listener = (s: Settings) => void;

class SettingsStore {
  private value: Settings;
  private listeners = new Set<Listener>();

  constructor() {
    this.value = { ...DEFAULT_SETTINGS };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Settings>;
        this.value = { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch {
      // ignore corrupted storage
    }
  }

  get(): Settings {
    return this.value;
  }

  update(patch: Partial<Settings>): void {
    this.value = { ...this.value, ...patch };
    this.value.renderDistance = Math.min(8, Math.max(2, Math.round(this.value.renderDistance)));
    this.value.sensitivity = Math.min(2, Math.max(0.2, this.value.sensitivity));
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      // storage may be unavailable (private mode)
    }
    for (const l of this.listeners) l(this.value);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const settings = new SettingsStore();
