import type { AudioLike } from '../src/player/engine';

/** Deterministic stand-in for HTMLAudioElement (Node's EventTarget, no DOM). */
export class FakeAudio extends EventTarget implements AudioLike {
  static all: FakeAudio[] = [];
  /** URLs that fail with MEDIA_ERR_SRC_NOT_SUPPORTED when loaded. */
  static failing = new Set<string>();
  /** Also fail any URL this matches. */
  static failingIf: ((src: string) => boolean) | null = null;
  /** When set, play() rejects with this error name (e.g. autoplay policy). */
  static playRejection: string | null = null;

  src = '';
  currentTime = 0;
  duration = NaN;
  volume = 1;
  muted = false;
  paused = true;
  preload = '';
  error: { code: number } | null = null;
  loads = 0;
  buffered = { length: 0, end: () => 0 };
  playbackRate = 1;
  defaultPlaybackRate = 1;
  preservesPitch = false;

  constructor() { super(); FakeAudio.all.push(this); }

  private fire(type: string) { this.dispatchEvent(new Event(type)); }

  load() {
    this.loads++;
    this.paused = true;
    this.currentTime = 0;
    this.error = null;
    if (!this.src) { this.duration = NaN; return; }
    if (FakeAudio.failing.has(this.src) || FakeAudio.failingIf?.(this.src)) { this.error = { code: 4 }; this.fire('error'); return; }
    this.duration = 100;
    this.fire('loadedmetadata');
  }

  async play() {
    if (FakeAudio.playRejection) { const e = new Error('nope'); e.name = FakeAudio.playRejection; throw e; }
    if (this.error) throw Object.assign(new Error('src error'), { name: 'NotSupportedError' });
    this.paused = false;
    this.fire('play');
    this.fire('playing');
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.fire('pause');
  }

  removeAttribute(name: string) { if (name === 'src') this.src = ''; }

  // ---- test helpers ----
  tick(t: number) { this.currentTime = t; this.fire('timeupdate'); }
  end() { this.currentTime = this.duration; this.paused = true; this.fire('pause'); this.fire('ended'); }

  static reset() { FakeAudio.all = []; FakeAudio.failing.clear(); FakeAudio.failingIf = null; FakeAudio.playRejection = null; }
}
