import { isTidalTrack, type Track } from '@ump/core';
import type { ExternalEvents, ExternalPlayer } from '../player/engine';
import type { NostrKey } from './nostr';
import { logInfo, logWarn } from '../log/errorLog';

export const TIDAL_EMBED_ORIGIN = 'https://embed.tidal.com';
const ON_KEY = 'ump.tidalEmbed.v1';
const TESTED_KEY = 'ump.tidalEmbedTested.v1';

const listeners = new Set<() => void>();
export const isTidalEmbedOn = () => localStorage.getItem(ON_KEY) === '1';
export const wasTidalEmbedTested = () => localStorage.getItem(TESTED_KEY) === '1';
export function setTidalEmbed(on: boolean) { localStorage.setItem(ON_KEY, on ? '1' : '0'); for (const l of listeners) l(); }
export function markTidalEmbedTested() { localStorage.setItem(TESTED_KEY, '1'); for (const l of listeners) l(); }
export function subscribeTidalEmbed(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/**
 * Runs inside TIDAL's embed frames (put there by TidalEmbedPlugin before TIDAL's own code). It offers
 * window.nostr (the sign-in TIDAL's embed uses for full-length playback; the app page signs), presses the embed's
 * Login button by itself, reports the song's position, pauses and end, and presses play/pause on request.
 */
export const EMBED_FRAME_SCRIPT = `(() => {
  if (window.top === window || window.__umpTidal) return;
  window.__umpTidal = 1;
  const send = (m) => window.parent.postMessage(Object.assign({ ump: 'tidal-embed' }, m), '*');
  const stage = (step) => send({ type: 'stage', step });
  stage('script');
  let seq = 0;
  const waiting = new Map();
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    send({ type: 'nostr', id, method, params });
    setTimeout(() => { if (waiting.delete(id)) reject(new Error('Tunebridge did not answer')); }, 20000);
  });
  window.nostr = { getPublicKey: () => ask('getPublicKey'), signEvent: (e) => ask('signEvent', e) };
  let media = null;
  const status = (event) => {
    if (!media) return;
    const d = media.duration;
    send({ type: 'media', event, currentTime: media.currentTime || 0, duration: isFinite(d) ? d : 0, paused: media.paused,
      signedIn: !!sessionStorage.getItem('accessToken') });
  };
  const watch = (el) => {
    if (media === el) return;
    media = el;
    ['playing', 'pause', 'ended', 'timeupdate', 'waiting', 'error'].forEach((n) => el.addEventListener(n, () => status(n)));
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { watch(this); return play.apply(this, arguments); };
  const command = (name) => window.postMessage(JSON.stringify({ commandName: name }), '*');
  let tries = 0, retry = 0, loadedAt = 0, loginFailed = false;
  // Wait for TIDAL's sign-in first (its dialog shows about half a second after load), so the song doesn't start as a preview.
  // The dialog is always in the page; TIDAL opens it (showModal) only when a sign-in is needed.
  const dialogOpen = () => { const d = document.querySelector('dialog.dialog--nostr'); return !!(d && d.open); };
  const signInSettled = () => !!sessionStorage.getItem('accessToken') || loginFailed
    || (!dialogOpen() && loadedAt && Date.now() - loadedAt > 1500);
  const startPlay = () => {
    clearInterval(retry); tries = 0;
    const began = Date.now();
    const go = () => {
      if (!signInSettled() && Date.now() - began < 12000) { retry = setTimeout(go, 300); return; }
      kick();
    };
    go();
  };
  // TIDAL's play button (the bar's, else the one on the cover). Pressing it toggles, so only while nothing plays.
  const playButton = () => document.querySelector('.player tidal-play-trigger') || document.querySelector('.left-compartment tidal-play-trigger');
  const press = () => {
    if (media && !media.paused) return;
    const b = playButton();
    if (b) { b.click(); stage('play-pressed'); } else stage('no-play-button');
  };
  const kick = () => {
    stage(sessionStorage.getItem('accessToken') ? 'start-signed-in' : 'start-not-signed-in');
    command('play');
    retry = setInterval(() => {
      if ((media && !media.paused) || ++tries > 15) { clearInterval(retry); if (!media) stage('no-media'); return; }
      // TIDAL's own play message first; if it didn't start anything, press the button itself.
      if (tries % 2 === 1 && !media) press(); else command('play');
    }, 1000);
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.ump === 'tidal-embed-reply') {
      const w = waiting.get(d.id);
      if (!w) return;
      waiting.delete(d.id);
      if (d.error) w.reject(new Error(d.error)); else w.resolve(d.result);
    } else if (d.ump === 'tidal-embed-cmd') {
      if (d.cmd === 'play') startPlay();
      else if (d.cmd === 'pause') { clearInterval(retry); clearTimeout(retry); command('pause'); if (media && !media.paused) media.pause(); }
    }
  });
  // Press Login once TIDAL has opened its sign-in dialog and the button works (its code loads with the dialog);
  // press again if the dialog is still open 5 s later without an error (at most 3 times).
  let presses = 0, lastPress = 0, lastError = '';
  const look = () => {
    const btn = document.querySelector('nostr-login-button');
    if (btn && dialogOpen() && customElements.get('nostr-login-button') && !sessionStorage.getItem('accessToken')
      && !loginFailed && presses < 3 && Date.now() - lastPress > 5000) {
      presses++; lastPress = Date.now();
      send({ type: 'login', state: 'pressing' });
      setTimeout(() => { if (dialogOpen()) btn.click(); }, 300);
    }
    const err = document.querySelector('.dialog--nostr p.error');
    if (err && err.textContent && err.textContent !== lastError) {
      lastError = err.textContent;
      loginFailed = true;
      send({ type: 'login', state: 'error', message: lastError });
    }
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true });
  setInterval(look, 1000);
  const onReady = () => { if (loadedAt) return; loadedAt = Date.now(); look(); send({ type: 'ready', signedIn: !!sessionStorage.getItem('accessToken') }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady); else onReady();
  window.addEventListener('load', onReady);
})();`;

const STEP_REASON: Record<string, string> = {
  'script': 'TIDAL\'s player loaded but never finished starting up',
  'no-play-button': 'TIDAL\'s player has no play button for this song',
  'no-media': 'TIDAL\'s player didn\'t start any sound (sign-in or the song may be refused)',
  'start-not-signed-in': 'TIDAL\'s player didn\'t start the song: not signed in to TIDAL',
};

export interface EmbedLoginState { state: 'pressing' | 'error'; message?: string }

/**
 * Plays TIDAL songs from our queue in TIDAL's official embed player (Tunebridge 2, when switched on), signed in
 * with the user's Nostr key so a TIDAL subscription plays full songs. It shows where YouTube's player shows (the
 * cover's place in Now Playing, the mini player's square): the iframe lives in one fixed element that follows the
 * stage. The embed can't seek or set the volume.
 */
export class TidalEmbedPlayer implements ExternalPlayer {
  readonly controlsVolume = false;
  readonly canSeek = false;
  private host: HTMLDivElement | null = null;
  private frame: HTMLIFrameElement | null = null;
  /** A second, unseen player that loads the next TIDAL song ahead of time, so it starts without a page load. */
  private standby: HTMLIFrameElement | null = null;
  private standbyId: string | null = null;
  private standbyReady = false;
  /** When the song was asked for, and whether it came from the standby player (for a timing note in the log). */
  private loadedAt = 0;
  private fromStandby = false;
  private startNoted = false;
  private events: ExternalEvents | null = null;
  private id: string | null = null;
  private stage: HTMLElement | null = null;
  private raf = 0;
  private wantPlay = false;
  private ready = false;
  private ended = false;
  private heard = 0;
  private expected: number | null = null;
  private previewNoted = false;
  private needStage = new Set<() => void>();
  /** Out of sight unless set (the Settings test shows TIDAL's player). */
  visible = false;
  /** What the frame last reported, and the timer that stops a song that never starts from spinning forever. */
  private lastStep = '';
  private heardFrame = false;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  /** Sign-in progress and media reports, for the Settings test. */
  onLogin?: (s: EmbedLoginState) => void;
  onMedia?: (m: { currentTime: number; duration: number; paused: boolean; signedIn: boolean }) => void;
  onNotice?: (msg: string) => void;

  private listener = (e: MessageEvent) => this.onMessage(e);
  constructor(private key: NostrKey, private enabled: () => boolean = isTidalEmbedOn) {
    window.addEventListener('message', this.listener);
  }

  /** For a player made only for the Settings test. */
  dispose() {
    this.stop();
    cancelAnimationFrame(this.raf);
    window.removeEventListener('message', this.listener);
    this.host?.remove();
    this.host = null;
    this.frame = null;
  }

  handles(t: Track) { return isTidalTrack(t) && this.enabled(); }

  onNeedStage(cb: () => void) { this.needStage.add(cb); return () => { this.needStage.delete(cb); }; }

  attach(el: HTMLElement | null) {
    if (el === this.stage) return;
    this.stage = el;
    cancelAnimationFrame(this.raf);
    if (!el) { if (this.host) this.host.style.visibility = 'hidden'; return; }
    const host = this.ensureHost();
    host.classList.toggle('mini-stage', el.dataset?.ytMini === '1');
    const follow = () => {
      if (!this.stage || !this.host) return;
      const r = this.stage.getBoundingClientRect();
      Object.assign(this.host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, visibility: r.width > 0 ? 'visible' : 'hidden' });
      this.raf = requestAnimationFrame(follow);
    };
    follow();
  }

  release(el: HTMLElement | null) { if (el && el === this.stage) this.attach(null); }

  load(track: Track, opts: { autoplay: boolean; startAt?: number }, events: ExternalEvents) {
    this.events = events;
    this.id = track.sourceId;
    this.wantPlay = opts.autoplay;
    this.ready = false;
    this.ended = false;
    this.heard = 0;
    this.previewNoted = false;
    this.expected = track.durationSec ?? null;
    if (opts.autoplay && !this.stage) for (const cb of this.needStage) cb();
    events.state({ status: opts.autoplay ? 'loading' : 'paused', currentTime: 0, ...(track.durationSec ? { duration: track.durationSec } : {}) });
    this.ensureHost();
    this.lastStep = '';
    this.heardFrame = false;
    this.loadedAt = Date.now();
    this.startNoted = false;
    this.fromStandby = false;
    if (this.standby && this.standbyId === track.sourceId) {
      // Already loaded by prepare(): swap the players; the old one is emptied.
      const old = this.frame;
      this.frame = this.standby;
      this.standby = old;
      this.ready = this.standbyReady;
      this.heardFrame = this.standbyReady;
      this.fromStandby = true;
      this.standbyId = null;
      this.standbyReady = false;
      this.styleFrames();
      if (old) old.src = 'about:blank';
      if (opts.autoplay && this.ready) this.send('play');
    } else if (this.frame) this.frame.src = embedUrl(track.sourceId);
    if (opts.autoplay) this.watchStart();
  }

  /** The engine calls this when a TIDAL song is next: load it in the standby player, paused and out of sight. */
  prepare(track: Track) {
    if (!this.handles(track) || track.sourceId === this.id || track.sourceId === this.standbyId) return;
    this.ensureHost();
    if (!this.standby) return;
    this.standbyId = track.sourceId;
    this.standbyReady = false;
    this.standby.src = embedUrl(track.sourceId);
  }

  private styleFrames() {
    const shown = 'position:absolute;inset:0;width:100%;height:100%;border:0';
    if (this.frame) this.frame.style.cssText = shown;
    if (this.standby) this.standby.style.cssText = `${shown};opacity:0;pointer-events:none;z-index:-1`;
  }

  /** A song asked to play that hasn't started within 30 s fails with the reason, so the queue moves on. */
  private watchStart() {
    this.clearStart();
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      if (!this.events || !this.wantPlay) return;
      const why = !this.heardFrame
        ? 'TIDAL\'s player didn\'t connect to Tunebridge (the helper script isn\'t running in it)'
        : STEP_REASON[this.lastStep] ?? `TIDAL's player didn't start the song (last step: ${this.lastStep || 'none'})`;
      logWarn('tidal', `Embed song didn't start: ${why}`);
      this.events.error(why);
    }, 30000);
  }

  private clearStart() { if (this.startTimer) { clearTimeout(this.startTimer); this.startTimer = null; } }

  play() {
    if (!this.id) return;
    this.wantPlay = true;
    if (this.ready) this.send('play');
    this.events?.state({ status: 'loading' });
    if (this.heard === 0) this.watchStart();
  }

  pause() {
    this.wantPlay = false;
    this.clearStart();
    this.send('pause');
    this.events?.state({ status: 'paused' });
  }

  seek() { /* TIDAL's embed can't jump within a song */ }

  stop() {
    this.clearStart();
    this.send('pause');
    this.id = null;
    this.events = null;
    this.wantPlay = false;
    if (this.frame) this.frame.src = 'about:blank';
  }

  setVolume() { /* the embed has no volume control we can reach */ }

  private send(cmd: 'play' | 'pause') {
    this.frame?.contentWindow?.postMessage({ ump: 'tidal-embed-cmd', cmd }, TIDAL_EMBED_ORIGIN);
  }

  private ensureHost() {
    if (this.host) return this.host;
    const host = document.createElement('div');
    host.className = this.visible ? 'yt-host tidal-host shown' : 'yt-host tidal-host';
    host.style.visibility = 'hidden';
    const make = (title: string) => {
      const f = document.createElement('iframe');
      f.allow = 'autoplay; encrypted-media';
      f.title = title;
      host.appendChild(f);
      return f;
    };
    this.frame = make('TIDAL player');
    // The Settings test's player only plays the one song it's asked for.
    this.standby = this.visible ? null : make('TIDAL player (next song)');
    document.body.appendChild(host);
    this.host = host;
    this.styleFrames();
    return host;
  }

  private onMessage(e: MessageEvent) {
    if (e.origin !== TIDAL_EMBED_ORIGIN || !this.frame) return;
    const d = e.data as Record<string, unknown> | null;
    if (!d || d.ump !== 'tidal-embed') return;
    if (this.standby && e.source === this.standby.contentWindow) {
      // The standby player only signs in (so the next song starts signed in) and says when it's ready.
      if (d.type === 'nostr') void this.answerNostr(d, this.standby);
      else if (d.type === 'ready') this.standbyReady = true;
      return;
    }
    if (e.source !== this.frame.contentWindow) return;
    this.heardFrame = true;
    if (d.type === 'stage') {
      const step = String(d.step ?? '');
      this.lastStep = step;
      if (step === 'no-play-button' || step === 'no-media' || step === 'start-not-signed-in') logWarn('tidal', `Embed: ${step}`);
      return;
    }
    if (d.type === 'nostr') { void this.answerNostr(d, this.frame); return; }
    if (d.type === 'login') {
      this.onLogin?.({ state: d.state === 'error' ? 'error' : 'pressing', message: typeof d.message === 'string' ? d.message : undefined });
      if (d.state === 'error') this.onNotice?.(`TIDAL sign-in: ${String(d.message ?? 'refused')}`);
      return;
    }
    if (d.type === 'ready') { this.ready = true; if (this.wantPlay) this.send('play'); return; }
    if (d.type !== 'media' || !this.events) return;
    const currentTime = Number(d.currentTime) || 0;
    const duration = Number(d.duration) || 0;
    const paused = d.paused === true;
    this.onMedia?.({ currentTime, duration, paused, signedIn: d.signedIn === true });
    if (duration > 0 && duration < 35 && this.expected && this.expected > 45 && !this.previewNoted) {
      this.previewNoted = true;
      this.onNotice?.('TIDAL is playing a 30-second preview: check that your Nostr key is added at account.tidal.com › Profile.');
    }
    if (d.event === 'ended') {
      if (this.ended) return;
      this.ended = true;
      if (this.heard < 1) { this.events.error('TIDAL\'s player stopped before the song started'); return; }
      this.events.ended();
      return;
    }
    if (!paused) {
      this.heard = Math.max(this.heard, currentTime);
      this.clearStart();
      if (!this.startNoted && currentTime > 0) {
        this.startNoted = true;
        logInfo('tidal', `Song started in ${((Date.now() - this.loadedAt) / 1000).toFixed(1)} s (${this.fromStandby ? 'loaded ahead' : 'loaded when asked'})`);
      }
    }
    const status = d.event === 'waiting' ? 'loading' : paused ? (this.wantPlay && d.event !== 'pause' ? 'loading' : 'paused') : 'playing';
    // A pause pressed inside TIDAL's player counts as the user's pause.
    if (d.event === 'pause' && this.wantPlay && currentTime > 0) this.wantPlay = false;
    this.events.state({ status, currentTime, ...(duration > 0 ? { duration } : {}) });
  }

  private async answerNostr(d: Record<string, unknown>, frame: HTMLIFrameElement | null) {
    const reply = (m: Record<string, unknown>) => frame?.contentWindow?.postMessage({ ump: 'tidal-embed-reply', id: d.id, ...m }, TIDAL_EMBED_ORIGIN);
    try {
      if (d.method === 'getPublicKey') reply({ result: (await this.key.publicKey()).hex });
      else if (d.method === 'signEvent') reply({ result: await this.key.signLogin(d.params) });
      else reply({ error: 'Not supported' });
    } catch (err) { reply({ error: err instanceof Error ? err.message : String(err) }); }
  }
}

const embedUrl = (id: string) => `${TIDAL_EMBED_ORIGIN}/tracks/${encodeURIComponent(id)}?disableAnalytics=true`;
