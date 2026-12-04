import * as THREE from 'three';
import { BLOCKS, Block, CHUNK_HEIGHT, DEFAULT_INVENTORY, WATER_LEVEL, type InventorySlot } from './blocks';
import { createAtlas } from './atlas';
import { World } from './world';
import { EYE_HEIGHT, Player } from './player';
import { raycastBlocks, type RayHit } from './raycast';
import { synth } from '../audio/synth';
import { settings, type Settings } from '../lib/settings';
import type { ModifiedBlocks, PlayerPosition, PlayerStateRow, WorldRow } from '../lib/supabase';

export interface HudState {
  health: number;
  hunger: number;
  air: number; // 0..1
  inventory: InventorySlot[];
  selectedSlot: number;
  breakProgress: number; // 0..1
  targetName: string | null;
  underwater: boolean;
  fps: number;
  chunks: number;
  position: { x: number; y: number; z: number };
  damageFlash: number; // timestamp of last damage
}

export interface GameSaveData {
  position: PlayerPosition;
  inventory: InventorySlot[];
  health: number;
  hunger: number;
  modified: ModifiedBlocks;
}

const MAX_HEALTH = 20;
const MAX_HUNGER = 20;
const REACH = 5.5;
const AIR_SECONDS = 12;
const SKY_COLOR = 0x8fc5ff;
const WATER_COLOR = 0x1f4f9f;
const HOTBAR_SIZE = 9;

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly world: World;
  readonly player: Player;
  readonly atlasCanvas: HTMLCanvasElement;

  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly fog: THREE.Fog;
  private readonly selectionBox: THREE.LineSegments;
  private readonly crackMesh: THREE.Mesh;
  private readonly crackMaterial: THREE.MeshBasicMaterial;
  private readonly crackTextures: THREE.Texture[];
  private readonly spawn: { x: number; z: number };

  // Input
  moveX = 0;
  moveZ = 0;
  jump = false;
  breaking = false;

  private target: RayHit | null = null;
  private breakProgress = 0;
  private breakTarget: string | null = null;
  private hitTimer = 0;

  // Survival stats
  private health: number;
  private hunger: number;
  private hungerTimer = 0;
  private regenTimer = 0;
  private starveTimer = 0;
  private air = 1;
  private drownTimer = 0;
  private inventory: InventorySlot[];
  private selectedSlot = 0;
  private damageFlash = 0;

  private needsSpawnFix = false;
  private running = false;
  private paused = false;
  private lastTime = 0;
  private hudTimer = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 0;
  private rafId = 0;
  private readonly unsubSettings: () => void;
  private onHud: (s: HudState) => void;

  constructor(
    canvas: HTMLCanvasElement,
    world: WorldRow,
    playerState: PlayerStateRow | null,
    onHud: (s: HudState) => void,
  ) {
    this.onHud = onHud;
    const s = settings.get();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = s.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY_COLOR);
    this.fog = new THREE.Fog(SKY_COLOR, 10, 100);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.08, 400);
    this.camera.rotation.order = 'YXZ';

    this.hemi = new THREE.HemisphereLight(0xdfefff, 0x6b5a3a, 0.95);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff4e0, 1.35);
    this.sun.position.set(40, 90, 25);
    this.sun.castShadow = s.shadows;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    this.sun.shadow.camera.left = -48;
    this.sun.shadow.camera.right = 48;
    this.sun.shadow.camera.top = 48;
    this.sun.shadow.camera.bottom = -48;
    this.sun.shadow.bias = -0.0015;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    const atlas = createAtlas();
    this.atlasCanvas = atlas.canvas;
    this.world = new World(this.scene, world.seed, atlas.texture, world.modified_blocks ?? {});
    this.world.setRenderDistance(s.renderDistance);
    this.world.setShadows(s.shadows);
    this.player = new Player(this.world);

    // Selection outline
    const boxGeo = new THREE.BoxGeometry(1.002, 1.002, 1.002);
    const edges = new THREE.EdgesGeometry(boxGeo);
    this.selectionBox = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 }),
    );
    this.selectionBox.visible = false;
    this.scene.add(this.selectionBox);

    // Crack overlay for mining progress
    this.crackTextures = Game.buildCrackTextures();
    this.crackMaterial = new THREE.MeshBasicMaterial({
      map: this.crackTextures[0],
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.004, 1.004, 1.004), this.crackMaterial);
    this.crackMesh.visible = false;
    this.scene.add(this.crackMesh);

    // Player state
    this.health = playerState?.health ?? MAX_HEALTH;
    this.hunger = playerState?.hunger ?? MAX_HUNGER;
    this.inventory = Game.normaliseInventory(playerState?.inventory);
    this.spawn = { x: 8, z: 8 };
    if (playerState) {
      const p = playerState.position;
      this.player.x = p.x;
      this.player.y = p.y;
      this.player.z = p.z;
      this.player.yaw = p.yaw;
      this.player.pitch = p.pitch;
    } else {
      this.player.x = this.spawn.x + 0.5;
      this.player.z = this.spawn.z + 0.5;
      this.player.y = CHUNK_HEIGHT - 2; // real height resolved once the chunk arrives
    }
    this.needsSpawnFix = !playerState;

    this.applySettings(s);
    this.unsubSettings = settings.subscribe((ns) => this.applySettings(ns));
    window.addEventListener('resize', this.onResize);
  }

  private static normaliseInventory(inv: InventorySlot[] | undefined | null): InventorySlot[] {
    const out: InventorySlot[] = [];
    if (Array.isArray(inv)) {
      for (const slot of inv) {
        if (slot && typeof slot.id === 'number' && typeof slot.count === 'number' && slot.id > 0 && slot.id < BLOCKS.length) {
          out.push({ id: slot.id, count: Math.max(0, Math.min(64, Math.floor(slot.count))) });
        } else {
          out.push({ id: 0, count: 0 });
        }
      }
    }
    if (out.length === 0) out.push(...DEFAULT_INVENTORY.map((s) => ({ ...s })));
    while (out.length < HOTBAR_SIZE) out.push({ id: 0, count: 0 });
    return out.slice(0, HOTBAR_SIZE);
  }

  private static buildCrackTextures(): THREE.Texture[] {
    const textures: THREE.Texture[] = [];
    for (let stage = 0; stage < 10; stage++) {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 16;
      const ctx = c.getContext('2d');
      if (!ctx) continue;
      ctx.clearRect(0, 0, 16, 16);
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      // deterministic pseudo-random cracks growing with stage
      let seed = 12345 + stage;
      const rnd = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
      };
      const count = 4 + stage * 5;
      let x = 8;
      let y = 8;
      for (let i = 0; i < count; i++) {
        ctx.fillRect(x, y, 1, 1);
        const d = Math.floor(rnd() * 4);
        if (d === 0) x++;
        else if (d === 1) x--;
        else if (d === 2) y++;
        else y--;
        if (x < 0 || x > 15 || y < 0 || y > 15) {
          x = Math.floor(rnd() * 16);
          y = Math.floor(rnd() * 16);
        }
      }
      const t = new THREE.CanvasTexture(c);
      t.magFilter = THREE.NearestFilter;
      t.minFilter = THREE.NearestFilter;
      textures.push(t);
    }
    return textures;
  }

  private applySettings(s: Settings): void {
    this.world.setRenderDistance(s.renderDistance);
    this.world.setShadows(s.shadows);
    this.renderer.shadowMap.enabled = s.shadows;
    this.sun.castShadow = s.shadows;
    // Materials must recompile when shadow state changes
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) m.needsUpdate = true;
      }
    });
    const far = s.renderDistance * 16;
    this.fog.near = s.fog ? far * 0.55 : 10000;
    this.fog.far = s.fog ? far * 0.98 : 10001;
    this.camera.far = Math.max(200, far * 1.5);
    this.camera.updateProjectionMatrix();
    synth.setEnabled(s.sound);
  }

  private onResize = (): void => {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  };

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.breaking = false;
    this.jump = false;
    this.moveX = 0;
    this.moveZ = 0;
    if (!p) this.lastTime = performance.now();
  }

  /** Rotate camera by screen-space deltas (pixels). */
  look(dx: number, dy: number): void {
    if (this.paused) return;
    const sens = 0.0035 * settings.get().sensitivity;
    this.player.yaw -= dx * sens;
    this.player.pitch -= dy * sens;
    const lim = Math.PI / 2 - 0.01;
    if (this.player.pitch > lim) this.player.pitch = lim;
    if (this.player.pitch < -lim) this.player.pitch = -lim;
  }

  selectSlot(i: number): void {
    if (i >= 0 && i < this.inventory.length) {
      this.selectedSlot = i;
      synth.click();
      this.pushHud();
    }
  }

  private addToInventory(id: number, count = 1): boolean {
    for (const slot of this.inventory) {
      if (slot.id === id && slot.count < 64) {
        slot.count = Math.min(64, slot.count + count);
        return true;
      }
    }
    for (const slot of this.inventory) {
      if (slot.id === 0 || slot.count === 0) {
        slot.id = id;
        slot.count = count;
        return true;
      }
    }
    return false;
  }

  /** Place the selected block against the targeted face. */
  place(): void {
    if (this.paused || !this.target) return;
    const slot = this.inventory[this.selectedSlot];
    if (!slot || slot.count <= 0 || slot.id === 0 || !BLOCKS[slot.id].placeable) return;
    const px = this.target.x + this.target.nx;
    const py = this.target.y + this.target.ny;
    const pz = this.target.z + this.target.nz;
    if (py < 0 || py >= CHUNK_HEIGHT) return;
    const existing = this.world.getBlock(px, py, pz);
    if (existing !== Block.Air && existing !== Block.Water) return;
    if (this.player.intersectsBlock(px, py, pz)) return;
    const placedId = slot.id;
    if (this.world.setBlock(px, py, pz, placedId)) {
      slot.count -= 1;
      if (slot.count === 0) slot.id = 0;
      synth.placeBlock(BLOCKS[placedId].surface);
      this.pushHud();
    }
  }

  /** Remove the targeted block once mining progress completes. */
  private finishBreak(): void {
    if (!this.target) return;
    const { x, y, z, id } = this.target;
    const def = BLOCKS[id];
    if (!Number.isFinite(def.hardness)) return;
    // Replace with water if adjacent to water below sea level to keep lakes plausible
    let replacement: number = Block.Air;
    if (y <= WATER_LEVEL) {
      const nbs = [
        this.world.getBlock(x + 1, y, z),
        this.world.getBlock(x - 1, y, z),
        this.world.getBlock(x, y, z + 1),
        this.world.getBlock(x, y, z - 1),
        this.world.getBlock(x, y + 1, z),
      ];
      if (nbs.some((b) => b === Block.Water)) replacement = Block.Water;
    }
    this.world.setBlock(x, y, z, replacement);
    if (def.drop !== 0) this.addToInventory(def.drop, 1);
    synth.breakBlock(def.surface);
    this.breakProgress = 0;
    this.breakTarget = null;
    this.pushHud();
  }

  private takeDamage(amount: number): void {
    if (amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.damageFlash = performance.now();
    synth.hurt();
    if (this.health === 0) this.respawn();
    this.pushHud();
  }

  private respawn(): void {
    this.player.spawnAt(this.spawn.x, this.spawn.z);
    if (!this.world.isChunkLoaded(this.player.x, this.player.z)) this.player.y = CHUNK_HEIGHT - 2;
    this.needsSpawnFix = true;
    this.health = MAX_HEALTH;
    this.hunger = MAX_HUNGER;
    this.air = 1;
  }

  private updateSurvival(dt: number, moving: boolean): void {
    // Hunger drains faster while moving/jumping/swimming
    const drain = moving ? (this.player.inWater ? 2.2 : 1.6) : 1;
    this.hungerTimer += dt * drain;
    if (this.hungerTimer >= 45) {
      this.hungerTimer = 0;
      if (this.hunger > 0) this.hunger -= 1;
    }
    if (this.hunger >= 17 && this.health < MAX_HEALTH) {
      this.regenTimer += dt;
      if (this.regenTimer >= 3) {
        this.regenTimer = 0;
        this.health = Math.min(MAX_HEALTH, this.health + 1);
      }
    } else {
      this.regenTimer = 0;
    }
    if (this.hunger === 0) {
      this.starveTimer += dt;
      if (this.starveTimer >= 4 && this.health > 1) {
        this.starveTimer = 0;
        this.takeDamage(1);
      }
    } else {
      this.starveTimer = 0;
    }
    // Drowning
    if (this.player.headInWater) {
      this.air = Math.max(0, this.air - dt / AIR_SECONDS);
      if (this.air === 0) {
        this.drownTimer += dt;
        if (this.drownTimer >= 1) {
          this.drownTimer = 0;
          this.takeDamage(2);
        }
      }
    } else {
      this.air = Math.min(1, this.air + dt / 3);
      this.drownTimer = 0;
    }
  }

  private updateTarget(): void {
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const ox = this.player.x;
    const oy = this.player.y + EYE_HEIGHT;
    const oz = this.player.z;
    this.target = raycastBlocks(this.world, ox, oy, oz, dir.x, dir.y, dir.z, REACH);
    if (this.target) {
      this.selectionBox.visible = true;
      this.selectionBox.position.set(this.target.x + 0.5, this.target.y + 0.5, this.target.z + 0.5);
    } else {
      this.selectionBox.visible = false;
    }
  }

  private updateBreaking(dt: number): void {
    if (!this.breaking || !this.target) {
      this.breakProgress = 0;
      this.breakTarget = null;
      this.crackMesh.visible = false;
      return;
    }
    const key = `${this.target.x},${this.target.y},${this.target.z}`;
    if (key !== this.breakTarget) {
      this.breakTarget = key;
      this.breakProgress = 0;
      this.hitTimer = 0;
    }
    const def = BLOCKS[this.target.id];
    if (!Number.isFinite(def.hardness)) {
      this.hitTimer += dt;
      if (this.hitTimer >= 0.3) {
        this.hitTimer = 0;
        synth.hit(def.surface);
      }
      this.crackMesh.visible = false;
      return;
    }
    this.breakProgress += dt / def.hardness;
    this.hitTimer += dt;
    if (this.hitTimer >= 0.25) {
      this.hitTimer = 0;
      synth.hit(def.surface);
    }
    this.crackMesh.visible = true;
    this.crackMesh.position.set(this.target.x + 0.5, this.target.y + 0.5, this.target.z + 0.5);
    const stage = Math.min(9, Math.floor(this.breakProgress * 10));
    if (this.crackMaterial.map !== this.crackTextures[stage]) {
      this.crackMaterial.map = this.crackTextures[stage];
      this.crackMaterial.needsUpdate = true;
    }
    if (this.breakProgress >= 1) {
      this.finishBreak();
      this.crackMesh.visible = false;
    }
  }

  private loop = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 0.1) dt = 0.1;

    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 1) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    this.world.update(this.player.x, this.player.z);

    if (this.needsSpawnFix && this.world.isChunkLoaded(this.player.x, this.player.z)) {
      this.player.spawnAt(Math.floor(this.player.x), Math.floor(this.player.z));
      this.needsSpawnFix = false;
    }

    if (!this.paused) {
      const moving = Math.abs(this.moveX) > 0.05 || Math.abs(this.moveZ) > 0.05 || this.jump;
      const dmg = this.player.update(dt, { moveX: this.moveX, moveZ: this.moveZ, jump: this.jump });
      if (dmg > 0) this.takeDamage(dmg);
      this.updateSurvival(dt, moving);

      // Footsteps
      if (this.player.stepAccumulator > 2.1) {
        this.player.stepAccumulator = 0;
        if (this.player.inWater) synth.swim(0.3);
        else if (this.player.onGround) {
          const g = this.player.groundBlock();
          if (g !== Block.Air) synth.footstep(BLOCKS[g].surface, 0.2);
        }
      }
    }

    // Camera
    this.camera.position.set(this.player.x, this.player.y + EYE_HEIGHT, this.player.z);
    this.camera.rotation.set(this.player.pitch, this.player.yaw, 0);

    // Sun follows player so the shadow frustum stays useful
    this.sun.position.set(this.player.x + 40, this.player.y + 90, this.player.z + 25);
    this.sun.target.position.set(this.player.x, this.player.y, this.player.z);
    this.sun.target.updateMatrixWorld();

    // Underwater tint
    const s = settings.get();
    if (this.player.headInWater) {
      (this.scene.background as THREE.Color).setHex(WATER_COLOR);
      this.fog.color.setHex(WATER_COLOR);
      this.fog.near = 2;
      this.fog.far = 18;
    } else {
      (this.scene.background as THREE.Color).setHex(SKY_COLOR);
      this.fog.color.setHex(SKY_COLOR);
      const far = s.renderDistance * 16;
      this.fog.near = s.fog ? far * 0.55 : 10000;
      this.fog.far = s.fog ? far * 0.98 : 10001;
    }

    if (!this.paused) {
      this.updateTarget();
      this.updateBreaking(dt);
    }

    this.renderer.render(this.scene, this.camera);

    this.hudTimer += dt;
    if (this.hudTimer >= 0.1) {
      this.hudTimer = 0;
      this.pushHud();
    }
  };

  private pushHud(): void {
    this.onHud({
      health: this.health,
      hunger: this.hunger,
      air: this.air,
      inventory: this.inventory.map((s) => ({ ...s })),
      selectedSlot: this.selectedSlot,
      breakProgress: this.breaking ? this.breakProgress : 0,
      targetName: this.target ? BLOCKS[this.target.id].name : null,
      underwater: this.player.headInWater,
      fps: this.fps,
      chunks: this.world.loadedChunkCount,
      position: { x: this.player.x, y: this.player.y, z: this.player.z },
      damageFlash: this.damageFlash,
    });
  }

  getSaveData(): GameSaveData {
    return {
      position: {
        x: this.player.x,
        y: this.player.y,
        z: this.player.z,
        yaw: this.player.yaw,
        pitch: this.player.pitch,
      },
      inventory: this.inventory.map((s) => ({ ...s })),
      health: this.health,
      hunger: this.hunger,
      modified: this.world.exportMods(),
    };
  }

  get worldDirty(): boolean {
    return this.world.dirty;
  }

  markSaved(): void {
    this.world.dirty = false;
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.unsubSettings();
    window.removeEventListener('resize', this.onResize);
    this.world.dispose();
    this.selectionBox.geometry.dispose();
    (this.selectionBox.material as THREE.Material).dispose();
    this.crackMesh.geometry.dispose();
    this.crackMaterial.dispose();
    for (const t of this.crackTextures) t.dispose();
    this.renderer.dispose();
  }
}
