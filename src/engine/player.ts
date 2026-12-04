import { BLOCKS, Block, isLiquid, isSolid } from './blocks';
import type { World } from './world';

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.62;

const GRAVITY = 28;
const WATER_GRAVITY = 4;
const JUMP_SPEED = 8.6;
const WALK_SPEED = 4.4;
const SWIM_SPEED = 2.6;
const SWIM_UP_SPEED = 3.2;
const FLY_SPEED = 10;
const FLY_VERTICAL = 7;
const MAX_FALL = 60;
const MAX_WATER_FALL = 3;
const STEP_EPS = 1e-4;

export interface PlayerInput {
  /** Normalised movement direction relative to camera yaw: x = strafe (+right), z = forward (+forward) */
  moveX: number;
  moveZ: number;
  jump: boolean;
  /** Creative flight controls. */
  flyUp?: boolean;
  flyDown?: boolean;
}

export class Player {
  x = 0;
  y = 60;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  yaw = 0; // radians, rotation around Y
  pitch = 0; // radians, clamped
  onGround = false;
  flying = false;
  inWater = false;
  headInWater = false;
  /** Horizontal distance walked since last footstep. */
  stepAccumulator = 0;
  /** Vertical speed at which the current fall started (for damage). */
  private fallStartY: number | null = null;

  constructor(private readonly world: World) {}

  private collides(x: number, y: number, z: number): boolean {
    const hw = PLAYER_WIDTH / 2;
    const x0 = Math.floor(x - hw);
    const x1 = Math.floor(x + hw - STEP_EPS);
    const y0 = Math.floor(y);
    const y1 = Math.floor(y + PLAYER_HEIGHT - STEP_EPS);
    const z0 = Math.floor(z - hw);
    const z1 = Math.floor(z + hw - STEP_EPS);
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        for (let bz = z0; bz <= z1; bz++) {
          if (isSolid(this.world.getBlock(bx, by, bz))) return true;
        }
      }
    }
    return false;
  }

  /** True if the player AABB intersects the given block position. */
  intersectsBlock(bx: number, by: number, bz: number): boolean {
    const hw = PLAYER_WIDTH / 2;
    return (
      bx + 1 > this.x - hw &&
      bx < this.x + hw &&
      by + 1 > this.y &&
      by < this.y + PLAYER_HEIGHT &&
      bz + 1 > this.z - hw &&
      bz < this.z + hw
    );
  }

  private updateWaterState(): void {
    const hw = PLAYER_WIDTH / 2;
    let any = false;
    for (const [dx, dz] of [[-hw, -hw], [hw, -hw], [-hw, hw], [hw, hw]]) {
      for (let by = Math.floor(this.y); by <= Math.floor(this.y + 1.0); by++) {
        if (isLiquid(this.world.getBlock(Math.floor(this.x + dx), by, Math.floor(this.z + dz)))) {
          any = true;
          break;
        }
      }
      if (any) break;
    }
    this.inWater = any;
    this.headInWater = isLiquid(
      this.world.getBlock(Math.floor(this.x), Math.floor(this.y + EYE_HEIGHT), Math.floor(this.z)),
    );
  }

  /** Block the player is standing on (for footstep sounds). */
  groundBlock(): number {
    const hw = PLAYER_WIDTH / 2 - 0.05;
    const by = Math.floor(this.y - 0.05);
    for (const [dx, dz] of [[0, 0], [-hw, -hw], [hw, -hw], [-hw, hw], [hw, hw]]) {
      const b = this.world.getBlock(Math.floor(this.x + dx), by, Math.floor(this.z + dz));
      if (b !== Block.Air && BLOCKS[b].solid) return b;
    }
    return Block.Air;
  }

  /**
   * Integrate one step. Returns fall damage (in half-hearts) if landing hurt.
   */
  update(dt: number, input: PlayerInput): number {
    // Do not simulate while the chunk under the player is not loaded yet (prevents falling through the world).
    if (!this.world.isChunkLoaded(this.x, this.z)) {
      this.vx = this.vy = this.vz = 0;
      return 0;
    }
    this.updateWaterState();
    let damage = 0;

    // Horizontal velocity in world space from camera-relative input
    const speed = this.flying ? FLY_SPEED : this.inWater ? SWIM_SPEED : WALK_SPEED;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const len = Math.hypot(input.moveX, input.moveZ);
    const mx = len > 1 ? input.moveX / len : input.moveX;
    const mz = len > 1 ? input.moveZ / len : input.moveZ;
    // Forward is -Z in camera space when yaw = 0
    const wx = (mx * cos - mz * sin) * speed;
    const wz = (-mz * cos - mx * sin) * speed;
    const accel = this.flying ? 12 : this.onGround ? 18 : this.inWater ? 8 : 5;
    const t = Math.min(1, accel * dt);
    this.vx += (wx - this.vx) * t;
    this.vz += (wz - this.vz) * t;

    // Vertical
    if (this.flying) {
      this.fallStartY = null;
      const target = ((input.flyUp || input.jump ? 1 : 0) - (input.flyDown ? 1 : 0)) * FLY_VERTICAL;
      this.vy += (target - this.vy) * Math.min(1, 12 * dt);
    } else if (this.inWater) {
      this.fallStartY = null;
      if (input.jump) this.vy += (SWIM_UP_SPEED - this.vy) * Math.min(1, 10 * dt);
      else this.vy -= WATER_GRAVITY * dt;
      if (this.vy < -MAX_WATER_FALL) this.vy = -MAX_WATER_FALL;
      // Allow hopping out of water onto a ledge
      if (input.jump && this.onGround) this.vy = JUMP_SPEED * 0.75;
    } else {
      if (input.jump && this.onGround) {
        this.vy = JUMP_SPEED;
        this.onGround = false;
      }
      this.vy -= GRAVITY * dt;
      if (this.vy < -MAX_FALL) this.vy = -MAX_FALL;
      if (this.vy < 0 && this.fallStartY === null) this.fallStartY = this.y;
    }

    // Axis-separated AABB sweep with sub-stepping to avoid tunnelling
    const steps = Math.max(1, Math.ceil((Math.abs(this.vy) + Math.abs(this.vx) + Math.abs(this.vz)) * dt / 0.4));
    const sdt = dt / steps;
    const wasOnGround = this.onGround;
    for (let s = 0; s < steps; s++) {
      // X
      let nx = this.x + this.vx * sdt;
      if (this.collides(nx, this.y, this.z)) {
        if (this.vx > 0) nx = Math.floor(nx + PLAYER_WIDTH / 2) - PLAYER_WIDTH / 2 - STEP_EPS;
        else nx = Math.ceil(nx - PLAYER_WIDTH / 2) + PLAYER_WIDTH / 2 + STEP_EPS;
        this.vx = 0;
      }
      this.x = nx;
      // Z
      let nz = this.z + this.vz * sdt;
      if (this.collides(this.x, this.y, nz)) {
        if (this.vz > 0) nz = Math.floor(nz + PLAYER_WIDTH / 2) - PLAYER_WIDTH / 2 - STEP_EPS;
        else nz = Math.ceil(nz - PLAYER_WIDTH / 2) + PLAYER_WIDTH / 2 + STEP_EPS;
        this.vz = 0;
      }
      this.z = nz;
      // Y
      let ny = this.y + this.vy * sdt;
      this.onGround = false;
      if (this.collides(this.x, ny, this.z)) {
        if (this.vy < 0) {
          ny = Math.floor(ny) + 1 + STEP_EPS;
          this.onGround = true;
          if (this.fallStartY !== null) {
            const fall = this.fallStartY - ny;
            if (fall > 3.5 && !this.flying) damage += Math.floor(fall - 3);
            this.fallStartY = null;
          }
        } else {
          ny = Math.ceil(ny + PLAYER_HEIGHT) - PLAYER_HEIGHT - STEP_EPS;
        }
        this.vy = 0;
      }
      this.y = ny;
    }
    // Stay grounded when walking down tiny slopes (standing check)
    if (!this.onGround && wasOnGround && this.vy <= 0 && this.collides(this.x, this.y - 0.05, this.z)) {
      this.onGround = true;
    }
    if (this.onGround) this.fallStartY = null;

    // Footstep accumulator
    if (this.onGround || this.inWater) {
      this.stepAccumulator += Math.hypot(this.vx, this.vz) * dt;
    }

    // Safety: fell out of the world
    if (this.y < -10) {
      this.y = 70;
      this.vy = 0;
      damage += 4;
    }
    return damage;
  }

  /** Teleport to the ground at (x, z). */
  spawnAt(x: number, z: number): void {
    this.x = x + 0.5;
    this.z = z + 0.5;
    this.y = this.world.surfaceHeight(Math.floor(x), Math.floor(z)) + 1.01;
    this.vx = this.vy = this.vz = 0;
    this.fallStartY = null;
  }
}
