import {
  isSpotifyTrack, isYouTubeTrack,
  createQueue, queueReducer, currentItem, peekNext, hasNext, hasPrevious,
  type QueueAction, type QueueState, type RepeatMode, type Track,
} from '@ump/core';
import { PlaybackEngine, type EngineState } from './engine';

export interface PlayerSnapshot {
  queue: QueueState;
  engine: EngineState;
  current: Track | null;
  canNext: boolean;
  canPrevious: boolean;
  /** Message for a track that was skipped because it failed to play. */
  notice: string | null;
  /** Recently played songs, newest first, without duplicates (persisted). */
  history: Track[];
}

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }

const STORAGE_KEY = 'ump.player.v1';
const HISTORY_KEY = 'ump.history.v1';
export const HISTORY_SIZE = 50;
/** "Previous" restarts the current track if we're further in than this. */
export const RESTART_THRESHOLD_SEC = 3;

/**
 * Glue between the pure queue reducer (@ump/core) and the PlaybackEngine.
 * Framework-agnostic; React subscribes via useSyncExternalStore.
 */
export class PlayerController {
  private queue: QueueState;
  private snapshot: PlayerSnapshot;
  private listeners = new Set<() => void>();
  private consecutiveErrors = 0;
  private notice: string | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private history: Track[] = [];
  /** App in the background / screen off: YouTube songs can't play then, so they're skipped. */
  private hidden = false;
  /** Songs that can only play while visible (YouTube); skipped in the background. */
  private visibleOnly = (t: Track | null | undefined) => Boolean(t && isYouTubeTrack(t) && this.engine.isExternal(t));

  constructor(readonly engine: PlaybackEngine, private storage: StorageLike | null = null, seed?: number) {
    this.queue = createQueue(seed);
    this.snapshot = this.build();
    engine.on('state', () => this.publish());
    engine.on('ended', () => this.onEnded());
    engine.on('error', (id, msg) => this.onError(id, msg));
    this.restore();
  }

  // ---------- subscription ----------
  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = () => this.snapshot;

  private build(): PlayerSnapshot {
    const cur = currentItem(this.queue);
    return { queue: this.queue, engine: this.engine.state, current: cur?.track ?? null, canNext: hasNext(this.queue), canPrevious: hasPrevious(this.queue) || this.engine.state.currentTime > RESTART_THRESHOLD_SEC, notice: this.notice, history: this.history };
  }

  private publish() {
    this.recordHistory();
    this.snapshot = this.build();
    for (const l of this.listeners) l();
  }

  // ---------- core transition ----------
  /**
   * Apply a queue action; if the current entry changed (or must restart), load it into
   * the engine. Then (re)arm gapless preload for whatever comes next.
   */
  private apply(action: QueueAction, opts: { autoplay?: boolean; forceReload?: boolean } = {}) {
    const before = currentItem(this.queue);
    this.queue = queueReducer(this.queue, action);
    if (this.hidden) this.skipExternal(action.type === 'previous' ? 'previous' : 'next');
    const after = currentItem(this.queue);

    if (!after) {
      this.engine.stop();
    } else if (before?.uid !== after.uid || opts.forceReload) {
      this.engine.load(after.track, { autoplay: opts.autoplay ?? true });
    }
    this.engine.preload(this.nextPlayable());
    this.persist();
    this.publish();
  }

  /** While hidden, move past songs only the (visible) external player can play. */
  private skipExternal(dir: 'next' | 'previous') {
    for (let guard = this.queue.order.length; guard > 0; guard--) {
      const cur = currentItem(this.queue);
      if (!cur || !this.visibleOnly(cur.track) || this.queue.ended) return;
      const more = dir === 'next' ? hasNext(this.queue) : hasPrevious(this.queue);
      if (!more) return;
      this.queue = queueReducer(this.queue, { type: dir });
    }
  }

  /**
   * Tell the player whether the app is visible. Going to the background while a YouTube song plays
   * pauses it (YouTube only plays visibly) and moves on to the next song our engine can play.
   */
  setHidden(hidden: boolean) {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    const cur = currentItem(this.queue);
    if (!hidden || !cur || !this.visibleOnly(cur.track)) { if (cur) this.engine.preload(this.nextPlayable()); return; }
    const wasPlaying = this.engine.state.status === 'playing' || this.engine.state.status === 'loading';
    this.engine.pause();
    if (!wasPlaying) return;
    const uid = cur.uid;
    this.flash('YouTube songs can\'t play with the screen off, so they were skipped. Use “Open in YouTube Music” to keep listening to them.');
    this.apply({ type: 'next' });
    if (currentItem(this.queue)?.uid === uid || this.visibleOnly(currentItem(this.queue)?.track)) this.engine.pause();
  }

  /** The next track to preload: while hidden, YouTube songs will be skipped, so look past them. */
  private nextPlayable(): Track | null {
    if (this.queue.ended) return null;
    if (!this.hidden) return peekNext(this.queue)?.track ?? null;
    let q = this.queue;
    for (let guard = q.order.length; guard > 0; guard--) {
      const n = peekNext(q)?.track;
      if (!n || !this.visibleOnly(n)) return n ?? null;
      q = queueReducer(q, { type: 'next', auto: true });
    }
    return null;
  }

  private onEnded() {
    this.consecutiveErrors = 0;
    const wasRepeatOne = this.queue.repeat === 'one';
    this.apply({ type: 'next', auto: true }, { forceReload: wasRepeatOne });
    if (this.queue.ended) { this.engine.finish(); this.publish(); }
  }

  private onError(_trackId: string, message: string) {
    const title = this.snapshot.current?.title ?? 'track';
    this.consecutiveErrors++;
    // Skip broken tracks, but don't spin forever if every source is down.
    if (this.consecutiveErrors < Math.max(1, this.queue.order.length) && hasNext(this.queue)) {
      this.flash(`Skipped "${title}": ${message}`);
      this.apply({ type: 'next' });
    } else {
      this.flash(`Can't play "${title}": ${message}`);
      this.publish();
    }
  }

  private flash(msg: string) {
    this.notice = msg;
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => { this.notice = null; this.publish(); }, 6000);
  }

  /** A song counts as played once it actually starts playing. */
  private recordHistory() {
    const cur = currentItem(this.queue)?.track;
    if (!cur || this.engine.state.status !== 'playing' || this.history[0]?.id === cur.id) return;
    this.history = [cur, ...this.history.filter((t) => t.id !== cur.id)].slice(0, HISTORY_SIZE);
    try { this.storage?.setItem(HISTORY_KEY, JSON.stringify(this.history)); } catch { /* storage full */ }
  }

  clearHistory() {
    this.history = [];
    try { this.storage?.setItem(HISTORY_KEY, '[]'); } catch { /* ignore */ }
    this.publish();
  }

  dismissNotice() { this.notice = null; this.publish(); }

  // ---------- public API ----------
  /**
   * Spotify songs play in the Spotify app, so they get a queue of their own: playing a Spotify song
   * plays only the Spotify songs of that list, and playing any other song leaves Spotify songs out.
   */
  playTracks(tracks: Track[], startIndex = 0) {
    this.consecutiveErrors = 0;
    const start = tracks[startIndex];
    if (start) {
      const spotify = isSpotifyTrack(start);
      const kept = tracks.filter((t) => isSpotifyTrack(t) === spotify);
      if (kept.length !== tracks.length) { startIndex = kept.indexOf(start); tracks = kept; }
    }
    this.apply({ type: 'set', tracks, startIndex }, { forceReload: true });
  }
  enqueue(tracks: Track[]) { const t = this.sameQueue(tracks); if (t.length) this.apply({ type: 'enqueue', tracks: t }, { autoplay: this.queue.order.length === 0 }); }
  playNext(tracks: Track[]) { const t = this.sameQueue(tracks); if (t.length) this.apply({ type: 'playNext', tracks: t }, { autoplay: this.queue.order.length === 0 }); }

  /** Only songs that can share the current queue (Spotify songs vs. everything else). */
  private sameQueue(tracks: Track[]): Track[] {
    const first = this.queue.items[0]?.track ?? tracks[0];
    if (!first) return tracks;
    const spotify = isSpotifyTrack(first);
    const kept = tracks.filter((t) => isSpotifyTrack(t) === spotify);
    if (kept.length < tracks.length) {
      this.flash(spotify
        ? 'Spotify songs play in their own queue, so other songs weren\'t added. Play one of them to start a new queue.'
        : 'Spotify songs play in their own queue, so they weren\'t added. Play a Spotify song to start a Spotify queue.');
      if (!kept.length) this.publish();
    }
    return kept;
  }
  remove(uid: string) { this.apply({ type: 'remove', uid }, { autoplay: this.engine.state.status === 'playing' || this.engine.state.status === 'loading' }); }
  /** Take every queue entry of these tracks out (songs removed from the library). */
  removeTracks(trackIds: Iterable<string>) {
    const ids = new Set(trackIds);
    for (const it of this.queue.items.filter((i) => ids.has(i.track.id))) this.remove(it.uid);
    if (this.history.some((t) => ids.has(t.id))) {
      this.history = this.history.filter((t) => !ids.has(t.id));
      try { this.storage?.setItem(HISTORY_KEY, JSON.stringify(this.history)); } catch { /* ignore */ }
      this.publish();
    }
  }
  /** Show a song's edited info in the queue and history without interrupting playback. */
  updateTrack(track: Track) {
    if (!this.queue.items.some((i) => i.track.id === track.id) && !this.history.some((t) => t.id === track.id)) return;
    this.queue = { ...this.queue, items: this.queue.items.map((i) => (i.track.id === track.id ? { ...i, track } : i)) };
    this.history = this.history.map((t) => (t.id === track.id ? track : t));
    try { this.storage?.setItem(HISTORY_KEY, JSON.stringify(this.history)); } catch { /* ignore */ }
    this.persist();
    this.publish();
  }
  move(from: number, to: number) { this.apply({ type: 'move', from, to }); }
  jump(uid: string) { this.consecutiveErrors = 0; this.apply({ type: 'jump', uid }, { forceReload: true }); }
  clear() { this.apply({ type: 'clear' }); }

  next() { this.consecutiveErrors = 0; this.apply({ type: 'next' }); }
  previous() {
    if (this.engine.state.currentTime > RESTART_THRESHOLD_SEC || !hasPrevious(this.queue)) {
      this.engine.seek(0);
      if (this.engine.state.status === 'paused') this.engine.play();
      return;
    }
    this.apply({ type: 'previous' });
  }

  toggle() {
    if (!this.snapshot.current) return;
    if (this.queue.ended) { this.queue = { ...this.queue, ended: false }; this.engine.play(); this.publish(); return; }
    this.engine.toggle();
  }
  play() { this.engine.play(); }
  pause() { this.engine.pause(); }
  seek(sec: number) { this.engine.seek(sec); }
  setVolume(v: number) { this.engine.setVolume(v); this.persist(); }
  setMuted(m: boolean) { this.engine.setMuted(m); this.persist(); }
  setShuffle(on: boolean) { this.apply({ type: 'setShuffle', shuffle: on }); }
  toggleShuffle() { this.setShuffle(!this.queue.shuffle); }
  setRepeat(r: RepeatMode) { this.apply({ type: 'setRepeat', repeat: r }); }
  cycleRepeat() { this.apply({ type: 'cycleRepeat' }); }

  // ---------- persistence (queue survives reloads; never autoplays on restore) ----------
  private persist() {
    if (!this.storage) return;
    try {
      const cur = currentItem(this.queue);
      const order = this.queue.order;
      const byUid = new Map(this.queue.items.map((i) => [i.uid, i.track]));
      this.storage.setItem(STORAGE_KEY, JSON.stringify({
        tracks: order.map((u) => byUid.get(u)),
        position: cur ? order.indexOf(cur.uid) : -1,
        shuffle: this.queue.shuffle, repeat: this.queue.repeat,
        volume: this.engine.state.volume, muted: this.engine.state.muted,
      }));
    } catch { /* storage full / unavailable */ }
  }

  private restore() {
    if (!this.storage) return;
    try {
      const h = JSON.parse(this.storage.getItem(HISTORY_KEY) ?? '[]');
      if (Array.isArray(h)) this.history = h.filter((t) => t && typeof t.id === 'string').slice(0, HISTORY_SIZE);
    } catch { /* corrupt history */ }
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return;
      const s = JSON.parse(raw) as { tracks: Track[]; position: number; shuffle: boolean; repeat: RepeatMode; volume: number; muted: boolean };
      if (typeof s.volume === 'number') this.engine.setVolume(s.volume);
      if (s.muted) this.engine.setMuted(true);
      // Restore saved play order verbatim (shuffle flag set after, without reshuffling).
      this.queue = queueReducer(this.queue, { type: 'set', tracks: s.tracks ?? [], startIndex: Math.max(0, s.position) });
      this.queue = { ...this.queue, shuffle: Boolean(s.shuffle), repeat: s.repeat ?? 'off' };
      const cur = currentItem(this.queue);
      if (cur) {
        this.engine.load(cur.track, { autoplay: false });
        this.engine.preload(peekNext(this.queue)?.track ?? null);
      }
      this.publish();
    } catch { /* corrupt state: start fresh */ }
  }
}
