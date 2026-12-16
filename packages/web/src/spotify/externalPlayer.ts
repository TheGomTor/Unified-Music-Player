import { isSpotifyTrack, spotifyTrackUri, type Track } from '@ump/core';
import type { ExternalEvents, ExternalPlayer } from '../player/engine';
import type { SpotifyNative, SpotifyPlayerState } from '../backend/native';
import { logWarn } from '../log/errorLog';

/** How close to the end a stop counts as "the song finished". */
const END_SLACK_MS = 1500;

/**
 * Plays Spotify songs from our queue (mixed with any other source) in the Spotify app (App Remote SDK; Spotify Premium). The engine
 * hands Spotify tracks here and mirrors the state we report, so controls, the scrubber and
 * auto-advance work like for any other song. Spotify keeps playing with the screen off.
 *
 * End of song: Spotify reports a different song (it moved on by itself) or stops at the end; then we
 * report "ended" and the controller plays the next song of our queue.
 */
/** What the adapter needs from whatever plays Spotify: the App Remote plugin, or the Web Playback SDK (spotify/webPlayer.ts). */
export type SpotifyRemote = Pick<SpotifyNative, 'connect' | 'play' | 'pause' | 'resume' | 'seekTo' | 'addListener'>;

export class SpotifyExternalPlayer implements ExternalPlayer {
  readonly controlsVolume: boolean = false;
  readonly effectsTarget: string = 'spotify';
  private events: ExternalEvents | null = null;
  private uri: string | null = null;
  /** Spotify is playing (or was asked to play) our song. */
  private started = false;
  private startAt = 0;
  protected last: { pos: number; at: number; paused: boolean; dur: number } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private endedSent = false;
  private connected = false;
  /** Spotify's report for our song that came before its play() call answered (applied once it does). */
  private early: SpotifyPlayerState | null = null;

  constructor(
    protected native: SpotifyRemote,
    private clientId: () => Promise<string | null>,
    private now: () => number = () => Date.now(),
  ) {
    void native.addListener('playerState', (s) => this.onState(s));
    void native.addListener('disconnected', () => { this.connected = false; });
  }

  handles(t: Track) { return isSpotifyTrack(t); }

  private connecting: Promise<void> | null = null;

  /** One connection at a time: an early connect (prepare) and play share it instead of the second one failing. */
  private async ensureConnected() {
    if (this.connected) return;
    this.connecting ??= (async () => {
      const id = await this.clientId();
      if (!id) throw new Error('Connect Spotify in Settings to play Spotify songs');
      await this.native.connect({ clientId: id });
      this.connected = true;
    })().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  /** Run a Spotify command, reconnecting once if the connection dropped. */
  private async command(fn: () => Promise<void>) {
    await this.ensureConnected();
    try { await fn(); } catch (e) {
      if ((e as { code?: string }).code !== 'NOT_CONNECTED') throw e;
      logWarn('spotify', 'Lost the connection to the Spotify app; reconnecting');
      this.connected = false;
      await this.ensureConnected();
      await fn();
    }
  }

  load(track: Track, opts: { autoplay: boolean; startAt?: number }, events: ExternalEvents) {
    this.events = events;
    this.uri = spotifyTrackUri(track);
    this.started = false;
    this.endedSent = false;
    this.last = null;
    this.early = null;
    this.startAt = opts.startAt ?? 0;
    if (opts.autoplay) this.play();
    else events.state({ status: 'paused', currentTime: this.startAt });
  }

  play() {
    const uri = this.uri;
    if (!uri) return;
    this.events?.state({ status: 'loading' });
    const resume = this.started && this.last !== null;
    const at = this.currentSec();
    void this.command(async () => {
      if (resume) { await this.native.resume(); return; }
      await this.native.play({ uri });
      if (this.uri !== uri) return;
      this.started = true;
      // Spotify often reports "playing" before play() answers, and may not report again until something changes.
      const early = this.early;
      this.early = null;
      if (early) this.onState(early);
      if (at > 1) await this.native.seekTo({ ms: Math.round(at * 1000) });
    }).catch((e: Error) => { if (this.uri === uri) this.events?.error(e.message); });
  }

  pause() {
    this.stopTimer();
    this.events?.state({ status: 'paused' });
    if (this.started) void this.command(() => this.native.pause()).catch(() => {});
  }

  seek(sec: number) {
    this.events?.state({ currentTime: sec });
    if (!this.started) { this.startAt = sec; return; }
    this.last = this.last ? { ...this.last, pos: sec * 1000, at: this.now() } : null;
    void this.command(() => this.native.seekTo({ ms: Math.round(sec * 1000) })).catch(() => {});
  }

  stop() {
    const wasPlaying = this.started && this.last !== null && !this.last.paused;
    this.uri = null;
    this.events = null;
    this.early = null;
    this.started = false;
    this.last = null;
    this.stopTimer();
    // Another source takes over (or the queue ended): Spotify mustn't keep playing on its own.
    if (wasPlaying) void this.native.pause().catch(() => {});
  }

  /** A Spotify song is next: connect now, so Spotify is awake (and back behind us) before it has to play. */
  prepare() { void this.ensureConnected().catch(() => {}); }

  /** The Spotify app has its own volume (the phone's media volume). */
  setVolume(_volume?: number, _muted?: boolean) {}

  private currentSec(): number {
    if (!this.last) return this.startAt;
    const pos = this.last.paused ? this.last.pos : this.last.pos + (this.now() - this.last.at);
    return Math.max(0, Math.min(pos, this.last.dur || pos)) / 1000;
  }

  /** @internal exported for tests */
  onState(s: SpotifyPlayerState) {
    const ev = this.events;
    if (!ev || !this.uri || this.endedSent) return;
    if (!this.started) { if (s.uri === this.uri) this.early = s; return; }
    if (s.uri !== this.uri) {
      // Spotify moved on to something else after our song: our song is over.
      if (this.last) this.finish();
      return;
    }
    const endedHere = s.paused && this.last !== null && !this.last.paused && s.durationMs > 0 && (s.positionMs >= s.durationMs - END_SLACK_MS || s.positionMs === 0);
    this.last = { pos: s.positionMs, at: this.now(), paused: s.paused, dur: s.durationMs };
    if (endedHere) { this.finish(); return; }
    ev.state({ status: s.paused ? 'paused' : 'playing', currentTime: s.positionMs / 1000, duration: s.durationMs ? s.durationMs / 1000 : undefined });
    if (s.paused) this.stopTimer(); else this.startTimer();
  }

  private finish() {
    this.endedSent = true;
    this.stopTimer();
    this.events?.ended();
  }

  private startTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.last || this.last.paused) return;
      const sec = this.currentSec();
      this.events?.state({ currentTime: sec });
      // Some Spotify versions don't report the end of the last song: stop at its length.
      if (this.last.dur && sec * 1000 >= this.last.dur + 3000) this.finish();
    }, 500);
  }

  private stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
}
