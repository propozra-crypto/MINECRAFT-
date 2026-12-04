import * as THREE from 'three';
import {
  BLOCKS,
  Block,
  CHUNK_HEIGHT,
  DEFAULT_INVENTORY,
  HOTBAR_SIZE,
  WATER_LEVEL,
  isBlockId,
  isInteractive,
  type InventorySlot,
} from './blocks';
import { createAtlas } from './atlas';
import { World } from './world';
import { EYE_HEIGHT, Player } from './player';
import { raycastBlocks, type RayHit } from './raycast';
import { Inventory, emptySlot, tapSlot } from './inventory';
import { breakTime, foodValue, fuelValue, getItemDef, itemName, maxStackOf } from './items';
import { matchRecipe, SMELTING } from './recipes';
import {
  createFurnace,
  deserialiseFurnace,
  isFurnaceEmpty,
  serialiseFurnace,
  tickFurnace,
  type FurnaceState,
} from './furnace';
import { Sky } from './sky';
import { MobManager, type MobType } from './mobs';
import { RemotePlayers } from './remotePlayers';
import { synth } from '../audio/synth';
import { settings, type Settings } from '../lib/settings';
import type {
  BlockEntities,
  GameMode,
  ModifiedBlocks,
  PlayerPosition,
  PlayerStateRow,
  WorldRow,
} from '../lib/supabase';

export type UIState =
  | { kind: 'inventory' }
  | { kind: 'table' }
  | { kind: 'furnace'; key: string };

export interface HudState {
  mode: GameMode;
  flying: boolean;
  health: number;
  hunger: number;
  air: number; // 0..1
  inventory: InventorySlot[]; // all 36 slots, hotbar = first 9
  selectedSlot: number;
  breakProgress: number; // 0..1
  targetName: string | null;
  underwater: boolean;
  fps: number;
  chunks: number;
  position: { x: number; y: number; z: number };
  damageFlash: number; // timestamp of last damage
  ui: UIState | null;
  held: InventorySlot;
  placeMode: 'all' | 'single';
  craftGrid: InventorySlot[];
  craftSize: 2 | 3;
  craftResult: InventorySlot | null;
  furnace: FurnaceState | null;
  message: string | null;
  clock: string;
  mobs: number;
}

export interface GameSaveData {
  position: PlayerPosition;
  inventory: InventorySlot[];
  health: number;
  hunger: number;
  modified: ModifiedBlocks;
  entities: BlockEntities;
  timeOfDay: number;
}

const MAX_HEALTH = 20;
const MAX_HUNGER = 20;
const REACH = 5.5;
const AIR_SECONDS = 12;
const SKY_COLOR = 0x8fc5ff;
const WATER_COLOR = 0x1f4f9f;
const ATTACK_REACH = 4;
const ATTACK_COOLDOWN = 0.45;
const CREATIVE_BREAK_COOLDOWN = 0.18;

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly world: World;
  readonly player: Player;
  readonly atlasCanvas: HTMLCanvasElement;
  readonly sky: Sky;
  readonly mobs: MobManager;
  readonly remotePlayers: RemotePlayers;
  mode: GameMode;
  /** Timestamp of the last arm swing (attack / mine / place) for network animation. */
  lastSwing = 0;
  private attackCooldown = 0;
  private attackingMob = false;
  private readonly playerPos = new THREE.Vector3();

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
  flyUp = false;
  flyDown = false;
  breaking = false;

  private target: RayHit | null = null;
  private breakProgress = 0;
  private breakTarget: string | null = null;
  private breakDuration = 1;
  private breakDrops = true;
  private hitTimer = 0;
  private creativeCooldown = 0;

  // Survival stats
  private health: number;
  private hunger: number;
  private hungerTimer = 0;
  private regenTimer = 0;
  private starveTimer = 0;
  private air = 1;
  private drownTimer = 0;
  private damageFlash = 0;

  // Inventory & containers
  readonly inventory: Inventory;
  private selectedSlot = 0;
  private held: InventorySlot = emptySlot();
  private placeMode: 'all' | 'single' = 'all';
  private craftGrid: InventorySlot[] = Array.from({ length: 9 }, emptySlot);
  private ui: UIState | null = null;
  private readonly furnaces = new Map<string, FurnaceState>();
  private message: string | null = null;
  private messageTimer = 0;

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
  private entitiesDirty = false;

  constructor(
    canvas: HTMLCanvasElement,
    world: WorldRow,
    playerState: PlayerStateRow | null,
    onHud: (s: HudState) => void,
  ) {
    this.onHud = onHud;
    this.mode = world.game_mode === 'creative' ? 'creative' : 'survival';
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
    this.sky = new Sky(this.scene, typeof world.time_of_day === 'number' ? world.time_of_day : 0.1);
    this.mobs = new MobManager(this.scene, s.shadows);
    this.remotePlayers = new RemotePlayers(this.scene, s.shadows);

    for (const [key, raw] of Object.entries(world.block_entities ?? {})) {
      this.furnaces.set(key, deserialiseFurnace(raw));
    }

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
    this.inventory = new Inventory(playerState?.inventory ?? (this.mode === 'survival' ? DEFAULT_INVENTORY : []));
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
    this.mobs.setShadows(s.shadows);
    this.remotePlayers.setShadows(s.shadows);
    this.renderer.shadowMap.enabled = s.shadows;
    this.sun.castShadow = s.shadows;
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

  /* ------------------------------------------------------------------ */
  /* Lifecycle                                                           */
  /* ------------------------------------------------------------------ */

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.clearInputs();
    if (!p) this.lastTime = performance.now();
  }

  private clearInputs(): void {
    this.breaking = false;
    this.jump = false;
    this.flyUp = false;
    this.flyDown = false;
    this.moveX = 0;
    this.moveZ = 0;
  }

  setMode(mode: GameMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === 'survival') {
      this.player.flying = false;
    }
    this.closeUI();
    this.showMessage(mode === 'creative' ? 'Режим: Креатив' : 'Режим: Выживание');
    this.pushHud();
  }

  toggleFly(): void {
    if (this.mode !== 'creative') return;
    this.player.flying = !this.player.flying;
    if (this.player.flying) this.player.vy = 0;
    synth.click();
    this.pushHud();
  }

  private showMessage(text: string): void {
    this.message = text;
    this.messageTimer = 2.5;
  }

  /** Rotate camera by screen-space deltas (pixels). */
  look(dx: number, dy: number): void {
    if (this.paused || this.ui) return;
    const sens = 0.0035 * settings.get().sensitivity;
    this.player.yaw -= dx * sens;
    this.player.pitch -= dy * sens;
    const lim = Math.PI / 2 - 0.01;
    if (this.player.pitch > lim) this.player.pitch = lim;
    if (this.player.pitch < -lim) this.player.pitch = -lim;
  }

  selectSlot(i: number): void {
    if (i >= 0 && i < HOTBAR_SIZE) {
      this.selectedSlot = i;
      synth.click();
      this.pushHud();
    }
  }

  get heldItemId(): number {
    const s = this.inventory.slots[this.selectedSlot];
    return s && s.count > 0 ? s.id : 0;
  }

  /* ------------------------------------------------------------------ */
  /* Containers / UI                                                      */
  /* ------------------------------------------------------------------ */

  get uiOpen(): boolean {
    return this.ui !== null;
  }

  openInventory(): void {
    this.ui = { kind: 'inventory' };
    this.clearInputs();
    synth.click();
    this.pushHud();
  }

  closeUI(): void {
    if (!this.ui) return;
    // Return crafting grid + held stack to the inventory
    for (const s of this.craftGrid) {
      if (s.count > 0) {
        this.inventory.add(s.id, s.count);
        s.id = 0;
        s.count = 0;
      }
    }
    if (this.held.count > 0 && this.mode === 'survival') {
      this.inventory.add(this.held.id, this.held.count);
    }
    this.held = emptySlot();
    this.ui = null;
    this.pushHud();
  }

  togglePlaceMode(): void {
    this.placeMode = this.placeMode === 'all' ? 'single' : 'all';
    this.pushHud();
  }

  private get craftSize(): 2 | 3 {
    return this.ui?.kind === 'table' ? 3 : 2;
  }

  /** Active crafting cells in row-major order for the current grid size. */
  private activeCraftCells(): InventorySlot[] {
    const n = this.craftSize;
    const out: InventorySlot[] = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out.push(this.craftGrid[y * 3 + x]);
    return out;
  }

  private craftResult(): InventorySlot | null {
    const r = matchRecipe(this.activeCraftCells(), this.craftSize);
    return r ? { ...r.result } : null;
  }

  tapInventory(index: number): void {
    const slot = this.inventory.slots[index];
    if (!slot) return;
    tapSlot(this.held, slot, this.placeMode);
    synth.click();
    this.pushHud();
  }

  tapCraft(x: number, y: number): void {
    const slot = this.craftGrid[y * 3 + x];
    if (!slot) return;
    tapSlot(this.held, slot, this.placeMode);
    synth.click();
    this.pushHud();
  }

  tapCraftResult(): void {
    const result = this.craftResult();
    if (!result) return;
    if (this.held.count > 0 && (this.held.id !== result.id || this.held.count + result.count > maxStackOf(result.id))) {
      return;
    }
    for (const s of this.activeCraftCells()) {
      if (s.count > 0) {
        s.count -= 1;
        if (s.count === 0) s.id = 0;
      }
    }
    if (this.held.count === 0) {
      this.held = { ...result };
    } else {
      this.held.count += result.count;
    }
    synth.placeBlock('wood');
    this.pushHud();
  }

  /** Craft as many as possible straight into the inventory. */
  craftAllToInventory(): void {
    let guard = 0;
    while (guard++ < 64) {
      const result = this.craftResult();
      if (!result) break;
      const left = this.inventory.add(result.id, result.count);
      if (left > 0) {
        this.inventory.remove(result.id, result.count - left);
        break;
      }
      for (const s of this.activeCraftCells()) {
        if (s.count > 0) {
          s.count -= 1;
          if (s.count === 0) s.id = 0;
        }
      }
    }
    synth.placeBlock('wood');
    this.pushHud();
  }

  /** Creative catalogue tap: take a full stack of the item (or clear the hand). */
  tapCreative(id: number): void {
    if (this.held.count > 0) {
      this.held = emptySlot();
    } else {
      this.held = { id, count: maxStackOf(id) };
    }
    synth.click();
    this.pushHud();
  }

  clearHeld(): void {
    if (this.held.count > 0 && this.mode === 'survival') this.inventory.add(this.held.id, this.held.count);
    this.held = emptySlot();
    this.pushHud();
  }

  private currentFurnace(): FurnaceState | null {
    if (this.ui?.kind !== 'furnace') return null;
    return this.furnaces.get(this.ui.key) ?? null;
  }

  tapFurnace(which: 'input' | 'fuel' | 'output'): void {
    const f = this.currentFurnace();
    if (!f) return;
    if (which === 'output') {
      if (f.output.count === 0) return;
      if (this.held.count === 0) {
        this.held = { ...f.output };
        f.output = emptySlot();
      } else if (this.held.id === f.output.id && this.held.count + f.output.count <= maxStackOf(this.held.id)) {
        this.held.count += f.output.count;
        f.output = emptySlot();
      }
    } else if (which === 'input') {
      tapSlot(this.held, f.input, this.placeMode, (id) => SMELTING[id] !== undefined);
    } else {
      tapSlot(this.held, f.fuel, this.placeMode, (id) => fuelValue(id) > 0);
    }
    this.entitiesDirty = true;
    synth.click();
    this.pushHud();
  }

  /* ------------------------------------------------------------------ */
  /* Block interaction                                                    */
  /* ------------------------------------------------------------------ */

  /** Primary "use" action: interact with containers, eat, or place the selected item. */
  place(): void {
    if (this.paused || this.ui) return;
    // Tapping a mob hits it (more natural on touch screens than holding)
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const origin = new THREE.Vector3(this.player.x, this.player.y + EYE_HEIGHT, this.player.z);
    const mob = this.mobs.raycast(origin, dir, ATTACK_REACH);
    if (mob) {
      const mobDist = origin.distanceTo(new THREE.Vector3(mob.x, mob.y + mob.def.height / 2, mob.z));
      const blockDist = this.target
        ? origin.distanceTo(new THREE.Vector3(this.target.x + 0.5, this.target.y + 0.5, this.target.z + 0.5))
        : Infinity;
      if (mobDist < blockDist + 0.5) {
        if (this.attackCooldown === 0) {
          this.attackCooldown = ATTACK_COOLDOWN;
          this.lastSwing = performance.now();
          this.mobs.attack(mob, this.attackDamage(), origin, this.mobContext());
        }
        return;
      }
    }
    if (!this.target) return;
    const targetId = this.target.id;
    if (isInteractive(targetId)) {
      const key = `${this.target.x},${this.target.y},${this.target.z}`;
      if (targetId === Block.CraftingTable) {
        this.ui = { kind: 'table' };
      } else {
        if (!this.furnaces.has(key)) this.furnaces.set(key, createFurnace());
        this.ui = { kind: 'furnace', key };
      }
      this.clearInputs();
      synth.click();
      this.pushHud();
      return;
    }

    const slot = this.inventory.slots[this.selectedSlot];
    if (!slot || slot.count <= 0 || slot.id === 0) return;

    const food = foodValue(slot.id);
    if (food > 0) {
      if (this.mode === 'survival' && this.hunger < MAX_HUNGER) {
        this.hunger = Math.min(MAX_HUNGER, this.hunger + food);
        this.inventory.consume(this.selectedSlot, 1);
        synth.heal();
        this.pushHud();
      }
      return;
    }

    if (!isBlockId(slot.id) || !BLOCKS[slot.id].placeable) return;
    const px = this.target.x + this.target.nx;
    const py = this.target.y + this.target.ny;
    const pz = this.target.z + this.target.nz;
    if (py < 0 || py >= CHUNK_HEIGHT) return;
    const existing = this.world.getBlock(px, py, pz);
    if (existing !== Block.Air && existing !== Block.Water) return;
    if (BLOCKS[slot.id].solid && this.player.intersectsBlock(px, py, pz)) return;
    const placedId = slot.id;
    if (this.world.setBlock(px, py, pz, placedId)) {
      this.lastSwing = performance.now();
      if (this.mode === 'survival') this.inventory.consume(this.selectedSlot, 1);
      synth.placeBlock(BLOCKS[placedId].surface);
      this.pushHud();
    }
  }

  private finishBreak(): void {
    if (!this.target) return;
    const { x, y, z, id } = this.target;
    const def = BLOCKS[id];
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
    // Torch above loses support
    if (this.world.getBlock(x, y + 1, z) === Block.Torch) {
      this.world.setBlock(x, y + 1, z, Block.Air);
      if (this.mode === 'survival') this.inventory.add(Block.Torch, 1);
    }
    const key = `${x},${y},${z}`;
    const furnace = this.furnaces.get(key);
    if (furnace) {
      if (this.mode === 'survival') {
        for (const s of [furnace.input, furnace.fuel, furnace.output]) if (s.count > 0) this.inventory.add(s.id, s.count);
      }
      this.furnaces.delete(key);
      this.entitiesDirty = true;
    }
    if (this.mode === 'survival' && this.breakDrops && def.drop !== 0) {
      const chance = def.dropChance ?? 1;
      if (chance >= 1 || Math.random() < chance) {
        const left = this.inventory.add(def.drop, 1);
        if (left > 0) this.showMessage('Инвентарь полон');
      }
    }
    synth.breakBlock(def.surface);
    this.breakProgress = 0;
    this.breakTarget = null;
    this.pushHud();
  }

  private takeDamage(amount: number): void {
    if (amount <= 0 || this.mode !== 'survival') return;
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
    this.showMessage('Вы погибли и возродились');
  }

  private updateSurvival(dt: number, moving: boolean): void {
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
      if (this.target.id === Block.Torch) this.selectionBox.scale.set(0.2, 0.9, 0.2);
      else this.selectionBox.scale.set(1, 1, 1);
    } else {
      this.selectionBox.visible = false;
    }
  }

  private attackDamage(): number {
    if (this.mode === 'creative') return 100;
    const tool = getItemDef(this.heldItemId).tool;
    if (!tool) return 1;
    if (tool.type === 'sword') return 3 + tool.tier;
    return 1 + Math.ceil(tool.tier / 2);
  }

  private updateCombat(dt: number): boolean {
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (!this.breaking) {
      this.attackingMob = false;
      return false;
    }
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const origin = new THREE.Vector3(this.player.x, this.player.y + EYE_HEIGHT, this.player.z);
    const mob = this.mobs.raycast(origin, dir, ATTACK_REACH);
    // A mob in front of a block takes priority over mining
    if (mob && (!this.target || origin.distanceTo(new THREE.Vector3(this.target.x + 0.5, this.target.y + 0.5, this.target.z + 0.5)) > origin.distanceTo(new THREE.Vector3(mob.x, mob.y + 0.5, mob.z)) - 0.5)) {
      if (this.attackCooldown === 0) {
        this.attackCooldown = ATTACK_COOLDOWN;
        this.lastSwing = performance.now();
        this.mobs.attack(mob, this.attackDamage(), origin, this.mobContext());
      }
      this.attackingMob = true;
      return true;
    }
    return this.attackingMob; // keep swinging at air until the finger lifts
  }

  private mobContext() {
    this.playerPos.set(this.player.x, this.player.y, this.player.z);
    return {
      world: this.world,
      player: this.playerPos,
      sky: this.sky.state,
      canTargetPlayer: this.mode === 'survival' && !this.paused,
      damagePlayer: (amount: number) => this.takeDamage(amount),
      dropItem: (id: number, count: number) => {
        if (this.mode !== 'survival') return;
        const left = this.inventory.add(id, count);
        this.showMessage(left > 0 ? 'Инвентарь полон' : `+${count - left} ${itemName(id)}`);
      },
      onMobHurt: (type: MobType) => synth.mobHurt(type),
      onArrow: () => synth.arrow(),
    };
  }

  private updateBreaking(dt: number): void {
    this.creativeCooldown = Math.max(0, this.creativeCooldown - dt);
    if (this.updateCombat(dt) || !this.breaking || !this.target) {
      this.breakProgress = 0;
      this.breakTarget = null;
      this.crackMesh.visible = false;
      return;
    }
    if (this.mode === 'creative') {
      if (this.creativeCooldown === 0) {
        this.breakDrops = false;
        this.lastSwing = performance.now();
        this.finishBreak();
        this.creativeCooldown = CREATIVE_BREAK_COOLDOWN;
      }
      this.crackMesh.visible = false;
      return;
    }

    const key = `${this.target.x},${this.target.y},${this.target.z}`;
    const held = this.heldItemId;
    const info = breakTime(this.target.id, held);
    if (key !== this.breakTarget) {
      this.breakTarget = key;
      this.breakProgress = 0;
      this.hitTimer = 0;
    }
    this.breakDuration = info.time;
    this.breakDrops = info.drops;
    const def = BLOCKS[this.target.id];
    if (!Number.isFinite(info.time)) {
      this.hitTimer += dt;
      if (this.hitTimer >= 0.3) {
        this.hitTimer = 0;
        synth.hit(def.surface);
      }
      this.crackMesh.visible = false;
      return;
    }
    this.breakProgress += dt / this.breakDuration;
    this.hitTimer += dt;
    if (this.hitTimer >= 0.25) {
      this.hitTimer = 0;
      this.lastSwing = performance.now();
      synth.hit(def.surface);
    }
    this.crackMesh.visible = this.target.id !== Block.Torch;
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

  private updateFurnaces(dt: number): void {
    for (const [key, f] of this.furnaces) {
      const before = f.burnLeft > 0;
      const done = tickFurnace(f, dt);
      if (done || before !== f.burnLeft > 0) this.entitiesDirty = true;
      if (done && this.ui?.kind === 'furnace' && this.ui.key === key) synth.click();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Main loop                                                            */
  /* ------------------------------------------------------------------ */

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
    if (this.messageTimer > 0) {
      this.messageTimer -= dt;
      if (this.messageTimer <= 0) this.message = null;
    }

    this.world.update(this.player.x, this.player.z);

    if (this.needsSpawnFix && this.world.isChunkLoaded(this.player.x, this.player.z)) {
      this.player.spawnAt(Math.floor(this.player.x), Math.floor(this.player.z));
      this.needsSpawnFix = false;
    }

    if (!this.paused) {
      const moving = Math.abs(this.moveX) > 0.05 || Math.abs(this.moveZ) > 0.05 || this.jump;
      const dmg = this.player.update(dt, {
        moveX: this.moveX,
        moveZ: this.moveZ,
        jump: this.jump,
        flyUp: this.flyUp,
        flyDown: this.flyDown,
      });
      if (this.mode === 'survival') {
        if (dmg > 0) this.takeDamage(dmg);
        this.updateSurvival(dt, moving);
      } else {
        this.air = 1;
      }
      this.updateFurnaces(dt);
      this.mobs.update(dt, this.mobContext());
      this.remotePlayers.update(dt);

      if (this.player.stepAccumulator > 2.1 && !this.player.flying) {
        this.player.stepAccumulator = 0;
        if (this.player.inWater) synth.swim(0.3);
        else if (this.player.onGround) {
          const g = this.player.groundBlock();
          if (g !== Block.Air) synth.footstep(BLOCKS[g].surface, 0.2);
        }
      }
    }

    this.camera.position.set(this.player.x, this.player.y + EYE_HEIGHT, this.player.z);
    this.camera.rotation.set(this.player.pitch, this.player.yaw, 0);

    this.sun.target.position.set(this.player.x, this.player.y, this.player.z);
    this.sun.target.updateMatrixWorld();
    this.sky.update(this.paused ? 0 : dt, this.camera.position, this.sun, this.hemi, this.scene, this.fog, this.player.headInWater);

    const s = settings.get();
    if (this.player.headInWater) {
      (this.scene.background as THREE.Color).setHex(WATER_COLOR);
      this.fog.color.setHex(WATER_COLOR);
      this.fog.near = 2;
      this.fog.far = 18;
    } else {
      const far = s.renderDistance * 16;
      this.fog.near = s.fog ? far * 0.55 : 10000;
      this.fog.far = s.fog ? far * 0.98 : 10001;
    }

    if (!this.paused && !this.ui) {
      this.updateTarget();
      this.updateBreaking(dt);
    } else {
      this.crackMesh.visible = false;
    }

    this.renderer.render(this.scene, this.camera);

    this.hudTimer += dt;
    if (this.hudTimer >= 0.1) {
      this.hudTimer = 0;
      this.pushHud();
    }
  };

  private pushHud(): void {
    const furnace = this.currentFurnace();
    this.onHud({
      mode: this.mode,
      flying: this.player.flying,
      health: this.health,
      hunger: this.hunger,
      air: this.air,
      inventory: this.inventory.clone(),
      selectedSlot: this.selectedSlot,
      breakProgress: this.breaking && this.mode === 'survival' ? this.breakProgress : 0,
      targetName: this.targetLabel(),
      underwater: this.player.headInWater,
      fps: this.fps,
      chunks: this.world.loadedChunkCount,
      position: { x: this.player.x, y: this.player.y, z: this.player.z },
      damageFlash: this.damageFlash,
      ui: this.ui,
      held: { ...this.held },
      placeMode: this.placeMode,
      craftGrid: this.craftGrid.map((c) => ({ ...c })),
      craftSize: this.craftSize,
      craftResult: this.ui ? this.craftResult() : null,
      furnace: furnace ? serialiseFurnace(furnace) : null,
      message: this.message,
      clock: this.sky.clock(),
      mobs: this.mobs.count,
    });
  }

  private targetLabel(): string | null {
    if (this.paused || this.ui) return null;
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const origin = new THREE.Vector3(this.player.x, this.player.y + EYE_HEIGHT, this.player.z);
    const mob = this.mobs.raycast(origin, dir, ATTACK_REACH);
    if (mob) return `${mob.def.name} ♥${Math.max(0, mob.health)}`;
    return this.target ? this.describeTarget(this.target.id) : null;
  }

  private describeTarget(id: number): string {
    const name = itemName(id);
    if (this.mode === 'creative') return name;
    const info = breakTime(id, this.heldItemId);
    if (!Number.isFinite(info.time)) return `${name} (неразрушимый)`;
    if (!info.drops) {
      const def = BLOCKS[id];
      const need = def.minTier >= 3 ? 'железная кирка' : def.minTier === 2 ? 'каменная кирка' : 'кирка';
      return `${name} — нужна ${need}`;
    }
    const tool = getItemDef(this.heldItemId).tool;
    return tool && tool.type === BLOCKS[id].tool ? `${name} ⚒` : name;
  }

  /** Snapshot for multiplayer broadcasting. */
  netState(): { x: number; y: number; z: number; yaw: number; pitch: number; held: number; swing: boolean } {
    return {
      x: this.player.x,
      y: this.player.y,
      z: this.player.z,
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      held: this.heldItemId,
      swing: performance.now() - this.lastSwing < 300,
    };
  }

  /** Apply a block edit received from another player. */
  applyRemoteBlock(x: number, y: number, z: number, id: number): void {
    this.world.setBlock(x, y, z, id, true);
  }

  /* ------------------------------------------------------------------ */
  /* Persistence                                                          */
  /* ------------------------------------------------------------------ */

  getSaveData(): GameSaveData {
    const entities: BlockEntities = {};
    for (const [key, f] of this.furnaces) {
      if (!isFurnaceEmpty(f)) entities[key] = serialiseFurnace(f);
    }
    return {
      position: {
        x: this.player.x,
        y: this.player.y,
        z: this.player.z,
        yaw: this.player.yaw,
        pitch: this.player.pitch,
      },
      inventory: this.inventory.clone(),
      health: this.health,
      hunger: this.hunger,
      modified: this.world.exportMods(),
      entities,
      timeOfDay: this.sky.time,
    };
  }

  get worldDirty(): boolean {
    return this.world.dirty || this.entitiesDirty;
  }

  markSaved(): void {
    this.world.dirty = false;
    this.entitiesDirty = false;
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.unsubSettings();
    window.removeEventListener('resize', this.onResize);
    this.mobs.dispose();
    this.remotePlayers.dispose();
    this.sky.dispose();
    this.world.dispose();
    this.selectionBox.geometry.dispose();
    (this.selectionBox.material as THREE.Material).dispose();
    this.crackMesh.geometry.dispose();
    this.crackMaterial.dispose();
    for (const t of this.crackTextures) t.dispose();
    this.renderer.dispose();
  }
}

