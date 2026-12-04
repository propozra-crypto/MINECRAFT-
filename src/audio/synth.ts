import type { SoundSurface } from '../engine/blocks';

/**
 * Procedural sound synthesizer built purely on the Web Audio API.
 * All sounds are generated from noise buffers and oscillators – no external files.
 */
export class SoundSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;
  private lastStep = 0;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? 0.6 : 0;
  }

  /** Must be called from a user gesture to unlock audio on mobile. */
  unlock(): void {
    this.ensure();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? 0.6 : 0;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 1; // 1 second of white noise
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return this.ctx;
  }

  private noise(
    duration: number,
    gain: number,
    filterType: BiquadFilterType,
    freq: number,
    q = 1,
    attack = 0.002,
    pitchDrop?: number,
  ): void {
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.noiseBuffer || !this.enabled) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t);
    if (pitchDrop) filter.frequency.exponentialRampToValueAtTime(Math.max(40, freq * pitchDrop), t + duration);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + duration + 0.05);
  }

  private tone(
    type: OscillatorType,
    freq: number,
    endFreq: number,
    duration: number,
    gain: number,
    delay = 0,
  ): void {
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.enabled) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }

  /** Footstep; throttled by interval so it can be called every frame while walking. */
  footstep(surface: SoundSurface, interval: number): void {
    const now = performance.now();
    if (now - this.lastStep < interval * 1000) return;
    this.lastStep = now;
    switch (surface) {
      case 'grass':
        // Soft rustle: low-passed noise with a gentle attack
        this.noise(0.14, 0.35, 'lowpass', 900, 0.7, 0.015, 0.4);
        this.noise(0.08, 0.15, 'bandpass', 2400, 1.2, 0.01);
        break;
      case 'stone':
        // Hard click: short band-passed burst with quick pitch drop
        this.noise(0.07, 0.45, 'bandpass', 1800, 2.5, 0.001, 0.3);
        this.tone('triangle', 220, 90, 0.05, 0.12);
        break;
      case 'sand':
        // Dry hiss: longer high-passed noise
        this.noise(0.2, 0.28, 'highpass', 1600, 0.6, 0.02, 0.6);
        this.noise(0.12, 0.12, 'lowpass', 700, 0.8, 0.01);
        break;
      case 'wood':
        this.noise(0.09, 0.35, 'bandpass', 700, 2.0, 0.002, 0.5);
        this.tone('sine', 180, 110, 0.07, 0.15);
        break;
      default:
        break;
    }
  }

  /** Swimming splash. */
  swim(interval: number): void {
    const now = performance.now();
    if (now - this.lastStep < interval * 1000) return;
    this.lastStep = now;
    this.noise(0.3, 0.25, 'lowpass', 1200, 0.5, 0.05, 0.3);
    this.noise(0.15, 0.1, 'bandpass', 3000, 1.0, 0.03);
  }

  /** Hitting a block while mining. */
  hit(surface: SoundSurface): void {
    const freq = surface === 'stone' ? 1500 : surface === 'sand' ? 1000 : surface === 'wood' ? 650 : 800;
    this.noise(0.06, 0.4, 'bandpass', freq, 3, 0.001, 0.4);
    this.tone('square', 160, 70, 0.04, 0.06);
  }

  /** Block destroyed: crunchy burst with a descending thud. */
  breakBlock(surface: SoundSurface): void {
    const freq = surface === 'stone' ? 1400 : surface === 'sand' ? 1100 : 900;
    this.noise(0.22, 0.6, 'lowpass', freq, 1.2, 0.002, 0.15);
    this.noise(0.12, 0.3, 'bandpass', freq * 2, 2, 0.001);
    this.tone('triangle', 200, 50, 0.18, 0.25);
  }

  /** Block placed: short tap with a soft wooden knock. */
  placeBlock(surface: SoundSurface): void {
    const freq = surface === 'stone' ? 1200 : 700;
    this.noise(0.08, 0.4, 'bandpass', freq, 2.5, 0.001, 0.5);
    this.tone('sine', 320, 180, 0.09, 0.18);
  }

  /** Player hurt: dissonant falling tones (classic "oof"). */
  hurt(): void {
    this.tone('sawtooth', 420, 160, 0.22, 0.25);
    this.tone('square', 310, 120, 0.2, 0.12, 0.02);
    this.noise(0.15, 0.3, 'lowpass', 600, 1, 0.001, 0.4);
  }

  /** Mob hurt: pitched grunt per species. */
  mobHurt(type: 'sheep' | 'pig' | 'zombie' | 'skeleton'): void {
    switch (type) {
      case 'sheep':
        this.tone('sawtooth', 300, 260, 0.25, 0.14);
        this.tone('sawtooth', 305, 250, 0.25, 0.08, 0.05);
        break;
      case 'pig':
        this.tone('square', 240, 420, 0.12, 0.12);
        this.noise(0.1, 0.15, 'bandpass', 1200, 2, 0.005);
        break;
      case 'zombie':
        this.tone('sawtooth', 140, 90, 0.35, 0.2);
        this.noise(0.25, 0.2, 'lowpass', 500, 1, 0.01, 0.5);
        break;
      case 'skeleton':
        this.noise(0.08, 0.35, 'bandpass', 2600, 4, 0.001, 0.6);
        this.tone('square', 600, 300, 0.06, 0.08);
        break;
    }
  }

  /** Bow shot: short twang + whoosh. */
  arrow(): void {
    this.tone('triangle', 500, 180, 0.12, 0.15);
    this.noise(0.18, 0.12, 'highpass', 2500, 0.7, 0.01);
  }

  /** Item pickup / UI click. */
  click(): void {
    this.tone('sine', 880, 1200, 0.06, 0.12);
  }

  /** Eating / healing chime. */
  heal(): void {
    this.tone('sine', 520, 780, 0.12, 0.15);
    this.tone('sine', 780, 1040, 0.12, 0.12, 0.1);
  }
}

export const synth = new SoundSynth();
