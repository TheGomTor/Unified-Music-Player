import { logWarn } from '../log/errorLog';
import { isYouTubeTrack, type Track } from '@ump/core';
import type { ExternalEvents, ExternalPlayer } from '../player/engine';
import { loadYouTubeApi, playerErrorMessage, YTState, type YTPlayer } from './iframeApi';

/**
 * Whether the app is in the background (page hidden, or Android said the activity stopped), and whether that's
 * because the screen went off (`umpscreenoff`, sent just before `umphidden`) rather than the user leaving the app.
 * Going hidden is reported a moment late, so the screen-off event can arrive first whatever order they come in.
 */
export function createVisibility(onChange: (hidden: boolean, screenOff: boolean) => void, settleMs = 250): { hidden: () => boolean; dispose: () => void } {
  let nativeHidden = false;
  let screenOff = false;
  const hidden = () => document.visibilityState === 'hidden' || nativeHidden;
  let last = hidden();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = () => { const h = hidden(); if (h !== last) { last = h; onChange(h, h && screenOff); } };
  const check = () => {
    clearTimeout(timer);
    if (hidden() && !last) timer = setTimeout(report, settleMs); else report();
  };
  const onScreenOff = () => { screenOff = true; };
  const onHidden = () => { nativeHidden = true; check(); };
  const onVisible = () => { nativeHidden = false; screenOff = false; check(); };
  const onPageVisibility = () => { if (document.visibilityState === 'visible') screenOff = false; check(); };
  document.addEventListener('visibilitychange', onPageVisibility);
  document.addEventListener('umpscreenoff', onScreenOff);
  document.addEventListener('umphidden', onHidden);
  document.addEventListener('umpvisible', onVisible);
  return {
    hidden,
    dispose: () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onPageVisibility);
      document.removeEventListener('umpscreenoff', onScreenOff);
      document.removeEventListener('umphidden', onHidden);
      document.removeEventListener('umpvisible', onVisible);
    },
  };
}

/**
 * Plays YouTube songs from our queue with YouTube's official IFrame player. YouTube requires the
 * player to be visible, so it only plays while a "stage" (the Now Playing screen) is shown: the
 * iframe lives in one fixed element that follows the stage, because moving an iframe in the DOM
 * reloads it. With no stage it asks for one (onNeedStage) and waits; when the stage goes away or
 * the app is hidden, it pauses.
 */
export class YouTubeExternalPlayer implements ExternalPlayer {
  private host: HTMLDivElement | null = null;
  private yt: YTPlayer | null = null;
  private ready: Promise<YTPlayer> | null = null;
  private events: ExternalEvents | null = null;
  private videoId: string | null = null;
  private stage: HTMLElement | null = null;
  private wantPlay = false;
  private frame = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private volume = { volume: 1, muted: false };
  private needStage = new Set<() => void>();

  constructor(private appIsHidden: () => boolean) {}

  /** Hidden for YouTube's purposes: never in Tunebridge 2, which plays in the background. */
  private isHidden() { return !this.backgroundPlay && this.appIsHidden(); }

  readonly effectsTarget = 'youtube';
  handles(t: Track) { return isYouTubeTrack(t); }

  /** Called when a YouTube song wants to play but there's nowhere to show it (no Now Playing, no mini player). */
  onNeedStage(cb: () => void) { this.needStage.add(cb); return () => { this.needStage.delete(cb); }; }

  /** The element the video should cover (null when it's gone). */
  attach(el: HTMLElement | null) {
    if (el === this.stage) return;
    this.stage = el;
    cancelAnimationFrame(this.frame);
    if (!el) {
      if (this.host) this.host.style.visibility = 'hidden';
      // Moving between stages (Now Playing <-> the mini player) detaches one and attaches the other in
      // the same render: only pause if no stage turns up.
      setTimeout(() => { if (!this.stage && this.videoId && this.yt) this.pauseNow(true); }, 0);
      return;
    }
    const follow = () => {
      if (!this.stage || !this.host) return;
      const r = this.stage.getBoundingClientRect();
      Object.assign(this.host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, visibility: r.width > 0 ? 'visible' : 'hidden' });
      this.frame = requestAnimationFrame(follow);
    };
    this.ensureHost();
    // The mini player's small cover square: no rounded card look, and taps go to the mini player underneath.
    this.host?.classList?.toggle('mini-stage', el.dataset?.ytMini === '1');
    follow();
    if (this.wantPlay) this.play();
  }

  /** A stage going away: only detaches if it's still the current one (another may have taken over). */
  release(el: HTMLElement | null) { if (el && el === this.stage) this.attach(null); }

  /** Tunebridge 2: keep playing when the app is hidden (the WebView reports itself as still visible). */
  backgroundPlay = false;
  /** The app went to the background: YouTube may not play there (except in Tunebridge 2). */
  appHidden() { if (this.videoId && !this.backgroundPlay) this.pauseNow(false); }

  load(track: Track, opts: { autoplay: boolean; startAt?: number }, events: ExternalEvents) {
    this.events = events;
    this.videoId = track.sourceId;
    this.wantPlay = opts.autoplay;
    const play = opts.autoplay && !this.isHidden() && this.stage !== null;
    if (opts.autoplay && !this.stage && !this.isHidden()) for (const cb of this.needStage) cb();
    if (!play) events.state({ status: opts.autoplay && !this.isHidden() ? 'loading' : 'paused' });
    const id = this.videoId;
    this.player().then((yt) => {
      if (this.videoId !== id) return;
      const v = { videoId: id, startSeconds: opts.startAt ?? 0 };
      if (this.wantPlay && this.stage && !this.isHidden()) yt.loadVideoById(v); else yt.cueVideoById(v);
      this.setSpeed(this.speed); // a new video starts at normal speed
    }, (e: Error) => { if (this.videoId === id) this.events?.error(e.message); });
  }

  play() {
    if (!this.videoId || this.isHidden()) return;
    this.wantPlay = true;
    if (!this.stage) { this.events?.state({ status: 'loading' }); for (const cb of this.needStage) cb(); return; }
    // Already playing (e.g. moving between Now Playing and the mini player): YouTube won't report again.
    if (this.yt?.getPlayerState() === YTState.PLAYING) { this.events?.state({ status: 'playing' }); return; }
    this.events?.state({ status: 'loading' });
    void this.player().then((yt) => {
      if (!this.wantPlay || !this.stage) return;
      yt.playVideo();
      // Playing already by the time the call landed: no state change will come, so report it here.
      if (yt.getPlayerState() === YTState.PLAYING) this.onState(YTState.PLAYING);
    });
  }

  pause() { this.pauseNow(false); }

  /** keepIntent: resume when a stage appears again (only the Now Playing screen was closed). */
  private pauseNow(keepIntent: boolean) {
    this.wantPlay = keepIntent && this.wantPlay;
    this.yt?.pauseVideo();
    this.events?.state({ status: 'paused' });
  }

  seek(sec: number) { this.yt?.seekTo(sec, true); this.events?.state({ currentTime: sec }); }

  stop() {
    this.videoId = null;
    this.wantPlay = false;
    this.events = null;
    this.stopTimer();
    try { this.yt?.stopVideo(); } catch { /* player not ready */ }
  }

  private speed = 1;
  /** YouTube supports 0.25×–2×. */
  setSpeed(speed: number) {
    this.speed = speed;
    try { this.yt?.setPlaybackRate?.(speed); } catch { /* not ready */ }
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = { volume, muted };
    if (!this.yt) return;
    this.yt.setVolume(Math.round(volume * 100));
    if (muted) this.yt.mute(); else this.yt.unMute();
  }

  private ensureHost() {
    if (this.host) return this.host;
    const host = document.createElement('div');
    host.className = 'yt-host';
    host.style.visibility = 'hidden';
    host.appendChild(document.createElement('div'));
    document.body.appendChild(host);
    this.host = host;
    return host;
  }

  private player(): Promise<YTPlayer> {
    if (this.ready) return this.ready;
    this.ready = loadYouTubeApi().then((YT) => new Promise<YTPlayer>((resolve) => {
      const host = this.ensureHost();
      new YT.Player(host.firstElementChild as HTMLElement, {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, origin: location.origin, widget_referrer: location.origin },
        events: {
          onReady: (e) => { this.yt = e.target; this.setVolume(this.volume.volume, this.volume.muted); this.setSpeed(this.speed); resolve(e.target); },
          onStateChange: (e) => this.onState(e.data),
          onError: (e) => { if (this.videoId) this.events?.error(playerErrorMessage(e.data)); },
        },
      });
    }));
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  private onState(state: number) {
    // Stopped (the queue moved on to another song): a video YouTube starts anyway, because the stop arrived while it
    // was still loading, is stopped again, so it never plays under the next song.
    if (!this.videoId) {
      if (state === YTState.PLAYING || state === YTState.BUFFERING) {
        logWarn('youtube', 'A skipped video started after it was stopped; stopped it again');
        try { this.yt?.pauseVideo(); this.yt?.stopVideo(); } catch { /* not ready */ }
      }
      return;
    }
    if (!this.events) return;
    if (state === YTState.PLAYING) {
      if (this.isHidden() || !this.stage) { this.yt?.pauseVideo(); return; } // never play unseen
      this.events.state({ status: 'playing' });
      this.startTimer();
    } else if (state === YTState.BUFFERING) this.events.state({ status: 'loading' });
    else if (state === YTState.PAUSED && this.backgroundPlay && this.wantPlay && this.appIsHidden()) {
      // Tunebridge 2: YouTube paused it by itself because the app is in the background: play on.
      setTimeout(() => { if (this.wantPlay && this.appIsHidden()) this.yt?.playVideo(); }, 300);
    }
    else if (state === YTState.PAUSED || state === YTState.CUED) { this.events.state({ status: 'paused' }); this.tick(); this.stopTimer(); }
    else if (state === YTState.ENDED) { this.stopTimer(); this.events.ended(); }
  }

  private tick() {
    if (!this.yt || !this.events) return;
    const d = this.yt.getDuration();
    this.events.state({ currentTime: this.yt.getCurrentTime(), ...(d > 0 ? { duration: d } : {}) });
  }

  private startTimer() { this.stopTimer(); this.tick(); this.timer = setInterval(() => this.tick(), 500); }
  private stopTimer() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
