/**
 * Procedural sound synthesiser - zero audio assets.
 * Footsteps (grass / stone / sand / wood / water), block hit, block break,
 * block place, damage and a soft UI click are all built from oscillators,
 * filtered noise buffers and envelopes at play time.
 */
import type { SoundMaterial } from './blocks'

type Ctx = AudioContext

class SoundEngine {
  private ctx: Ctx | null = null
  private master: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private enabled = true
  private volume = 0.55
  private lastFootstep = 0
  private lastHit = 0

  /** Must be called from a user gesture (mobile autoplay policy). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    try {
      this.ctx = new AC()
    } catch {
      this.ctx = null
      return
    }
    const master = this.ctx.createGain()
    master.gain.value = 0.55
    master.connect(this.ctx.destination)
    this.master = master

    // Pre-render 2s of white noise once and reuse it for every impact sound.
    const sr = this.ctx.sampleRate
    const buffer = this.ctx.createBuffer(1, Math.floor(sr * 2), sr)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1
    this.noiseBuffer = buffer
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(enabled ? this.volume : 0, this.ctx.currentTime, 0.02)
    }
  }

  isEnabled() {
    return this.enabled
  }

  private get ready(): boolean {
    return this.enabled && this.ctx !== null && this.master !== null && this.ctx.state !== 'closed'
  }

  private noise(duration: number, gain: number, filterType: BiquadFilterType, freq: number, q = 1): void {
    if (!this.ready || !this.noiseBuffer) return
    const ctx = this.ctx as Ctx
    const now = ctx.currentTime
    const source = ctx.createBufferSource()
    source.buffer = this.noiseBuffer
    source.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = filterType
    filter.frequency.setValueAtTime(freq, now)
    filter.Q.value = q
    const envelope = ctx.createGain()
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(gain, now + Math.min(0.012, duration * 0.3))
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    source.connect(filter)
    filter.connect(envelope)
    envelope.connect(this.master as GainNode)
    source.start(now, Math.random() * 1.5)
    source.stop(now + duration + 0.02)
    source.onended = () => {
      source.disconnect()
      filter.disconnect()
      envelope.disconnect()
    }
  }

  private tone(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    duration: number,
    gain: number,
    delay = 0,
  ): void {
    if (!this.ready) return
    this.toneRaw(type, startFreq, endFreq, duration, gain, delay)
  }

  private toneRaw(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    duration: number,
    gain: number,
    delay: number,
  ): void {
    if (!this.ready) return
    const ctx = this.ctx as Ctx
    const now = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(startFreq, now)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration)
    const envelope = ctx.createGain()
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(gain, now + 0.008)
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(envelope)
    envelope.connect(this.master as GainNode)
    osc.start(now)
    osc.stop(now + duration + 0.02)
    osc.onended = () => {
      osc.disconnect()
      envelope.disconnect()
    }
  }

  /** Footstep while walking - timbre depends on the block underfoot. */
  footstep(material: SoundMaterial) {
    if (!this.ready) return
    const now = performance.now()
    if (now - this.lastFootstep < 190) return
    this.lastFootstep = now

    switch (material) {
      case 'grass':
        this.noise(0.11, 0.16, 'highpass', 900 + Math.random() * 260, 0.7)
        break
      case 'leaves':
        this.noise(0.13, 0.13, 'highpass', 1500 + Math.random() * 400, 0.9)
        break
      case 'sand':
        this.noise(0.14, 0.2, 'bandpass', 1900 + Math.random() * 500, 0.6)
        break
      case 'stone':
        this.noise(0.075, 0.24, 'bandpass', 520 + Math.random() * 160, 1.6)
        this.tone('square', 140, 70, 0.06, 0.05)
        break
      case 'wood':
        this.noise(0.09, 0.18, 'bandpass', 780 + Math.random() * 200, 1.2)
        this.tone('triangle', 220, 150, 0.07, 0.06)
        break
      case 'water':
        this.noise(0.2, 0.15, 'lowpass', 1200 + Math.random() * 400, 0.5)
        break
    }
  }

  /** Short knock while mining a block. */
  blockHit(material: SoundMaterial) {
    if (!this.ready) return
    const now = performance.now()
    if (now - this.lastHit < 70) return
    this.lastHit = now
    switch (material) {
      case 'sand':
        this.noise(0.09, 0.2, 'bandpass', 1500, 0.7)
        break
      case 'wood':
        this.noise(0.08, 0.22, 'bandpass', 900, 1.4)
        this.tone('triangle', 260, 180, 0.07, 0.07)
        break
      case 'grass':
      case 'leaves':
        this.noise(0.08, 0.16, 'highpass', 1100, 0.8)
        break
      default:
        this.noise(0.07, 0.26, 'bandpass', 620, 1.8)
        this.tone('square', 180, 110, 0.05, 0.05)
    }
  }

  /** Block destroyed - a longer crunch plus a debris tail. */
  blockBreak(material: SoundMaterial) {
    if (!this.ready) return
    switch (material) {
      case 'sand':
        this.noise(0.3, 0.26, 'bandpass', 1400, 0.6)
        this.noise(0.18, 0.14, 'highpass', 2600, 0.7)
        break
      case 'wood':
        this.noise(0.28, 0.24, 'bandpass', 820, 1.1)
        this.tone('triangle', 320, 90, 0.22, 0.09)
        break
      case 'grass':
      case 'leaves':
        this.noise(0.26, 0.2, 'highpass', 1200, 0.8)
        break
      case 'water':
        this.noise(0.35, 0.2, 'lowpass', 1000, 0.5)
        break
      default:
        this.noise(0.32, 0.28, 'bandpass', 560, 1.4)
        this.tone('square', 150, 60, 0.16, 0.07)
        this.tone('square', 210, 80, 0.1, 0.04, 0.05)
    }
  }

  /** Block placed - a compact thud. */
  blockPlace(material: SoundMaterial) {
    if (!this.ready) return
    this.noise(0.1, 0.22, material === 'stone' ? 'bandpass' : 'lowpass', material === 'stone' ? 700 : 1400, 1.2)
    this.tone('triangle', 240, 120, 0.09, 0.08)
  }

  /** Player hurt - descending saw + noise burst. */
  damage() {
    if (!this.ready) return
    this.tone('sawtooth', 330, 90, 0.28, 0.16)
    this.tone('square', 220, 70, 0.22, 0.09, 0.02)
    this.noise(0.16, 0.18, 'lowpass', 1500, 0.8)
  }

  /** Player healed / positive feedback. */
  heal() {
    if (!this.ready) return
    this.toneRaw('sine', 520, 780, 0.16, 0.12, 0)
    this.toneRaw('sine', 780, 1040, 0.16, 0.09, 0.09)
  }

  /** Small UI click. */
  click() {
    if (!this.ready) return
    this.tone('square', 880, 620, 0.05, 0.05)
  }

  /** Splash when entering water. */
  splash() {
    if (!this.ready) return
    this.noise(0.34, 0.22, 'lowpass', 1800, 0.4)
    this.tone('sine', 460, 140, 0.25, 0.07)
  }

  dispose() {
    if (this.ctx) {
      void this.ctx.close()
      this.ctx = null
      this.master = null
      this.noiseBuffer = null
    }
  }
}

export const sound = new SoundEngine()
