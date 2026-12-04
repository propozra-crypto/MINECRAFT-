import * as THREE from 'three';

/** Full day length in seconds. */
export const DAY_LENGTH = 600;

const DAY_SKY = new THREE.Color(0x8fc5ff);
const SUNSET_SKY = new THREE.Color(0xf5a35a);
const NIGHT_SKY = new THREE.Color(0x070b1c);
const DAY_FOG = new THREE.Color(0xa8d4ff);
const NIGHT_FOG = new THREE.Color(0x0b1026);

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface SkyState {
  /** 0..1 fraction of the day. 0 = sunrise, 0.25 = noon, 0.5 = sunset, 0.75 = midnight. */
  time: number;
  /** Sun elevation, -1..1 (sin of the sun angle). */
  sunElevation: number;
  /** 0 at night, 1 in full daylight. */
  daylight: number;
  isNight: boolean;
  sky: THREE.Color;
  fog: THREE.Color;
}

/**
 * Day/night cycle: moves sun & moon sprites, animates light colours/intensities,
 * sky & fog colours and a star field. All cheap – a handful of uniform updates per frame.
 */
export class Sky {
  time: number;
  private readonly sun: THREE.Mesh;
  private readonly moon: THREE.Mesh;
  private readonly stars: THREE.Points;
  private readonly starsMaterial: THREE.PointsMaterial;
  private readonly group = new THREE.Group();
  readonly state: SkyState;

  constructor(scene: THREE.Scene, initialTime: number) {
    this.time = ((initialTime % 1) + 1) % 1;

    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff1a8, fog: false });
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), sunMat);
    const moonMat = new THREE.MeshBasicMaterial({ color: 0xdfe6f5, fog: false });
    this.moon = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), moonMat);
    this.group.add(this.sun, this.moon);

    // Star field on a sphere shell
    const count = 400;
    const pos = new Float32Array(count * 3);
    let seed = 1337;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < count; i++) {
      const u = rnd() * 2 - 1;
      const phi = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      pos[i * 3] = r * Math.cos(phi) * 300;
      pos[i * 3 + 1] = Math.abs(u) * 300 + 10;
      pos[i * 3 + 2] = r * Math.sin(phi) * 300;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.starsMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 2.2,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.stars = new THREE.Points(starGeo, this.starsMaterial);
    this.stars.frustumCulled = false;
    this.group.add(this.stars);
    scene.add(this.group);

    this.state = {
      time: this.time,
      sunElevation: 0,
      daylight: 1,
      isNight: false,
      sky: DAY_SKY.clone(),
      fog: DAY_FOG.clone(),
    };
  }

  /**
   * Advance the cycle and update lights. `camera` position is used to keep the celestial
   * bodies at a constant distance so they never intersect terrain.
   */
  update(
    dt: number,
    cameraPos: THREE.Vector3,
    sun: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight,
    scene: THREE.Scene,
    fog: THREE.Fog,
    underwater: boolean,
  ): SkyState {
    this.time = (this.time + dt / DAY_LENGTH) % 1;
    const angle = this.time * Math.PI * 2; // 0 = sunrise on the +X horizon
    const sunDir = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0.25).normalize();
    const elevation = sunDir.y;

    // Daylight ramps around the horizon
    const daylight = smoothstep(-0.12, 0.18, elevation);
    const sunsetAmount = (1 - smoothstep(0.0, 0.3, Math.abs(elevation))) * smoothstep(-0.3, -0.05, elevation);

    // Sky / fog colours
    const sky = this.state.sky;
    sky.copy(NIGHT_SKY).lerp(DAY_SKY, daylight);
    sky.lerp(SUNSET_SKY, sunsetAmount * 0.65);
    const fogColor = this.state.fog;
    fogColor.copy(NIGHT_FOG).lerp(DAY_FOG, daylight);
    fogColor.lerp(SUNSET_SKY, sunsetAmount * 0.5);
    if (!underwater) {
      (scene.background as THREE.Color).copy(sky);
      fog.color.copy(fogColor);
    }

    // Lights: sun during the day, dim bluish moon at night
    const moonDir = sunDir.clone().negate();
    const useSun = elevation > -0.05;
    const lightDir = useSun ? sunDir : moonDir;
    sun.position.set(cameraPos.x + lightDir.x * 120, cameraPos.y + Math.max(lightDir.y, 0.15) * 120, cameraPos.z + lightDir.z * 120);
    sun.intensity = useSun ? 0.25 + 1.15 * daylight : 0.22;
    sun.color.setHex(useSun ? 0xfff4e0 : 0x8da2ff);
    if (useSun && sunsetAmount > 0) sun.color.lerp(new THREE.Color(0xffa060), sunsetAmount * 0.7);
    hemi.intensity = 0.14 + 0.8 * daylight;
    hemi.color.setHex(0xdfefff).lerp(new THREE.Color(0x3a4a8a), 1 - daylight);

    // Sun / moon sprites follow the camera; always face it
    const dist = 260;
    this.sun.position.set(cameraPos.x + sunDir.x * dist, cameraPos.y + sunDir.y * dist, cameraPos.z + sunDir.z * dist);
    this.sun.lookAt(cameraPos);
    this.moon.position.set(cameraPos.x + moonDir.x * dist, cameraPos.y + moonDir.y * dist, cameraPos.z + moonDir.z * dist);
    this.moon.lookAt(cameraPos);
    this.sun.visible = elevation > -0.15;
    this.moon.visible = elevation < 0.15;
    this.stars.position.copy(cameraPos);
    this.starsMaterial.opacity = (1 - daylight) * 0.9;
    this.stars.visible = this.starsMaterial.opacity > 0.02;

    this.state.time = this.time;
    this.state.sunElevation = elevation;
    this.state.daylight = daylight;
    this.state.isNight = elevation < 0;
    return this.state;
  }

  /** Human-readable clock, 24h, with sunrise at 06:00. */
  clock(): string {
    const hours = (this.time * 24 + 6) % 24;
    const h = Math.floor(hours);
    const m = Math.floor((hours - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  dispose(): void {
    this.sun.geometry.dispose();
    (this.sun.material as THREE.Material).dispose();
    this.moon.geometry.dispose();
    (this.moon.material as THREE.Material).dispose();
    this.stars.geometry.dispose();
    this.starsMaterial.dispose();
    this.group.removeFromParent();
  }
}
