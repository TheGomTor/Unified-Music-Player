import { isTidalTrack, type Track } from '@ump/core';
import type { ExternalEvents, ExternalPlayer } from '../player/engine';
import type { NostrKey } from './nostr';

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
  const signInSettled = () => !!sessionStorage.getItem('accessToken') || loginFailed
    || (!document.querySelector('.dialog--nostr') && loadedAt && Date.now() - loadedAt > 1500);
  const startPlay = () => {
    clearInterval(retry); tries = 0;
    const began = Date.now();
    const go = () => {
      if (!signInSettled() && Date.now() - began < 12000) { retry = setTimeout(go, 300); return; }
      kick();
    };
    go();
  };
  const kick = () => {
    command('play');
    retry = setInterval(() => {
      if ((media && !media.paused) || ++tries > 15) { clearInterval(retry); return; }
      command('play');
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
  let pressed = false, lastError = '';
  const look = () => {
    const btn = document.querySelector('nostr-login-button');
    const dialog = document.querySelector('.dialog--nostr');
    if (btn && dialog && !pressed && !sessionStorage.getItem('accessToken')) {
      pressed = true;
      send({ type: 'login', state: 'pressing' });
      setTimeout(() => btn.click(), 300);
    }
    const err = document.querySelector('.dialog--nostr p.error');
    if (err && err.textContent && err.textContent !== lastError) {
      lastError = err.textContent;
      loginFailed = true;
      send({ type: 'login', state: 'error', message: lastError });
    }
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true });
  document.addEventListener('DOMContentLoaded', () => { loadedAt = Date.now(); look(); send({ type: 'ready', signedIn: !!sessionStorage.getItem('accessToken') }); });
})();`;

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
    if (this.frame) this.frame.src = `${TIDAL_EMBED_ORIGIN}/tracks/${encodeURIComponent(track.sourceId)}?disableAnalytics=true`;
  }

  play() {
    if (!this.id) return;
    this.wantPlay = true;
    if (this.ready) this.send('play');
    this.events?.state({ status: 'loading' });
  }

  pause() {
    this.wantPlay = false;
    this.send('pause');
    this.events?.state({ status: 'paused' });
  }

  seek() { /* TIDAL's embed can't jump within a song */ }

  stop() {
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
    host.className = 'yt-host tidal-host';
    host.style.visibility = 'hidden';
    const f = document.createElement('iframe');
    f.allow = 'autoplay; encrypted-media';
    f.title = 'TIDAL player';
    f.style.cssText = 'width:100%;height:100%;border:0';
    host.appendChild(f);
    document.body.appendChild(host);
    this.host = host;
    this.frame = f;
    return host;
  }

  private onMessage(e: MessageEvent) {
    if (e.origin !== TIDAL_EMBED_ORIGIN || !this.frame || e.source !== this.frame.contentWindow) return;
    const d = e.data as Record<string, unknown> | null;
    if (!d || d.ump !== 'tidal-embed') return;
    if (d.type === 'nostr') { void this.answerNostr(d); return; }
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
    if (!paused) this.heard = Math.max(this.heard, currentTime);
    const status = d.event === 'waiting' ? 'loading' : paused ? (this.wantPlay && d.event !== 'pause' ? 'loading' : 'paused') : 'playing';
    // A pause pressed inside TIDAL's player counts as the user's pause.
    if (d.event === 'pause' && this.wantPlay && currentTime > 0) this.wantPlay = false;
    this.events.state({ status, currentTime, ...(duration > 0 ? { duration } : {}) });
  }

  private async answerNostr(d: Record<string, unknown>) {
    const reply = (m: Record<string, unknown>) => this.frame?.contentWindow?.postMessage({ ump: 'tidal-embed-reply', id: d.id, ...m }, TIDAL_EMBED_ORIGIN);
    try {
      if (d.method === 'getPublicKey') reply({ result: (await this.key.publicKey()).hex });
      else if (d.method === 'signEvent') reply({ result: await this.key.signLogin(d.params) });
      else reply({ error: 'Not supported' });
    } catch (err) { reply({ error: err instanceof Error ? err.message : String(err) }); }
  }
}
