import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';

/** State broadcast for every player ~10 times per second. */
export interface NetPlayerState {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** Item id held in hand (0 = empty). */
  held: number;
  /** True while the arm swing animation should play. */
  swing: boolean;
}

export interface NetBlockChange {
  x: number;
  y: number;
  z: number;
  id: number;
}

export interface ChatMessage {
  id: number;
  name: string;
  text: string;
  time: number;
  system?: boolean;
}

export interface NetHandlers {
  onPlayerState: (state: NetPlayerState) => void;
  onPlayerLeave: (id: string) => void;
  onPresence: (ids: string[], names: Record<string, string>) => void;
  onBlock: (change: NetBlockChange) => void;
  onChat: (name: string, text: string) => void;
  onStatus: (status: 'connecting' | 'connected' | 'error' | 'closed', detail?: string) => void;
}

export function makeClientId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/**
 * Multiplayer session on top of Supabase Realtime:
 * - presence: who is in the world (join/leave)
 * - broadcast "state": fast position/rotation/hand/swing updates
 * - broadcast "block": block edits
 * - broadcast "chat": messages
 */
export class NetSession {
  readonly clientId = makeClientId();
  private channel: RealtimeChannel | null = null;
  private lastSent = 0;
  private lastPayload = '';
  private connected = false;

  constructor(
    readonly worldId: string,
    readonly playerName: string,
    private readonly handlers: NetHandlers,
  ) {}

  start(): void {
    this.handlers.onStatus('connecting');
    const channel = supabase.channel(`world:${this.worldId}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.clientId } },
    });
    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<{ name: string }>();
        const ids: string[] = [];
        const names: Record<string, string> = {};
        for (const [key, metas] of Object.entries(state)) {
          if (key === this.clientId) continue;
          ids.push(key);
          names[key] = metas[0]?.name ?? 'Игрок';
        }
        this.handlers.onPresence(ids, names);
      })
      .on('presence', { event: 'leave' }, ({ key }) => {
        if (key !== this.clientId) this.handlers.onPlayerLeave(key);
      })
      .on('broadcast', { event: 'state' }, ({ payload }) => {
        const p = payload as NetPlayerState;
        if (p && p.id !== this.clientId) this.handlers.onPlayerState(p);
      })
      .on('broadcast', { event: 'block' }, ({ payload }) => {
        const b = payload as NetBlockChange & { from?: string };
        if (b && b.from !== this.clientId) this.handlers.onBlock(b);
      })
      .on('broadcast', { event: 'chat' }, ({ payload }) => {
        const c = payload as { from?: string; name: string; text: string };
        if (c && c.from !== this.clientId) this.handlers.onChat(c.name, c.text);
      })
      .subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          this.connected = true;
          this.handlers.onStatus('connected');
          void channel.track({ name: this.playerName, joined: Date.now() });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.connected = false;
          this.handlers.onStatus('error', err?.message ?? status);
        } else if (status === 'CLOSED') {
          this.connected = false;
          this.handlers.onStatus('closed');
        }
      });
    this.channel = channel;
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /** Throttled state broadcast (10 Hz, skipped when nothing changed). */
  sendState(state: Omit<NetPlayerState, 'id' | 'name'>): void {
    if (!this.channel || !this.connected) return;
    const now = performance.now();
    if (now - this.lastSent < 100) return;
    const payload: NetPlayerState = { id: this.clientId, name: this.playerName, ...state };
    const key = `${payload.x.toFixed(2)},${payload.y.toFixed(2)},${payload.z.toFixed(2)},${payload.yaw.toFixed(2)},${payload.pitch.toFixed(2)},${payload.held},${payload.swing}`;
    if (key === this.lastPayload && now - this.lastSent < 1000) return;
    this.lastSent = now;
    this.lastPayload = key;
    void this.channel.send({ type: 'broadcast', event: 'state', payload });
  }

  sendBlock(change: NetBlockChange): void {
    if (!this.channel || !this.connected) return;
    void this.channel.send({ type: 'broadcast', event: 'block', payload: { ...change, from: this.clientId } });
  }

  sendChat(text: string): void {
    if (!this.channel || !this.connected) return;
    void this.channel.send({
      type: 'broadcast',
      event: 'chat',
      payload: { from: this.clientId, name: this.playerName, text },
    });
  }

  async stop(): Promise<void> {
    const ch = this.channel;
    this.channel = null;
    this.connected = false;
    if (ch) {
      try {
        await ch.untrack();
        await supabase.removeChannel(ch);
      } catch {
        // ignore
      }
    }
  }
}
