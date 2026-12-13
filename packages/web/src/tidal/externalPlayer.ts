import { isTidalTrack, type Track } from '@ump/core';
import type { ExternalEvents, ExternalPlayer } from '../player/engine';
import type { TidalNative, TidalPlayerState } from '../backend/native';

/**
 * Plays TIDAL songs from our queue (mixed with any other source) through TIDAL's own player SDK, which
 * runs inside this app (TidalPlugin.kt). The engine hands TIDAL tracks here and mirrors the state we
 * report, so controls, the scrubber and auto-advance work like for any other song, with the screen off too.
 * Its sound can't go through our equalizer (the SDK plays it itself) and its volume isn't ours to set.
 */
export class TidalExternalPlayer implements ExternalPlayer {
  readonly controlsVolume = false;
  private events: ExternalEvents | null = null;
  private id: string | null = null;
  private started = false;
  private startAt = 0;
  private endedSent = false;
  private previewNoted = false;
  /** Whether TIDAL has played any of the current song: an end before that is a failure, not the song finishing. */
  private heard = false;

  constructor(private native: TidalNative, private onNotice?: (msg: string) => void) {
    void native.addListener('playerState', (s) => this.onState(s));
    void native.addListener('ended', (d) => { if (d.id && d.id === this.id) this.finish(); });
    void native.addListener('playerError', (d) => {
      if (!this.id || (d.id && d.id !== this.id)) return;
      this.events?.error(d.message);
    });
  }

  handles(t: Track) { return isTidalTrack(t); }

  load(track: Track, opts: { autoplay: boolean; startAt?: number }, events: ExternalEvents) {
    this.events = events;
    this.id = track.sourceId;
    this.started = false;
    this.endedSent = false;
    this.previewNoted = false;
    this.heard = false;
    this.startAt = opts.startAt ?? 0;
    if (opts.autoplay) this.play();
    else events.state({ status: 'paused', currentTime: this.startAt, duration: track.durationSec ?? undefined });
  }

  play() {
    const id = this.id;
    if (!id) return;
    this.events?.state({ status: 'loading' });
    const call = this.started ? this.native.resume() : this.native.play({ id, positionMs: Math.round(this.startAt * 1000) });
    this.started = true;
    void call.catch((e: Error) => { if (this.id === id) { this.started = false; this.events?.error(e.message); } });
  }

  pause() {
    this.events?.state({ status: 'paused' });
    if (this.started) void this.native.pause().catch(() => {});
  }

  seek(sec: number) {
    this.events?.state({ currentTime: sec });
    if (!this.started) { this.startAt = sec; return; }
    void this.native.seekTo({ positionMs: Math.round(sec * 1000) }).catch(() => {});
  }

  stop() {
    const was = this.started;
    this.id = null;
    this.events = null;
    this.started = false;
    // Another source takes over (or the queue ended): TIDAL mustn't keep playing on its own.
    if (was) void this.native.stop().catch(() => {});
  }

  setVolume() {}

  /** @internal exported for tests */
  onState(s: TidalPlayerState) {
    const ev = this.events;
    if (!ev || !this.id || !this.started || this.endedSent || s.id !== this.id) return;
    if (s.preview && !this.previewNoted) {
      this.previewNoted = true;
      this.onNotice?.(s.preview === 'SUBSCRIPTION'
        ? 'TIDAL is playing a 30-second preview: full songs need a TIDAL subscription.'
        : s.preview === 'PURCHASE'
          ? 'TIDAL is playing a 30-second preview: this song has to be bought on TIDAL.'
          : 'TIDAL only lets this app play 30-second previews. Full songs need TIDAL to raise your developer app\'s access level (see the TIDAL guide).');
    }
    if (s.state === 'PLAYING' && s.positionMs > 0) this.heard = true;
    const status = s.state === 'PLAYING' ? 'playing' : s.state === 'STALLED' ? 'loading' : 'paused';
    ev.state({ status, currentTime: s.positionMs / 1000, duration: s.durationMs ? s.durationMs / 1000 : undefined });
  }

  private finish() {
    if (this.endedSent) return;
    this.endedSent = true;
    if (!this.heard) { this.events?.error('TIDAL stopped the song before it played'); return; }
    this.events?.ended();
  }
}
