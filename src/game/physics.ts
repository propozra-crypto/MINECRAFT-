/**
 * AABB player physics: axis-separated sweep against the voxel grid, gravity,
 * jumping, swimming and step-down assist.
 */
import { Block, isSolidBlock, isLiquidBlock } from './blocks'
import {
  GRAVITY,
  JUMP_VELOCITY,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  SWIM_SPEED,
  SWIM_UP_SPEED,
  WALK_SPEED,
  WORLD_HEIGHT,
} from './constants'

export type BlockGetter = (x: number, y: number, z: number) => number

export interface PlayerBody {
  /** Feet position. */
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  onGround: boolean
  inWater: boolean
  headInWater: boolean
  /** Accumulated horizontal distance, used to time footstep sounds. */
  stepDistance: number
}

export interface MoveInput {
  forward: number
  strafe: number
  jump: boolean
  sneak: boolean
  yaw: number
  sprint: boolean
}

const EPS = 0.001
const MAX_FALL = -54

export function createBody(x: number, y: number, z: number): PlayerBody {
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    onGround: false,
    inWater: false,
    headInWater: false,
    stepDistance: 0,
  }
}

const floorHalf = PLAYER_WIDTH / 2

function isSolidAt(get: BlockGetter, bx: number, by: number, bz: number): boolean {
  if (by < 0) return true
  if (by >= WORLD_HEIGHT) return false
  return isSolidBlock(get(bx, by, bz))
}

/** Does the player's AABB intersect any solid block? */
export function collides(get: BlockGetter, x: number, y: number, z: number): boolean {
  const minX = Math.floor(x - floorHalf)
  const maxX = Math.floor(x + floorHalf - 1e-6)
  const minY = Math.floor(y)
  const maxY = Math.floor(y + PLAYER_HEIGHT - 1e-6)
  const minZ = Math.floor(z - floorHalf)
  const maxZ = Math.floor(z + floorHalf - 1e-6)
  for (let by = minY; by <= maxY; by++) {
    for (let bz = minZ; bz <= maxZ; bz++) {
      for (let bx = minX; bx <= maxX; bx++) {
        if (isSolidAt(get, bx, by, bz)) return true
      }
    }
  }
  return false
}

function anyLiquid(get: BlockGetter, x: number, y: number, z: number, height: number): boolean {
  const minX = Math.floor(x - floorHalf)
  const maxX = Math.floor(x + floorHalf - 1e-6)
  const minY = Math.floor(y)
  const maxY = Math.floor(y + height - 1e-6)
  const minZ = Math.floor(z - floorHalf)
  const maxZ = Math.floor(z + floorHalf - 1e-6)
  for (let by = minY; by <= maxY; by++) {
    for (let bz = minZ; bz <= maxZ; bz++) {
      for (let bx = minX; bx <= maxX; bx++) {
        if (by >= 0 && by < WORLD_HEIGHT && isLiquidBlock(get(bx, by, bz))) return true
      }
    }
  }
  return false
}

/**
 * Advance the player by `dt` seconds. Returns true when a landing happened
 * (used for the footstep / damage sounds).
 */
export function stepPlayer(
  get: BlockGetter,
  body: PlayerBody,
  input: MoveInput,
  dt: number,
  flyMode = false,
): { landed: boolean; fellDistance: number } {
  const wasOnGround = body.onGround
  const previousVy = body.vy

  // Safety net: never keep simulating a body that is inside geometry.
  if (collides(get, body.x, body.y, body.z)) depenetrate(get, body)

  body.inWater = anyLiquid(get, body.x, body.y, body.z, PLAYER_HEIGHT)
  body.headInWater = anyLiquid(get, body.x, body.y + PLAYER_HEIGHT - 0.2, body.z, 0.21)

  // ---- desired horizontal velocity ----------------------------------------
  const sin = Math.sin(input.yaw)
  const cos = Math.cos(input.yaw)
  let dirX = -sin * input.forward + cos * input.strafe
  let dirZ = -cos * input.forward - sin * input.strafe
  const len = Math.hypot(dirX, dirZ)
  if (len > 1e-5) {
    dirX /= len
    dirZ /= len
  }

  const speed = body.inWater ? SWIM_SPEED : WALK_SPEED * (input.sprint ? 1.55 : input.sneak ? 0.42 : 1)
  const accel = body.onGround || body.inWater ? 14 : 5.5
  const targetVx = dirX * speed
  const targetVz = dirZ * speed
  const blend = Math.min(1, accel * dt)
  body.vx += (targetVx - body.vx) * blend
  body.vz += (targetVz - body.vz) * blend

  // ---- vertical ------------------------------------------------------------
  if (flyMode) {
    body.vy = input.jump ? 9 : input.sneak ? -9 : 0
  } else if (body.inWater) {
    if (input.jump) {
      // Buoyant swim-up with a gentle ramp instead of an instant snap.
      body.vy += (SWIM_UP_SPEED - body.vy) * Math.min(1, 9 * dt)
    } else {
      body.vy += GRAVITY * 0.28 * dt
      body.vy = Math.max(body.vy, -3.2)
    }
  } else {
    body.vy += GRAVITY * dt
    if (body.vy < MAX_FALL) body.vy = MAX_FALL
    if (input.jump && body.onGround) {
      body.vy = JUMP_VELOCITY
      body.onGround = false
    }
  }

  const startY = body.y

  // ---- move along each axis so sliding along walls stays smooth -----------
  const dx = body.vx * dt
  moveAxis(get, body, 'x', dx)
  const dz = body.vz * dt
  moveAxis(get, body, 'z', dz)
  const dy = body.vy * dt
  const hitVertical = moveAxis(get, body, 'y', dy)

  body.onGround = false
  if (hitVertical && dy < 0) {
    body.onGround = true
    body.vy = 0
  }
  // Ground probe just below the feet (guards against floating on the last frame).
  if (!body.onGround && !body.inWater && !flyMode) {
    if (collides(get, body.x, body.y - 0.06, body.z)) {
      body.onGround = true
      if (body.vy < 0) body.vy = 0
    }
  }
  if (input.jump && body.onGround && !flyMode) {
    body.vy = JUMP_VELOCITY
    body.onGround = false
  }

  const travelled = Math.hypot(dx, dz)
  body.stepDistance += travelled

  // ---- fall damage ---------------------------------------------------------
  const fellDistance = wasOnGround && !body.onGround ? 0 : Math.max(0, startY - body.y)
  const landed = !wasOnGround && body.onGround && previousVy < -9

  // Keep the body inside the world.
  if (body.y < -20) {
    body.y = WORLD_HEIGHT + 2
    body.vy = 0
  }

  return { landed, fellDistance: landed ? fellDistance : 0 }
}

/** Move on one axis, stopping at the first collision. Returns true if blocked. */
export function moveAxis(get: BlockGetter, body: PlayerBody, axis: 'x' | 'y' | 'z', amount: number): boolean {
  const start = body[axis]
  if (amount === 0) return false
  const sign = amount > 0 ? 1 : -1

  const collidesAt = (value: number) => {
    const tx = axis === 'x' ? value : body.x
    const ty = axis === 'y' ? value : body.y
    const tz = axis === 'z' ? value : body.z
    return collides(get, tx, ty, tz)
  }

  const target = start + amount
  if (!collidesAt(target)) {
    body[axis] = target
    return false
  }

  // Binary search the furthest collision-free offset along this axis.
  let lo = 0
  let hi = amount
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2
    if (collidesAt(start + mid)) hi = mid
    else lo = mid
  }
  // Back off a hair towards the start so the AABB never rests *inside* the
  // obstacle (that would make every later move collide and freeze the player).
  const settled = start + lo - sign * 1e-3
  body[axis] = collidesAt(settled) ? start + lo : settled

  // Only stop the velocity towards the obstacle, not away from it.
  if (axis === 'x') body.vx = 0
  else if (axis === 'z') body.vz = 0
  else body.vy = 0
  return true
}

/**
 * Push the player out of any block it might be stuck in (bad spawn, teleport
 * from a save state, terrain edit right on top of the player).
 */
export function depenetrate(get: BlockGetter, body: PlayerBody): boolean {
  if (!collides(get, body.x, body.y, body.z)) return false
  for (let step = 1; step <= 24; step++) {
    const dy = step * 0.125
    if (!collides(get, body.x, body.y + dy, body.z)) {
      body.y += dy
      body.vy = 0
      return true
    }
  }
  // Nothing above: carve upwards anyway so the player is never permanently stuck.
  body.y += 3
  body.vy = 0
  return true
}

/**
 * Voxel DDA raycast (Amanatides & Woo). Returns the first solid block hit and
 * the face normal, or null when nothing is within `maxDistance`.
 */
export function raycastVoxel(
  get: BlockGetter,
  origin: [number, number, number],
  direction: [number, number, number],
  maxDistance: number,
  hitLiquid = false,
): { x: number; y: number; z: number; nx: number; ny: number; nz: number; block: number } | null {
  let [ox, oy, oz] = origin
  const len = Math.hypot(direction[0], direction[1], direction[2]) || 1
  const dx = direction[0] / len
  const dy = direction[1] / len
  const dz = direction[2] / len

  let ix = Math.floor(ox)
  let iy = Math.floor(oy)
  let iz = Math.floor(oz)

  const stepX = dx > 0 ? 1 : -1
  const stepY = dy > 0 ? 1 : -1
  const stepZ = dz > 0 ? 1 : -1

  const tDeltaX = dx === 0 ? Infinity : Math.abs(1 / dx)
  const tDeltaY = dy === 0 ? Infinity : Math.abs(1 / dy)
  const tDeltaZ = dz === 0 ? Infinity : Math.abs(1 / dz)

  let tMaxX = dx === 0 ? Infinity : ((dx > 0 ? ix + 1 - ox : ox - ix) || 0) * tDeltaX
  let tMaxY = dy === 0 ? Infinity : ((dy > 0 ? iy + 1 - oy : oy - iy) || 0) * tDeltaY
  let tMaxZ = dz === 0 ? Infinity : ((dz > 0 ? iz + 1 - oz : oz - iz) || 0) * tDeltaZ

  let nx = 0
  let ny = 0
  let nz = 0

  for (let guard = 0; guard < 512; guard++) {
    if (iy >= 0 && iy < WORLD_HEIGHT) {
      const block = get(ix, iy, iz)
      if (block !== Block.Air) {
        if (!isLiquidBlock(block) || hitLiquid) {
          return { x: ix, y: iy, z: iz, nx, ny, nz, block }
        }
      }
    }

    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      if (tMaxX > maxDistance) return null
      ox = tMaxX
      ix += stepX
      tMaxX = tMaxX + tDeltaX
      nx = -stepX
      ny = 0
      nz = 0
    } else if (tMaxY < tMaxZ) {
      if (tMaxY > maxDistance) return null
      iy += stepY
      tMaxY = tMaxY + tDeltaY
      nx = 0
      ny = -stepY
      nz = 0
    } else {
      if (tMaxZ > maxDistance) return null
      iz += stepZ
      tMaxZ = tMaxZ + tDeltaZ
      nx = 0
      ny = 0
      nz = -stepZ
    }

    if (iy < -1) return null
  }
  return null
}

export { EPS }
