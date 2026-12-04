import * as THREE from 'three';
import { buildModel, type MobParts } from './mobs';
import type { NetPlayerState } from '../lib/net';

interface RemotePlayer {
  id: string;
  name: string;
  parts: MobParts;
  label: THREE.Sprite;
  labelTexture: THREE.CanvasTexture;
  target: { x: number; y: number; z: number; yaw: number; pitch: number };
  current: { x: number; y: number; z: number; yaw: number };
  held: number;
  swingUntil: number;
  lastUpdate: number;
  phase: number;
  lastX: number;
  lastZ: number;
}

function makeLabel(name: string): { sprite: THREE.Sprite; texture: THREE.CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 8, 256, 48);
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText(name.slice(0, 16), 128, 32);
  }
  const texture = new THREE.CanvasTexture(c);
  texture.minFilter = THREE.LinearFilter;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.6, 0.4, 1);
  sprite.renderOrder = 20;
  return { sprite, texture };
}

/** Renders and interpolates other players received over the network. */
export class RemotePlayers {
  private readonly players = new Map<string, RemotePlayer>();
  private shadows: boolean;

  constructor(private readonly scene: THREE.Scene, shadows: boolean) {
    this.shadows = shadows;
  }

  get count(): number {
    return this.players.size;
  }

  setShadows(on: boolean): void {
    this.shadows = on;
    for (const p of this.players.values()) {
      p.parts.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = on;
      });
    }
  }

  private ensure(id: string, name: string, x: number, y: number, z: number): RemotePlayer {
    let p = this.players.get(id);
    if (p) return p;
    const parts = buildModel('player', this.shadows);
    parts.root.position.set(x, y, z);
    const { sprite, texture } = makeLabel(name);
    sprite.position.set(0, 2.25, 0);
    parts.root.add(sprite);
    this.scene.add(parts.root);
    p = {
      id,
      name,
      parts,
      label: sprite,
      labelTexture: texture,
      target: { x, y, z, yaw: 0, pitch: 0 },
      current: { x, y, z, yaw: 0 },
      held: 0,
      swingUntil: 0,
      lastUpdate: performance.now(),
      phase: 0,
      lastX: x,
      lastZ: z,
    };
    this.players.set(id, p);
    return p;
  }

  applyState(s: NetPlayerState): void {
    const p = this.ensure(s.id, s.name, s.x, s.y, s.z);
    p.target.x = s.x;
    p.target.y = s.y;
    p.target.z = s.z;
    p.target.yaw = s.yaw;
    p.target.pitch = s.pitch;
    p.held = s.held;
    if (s.swing) p.swingUntil = performance.now() + 300;
    p.lastUpdate = performance.now();
  }

  /** Keep only the given presence ids (and create placeholders for new names). */
  syncPresence(ids: string[], names: Record<string, string>): void {
    const keep = new Set(ids);
    for (const id of Array.from(this.players.keys())) if (!keep.has(id)) this.remove(id);
    for (const id of ids) {
      const existing = this.players.get(id);
      if (existing && names[id] && existing.name !== names[id]) {
        this.remove(id);
      }
    }
  }

  remove(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    this.scene.remove(p.parts.root);
    for (const m of p.parts.materials) m.dispose();
    p.labelTexture.dispose();
    (p.label.material as THREE.Material).dispose();
    this.players.delete(id);
  }

  update(dt: number): void {
    const now = performance.now();
    const k = Math.min(1, dt * 12);
    for (const p of this.players.values()) {
      if (now - p.lastUpdate > 15000) {
        this.remove(p.id);
        continue;
      }
      const c = p.current;
      c.x += (p.target.x - c.x) * k;
      c.y += (p.target.y - c.y) * k;
      c.z += (p.target.z - c.z) * k;
      let diff = p.target.yaw - c.yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      c.yaw += diff * k;
      const { root, legs, arms, head } = p.parts;
      root.position.set(c.x, c.y, c.z);
      // Model faces +Z; camera yaw 0 looks toward -Z
      root.rotation.y = c.yaw + Math.PI;
      head.rotation.x = -p.target.pitch;
      const moved = Math.hypot(c.x - p.lastX, c.z - p.lastZ);
      p.lastX = c.x;
      p.lastZ = c.z;
      p.phase += moved * 6;
      const speed = Math.min(1, moved / Math.max(dt, 1e-3) / 4.4);
      const swing = Math.sin(p.phase) * speed * 0.7;
      if (legs.length >= 2) {
        legs[0].rotation.x = swing;
        legs[1].rotation.x = -swing;
      }
      if (arms.length >= 2) {
        const swinging = now < p.swingUntil;
        arms[0].rotation.x = -swing;
        arms[1].rotation.x = swinging ? -Math.PI / 2 - Math.sin((p.swingUntil - now) / 300 * Math.PI) * 0.8 : swing;
      }
    }
  }

  dispose(): void {
    for (const id of Array.from(this.players.keys())) this.remove(id);
  }
}
