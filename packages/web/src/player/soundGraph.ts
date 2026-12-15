import { EQ_BANDS, eqActive, type SoundSettings } from '@ump/core';
import type { AudioLike } from './engine';

/**
 * Sound processing for our own <audio> elements: per-element gain (volume, fades, ReplayGain) →
 * preamp → 10-band EQ → levelling compressor → mono → balance → speakers, plus a level meter per
 * element for "skip silence".
 *
 * Once an element is routed here it can't be unrouted (a browser rule), and a routed element plays
 * silence for audio from another origin without CORS, so the engine only routes elements for
 * same-origin URLs and swaps in a plain element for anything else.
 */
export interface SoundProcessor {
  /** Route an element through the processing (once; idempotent). False if this element can't be. */
  route(el: AudioLike): boolean;
  isRouted(el: AudioLike): boolean;
  /** Apply EQ, levelling, mono and balance. */
  apply(s: SoundSettings): void;
  /** Gain for one routed element (volume × fade × ReplayGain; may be above 1). */
  setGain(el: AudioLike, gain: number): void;
  /** Current level of a routed element in dBFS (null if unknown). */
  levelDb(el: AudioLike): number | null;
  /** Start the audio context if the browser suspended it (call on play). */
  resume(): void;
  /** Visualizer: the element's frequency spectrum (0–255 per bin) or waveform (128 = silence). False if not routed. */
  readSpectrum?(el: AudioLike, out: Uint8Array<ArrayBuffer>): boolean;
  readWave?(el: AudioLike, out: Uint8Array<ArrayBuffer>): boolean;
}

type Ctx = AudioContext;
interface Routed { gain: GainNode; meter: AnalyserNode; buf: Float32Array<ArrayBuffer> }

export class WebAudioSound implements SoundProcessor {
  private ctx: Ctx | null = null;
  private input: GainNode | null = null;
  private bands: BiquadFilterNode[] = [];
  private comp: DynamicsCompressorNode | null = null;
  private mono: GainNode | null = null;
  private pan: StereoPannerNode | null = null;
  private routed = new WeakMap<object, Routed>();
  private settings: SoundSettings | null = null;

  constructor(private makeContext: () => Ctx | null = () => {
    const C = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
      ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return C ? new C({ latencyHint: 'playback' }) : null;
  }) {}

  private ensure(): Ctx | null {
    if (this.ctx) return this.ctx;
    const ctx = this.makeContext();
    if (!ctx) return null;
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.bands = EQ_BANDS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.1;
      return b;
    });
    this.comp = ctx.createDynamicsCompressor();
    this.mono = ctx.createGain();
    this.mono.channelInterpretation = 'speakers';
    this.pan = ctx.createStereoPanner();
    let node: AudioNode = this.input;
    for (const b of this.bands) { node.connect(b); node = b; }
    node.connect(this.comp);
    this.comp.connect(this.mono);
    this.mono.connect(this.pan);
    this.pan.connect(ctx.destination);
    if (this.settings) this.apply(this.settings);
    return ctx;
  }

  route(el: AudioLike): boolean {
    if (this.routed.has(el)) return true;
    if (typeof HTMLMediaElement === 'undefined' || !(el instanceof HTMLMediaElement)) return false;
    const ctx = this.ensure();
    if (!ctx) return false;
    try {
      const src = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      const meter = ctx.createAnalyser();
      meter.fftSize = 2048;
      meter.smoothingTimeConstant = 0.78;
      src.connect(gain);
      gain.connect(this.input!);
      src.connect(meter); // before volume/fades, so a quiet volume isn't mistaken for silence
      this.routed.set(el, { gain, meter, buf: new Float32Array(meter.fftSize) });
      // The element's own volume is applied in our gain node instead (browsers differ on whether it counts).
      el.volume = 1;
      this.resume();
      return true;
    } catch {
      return false;
    }
  }

  isRouted(el: AudioLike) { return this.routed.has(el); }

  apply(s: SoundSettings) {
    this.settings = s;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const on = eqActive(s);
    this.input!.gain.setTargetAtTime(on ? 10 ** (s.eq.preampDb / 20) : 1, t, 0.03);
    this.bands.forEach((b, i) => b.gain.setTargetAtTime(on ? s.eq.gains[i] ?? 0 : 0, t, 0.03));
    // Levelling: a gentle compressor with make-up gain; off = threshold 0 dB, ratio 1 (no effect).
    const c = this.comp!;
    c.threshold.value = s.levelling ? -26 : 0;
    c.knee.value = s.levelling ? 12 : 0;
    c.ratio.value = s.levelling ? 3 : 1;
    c.attack.value = 0.01;
    c.release.value = 0.3;
    // Mono: fold both channels into one, which the speakers then play on both sides.
    this.mono!.channelCount = s.mono ? 1 : 2;
    this.mono!.channelCountMode = s.mono ? 'explicit' : 'max';
    this.mono!.gain.value = s.levelling ? 1.6 : 1; // make-up gain for the compressor
    this.pan!.pan.setTargetAtTime(s.balance, t, 0.03);
  }

  setGain(el: AudioLike, gain: number) {
    const r = this.routed.get(el);
    if (!r || !this.ctx) return;
    r.gain.gain.setTargetAtTime(Math.max(0, gain), this.ctx.currentTime, 0.015);
  }

  levelDb(el: AudioLike): number | null {
    const r = this.routed.get(el);
    if (!r) return null;
    r.meter.getFloatTimeDomainData(r.buf);
    let sum = 0;
    for (let i = 0; i < r.buf.length; i++) sum += r.buf[i] * r.buf[i];
    const rms = Math.sqrt(sum / r.buf.length);
    return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  }

  readSpectrum(el: AudioLike, out: Uint8Array<ArrayBuffer>): boolean {
    const r = this.routed.get(el);
    if (!r) return false;
    r.meter.getByteFrequencyData(out);
    return true;
  }

  readWave(el: AudioLike, out: Uint8Array<ArrayBuffer>): boolean {
    const r = this.routed.get(el);
    if (!r) return false;
    r.meter.getByteTimeDomainData(out);
    return true;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  }
}
