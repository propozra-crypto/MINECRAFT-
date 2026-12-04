import * as THREE from 'three';
import { Block, CHUNK_HEIGHT, Item, isSolid } from './blocks';
import type { World } from './world';
import type { SkyState } from './sky';

export type MobType = 'sheep' | 'pig' | 'zombie' | 'skeleton';

export const MAX_MOBS = 12;
const MAX_HOSTILE = 7;
const MAX_PASSIVE = 6;
const DESPAWN_DISTANCE = 44;
const SPAWN_MIN = 12;
const SPAWN_MAX = 26;
const CHASE_RADIUS = 16;
const GRAVITY = 28;
const EPS = 1e-4;
const PX = 1 / 16;

interface MobDef {
  name: string;
  width: number;
  height: number;
  speed: number;
  health: number;
  hostile: boolean;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  ranged: boolean;
  drop: { id: number; min: number; max: number } | null;
}

export const MOB_DEFS: Record<MobType, MobDef> = {
  sheep: { name: 'Овца', width: 0.9, height: 1.3, speed: 1.6, health: 8, hostile: false, damage: 0, attackRange: 0, attackCooldown: 0, ranged: false, drop: { id: Item.RawMeat, min: 1, max: 2 } },
  pig: { name: 'Свинья', width: 0.9, height: 0.9, speed: 1.8, health: 10, hostile: false, damage: 0, attackRange: 0, attackCooldown: 0, ranged: false, drop: { id: Item.RawMeat, min: 1, max: 3 } },
  zombie: { name: 'Зомби', width: 0.6, height: 1.95, speed: 2.4, health: 20, hostile: true, damage: 3, attackRange: 1.6, attackCooldown: 1.1, ranged: false, drop: null },
  skeleton: { name: 'Скелет', width: 0.6, height: 1.99, speed: 2.6, health: 20, hostile: true, damage: 2, attackRange: 11, attackCooldown: 2.2, ranged: true, drop: null },
};

/* ------------------------------------------------------------------ */
/* Shared geometry / material caches                                    */
/* ------------------------------------------------------------------ */

const geometryCache = new Map<string, THREE.BoxGeometry>();
function box(w: number, h: number, d: number): THREE.BoxGeometry {
  const key = `${w},${h},${d}`;
  let g = geometryCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w * PX, h * PX, d * PX);
    geometryCache.set(key, g);
  }
  return g;
}

export type ModelType = MobType | 'player';

export interface MobParts {
  root: THREE.Group;
  head: THREE.Object3D;
  legs: THREE.Object3D[];
  arms: THREE.Object3D[];
  materials: THREE.MeshLambertMaterial[];
}

function mat(color: number, materials: THREE.MeshLambertMaterial[]): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color });
  materials.push(m);
  return m;
}

function mesh(g: THREE.BoxGeometry, m: THREE.Material, x: number, y: number, z: number, shadows: boolean): THREE.Mesh {
  const me = new THREE.Mesh(g, m);
  me.position.set(x * PX, y * PX, z * PX);
  me.castShadow = shadows;
  return me;
}

/** A pivot group at (x, y, z) in pixels with a mesh hanging below it (for legs/arms). */
function limb(g: THREE.BoxGeometry, m: THREE.Material, x: number, y: number, z: number, len: number, shadows: boolean): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.set(x * PX, y * PX, z * PX);
  const me = new THREE.Mesh(g, m);
  me.position.y = (-len / 2) * PX;
  me.castShadow = shadows;
  pivot.add(me);
  return pivot;
}

/** Two small eye boxes on the +Z (front) face of a head, at depth `z` (pixels). */
function eyes(head: THREE.Object3D, materials: THREE.MeshLambertMaterial[], y: number, z: number, color: number, spacing = 2): void {
  const eye = box(1.6, 1.6, 1);
  const m = mat(color, materials);
  head.add(mesh(eye, m, -spacing, y, z, false), mesh(eye, m, spacing, y, z, false));
}

export function buildModel(type: ModelType, shadows: boolean): MobParts {
  const root = new THREE.Group();
  const materials: THREE.MeshLambertMaterial[] = [];
  const legs: THREE.Object3D[] = [];
  const arms: THREE.Object3D[] = [];
  let head: THREE.Object3D;

  if (type === 'pig' || type === 'sheep') {
    const isPig = type === 'pig';
    const bodyColor = isPig ? 0xf0a0a8 : 0xf2f2f2;
    const skin = isPig ? 0xf0a0a8 : 0xcfc7bd;
    const legH = isPig ? 6 : 12;
    const bodyM = mat(bodyColor, materials);
    const skinM = mat(skin, materials);
    const legM = mat(isPig ? 0xdc8c94 : 0xcfc7bd, materials);
    const bodyW = 10;
    const bodyH = isPig ? 8 : 10;
    const bodyL = 16;
    const bodyY = legH + bodyH / 2;
    root.add(mesh(box(bodyW, bodyH, bodyL), bodyM, 0, bodyY, 0, shadows));
    head = new THREE.Group();
    head.position.set(0, (legH + bodyH - 1) * PX, (bodyL / 2) * PX);
    const headSize = isPig ? 8 : 6;
    const headMesh = mesh(box(headSize, headSize, headSize), skinM, 0, 0, headSize / 2, shadows);
    head.add(headMesh);
    if (isPig) {
      head.add(mesh(box(4, 3, 1), mat(0xd87c86, materials), 0, -1.5, headSize + 0.5, false));
    } else {
      // wool tuft on the head
      head.add(mesh(box(6, 3, 5), bodyM, 0, 3, headSize / 2 - 1, false));
    }
    eyes(head, materials, 1, headSize + 0.3, 0x202020, isPig ? 2.5 : 1.8);
    root.add(head);
    const legG = box(4, legH, 4);
    for (const [lx, lz] of [[-3, 5], [3, 5], [-3, -5], [3, -5]]) {
      const l = limb(legG, legM, lx, legH, lz, legH, shadows);
      legs.push(l);
      root.add(l);
    }
  } else {
    const isZombie = type === 'zombie';
    const isPlayer = type === 'player';
    const skinM = mat(isZombie ? 0x6aa84f : isPlayer ? 0xd9a07a : 0xe6e6e6, materials);
    const shirtM = mat(isZombie ? 0x3f7cac : isPlayer ? 0x2ea0a0 : 0xbdbdbd, materials);
    const pantsM = mat(isZombie ? 0x2f3e7a : isPlayer ? 0x3c3c8c : 0xe6e6e6, materials);
    const limbW = type === 'skeleton' ? 2 : 4;
    const legH = 12;
    root.add(mesh(box(8, 12, 4), shirtM, 0, legH + 6, 0, shadows));
    head = new THREE.Group();
    head.position.y = (legH + 12) * PX;
    head.add(mesh(box(8, 8, 8), skinM, 0, 4, 0, shadows));
    eyes(head, materials, 5, 4.3, isZombie ? 0x111111 : isPlayer ? 0x3b2a7a : 0x222222, 2);
    if (isPlayer) head.add(mesh(box(8.4, 3, 8.4), mat(0x5a3a1e, materials), 0, 7, 0, false)); // hair
    root.add(head);
    const legG = box(limbW, legH, limbW);
    for (const lx of [-2, 2]) {
      const l = limb(legG, pantsM, lx, legH, 0, legH, shadows);
      legs.push(l);
      root.add(l);
    }
    const armG = box(limbW, 12, limbW);
    for (const ax of [-(4 + limbW / 2), 4 + limbW / 2]) {
      const a = limb(armG, isZombie ? skinM : shirtM, ax, legH + 12, 0, 12, shadows);
      arms.push(a);
      root.add(a);
    }
  }
  return { root, head, legs, arms, materials };
}

/* ------------------------------------------------------------------ */
/* Mob entity                                                           */
/* ------------------------------------------------------------------ */

type AIState = 'idle' | 'wander' | 'chase' | 'flee';

export class Mob {
  readonly def: MobDef;
  readonly parts: MobParts;
  x: number;
  y: number;
  z: number;
  vx = 0;
  vy = 0;
  vz = 0;
  yaw = Math.random() * Math.PI * 2;
  health: number;
  onGround = false;
  dead = false;
  burning = false;
  private state: AIState = 'idle';
  private stateTimer = 1 + Math.random() * 2;
  private targetYaw = this.yaw;
  private blockedTimer = 0;
  private attackTimer = 1;
  private hurtTimer = 0;
  private burnTimer = 0;
  private exposureTimer = Math.random();
  private exposed = false;
  private phase = 0;

  constructor(readonly type: MobType, x: number, y: number, z: number, shadows: boolean) {
    this.def = MOB_DEFS[type];
    this.health = this.def.health;
    this.x = x;
    this.y = y;
    this.z = z;
    this.parts = buildModel(type, shadows);
    this.parts.root.position.set(x, y, z);
  }

  get hostile(): boolean {
    return this.def.hostile;
  }

  /** World-space bounding box. */
  bounds(target: THREE.Box3): THREE.Box3 {
    const hw = this.def.width / 2;
    target.min.set(this.x - hw, this.y, this.z - hw);
    target.max.set(this.x + hw, this.y + this.def.height, this.z + hw);
    return target;
  }

  private collides(world: World, x: number, y: number, z: number): boolean {
    const hw = this.def.width / 2;
    const x0 = Math.floor(x - hw);
    const x1 = Math.floor(x + hw - EPS);
    const y0 = Math.floor(y);
    const y1 = Math.floor(y + this.def.height - EPS);
    const z0 = Math.floor(z - hw);
    const z1 = Math.floor(z + hw - EPS);
    for (let bx = x0; bx <= x1; bx++)
      for (let by = y0; by <= y1; by++)
        for (let bz = z0; bz <= z1; bz++) if (isSolid(world.getBlock(bx, by, bz))) return true;
    return false;
  }

  hurt(amount: number, knockX: number, knockZ: number): void {
    this.health -= amount;
    this.hurtTimer = 0.3;
    this.vx += knockX * 6;
    this.vz += knockZ * 6;
    this.vy = 4.5;
    if (this.health <= 0) this.dead = true;
    if (!this.def.hostile) {
      this.state = 'flee';
      this.stateTimer = 3;
      this.targetYaw = Math.atan2(knockX, knockZ);
    }
  }

  private pickWander(): void {
    if (Math.random() < 0.45) {
      this.state = 'idle';
      this.stateTimer = 1 + Math.random() * 3;
    } else {
      this.state = 'wander';
      this.stateTimer = 2 + Math.random() * 4;
      this.targetYaw = Math.random() * Math.PI * 2;
    }
  }

  private updateExposure(world: World): void {
    const bx = Math.floor(this.x);
    const bz = Math.floor(this.z);
    for (let y = Math.floor(this.y + this.def.height); y < CHUNK_HEIGHT; y++) {
      const b = world.getBlock(bx, y, bz);
      if (b !== Block.Air && b !== Block.Water && b !== Block.Torch) {
        this.exposed = false;
        return;
      }
    }
    this.exposed = true;
  }

  /**
   * Simulate one step. Returns damage dealt to the player (melee) this frame.
   * `shoot` is invoked when a ranged mob fires at the player.
   */
  update(
    dt: number,
    world: World,
    player: THREE.Vector3,
    sky: SkyState,
    canTargetPlayer: boolean,
    shoot: (from: THREE.Vector3, dir: THREE.Vector3) => void,
  ): number {
    if (!world.isChunkLoaded(this.x, this.z)) return 0;
    let dealt = 0;
    const dx = player.x - this.x;
    const dz = player.z - this.z;
    const distXZ = Math.hypot(dx, dz);
    const dist = Math.hypot(dx, player.y - (this.y + this.def.height * 0.5), dz);

    // Daylight burning for hostiles
    this.exposureTimer -= dt;
    if (this.exposureTimer <= 0) {
      this.exposureTimer = 0.5;
      this.updateExposure(world);
    }
    this.burning = this.def.hostile && this.exposed && sky.daylight > 0.6 && !isWaterAt(world, this.x, this.y, this.z);
    if (this.burning) {
      this.burnTimer += dt;
      if (this.burnTimer >= 0.8) {
        this.burnTimer = 0;
        this.health -= 1;
        this.hurtTimer = 0.2;
        if (this.health <= 0) this.dead = true;
      }
    } else {
      this.burnTimer = 0;
    }

    // ---------------- AI ----------------
    this.stateTimer -= dt;
    this.attackTimer -= dt;
    let wantMove = false;
    if (this.def.hostile && canTargetPlayer && distXZ < CHASE_RADIUS) {
      this.state = 'chase';
      this.targetYaw = Math.atan2(dx, dz);
      if (this.def.ranged) {
        wantMove = distXZ > 7;
        if (dist < this.def.attackRange && this.attackTimer <= 0) {
          this.attackTimer = this.def.attackCooldown;
          const from = new THREE.Vector3(this.x, this.y + this.def.height * 0.8, this.z);
          const to = new THREE.Vector3(player.x, player.y + 1.2, player.z);
          const dir = to.sub(from).normalize();
          dir.y += 0.03 * Math.min(10, dist); // slight arc compensation
          shoot(from, dir.normalize());
        }
      } else {
        wantMove = dist > this.def.attackRange * 0.8;
        if (dist < this.def.attackRange && this.attackTimer <= 0) {
          this.attackTimer = this.def.attackCooldown;
          dealt = this.def.damage;
        }
      }
    } else if (this.state === 'chase') {
      this.pickWander();
    } else if (this.state === 'flee') {
      wantMove = true;
      if (this.stateTimer <= 0) this.pickWander();
    } else {
      if (this.stateTimer <= 0) this.pickWander();
      wantMove = this.state === 'wander';
    }

    // Obstacle avoidance: when blocked for a while, sidestep
    if (this.blockedTimer > 0.6) {
      this.targetYaw += (Math.random() < 0.5 ? 1 : -1) * (Math.PI / 2);
      this.blockedTimer = 0;
      if (this.state !== 'chase') this.stateTimer = Math.max(this.stateTimer, 1.2);
    }

    // Turn smoothly toward target yaw
    let diff = this.targetYaw - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const turn = (this.state === 'chase' ? 6 : 3) * dt;
    this.yaw += Math.max(-turn, Math.min(turn, diff));

    // ---------------- Physics ----------------
    const speed = wantMove ? this.def.speed * (this.state === 'flee' ? 1.6 : this.state === 'chase' ? 1 : 0.6) : 0;
    const tx = Math.sin(this.yaw) * speed;
    const tz = Math.cos(this.yaw) * speed;
    const inWater = isWaterAt(world, this.x, this.y, this.z);
    const accel = this.onGround ? 10 : 3;
    this.vx += (tx - this.vx) * Math.min(1, accel * dt);
    this.vz += (tz - this.vz) * Math.min(1, accel * dt);
    if (inWater) {
      this.vy += (1.5 - this.vy) * Math.min(1, 4 * dt); // float / swim up
    } else {
      this.vy -= GRAVITY * dt;
      if (this.vy < -40) this.vy = -40;
    }

    const prevX = this.x;
    const prevZ = this.z;
    let nx = this.x + this.vx * dt;
    let blocked = false;
    if (this.collides(world, nx, this.y, this.z)) {
      nx = this.x;
      this.vx = 0;
      blocked = true;
    }
    this.x = nx;
    let nz = this.z + this.vz * dt;
    if (this.collides(world, this.x, this.y, nz)) {
      nz = this.z;
      this.vz = 0;
      blocked = true;
    }
    this.z = nz;
    let ny = this.y + this.vy * dt;
    this.onGround = false;
    if (this.collides(world, this.x, ny, this.z)) {
      if (this.vy < 0) {
        ny = Math.floor(ny) + 1 + EPS;
        this.onGround = true;
      } else {
        ny = Math.ceil(ny + this.def.height) - this.def.height - EPS;
      }
      this.vy = 0;
    }
    this.y = ny;

    // Jump over 1-block obstacles when walking into them
    if (blocked && wantMove) {
      this.blockedTimer += dt;
      if (this.onGround && !this.collides(world, this.x + Math.sin(this.yaw) * 0.6, this.y + 1.05, this.z + Math.cos(this.yaw) * 0.6)) {
        this.vy = 8.4;
        this.onGround = false;
      }
    } else if (wantMove) {
      this.blockedTimer = Math.max(0, this.blockedTimer - dt);
    }
    if (this.y < -5) this.dead = true;

    // ---------------- Animation ----------------
    const moved = Math.hypot(this.x - prevX, this.z - prevZ);
    this.phase += moved * 6;
    const swing = Math.sin(this.phase) * Math.min(1, speed) * 0.7;
    const { legs, arms, head, root } = this.parts;
    for (let i = 0; i < legs.length; i++) legs[i].rotation.x = i % 2 === 0 ? swing : -swing;
    if (legs.length === 4) {
      legs[2].rotation.x = -swing;
      legs[3].rotation.x = swing;
    }
    if (this.type === 'zombie') {
      for (let i = 0; i < arms.length; i++) arms[i].rotation.x = -Math.PI / 2 + Math.sin(this.phase * 0.5 + i) * 0.15;
    } else {
      for (let i = 0; i < arms.length; i++) arms[i].rotation.x = i === 0 ? -swing : swing;
    }
    // Head looks at the player when close
    if (distXZ < 8) {
      const look = Math.atan2(dx, dz) - this.yaw;
      head.rotation.y = Math.max(-1, Math.min(1, Math.atan2(Math.sin(look), Math.cos(look))));
    } else {
      head.rotation.y *= 0.9;
    }
    root.position.set(this.x, this.y, this.z);
    root.rotation.y = this.yaw;

    // Hurt flash / burning tint
    if (this.hurtTimer > 0) this.hurtTimer -= dt;
    const flash = this.hurtTimer > 0;
    const flicker = this.burning ? 0.5 + 0.5 * Math.sin(performance.now() * 0.03) : 0;
    for (const m of this.parts.materials) {
      if (flash) m.emissive.setRGB(0.6, 0.05, 0.05);
      else if (this.burning) m.emissive.setRGB(0.6 * flicker + 0.3, 0.25 * flicker, 0);
      else if (m.emissive.r !== 0 || m.emissive.g !== 0) m.emissive.setRGB(0, 0, 0);
    }
    return dealt;
  }

  dispose(): void {
    for (const m of this.parts.materials) m.dispose();
    this.parts.root.removeFromParent();
  }
}

function isWaterAt(world: World, x: number, y: number, z: number): boolean {
  return world.getBlock(Math.floor(x), Math.floor(y + 0.3), Math.floor(z)) === Block.Water;
}

/* ------------------------------------------------------------------ */
/* Arrows                                                               */
/* ------------------------------------------------------------------ */

interface Arrow {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
}

/* ------------------------------------------------------------------ */
/* Manager                                                              */
/* ------------------------------------------------------------------ */

export interface MobContext {
  world: World;
  player: THREE.Vector3;
  sky: SkyState;
  /** Mobs may target/damage the player (survival only). */
  canTargetPlayer: boolean;
  damagePlayer: (amount: number) => void;
  dropItem: (id: number, count: number) => void;
  onMobHurt: (type: MobType) => void;
  onArrow: () => void;
}

export class MobManager {
  readonly mobs: Mob[] = [];
  private readonly arrows: Arrow[] = [];
  private spawnTimer = 2;
  private shadows: boolean;
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpRay = new THREE.Ray();
  private readonly arrowGeo = new THREE.BoxGeometry(0.08, 0.08, 0.6);
  private readonly arrowMat = new THREE.MeshLambertMaterial({ color: 0xcfb67c });

  constructor(private readonly scene: THREE.Scene, shadows: boolean) {
    this.shadows = shadows;
  }

  setShadows(on: boolean): void {
    this.shadows = on;
    for (const m of this.mobs) m.parts.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = on;
    });
  }

  get count(): number {
    return this.mobs.length;
  }

  private spawn(type: MobType, x: number, y: number, z: number): void {
    const mob = new Mob(type, x, y, z, this.shadows);
    this.mobs.push(mob);
    this.scene.add(mob.parts.root);
  }

  /** Returns the highest solid block y at the column or -1 if there is none. */
  private groundAt(world: World, x: number, z: number): { y: number; id: number } | null {
    for (let y = CHUNK_HEIGHT - 3; y >= 0; y--) {
      const id = world.getBlock(x, y, z);
      if (id !== Block.Air && id !== Block.Water && id !== Block.Torch) {
        if (!isSolid(id)) return null;
        if (world.getBlock(x, y + 1, z) !== Block.Air || world.getBlock(x, y + 2, z) !== Block.Air) return null;
        return { y, id };
      }
    }
    return null;
  }

  private trySpawn(ctx: MobContext): void {
    if (this.mobs.length >= MAX_MOBS) return;
    let hostile = 0;
    let passive = 0;
    for (const m of this.mobs) {
      if (m.hostile) hostile++;
      else passive++;
    }
    const angle = Math.random() * Math.PI * 2;
    const dist = SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
    const bx = Math.floor(ctx.player.x + Math.cos(angle) * dist);
    const bz = Math.floor(ctx.player.z + Math.sin(angle) * dist);
    if (!ctx.world.isChunkLoaded(bx, bz)) return;
    const ground = this.groundAt(ctx.world, bx, bz);
    if (!ground) return;

    const night = ctx.sky.daylight < 0.35;
    if (night) {
      if (hostile >= MAX_HOSTILE) return;
      const type: MobType = Math.random() < 0.6 ? 'zombie' : 'skeleton';
      this.spawn(type, bx + 0.5, ground.y + 1.01, bz + 0.5);
    } else if (ctx.sky.daylight > 0.6 && ground.id === Block.Grass) {
      if (passive >= MAX_PASSIVE) return;
      const type: MobType = Math.random() < 0.5 ? 'sheep' : 'pig';
      const group = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < group && this.mobs.length < MAX_MOBS && passive + i < MAX_PASSIVE; i++) {
        const ox = bx + Math.floor(Math.random() * 5) - 2;
        const oz = bz + Math.floor(Math.random() * 5) - 2;
        const g = i === 0 ? ground : this.groundAt(ctx.world, ox, oz);
        if (!g || g.id !== Block.Grass) continue;
        this.spawn(type, (i === 0 ? bx : ox) + 0.5, g.y + 1.01, (i === 0 ? bz : oz) + 0.5);
      }
    }
  }

  private shoot(from: THREE.Vector3, dir: THREE.Vector3, ctx: MobContext): void {
    const m = new THREE.Mesh(this.arrowGeo, this.arrowMat);
    m.position.copy(from);
    m.lookAt(from.clone().add(dir));
    this.scene.add(m);
    this.arrows.push({ mesh: m, pos: from.clone(), vel: dir.clone().multiplyScalar(22), life: 4 });
    ctx.onArrow();
  }

  private updateArrows(dt: number, ctx: MobContext): void {
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.life -= dt;
      a.vel.y -= 14 * dt;
      a.pos.addScaledVector(a.vel, dt);
      a.mesh.position.copy(a.pos);
      a.mesh.lookAt(a.pos.clone().add(a.vel));
      const hitBlock = isSolid(ctx.world.getBlock(Math.floor(a.pos.x), Math.floor(a.pos.y), Math.floor(a.pos.z)));
      const dx = a.pos.x - ctx.player.x;
      const dy = a.pos.y - (ctx.player.y + 0.9);
      const dz = a.pos.z - ctx.player.z;
      const hitPlayer = Math.abs(dx) < 0.45 && Math.abs(dz) < 0.45 && Math.abs(dy) < 1.0;
      if (hitPlayer && ctx.canTargetPlayer) ctx.damagePlayer(MOB_DEFS.skeleton.damage);
      if (hitBlock || hitPlayer || a.life <= 0) {
        this.scene.remove(a.mesh);
        this.arrows.splice(i, 1);
      }
    }
  }

  update(dt: number, ctx: MobContext): void {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 1.5;
      this.trySpawn(ctx);
    }
    let damage = 0;
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i];
      const d = Math.hypot(m.x - ctx.player.x, m.z - ctx.player.z);
      if (d > DESPAWN_DISTANCE) {
        m.dispose();
        this.mobs.splice(i, 1);
        continue;
      }
      damage += m.update(dt, ctx.world, ctx.player, ctx.sky, ctx.canTargetPlayer, (from, dir) => this.shoot(from, dir, ctx));
      if (m.dead) {
        if (m.def.drop) {
          const n = m.def.drop.min + Math.floor(Math.random() * (m.def.drop.max - m.def.drop.min + 1));
          ctx.dropItem(m.def.drop.id, n);
        }
        m.dispose();
        this.mobs.splice(i, 1);
      }
    }
    if (damage > 0) ctx.damagePlayer(damage);
    this.updateArrows(dt, ctx);
  }

  /** Closest mob intersecting the ray within maxDist. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): Mob | null {
    this.tmpRay.set(origin, dir);
    let best: Mob | null = null;
    let bestD = maxDist;
    const hit = new THREE.Vector3();
    for (const m of this.mobs) {
      m.bounds(this.tmpBox);
      if (this.tmpRay.intersectBox(this.tmpBox, hit)) {
        const d = hit.distanceTo(origin);
        if (d < bestD) {
          bestD = d;
          best = m;
        }
      }
    }
    return best;
  }

  /** Attack a mob with a push away from `from`. */
  attack(mob: Mob, damage: number, from: THREE.Vector3, ctx: MobContext): void {
    const dx = mob.x - from.x;
    const dz = mob.z - from.z;
    const len = Math.hypot(dx, dz) || 1;
    mob.hurt(damage, dx / len, dz / len);
    ctx.onMobHurt(mob.type);
  }

  dispose(): void {
    for (const m of this.mobs) m.dispose();
    this.mobs.length = 0;
    for (const a of this.arrows) this.scene.remove(a.mesh);
    this.arrows.length = 0;
    this.arrowGeo.dispose();
    this.arrowMat.dispose();
  }
}
