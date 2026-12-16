import { MIXCLOUD_WIDGET, isMixcloudTrack, mixcloudWidgetUrl, type Track } from '@ump/core';
import type { ExternalEvents, ExternalPlayer } from '../player/engine';
import { logWarn } from '../log/errorLog';
import { isStreamingOn } from '../backend/streamingSwitch';

export const MIXCLOUD_ORIGIN = new URL(MIXCLOUD_WIDGET).origin;

/** Parsed widget message: Mixcloud's widget posts JSON strings tagged {"mixcloud":"playerWidget"}. */
export type WidgetMessage =
  | { type: 'ready' | 'api' }
  | { type: 'event'; eventName: string; args: unknown[] }
  | { type: 'methodResponse'; methodId: number; value: unknown };

export function parseWidgetMessage(data: unknown): WidgetMessage | null {
  if (typeof data !== 'string' || !data.includes('"playerWidget"')) return null;
  let m: { mixcloud?: unknown; type?: unknown; data?: Record<string, unknown> };
  try { m = JSON.parse(data); } catch { return null; }
  if (!m || typeof m !== 'object' || m.mixcloud !== 'playerWidget') return null;
  if (m.type === 'ready' || m.type === 'api') return { type: m.type };
  const d = m.data;
  if (!d || typeof d !== 'object') return null;
  if (m.type === 'event' && typeof d.eventName === 'string') return { type: 'event', eventName: d.eventName, args: Array.isArray(d.args) ? d.args : [] };
  if (m.type === 'methodResponse' && typeof d.methodId === 'number') return { type: 'methodResponse', methodId: d.methodId, value: d.value };
  return null;
}

/** A mix that hasn't loaded within this time fails (private, removed, Select-only or not in this country). */
const READY_TIMEOUT = 20000;

/**
 * Plays Mixcloud mixes from our queue in Mixcloud's official widget player (both editions). Like TIDAL's embed it
 * plays out of sight: the iframe lives in one fixed, transparent element that follows the stage Now Playing or the
 * mini player gives it, and only the mix's cover shows. It talks to the widget with the widget API's own messages
 * (getApi, then method calls and events), without loading Mixcloud's script into the app. Seeking and volume work.
 */
export class MixcloudWidgetPlayer implements ExternalPlayer {
  readonly controlsVolume = true;
  private host: HTMLDivElement | null = null;
  private frame: HTMLIFrameElement | null = null;
  private stage: HTMLElement | null = null;
  private raf = 0;
  private events: ExternalEvents | null = null;
  private id: string | null = null;
  private ready = false;
  private wantPlay = false;
  private startAt = 0;
  private heard = 0;
  private ended = false;
  private duration: number | null = null;
  private volume = 1;
  private methodId = 0;
  private replies = new Map<number, (v: unknown) => void>();
  private readyTimer: ReturnType<typeof setTimeout> | null = null;
  private listener = (e: MessageEvent) => this.onMessage(e);

  constructor(private enabled: () => boolean = () => isStreamingOn('mixcloud')) {
    window.addEventListener('message', this.listener);
  }

  handles(t: Track) { return isMixcloudTrack(t) && this.enabled(); }

  attach(el: HTMLElement | null) {
    if (el === this.stage) return;
    this.stage = el;
    cancelAnimationFrame(this.raf);
    if (!el) { if (this.host) this.host.style.visibility = 'hidden'; return; }
    const host = this.ensureHost();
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
    this.ready = false;
    this.wantPlay = opts.autoplay;
    this.startAt = Math.max(0, Math.floor(opts.startAt ?? 0));
    this.heard = 0;
    this.ended = false;
    this.duration = track.durationSec ?? null;
    this.replies.clear();
    events.state({ status: opts.autoplay ? 'loading' : 'paused', currentTime: this.startAt, ...(this.duration ? { duration: this.duration } : {}) });
    this.ensureHost();
    if (this.frame) this.frame.src = mixcloudWidgetUrl(track.sourceId);
    this.clearReady();
    this.readyTimer = setTimeout(() => {
      this.readyTimer = null;
      if (this.ready || !this.events) return;
      const why = 'Mixcloud didn\'t load this mix (it may be private, removed, for subscribers only or not available here)';
      logWarn('mixcloud', why);
      this.events.error(why);
    }, READY_TIMEOUT);
  }

  play() {
    if (!this.id) return;
    this.wantPlay = true;
    if (this.ready) this.post('play');
    this.events?.state({ status: 'loading' });
  }

  pause() {
    this.wantPlay = false;
    if (this.ready) this.post('pause');
    this.events?.state({ status: 'paused' });
  }

  seek(sec: number) {
    const to = Math.max(0, Math.floor(sec));
    if (!this.ready) { this.startAt = to; return; }
    this.post('seek', to);
    this.events?.state({ currentTime: to });
  }

  stop() {
    this.clearReady();
    if (this.ready) this.post('pause');
    this.id = null;
    this.events = null;
    this.wantPlay = false;
    this.ready = false;
    if (this.frame) this.frame.src = 'about:blank';
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = muted ? 0 : Math.max(0, Math.min(1, volume));
    if (this.ready) this.post('setVolume', this.volume);
  }

  private clearReady() { if (this.readyTimer) { clearTimeout(this.readyTimer); this.readyTimer = null; } }

  private post(method: string, ...args: unknown[]): number {
    const id = ++this.methodId;
    this.frame?.contentWindow?.postMessage(JSON.stringify({ type: 'method', data: { methodId: id, methodName: method, args } }), MIXCLOUD_ORIGIN);
    return id;
  }

  private call(method: string): Promise<unknown> {
    return new Promise((resolve) => {
      const id = this.post(method);
      this.replies.set(id, resolve);
      setTimeout(() => { if (this.replies.delete(id)) resolve(undefined); }, 3000);
    });
  }

  private onMessage(e: MessageEvent) {
    if (e.origin !== MIXCLOUD_ORIGIN || !this.frame || e.source !== this.frame.contentWindow) return;
    const m = parseWidgetMessage(e.data);
    if (!m) return;
    if (m.type === 'ready') { this.frame.contentWindow?.postMessage(JSON.stringify({ type: 'getApi' }), MIXCLOUD_ORIGIN); return; }
    if (m.type === 'api') { if (!this.ready) this.onReady(); return; }
    if (m.type === 'methodResponse') { const r = this.replies.get(m.methodId); this.replies.delete(m.methodId); r?.(m.value); return; }
    if (m.type !== 'event' || !this.ready || !this.events) return;
    const ev = this.events;
    switch (m.eventName) {
      case 'progress': {
        const pos = Number(m.args[0]) || 0;
        const dur = Number(m.args[1]) || 0;
        if (dur > 0) this.duration = dur;
        this.heard = Math.max(this.heard, pos);
        ev.state({ currentTime: pos, ...(dur > 0 ? { duration: dur } : {}) });
        break;
      }
      case 'play': ev.state({ status: 'playing' }); break;
      case 'buffering': ev.state({ status: 'loading' }); break;
      case 'pause':
        // A pause pressed in the widget itself counts as the user's pause.
        if (this.wantPlay && this.heard > 0) this.wantPlay = false;
        ev.state({ status: this.wantPlay ? 'loading' : 'paused' });
        break;
      case 'ended':
        if (this.ended) return;
        this.ended = true;
        if (this.heard < 1) ev.error('Mixcloud stopped before the mix started');
        else ev.ended();
        break;
      case 'error': ev.error('Mixcloud couldn\'t play this mix'); break;
    }
  }

  private onReady() {
    this.ready = true;
    this.clearReady();
    this.post('setVolume', this.volume);
    void this.call('getDuration').then((d) => { if (typeof d === 'number' && d > 0 && this.events) { this.duration = d; this.events.state({ duration: d }); } });
    if (this.startAt > 0) this.post('seek', this.startAt);
    if (this.wantPlay) this.post('play');
  }

  private ensureHost() {
    if (this.host) return this.host;
    const host = document.createElement('div');
    host.className = 'yt-host tidal-host mixcloud-host';
    host.style.visibility = 'hidden';
    const f = document.createElement('iframe');
    f.allow = 'autoplay; encrypted-media';
    f.title = 'Mixcloud player';
    f.style.cssText = 'width:100%;height:100%;border:0';
    host.appendChild(f);
    document.body.appendChild(host);
    this.host = host;
    this.frame = f;
    return host;
  }
}
