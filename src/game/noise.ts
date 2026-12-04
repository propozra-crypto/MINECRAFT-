/**
 * Deterministic, dependency-free noise utilities.
 * Everything is hash based, so a (seed, coordinate) pair always yields the same
 * value across the main thread and the generation workers.
 */

/** Integer hash -> [0, 1). Stateless and fast (imul based). */
export function hash2i(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967296
}

/** Integer hash of three coordinates -> [0, 1). */
export function hash3i(x: number, y: number, z: number, seed: number): number {
  let h =
    Math.imul(x | 0, 374761393) ^
    Math.imul(y | 0, 2147483647) ^
    Math.imul(z | 0, 668265263) ^
    Math.imul(seed | 0, 1442695041)
  h = Math.imul(h ^ (h >>> 15), 2246822519)
  h = Math.imul(h ^ (h >>> 13), 3266489917)
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967296
}

/** Small seeded PRNG (mulberry32) for one-off procedural decisions. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function fade(t: number): number {
  // quintic smoothstep
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/** 2D value noise in [0, 1]. */
export function noise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = fade(xf)
  const v = fade(yf)
  const a = hash2i(xi, yi, seed)
  const b = hash2i(xi + 1, yi, seed)
  const c = hash2i(xi, yi + 1, seed)
  const d = hash2i(xi + 1, yi + 1, seed)
  const ab = a + (b - a) * u
  const cd = c + (d - c) * u
  return ab + (cd - ab) * v
}

/** 3D value noise in [0, 1]. */
export function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const u = fade(x - xi)
  const v = fade(y - yi)
  const w = fade(z - zi)

  const c000 = hash3i(xi, yi, zi, seed)
  const c100 = hash3i(xi + 1, yi, zi, seed)
  const c010 = hash3i(xi, yi + 1, zi, seed)
  const c110 = hash3i(xi + 1, yi + 1, zi, seed)
  const c001 = hash3i(xi, yi, zi + 1, seed)
  const c101 = hash3i(xi + 1, yi, zi + 1, seed)
  const c011 = hash3i(xi, yi + 1, zi + 1, seed)
  const c111 = hash3i(xi + 1, yi + 1, zi + 1, seed)

  const x00 = c000 + (c100 - c000) * u
  const x10 = c010 + (c110 - c010) * u
  const x01 = c001 + (c101 - c001) * u
  const x11 = c011 + (c111 - c011) * u

  const y0 = x00 + (x10 - x00) * v
  const y1 = x01 + (x11 - x01) * v

  return y0 + (y1 - y0) * w
}

/** Fractal brownian motion on top of 2D value noise, normalised to [0, 1]. */
export function fbm2(x: number, y: number, octaves: number, seed: number, gain = 0.5, lacunarity = 2): number {
  let amp = 1
  let freq = 1
  let sum = 0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * freq, y * freq, seed + i * 1013)
    norm += amp
    amp *= gain
    freq *= lacunarity
  }
  return sum / norm
}

/** Fractal brownian motion on top of 3D value noise, normalised to [0, 1]. */
export function fbm3(
  x: number,
  y: number,
  z: number,
  octaves: number,
  seed: number,
  gain = 0.5,
  lacunarity = 2,
): number {
  let amp = 1
  let freq = 1
  let sum = 0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 7919)
    norm += amp
    amp *= gain
    freq *= lacunarity
  }
  return sum / norm
}

/** Ridged multifractal used for mountain silhouettes. */
export function ridged2(x: number, y: number, octaves: number, seed: number): number {
  let amp = 1
  let freq = 1
  let sum = 0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    const n = noise2(x * freq, y * freq, seed + i * 4099)
    const r = 1 - Math.abs(n * 2 - 1)
    sum += amp * r * r
    norm += amp
    amp *= 0.5
    freq *= 2.07
  }
  return sum / norm
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
