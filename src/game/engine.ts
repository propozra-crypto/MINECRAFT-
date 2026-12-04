/**
 * VoxelCraft PE game engine.
 *
 * Responsibilities:
 *  - streaming chunk generation/meshing through a pool of workers
 *  - three.js scene, lit sky, optional sun shadows and distance fog
 *  - player physics (AABB collisions, gravity, swimming) and camera control
 *  - block interaction: mining with progress, placing, block outline/highlight
 *  - dirty-diff tracking of every player modification (persisted to Supabase)
 */
import * as THREE from 'three'
import { Block, blockDef, isLiquidBlock } from './blocks'
import {
  CHUNK_SIZE,
  PLAYER_EYE,
  REACH_DISTANCE,
  SEA_LEVEL,
  WORLD_HEIGHT,
  chunkKey,
  mod,
} from './constants'
import type { MeshBuffers, WorkerResponse } from './types'
import { getAtlasTexture } from './textures'
import { findSpawn } from './worldgen'
import {
  createBody,
  depenetrate,
  raycastVoxel,
  stepPlayer,
  type PlayerBody,
} from './physics'
import { sound } from './audio'
import type { Settings } from './settings'

export interface InputState {
  forward: number
  strafe: number
  jump: boolean
  sneak: boolean
  sprint: boolean
  /** Held mining button. */
  mine: boolean
  /** Edge-triggered placement. */
  placeQueued: boolean
}

export interface HudSnapshot {
  health: number
  hunger: number
  inWater: boolean
  miningProgress: number
  targetName: string | null
  selected: Block
  hotbar: Block[]
  fps: number
  chunksLoaded: number
  position: { x: number; y: number; z: number }
  biome: string
}

export interface EngineCallbacks {
  onHud: (hud: HudSnapshot) => void
  onSettingsChange?: (settings: Settings) => void
}

interface ChunkRecord {
  cx: number
  cz: number
  data: Uint8Array
  dataStamp: number
  meshStamp: number
  opaque: THREE.Mesh | null
  transparent: THREE.Mesh | null
  /** True when the chunk data came back from the worker. */
  ready: boolean
}

const WORKER_COUNT = 3

function materialFor(transparent: boolean): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    map: getAtlasTexture(),
    vertexColors: true,
    transparent,
    opacity: transparent ? 0.86 : 1,
    alphaTest: transparent ? 0.02 : 0,
    side: transparent ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: !transparent,
  })
}

function geometryFromBuffers(buffers: MeshBuffers): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(buffers.normals, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(buffers.uvs, 2))
  geometry.setAttribute('color', new THREE.BufferAttribute(buffers.colors, 3))
  geometry.setIndex(new THREE.BufferAttribute(buffers.indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}

export class VoxelEngine {
  readonly renderer: THREE.WebGLRenderer
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera

  private container: HTMLElement
  private callbacks: EngineCallbacks
  private settings: Settings
  private seed: number
  /** World row id, kept for debugging/persistence wiring. */
  readonly worldId: string | null

  private chunks = new Map<string, ChunkRecord>()
  private workers: Worker[] = []
  private workerBusy: boolean[] = []
  private workerRoundRobin = 0
  private pendingRemesh = new Set<string>()
  private pendingRemeshInFlight = new Set<string>()
  private pendingGenerates = new Set<string>()
  private requestIds = 0
  private requestMap = new Map<number, { cx: number; cz: number; kind: 'generate' | 'remesh' }>()

  private opaqueMaterial: THREE.MeshLambertMaterial
  private transparentMaterial: THREE.MeshLambertMaterial
  private chunkGroup = new THREE.Group()
  private outline: THREE.LineSegments
  private breakHighlight: THREE.Mesh

  private body: PlayerBody
  private smoothEye = new THREE.Vector3()
  private bobPhase = 0
  private cameraEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  private yaw = 0
  private pitch = 0
  private flyMode = false

  private input: InputState = {
    forward: 0,
    strafe: 0,
    jump: false,
    sneak: false,
    sprint: false,
    mine: false,
    placeQueued: false,
  }

  private health = 20
  private hunger = 20
  private drownTimer = 0
  private regenTimer = 0

  /** world position key ("x,y,z") -> block id, the persistence diff. */
  private modifiedBlocks: Record<string, number> = {}
  /** Same data bucketed per chunk so chunk requests stay O(1). */
  private editsByChunk = new Map<string, [number, number, number, number][]>()

  private mining: { key: string; progress: number; duration: number } | null = null
  private lastCameraChunk = { cx: Number.NaN, cz: Number.NaN }

  private running = false
  private rafId = 0
  private lastTime = 0
  private accumulator = 0
  private frames = 0
  private fpsTimer = 0
  private fps = 0
  private hudTimer = 0

  private sky: THREE.Mesh
  private skyGeometry: THREE.SphereGeometry
  private skyMaterial: THREE.ShaderMaterial
  private sun: THREE.DirectionalLight
  readonly hemiLight: THREE.HemisphereLight
  private fog: THREE.Fog
  private resizeObserver: ResizeObserver | null = null

  private targetName: string | null = null
  private lastMineProgressValue = 0
  private hotbar: Block[] = [
    Block.Grass,
    Block.Dirt,
    Block.Stone,
    Block.Cobblestone,
    Block.Sand,
    Block.OakLog,
    Block.Planks,
    Block.Glass,
  ]
  private selectedIndex = 0

  constructor(
    container: HTMLElement,
    opts: { seed: number; settings: Settings; worldId: string | null; callbacks: EngineCallbacks },
  ) {
    this.container = container
    this.callbacks = opts.callbacks
    this.settings = opts.settings
    this.seed = opts.seed
    this.worldId = opts.worldId

    // ---- renderer ---------------------------------------------------------
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
      depth: true,
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
    renderer.setSize(container.clientWidth, container.clientHeight, false)
    renderer.shadowMap.enabled = opts.settings.shadows
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.touchAction = 'none'
    container.appendChild(renderer.domElement)
    this.renderer = renderer

    // ---- scene ------------------------------------------------------------
    const scene = new THREE.Scene()
    this.fog = new THREE.Fog(0xb9d6ee, 40, opts.settings.renderDistance * CHUNK_SIZE)
    if (opts.settings.fog) scene.fog = this.fog
    this.skyGeometry = new THREE.SphereGeometry(1, 16, 12)
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x3f7fd0) },
        horizonColor: { value: new THREE.Color(0xd7e9f7) },
        bottomColor: { value: new THREE.Color(0x8fb6d6) },
      },
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vWorld = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 bottomColor;
        varying vec3 vWorld;
        void main() {
          float h = vWorld.y;
          vec3 color = h > 0.0
            ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.65))
            : mix(horizonColor, bottomColor, pow(clamp(-h, 0.0, 1.0), 0.7));
          gl_FragColor = vec4(color, 1.0);
        }
      `,
    })
    const sky = new THREE.Mesh(this.skyGeometry, this.skyMaterial)
    sky.scale.setScalar(1)
    sky.frustumCulled = false
    sky.renderOrder = -10
    this.sky = sky
    scene.add(sky)
    scene.background = new THREE.Color(0x9dc4e6)
    this.scene = scene

    const camera = new THREE.PerspectiveCamera(
      opts.settings.fov,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.06,
      (opts.settings.renderDistance + 2) * CHUNK_SIZE * 2,
    )
    camera.position.set(0, 40, 0)
    this.camera = camera

    // ---- lighting ---------------------------------------------------------
    const hemi = new THREE.HemisphereLight(0xdff1ff, 0x6b5a3e, 1.05)
    scene.add(hemi)
    this.hemiLight = hemi

    const sun = new THREE.DirectionalLight(0xfff3d6, 1.32)
    sun.position.set(38, 78, 22)
    sun.target.position.set(0, 0, 0)
    sun.castShadow = opts.settings.shadows
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 190
    const d = 44
    sun.shadow.camera.left = -d
    sun.shadow.camera.right = d
    sun.shadow.camera.top = d
    sun.shadow.camera.bottom = -d
    sun.shadow.bias = -0.0012
    sun.shadow.normalBias = 0.045
    scene.add(sun)
    scene.add(sun.target)
    this.sun = sun

    scene.add(this.chunkGroup)

    // ---- selection outline ------------------------------------------------
    const box = new THREE.BoxGeometry(1.004, 1.004, 1.004)
    const edges = new THREE.EdgesGeometry(box)
    const outlineMat = new THREE.LineBasicMaterial({ color: 0x0b0b0b, transparent: true, opacity: 0.62 })
    this.outline = new THREE.LineSegments(edges, outlineMat)
    this.outline.visible = false
    scene.add(this.outline)

    const highlightGeo = new THREE.BoxGeometry(1.02, 1.02, 1.02)
    this.breakHighlight = new THREE.Mesh(
      highlightGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false }),
    )
    this.breakHighlight.visible = false
    scene.add(this.breakHighlight)

    this.opaqueMaterial = materialFor(false)
    this.transparentMaterial = materialFor(true)

    // ---- player -----------------------------------------------------------
    const spawn = findSpawn(this.seed)
    this.body = createBody(spawn.x, spawn.y, spawn.z)
    this.yaw = Math.PI * 0.25
    this.pitch = -0.12
    camera.position.set(spawn.x, spawn.y + PLAYER_EYE, spawn.z)
    this.smoothEye.set(spawn.x, spawn.y + PLAYER_EYE, spawn.z)

    this.spawnWorkers()
    this.applySettings(opts.settings)
  }

  // ------------------------------------------------------------------ setup

  private spawnWorkers() {
    for (let i = 0; i < WORKER_COUNT; i++) {
      const worker = new Worker(new URL('./chunk.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.onWorkerMessage(event.data, i)
      worker.onerror = (event) => {
        console.error('[chunk worker]', event.message)
        // Never leave a request latched as "pending" - otherwise the chunk is
        // never retried and a hole stays in the world.
        this.workerBusy[i] = false
        this.pendingGenerates.clear()
        this.requestMap.clear()
      }
      this.workers.push(worker)
      this.workerBusy.push(false)
    }
  }

  applySettings(settings: Settings) {
    const previousDistance = this.settings.renderDistance
    this.settings = settings
    this.camera.fov = settings.fov
    this.camera.updateProjectionMatrix()

    const far = (settings.renderDistance + 2) * CHUNK_SIZE * 2
    this.camera.far = far
    this.camera.updateProjectionMatrix()

    this.fog.near = settings.renderDistance * CHUNK_SIZE * 0.42
    this.fog.far = settings.renderDistance * CHUNK_SIZE * 0.96
    this.scene.fog = settings.fog ? this.fog : null

    this.renderer.shadowMap.enabled = settings.shadows
    this.sun.castShadow = settings.shadows
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.isMesh && mesh.material) {
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        for (const material of materials) material.needsUpdate = true
      }
    })
    this.renderer.shadowMap.needsUpdate = settings.shadows
    sound.setEnabled(settings.sound)

    if (settings.renderDistance !== previousDistance) {
      // Drop chunks that fell outside the new radius immediately.
      this.pruneChunks(this.body.x, this.body.z, settings.renderDistance)
      this.lastCameraChunk = { cx: Number.NaN, cz: Number.NaN }
    }
    this.callbacks.onSettingsChange?.(settings)
  }

  private rebuildAll() {
    for (const record of this.chunks.values()) this.disposeRecord(record)
    this.chunks.clear()
    this.pendingRemesh.clear()
    this.pendingGenerates.clear()
    this.lastCameraChunk = { cx: Number.NaN, cz: Number.NaN }
    const spawn = findSpawn(this.seed)
    this.body = createBody(spawn.x, spawn.y, spawn.z)
    this.health = 20
    this.hunger = 20
  }

  /** Load a world diff coming from Supabase. */
  setModifiedBlocks(blocks: Record<string, number>) {
    this.modifiedBlocks = { ...blocks }
    this.rebuildEditIndex()
    this.rebuildAll()
  }

  getModifiedBlocks(): Record<string, number> {
    return this.modifiedBlocks
  }

  setPlayerTransform(position: { x: number; y: number; z: number; yaw?: number; pitch?: number }) {
    this.body.x = position.x
    this.body.y = position.y
    this.body.z = position.z
    this.body.vy = 0
    if (typeof position.yaw === 'number') this.yaw = position.yaw
    if (typeof position.pitch === 'number') this.pitch = position.pitch
    // A saved position may be inside terrain after an edit - push it out.
    depenetrate(this.getBlockWorldBound, this.body)
    this.smoothEye.set(this.body.x, this.body.y + PLAYER_EYE, this.body.z)
    this.lastCameraChunk = { cx: Number.NaN, cz: Number.NaN }
  }

  setHealthHunger(health: number, hunger: number) {
    this.health = Math.max(0, Math.min(20, health))
    this.hunger = Math.max(0, Math.min(20, hunger))
  }

  // ------------------------------------------------------------------ input

  /** Pointer lock lets the mouse rotate the camera like on PC Minecraft. */
  requestPointerLock() {
    const element = this.renderer.domElement
    if (document.pointerLockElement === element) return
    const result = element.requestPointerLock?.()
    if (result && typeof (result as Promise<void>).catch === 'function') {
      ;(result as Promise<void>).catch(() => undefined)
    }
  }

  isPointerLocked() {
    return document.pointerLockElement === this.renderer.domElement
  }

  setMoveInput(patch: Partial<InputState>) {
    this.input = { ...this.input, ...patch }
  }

  /** Rotate the camera by a raw pixel delta (mouse or touch). */
  lookDelta(dx: number, dy: number) {
    const sensitivity = 0.0026 * this.settings.sensitivity
    this.yaw -= dx * sensitivity
    this.pitch -= dy * sensitivity
    const limit = Math.PI / 2 - 0.02
    this.pitch = Math.max(-limit, Math.min(limit, this.pitch))
  }

  queuePlace() {
    this.input.placeQueued = true
  }

  setFlyMode(enabled: boolean) {
    this.flyMode = enabled
    if (enabled) this.body.vy = 0
  }

  isFlying() {
    return this.flyMode
  }

  getHotbarAndSelection(): { hotbar: Block[]; selectedIndex: number } {
    return { hotbar: this.hotbar, selectedIndex: this.selectedIndex }
  }

  // ------------------------------------------------------------------ world

  private key(cx: number, cz: number) {
    return chunkKey(cx, cz)
  }

  private getBlockWorld(wx: number, wy: number, wz: number): number {
    if (wy < 0) return Block.Bedrock
    if (wy >= WORLD_HEIGHT) return Block.Air
    const cx = Math.floor(wx / CHUNK_SIZE)
    const cz = Math.floor(wz / CHUNK_SIZE)
    const record = this.chunks.get(this.key(cx, cz))
    if (!record || !record.ready) {
      // Outside loaded area: treat as solid below sea level so the player never
      // falls through unloaded terrain while chunks stream in.
      return wy < SEA_LEVEL - 6 ? Block.Stone : Block.Air
    }
    return record.data[((wx - cx * CHUNK_SIZE) << 4) * WORLD_HEIGHT + (wz - cz * CHUNK_SIZE) * WORLD_HEIGHT + wy]
  }

  private getBlockWorldBound = (wx: number, wy: number, wz: number) => this.getBlockWorld(wx, wy, wz)

  /** Player edits of the 3x3 chunk neighbourhood (used by generate/remesh). */
  private edgesFor(cx: number, cz: number): [number, number, number, number][] {
    const result: [number, number, number, number][] = []
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = this.editsByChunk.get(this.key(cx + dx, cz + dz))
        if (bucket) result.push(...bucket)
      }
    }
    return result
  }

  private indexEdit(wx: number, wy: number, wz: number, block: number) {
    const key = this.key(Math.floor(wx / CHUNK_SIZE), Math.floor(wz / CHUNK_SIZE))
    let bucket = this.editsByChunk.get(key)
    if (!bucket) {
      bucket = []
      this.editsByChunk.set(key, bucket)
    }
    for (const entry of bucket) {
      if (entry[0] === wx && entry[1] === wy && entry[2] === wz) {
        entry[3] = block
        return
      }
    }
    bucket.push([wx, wy, wz, block])
  }

  private rebuildEditIndex() {
    this.editsByChunk.clear()
    for (const key of Object.keys(this.modifiedBlocks)) {
      const parts = key.split(',')
      const x = Number(parts[0])
      const y = Number(parts[1])
      const z = Number(parts[2])
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
      this.indexEdit(x, y, z, this.modifiedBlocks[key])
    }
  }

  private requestChunk(cx: number, cz: number) {
    const key = this.key(cx, cz)
    if (this.pendingGenerates.has(key)) return
    this.pendingGenerates.add(key)
    const workerIndex = this.workerRoundRobin % WORKER_COUNT
    this.workerRoundRobin++
    // Pick the least busy worker first.
    let chosen = workerIndex
    for (let i = 0; i < WORKER_COUNT; i++) {
      const idx = (workerIndex + i) % WORKER_COUNT
      if (!this.workerBusy[idx]) {
        chosen = idx
        break
      }
    }
    const id = ++this.requestIds
    this.workerBusy[chosen] = true
    this.requestMap.set(id, { cx, cz, kind: 'generate' })
    this.workers[chosen].postMessage({
      type: 'generate',
      id,
      seed: this.seed,
      cx,
      cz,
      edits: this.edgesFor(cx, cz),
    })
  }

  private requestRemesh(cx: number, cz: number) {
    const record = this.chunks.get(this.key(cx, cz))
    if (!record || !record.ready) return
    const id = ++this.requestIds
    this.requestMap.set(id, { cx, cz, kind: 'remesh' })
    let chosen = this.workerRoundRobin % WORKER_COUNT
    this.workerRoundRobin++
    for (let i = 0; i < WORKER_COUNT; i++) {
      const idx = (chosen + i) % WORKER_COUNT
      if (!this.workerBusy[idx]) {
        chosen = idx
        break
      }
    }
    this.workerBusy[chosen] = true
    const dataCopy = record.data.slice()
    this.workers[chosen].postMessage({
      type: 'remesh',
      id,
      seed: this.seed,
      cx,
      cz,
      data: dataCopy.buffer,
      neighborEdits: this.edgesFor(cx, cz),
    })
  }

  private onWorkerMessage(msg: WorkerResponse, workerIndex: number) {
    this.workerBusy[workerIndex] = false
    this.pendingGenerates.delete(this.key(msg.cx, msg.cz))
    this.pendingRemeshInFlight.delete(this.key(msg.cx, msg.cz))
    const meta = this.requestMap.get(msg.id)
    this.requestMap.delete(msg.id)
    if (!meta) return
    const key = this.key(msg.cx, msg.cz)

    // The player may have walked away while the chunk was generating.
    const playerCx = Math.floor(this.body.x / CHUNK_SIZE)
    const playerCz = Math.floor(this.body.z / CHUNK_SIZE)
    if (Math.hypot(msg.cx - playerCx, msg.cz - playerCz) > this.settings.renderDistance + 2) return

    if (meta.kind === 'remesh') {
      // The chunk may have been unloaded while the remesh was in flight; in that
      // case the result is stale and must be dropped (a ghost record here would
      // stop the chunk from ever being regenerated).
      const existing = this.chunks.get(key)
      if (existing && existing.ready) {
        existing.meshStamp = msg.id
        this.applyMesh(existing, msg)
      }
      return
    }

    const record = this.chunks.get(key) ?? {
      cx: msg.cx,
      cz: msg.cz,
      data: new Uint8Array(0),
      dataStamp: -1,
      meshStamp: -1,
      opaque: null,
      transparent: null,
      ready: false,
    }

    record.data = new Uint8Array(msg.data)
    record.dataStamp = msg.id
    record.meshStamp = msg.id
    record.ready = true
    this.chunks.set(key, record)
    this.applyMesh(record, msg)
  }

  private applyMesh(record: ChunkRecord, msg: WorkerResponse) {
    const opaqueBuffers: MeshBuffers = {
      positions: new Float32Array(msg.opaque.positions),
      normals: new Float32Array(msg.opaque.normals),
      uvs: new Float32Array(msg.opaque.uvs),
      colors: new Float32Array(msg.opaque.colors),
      indices: new Uint32Array(msg.opaque.indices),
    }
    const transparentBuffers: MeshBuffers = {
      positions: new Float32Array(msg.transparent.positions),
      normals: new Float32Array(msg.transparent.normals),
      uvs: new Float32Array(msg.transparent.uvs),
      colors: new Float32Array(msg.transparent.colors),
      indices: new Uint32Array(msg.transparent.indices),
    }
    this.replaceMesh(record, 'opaque', opaqueBuffers, this.opaqueMaterial)
    this.replaceMesh(record, 'transparent', transparentBuffers, this.transparentMaterial)
  }

  private replaceMesh(
    record: ChunkRecord,
    kind: 'opaque' | 'transparent',
    buffers: MeshBuffers,
    material: THREE.Material,
  ) {
    const old = kind === 'opaque' ? record.opaque : record.transparent
    if (old) {
      this.chunkGroup.remove(old)
      old.geometry.dispose()
      record[kind] = null
    }
    if (buffers.indices.length === 0) return
    const geometry = geometryFromBuffers(buffers)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(record.cx * CHUNK_SIZE, 0, record.cz * CHUNK_SIZE)
    mesh.frustumCulled = true
    mesh.receiveShadow = true
    mesh.castShadow = kind === 'opaque'
    mesh.renderOrder = kind === 'transparent' ? 2 : 0
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    this.chunkGroup.add(mesh)
    record[kind] = mesh
  }

  private disposeRecord(record: ChunkRecord) {
    for (const mesh of [record.opaque, record.transparent]) {
      if (!mesh) continue
      this.chunkGroup.remove(mesh)
      mesh.geometry.dispose()
    }
    record.opaque = null
    record.transparent = null
    record.ready = false
  }

  /** Load chunks inside the render distance, unload the rest. */
  private updateChunkStreaming() {
    const cx = Math.floor(this.body.x / CHUNK_SIZE)
    const cz = Math.floor(this.body.z / CHUNK_SIZE)
    // Retry anything that is inside the radius but not loaded yet (a request may
    // have been dropped when all workers were busy).
    if (this.pendingGenerates.size < WORKER_COUNT * 2) {
      for (let dz = -this.settings.renderDistance; dz <= this.settings.renderDistance; dz++) {
        for (let dx = -this.settings.renderDistance; dx <= this.settings.renderDistance; dx++) {
          if (Math.hypot(dx, dz) > this.settings.renderDistance + 0.5) continue
          const key = this.key(cx + dx, cz + dz)
          if (!this.chunks.has(key) && !this.pendingGenerates.has(key)) {
            this.requestChunk(cx + dx, cz + dz)
          }
        }
      }
    }
    if (cx === this.lastCameraChunk.cx && cz === this.lastCameraChunk.cz) return
    this.lastCameraChunk = { cx, cz }

    const radius = this.settings.renderDistance
    const wanted: { cx: number; cz: number; dist: number }[] = []
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const dist = Math.hypot(dx, dz)
        if (dist > radius + 0.5) continue
        wanted.push({ cx: cx + dx, cz: cz + dz, dist })
      }
    }
    wanted.sort((a, b) => a.dist - b.dist)

    for (const item of wanted) {
      const key = this.key(item.cx, item.cz)
      if (!this.chunks.has(key) && !this.pendingGenerates.has(key)) this.requestChunk(item.cx, item.cz)
    }
    this.pruneChunks(this.body.x, this.body.z, radius)
  }

  private pruneChunks(px: number, pz: number, radius: number) {
    const ccx = Math.floor(px / CHUNK_SIZE)
    const ccz = Math.floor(pz / CHUNK_SIZE)
    const removable: string[] = []
    for (const [key, record] of this.chunks) {
      const dist = Math.hypot(record.cx - ccx, record.cz - ccz)
      if (dist > radius + 1.5) removable.push(key)
    }
    for (const key of removable) {
      const record = this.chunks.get(key)
      if (!record) continue
      this.disposeRecord(record)
      this.chunks.delete(key)
      this.pendingGenerates.delete(key)
      this.pendingRemesh.delete(key)
      this.pendingRemeshInFlight.delete(key)
    }
  }

  // ------------------------------------------------------------- interaction

  /** Recompute voxel edits that need remeshing around the changed block. */
  private markChunkDirty(wx: number, _wy: number, wz: number) {
    const cx = Math.floor(wx / CHUNK_SIZE)
    const cz = Math.floor(wz / CHUNK_SIZE)
    const localX = mod(wx, CHUNK_SIZE)
    const localZ = mod(wz, CHUNK_SIZE)
    const borderX = localX === 0 || localX === CHUNK_SIZE - 1
    const borderZ = localZ === 0 || localZ === CHUNK_SIZE - 1

    const set = new Set<string>([this.key(cx, cz)])
    if (borderX) set.add(this.key(cx + (localX === 0 ? -1 : 1), cz))
    if (borderZ) set.add(this.key(cx, cz + (localZ === 0 ? -1 : 1)))
    if (borderX && borderZ) {
      set.add(this.key(cx + (localX === 0 ? -1 : 1), cz + (localZ === 0 ? -1 : 1)))
    }
    for (const key of set) {
      const record = this.chunks.get(key)
      if (!record || !record.ready) continue
      this.pendingRemesh.add(key)
    }
  }

  /**
   * Send queued chunks to the workers. Remeshes that are still in flight are
   * kept queued and retried on a later frame instead of being dropped.
   */
  private flushRemeshQueue() {
    if (this.pendingRemesh.size === 0) return
    let count = 0
    for (const key of Array.from(this.pendingRemesh)) {
      const record = this.chunks.get(key)
      if (!record) {
        this.pendingRemesh.delete(key)
        continue
      }
      if (this.pendingRemeshInFlight.has(key)) continue
      if (this.pendingGenerates.size >= WORKER_COUNT) break
      this.pendingRemesh.delete(key)
      this.pendingRemeshInFlight.add(key)
      this.requestRemesh(record.cx, record.cz)
      count++
      if (count >= 4) break
    }
  }

  /** Replace a block in the local chunk data + record it in the persistence diff. */
  private setBlock(wx: number, wy: number, wz: number, block: Block, fromServer = false) {
    if (wy < 1 || wy >= WORLD_HEIGHT) return
    const cx = Math.floor(wx / CHUNK_SIZE)
    const cz = Math.floor(wz / CHUNK_SIZE)
    const record = this.chunks.get(this.key(cx, cz))
    if (record && record.ready) {
      const lx = wx - cx * CHUNK_SIZE
      const lz = wz - cz * CHUNK_SIZE
      record.data[(lx << 4) * WORLD_HEIGHT + lz * WORLD_HEIGHT + wy] = block
    }
    if (!fromServer) {
      // Removals are stored as Air (0) so they survive a chunk regeneration.
      this.modifiedBlocks[wx + ',' + wy + ',' + wz] = block
      this.indexEdit(wx, wy, wz, block)
    }
    this.markChunkDirty(wx, wy, wz)
  }

  private breakBlockAt(hit: NonNullable<ReturnType<typeof raycastVoxel>>) {
    const def = blockDef(hit.block)
    if (def.unbreakable) return
    this.setBlock(hit.x, hit.y, hit.z, Block.Air)
    sound.blockBreak(def.material)

    // Loose sediment collapses straight down, one block at a time.
    if (hit.block === Block.Sand || hit.block === Block.Gravel) {
      let above = hit.y + 1
      let floor = hit.y
      while (above < WORLD_HEIGHT) {
        const b = this.getBlockWorld(hit.x, above, hit.z)
        if (b !== Block.Sand && b !== Block.Gravel) break
        this.setBlock(hit.x, above, hit.z, Block.Air)
        this.setBlock(hit.x, floor, hit.z, b === Block.Sand ? Block.Sand : Block.Gravel)
        floor++
        above++
      }
    }
    this.flushRemeshQueue()
  }

  private placeBlock(hit: NonNullable<ReturnType<typeof raycastVoxel>>) {
    const nx = hit.x + hit.nx
    const ny = hit.y + hit.ny
    const nz = hit.z + hit.nz
    if (ny < 1 || ny >= WORLD_HEIGHT) return
    const existing = this.getBlockWorld(nx, ny, nz)
    if (existing !== Block.Air && !isLiquidBlock(existing)) return
    // Never place a block inside the player.
    const px = this.body.x
    const py = this.body.y
    const pz = this.body.z
    const blocksPlayer =
      nx + 1 > px - 0.3 && nx < px + 0.3 && ny + 1 > py && ny < py + 1.8 && nz + 1 > pz - 0.3 && nz < pz + 0.3
    if (blocksPlayer) return
    this.setBlock(nx, ny, nz, this.hotbar[this.selectedIndex])
    sound.blockPlace(blockDef(this.hotbar[this.selectedIndex]).material)
    this.flushRemeshQueue()
  }

  private updateInteraction(dt: number) {
    // Any edit made in the previous frame can now be meshed.
    this.flushRemeshQueue()
    const eyeY = this.body.y + PLAYER_EYE
    const dir = new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    )
    const hit = raycastVoxel(
      this.getBlockWorldBound,
      [this.body.x, eyeY, this.body.z],
      [dir.x, dir.y, dir.z],
      REACH_DISTANCE,
    )

    if (hit && hit.block !== Block.Air) {
      this.outline.visible = true
      this.outline.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5)
      this.targetName = blockDef(hit.block).name
    } else {
      this.outline.visible = false
      this.targetName = null
    }

    // placement is edge triggered
    if (this.input.placeQueued) {
      this.input.placeQueued = false
      if (hit) this.placeBlock(hit)
    }

    // mining with progress
    if (this.input.mine && hit) {
      const def = blockDef(hit.block)
      const key = hit.x + ',' + hit.y + ',' + hit.z
      if (def.unbreakable) {
        this.mining = null
        this.lastMineProgressValue = 0
        this.breakHighlight.visible = false
        this.flushRemeshQueue()
        return
      }
      if (!this.mining || this.mining.key !== key) {
        this.mining = { key, progress: 0, duration: Math.max(0.12, def.hardness * 0.55) }
      }
      this.mining.progress += dt
      this.lastMineProgressValue = Math.min(1, this.mining.progress / this.mining.duration)
      if (Math.random() < dt * 7) sound.blockHit(def.material)
      this.breakHighlight.visible = true
      this.breakHighlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5)
      const scale = 1 + this.lastMineProgressValue * 0.06
      this.breakHighlight.scale.setScalar(scale)
      ;(this.breakHighlight.material as THREE.MeshBasicMaterial).opacity = 0.08 + this.lastMineProgressValue * 0.2

      if (this.mining.progress >= this.mining.duration) {
        this.breakBlockAt(hit)
        this.mining = null
        this.lastMineProgressValue = 0
        this.breakHighlight.visible = false
      }
    } else {
      this.mining = null
      this.lastMineProgressValue = 0
      this.breakHighlight.visible = false
    }
  }

  // --------------------------------------------------------------- hotbar

  selectHotbar(index: number) {
    this.selectedIndex = mod(index, this.hotbar.length)
  }

  setHotbar(hotbar: number[], selected: number) {
    const ids = hotbar.filter((id) => Number.isFinite(id) && id >= 0 && id < 64) as Block[]
    if (ids.length > 0) this.hotbar = ids
    this.selectedIndex = mod(selected, this.hotbar.length)
  }

  getSelectedBlock(): Block {
    return this.hotbar[this.selectedIndex]
  }

  // ------------------------------------------------------------------- loop

  start() {
    if (this.running) return
    this.running = true
    this.lastTime = performance.now()
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(this.container)
    window.addEventListener('resize', this.resize)
    this.loop()
  }

  stop() {
    this.running = false
    cancelAnimationFrame(this.rafId)
    window.removeEventListener('resize', this.resize)
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
  }

  private resize = () => {
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    if (width === 0 || height === 0) return
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private loop = () => {
    if (!this.running) return
    this.rafId = requestAnimationFrame(this.loop)
    const now = performance.now()
    let dt = (now - this.lastTime) / 1000
    this.lastTime = now
    if (dt > 0.12) dt = 0.12 // clamp after tab switches
    if (dt <= 0) return

    this.frames++
    this.fpsTimer += dt
    if (this.fpsTimer >= 0.5) {
      this.fps = Math.round(this.frames / this.fpsTimer)
      this.frames = 0
      this.fpsTimer = 0
    }

    this.updateChunkStreaming()
    this.flushRemeshQueue()

    // Fixed-ish timestep physics for stable collisions on any frame rate.
    this.accumulator += dt
    const fixedStep = 1 / 120
    let steps = 0
    while (this.accumulator >= fixedStep && steps < 8) {
      this.physicsStep(fixedStep)
      this.accumulator -= fixedStep
      steps++
    }
    if (steps === 8) this.accumulator = 0

    this.updateInteraction(dt)
    this.updateCamera(dt)

    // Sun follows the player so shadow map budget stays tiny.
    this.sun.position.set(this.body.x + 42, this.body.y + 86, this.body.z + 26)
    this.sun.target.position.set(this.body.x, this.body.y, this.body.z)
    this.sun.target.updateMatrixWorld()

    this.sky.position.copy(this.camera.position)
    this.sky.scale.setScalar(this.camera.far * 0.85)

    this.renderer.render(this.scene, this.camera)

    this.hudTimer += dt
    if (this.hudTimer >= 0.2) {
      this.hudTimer = 0
      this.emitHud()
    }
  }

  /** True once the chunk under the player's feet is loaded. */
  private playerChunkReady(): boolean {
    const cx = Math.floor(this.body.x / CHUNK_SIZE)
    const cz = Math.floor(this.body.z / CHUNK_SIZE)
    const record = this.chunks.get(this.key(cx, cz))
    return Boolean(record && record.ready)
  }

  private physicsStep(dt: number) {
    // Never let gravity act while the ground has not streamed in yet.
    if (!this.playerChunkReady()) {
      this.body.vy = 0
      return
    }
    const wasInWater = this.body.inWater
    const result = stepPlayer(
      this.getBlockWorldBound,
      this.body,
      {
        forward: this.input.forward,
        strafe: this.input.strafe,
        jump: this.input.jump,
        sneak: this.input.sneak,
        sprint: this.input.sprint,
        yaw: this.yaw,
      },
      dt,
      this.flyMode,
    )

    if (!wasInWater && this.body.inWater) sound.splash()

    // Footsteps
    if (this.body.onGround && this.body.stepDistance > 1.9) {
      this.body.stepDistance = 0
      const under = this.getBlockWorld(this.body.x, Math.floor(this.body.y - 0.2), this.body.z)
      sound.footstep(blockDef(under).material)
    }
    if (this.body.inWater && this.body.stepDistance > 2.6) {
      this.body.stepDistance = 0
      sound.footstep('water')
    }

    if (result.landed && result.fellDistance > 3.2) {
      const damage = Math.min(10, Math.floor(result.fellDistance - 3))
      if (damage > 0) this.damage(damage)
    }

    // Drowning
    this.drownTimer = this.body.headInWater ? this.drownTimer + dt : 0
    if (this.drownTimer > 1.6) {
      this.drownTimer = 0
      this.damage(1)
    }
    if (this.body.inWater) this.hunger = Math.max(0, this.hunger - dt * 0.35)

    // Passive regeneration when well fed.
    this.regenTimer += dt
    if (this.regenTimer > 7) {
      this.regenTimer = 0
      if (this.hunger > 6 && this.health < 20) {
        this.health = Math.min(20, this.health + 1)
        sound.heal()
      } else if (this.hunger > 0) {
        this.hunger = Math.max(0, this.hunger - 0.5)
      }
    }
  }

  damage(amount: number) {
    if (amount <= 0) return
    this.health = Math.max(0, this.health - amount)
    sound.damage()
    if (this.health <= 0) this.respawn()
  }

  respawn() {
    const spawn = findSpawn(this.seed)
    this.body = createBody(spawn.x, spawn.y, spawn.z)
    this.smoothEye.set(spawn.x, spawn.y + PLAYER_EYE, spawn.z)
    this.health = 20
    this.hunger = 20
    this.lastCameraChunk = { cx: Number.NaN, cz: Number.NaN }
  }

  private updateCamera(dt: number) {
    // Smooth follow hides the fixed-step staircase of the physics solver.
    const targetY = this.body.y + PLAYER_EYE
    const lerp = Math.min(1, dt * 22)
    this.smoothEye.x += (this.body.x - this.smoothEye.x) * lerp
    this.smoothEye.y += (targetY - this.smoothEye.y) * Math.min(1, dt * 16)
    this.smoothEye.z += (this.body.z - this.smoothEye.z) * lerp

    // Head bob is applied on top of the smoothed position, never accumulated.
    let bob = 0
    if (this.body.onGround && !this.body.inWater) {
      const speed = Math.hypot(this.body.vx, this.body.vz)
      if (speed > 0.5) bob = Math.sin(this.bobPhase) * 0.03
      this.bobPhase += dt * (6 + speed * 1.4)
    }
    this.camera.position.set(this.smoothEye.x, this.smoothEye.y + bob, this.smoothEye.z)
    this.camera.quaternion.setFromEuler(this.cameraEuler.set(this.pitch, this.yaw, 0, 'YXZ'))
  }

  private emitHud() {
    const sample = this.getBiomeName()
    this.callbacks.onHud({
      health: Math.round(this.health),
      hunger: Math.round(this.hunger),
      inWater: this.body.inWater,
      miningProgress: this.lastMineProgressValue,
      targetName: this.targetName,
      selected: this.hotbar[this.selectedIndex],
      hotbar: this.hotbar,
      fps: this.fps,
      chunksLoaded: this.chunks.size,
      position: { x: Math.round(this.body.x), y: Math.round(this.body.y), z: Math.round(this.body.z) },
      biome: sample,
    })
  }

  private getBiomeName(): string {
    // Lightweight mapping based on the surface block under the player.
    const bx = Math.floor(this.body.x)
    const bz = Math.floor(this.body.z)
    for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
      const block = this.getBlockWorld(bx, y, bz)
      if (block === Block.Air || isLiquidBlock(block)) continue
      if (block === Block.Sand) return 'Пустыня'
      if (block === Block.Snow || block === Block.SnowStone) return 'Горы'
      if (block === Block.Grass && this.body.y < SEA_LEVEL + 2) return 'Лес'
      if (block === Block.Grass) return 'Луга'
      if (block === Block.Gravel) return 'Океан'
      return 'Каменистая местность'
    }
    return 'Неизвестно'
  }

  getSnapshot() {
    return {
      position: { x: this.body.x, y: this.body.y, z: this.body.z, yaw: this.yaw, pitch: this.pitch },
      health: Math.round(this.health),
      hunger: Math.round(this.hunger),
      hotbar: this.hotbar.map((b) => b as number),
      selected: this.selectedIndex,
    }
  }

  dispose() {
    this.stop()
    for (const worker of this.workers) worker.terminate()
    this.workers = []
    for (const record of this.chunks.values()) this.disposeRecord(record)
    this.chunks.clear()
    this.opaqueMaterial.dispose()
    this.transparentMaterial.dispose()
    this.outline.geometry.dispose()
    ;(this.outline.material as THREE.Material).dispose()
    this.breakHighlight.geometry.dispose()
    ;(this.breakHighlight.material as THREE.Material).dispose()
    this.skyGeometry.dispose()
    this.skyMaterial.dispose()
    this.renderer.dispose()
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement)
    }
  }

  /** Exposed for debugging / dev overlay. */
  get stats() {
    let triangles = 0
    this.chunkGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.isMesh && mesh.geometry.index) triangles += mesh.geometry.index.count / 3
    })
    return { chunks: this.chunks.size, triangles, fps: this.fps, modified: Object.keys(this.modifiedBlocks).length }
  }
}
