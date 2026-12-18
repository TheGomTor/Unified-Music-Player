import {
  isSpotifyTrack, isYouTubeTrack, listenOutcome, playThreshold, type ListenOutcome, type ListenInfo,
  createQueue, queueReducer, currentItem, peekNext, hasNext, hasPrevious,
  type QueueAction, type QueueState, type RepeatMode, type Track, isRadioTrack, type OnAir,
  plainError, plainSongError,
} from '@ump/core';
import { PlaybackEngine, type EngineState } from './engine';
import { logError, logInfo, logWarn } from '../log/errorLog';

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
  /** Sleep timer: stops at `endsAt` (ms since epoch), or after the current song. Null when off. */
  sleep: SleepState | null;
  /** Endless radio: similar library songs are added before the queue runs out. */
  endless: boolean;
  /** The song a radio station says is on air (only while that station is current). */
  onAir: OnAir | null;
}

export type SleepState = { endsAt: number; endOfTrack: false } | { endsAt: null; endOfTrack: true };
/** The sleep timer fades the music out over this many seconds before stopping. */
export const SLEEP_FADE_SEC = 10;

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }

const STORAGE_KEY = 'ump.player.v1';
/** Waits between tries when a station's connection drops (about a minute in all). */
const STATION_RETRY_SEC = [2, 5, 10, 15, 15, 15];
/** YouTube player errors a different upload of the same song can get around (blocked outside YouTube, removed). */
const BLOCKED_VIDEO = /doesn't allow this video to play outside YouTube|was removed or made private|can't be played in the embedded player/;
const HISTORY_KEY = 'ump.history.v1';
const ENDLESS_KEY = 'ump.endless.v1';
/** Endless radio asks for more songs once fewer than this many are left after the current one. */
const RADIO_LOW_WATER = 2;
/** Songs added by endless radio at a time. */
const RADIO_BATCH = 10;
export type RadioSource = (seeds: Track[], exclude: string[], count: number) => Promise<Track[]>;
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
  /**
   * From start-up until a song actually plays: a song that fails then (e.g. the saved song from before the app was
   * closed) is skipped without a notice. `wantPlay` is whether playback was asked for, so a skip at start-up
   * doesn't start music by itself.
   */
  private quietErrors = false;
  /** The saved song is waiting for the library to load before it's handed to the player (see the constructor). */
  private restoring = false;
  private wantPlay = false;
  private notice: string | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private history: Track[] = [];
  /** App in the background / screen off: YouTube songs can't play then, so they're skipped. */
  /** The app is in the background (or the screen is off). */
  private appHidden = false;
  /** Android Auto is connected: the phone's screen isn't what the user looks at, so YouTube songs can't play. */
  private inCar = false;
  /** Tunebridge 2: YouTube songs play in the background too, so nothing is ever "hidden" from them. */
  private backgroundVideo = false;
  private get hidden() { return !this.backgroundVideo && (this.appHidden || this.inCar); }
  /** The YouTube song paused because the screen went off: it continues when the screen comes back. */
  private resumeOnWake: string | null = null;
  /** Songs that can only play while visible (YouTube); skipped in the background. */
  private sleep: SleepState | null = null;
  private sleepTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * Play counting (Last.fm's rule, core listenOutcome): seconds actually heard of the current song.
   * A play is reported as soon as the threshold is reached; a skip when the user moves on before it.
   */
  private listen: { track: Track; heard: number; lastPos: number | null; counted: boolean; startedAt: number } | null = null;
  /** The user asked for another song (next, previous, tapped one): leaving the current one early is a skip. */
  private movedOn = false;
  /** Called with each counted play or skip (the app saves it through the backend). */
  /** Where to start a song instead of the beginning (podcast episodes resume where you stopped). */
  resumeAt: ((t: Track) => number | undefined) | null = null;
  onListen: ((trackId: string, outcome: ListenOutcome, info: ListenInfo) => void) | null = null;
  private endless = false;
  private radioSource: RadioSource | null = null;
  private radioPending = false;
  private visibleOnly = (t: Track | null | undefined) => Boolean(t && isYouTubeTrack(t) && this.engine.isExternal(t));
  /** While casting: which songs the device can play (others are skipped); null when not casting. */
  private casting: ((t: Track) => boolean) | null = null;
  /** Songs to move past right now: YouTube while hidden, and songs the cast device can't play. */
  private blocked = (t: Track | null | undefined) => Boolean(t && ((this.hidden && this.visibleOnly(t)) || (this.casting && !this.casting(t))));

  private onAir: OnAir | null = null;
  private onAirFor: string | null = null;
  /** Reconnecting a station whose connection dropped: tries so far and the waiting timer. */
  private stationRetry: { id: string; tries: number; timer: ReturnType<typeof setTimeout> | null } | null = null;

  /**
   * @param ready resolves once the backend's library is loaded. The saved song is only handed to the player then: before
   * that the phone doesn't know the song yet, so its address isn't there and it would fail and be skipped at start-up.
   */
  constructor(readonly engine: PlaybackEngine, private storage: StorageLike | null = null, seed?: number, private ready?: Promise<unknown>) {
    this.queue = createQueue(seed);
    this.snapshot = this.build();
    engine.on('state', (st) => {
      if (st.status === 'playing') {
        this.quietErrors = false;
        if (this.stationRetry && this.stationRetry.tries > 0 && this.stationRetry.id === this.snapshot.current?.id) { this.stationRetry = null; this.notice = null; }
      }
      this.trackListen(st);
      if (this.appHidden && this.onlyProgress(st)) this.publishQuietly(); else this.publish();
    });
    engine.on('ended', () => this.onEnded());
    engine.on('error', (id, msg) => this.onError(id, msg));
    this.restore();
    this.snapshot = this.build();
  }

  // ---------- subscription ----------
  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = () => this.snapshot;

  private build(): PlayerSnapshot {
    const cur = currentItem(this.queue);
    return { queue: this.queue, engine: this.engine.state, current: cur?.track ?? null, canNext: hasNext(this.queue), canPrevious: hasPrevious(this.queue) || this.engine.state.currentTime > RESTART_THRESHOLD_SEC, notice: this.notice, onAir: cur && this.onAirFor === cur.track.id ? this.onAir : null, history: this.hiddenProviders.size ? this.history.filter((t) => !this.hiddenProviders.has(t.providerId)) : this.history, sleep: this.sleep, endless: this.endless };
  }

  private publish() {
    this.recordHistory();
    this.snapshot = this.build();
    this.notifiedAt = this.now();
    for (const l of this.listeners) l();
  }

  /**
   * While the app is out of sight (screen off, another app in front) the screen needn't follow every progress tick, which
   * redraws the player about 4 times a second: only the position moved, so listeners hear about it at most every 5 s (the
   * lock-screen progress, widget and car still get it). Anything else (play/pause, a new song, an error) goes out at once.
   */
  private notifiedAt = 0;
  now: () => number = () => Date.now();
  static readonly QUIET_PROGRESS_MS = 5000;
  private onlyProgress(st: EngineState): boolean {
    const a = this.snapshot.engine;
    return a.status === st.status && a.trackId === st.trackId && a.error === st.error && a.volume === st.volume && a.muted === st.muted;
  }
  private publishQuietly() {
    if (this.now() - this.notifiedAt >= PlayerController.QUIET_PROGRESS_MS) { this.publish(); return; }
    this.snapshot = this.build();
  }

  // ---------- core transition ----------
  /**
   * Apply a queue action; if the current entry changed (or must restart), load it into
   * the engine. Then (re)arm gapless preload for whatever comes next.
   */
  private apply(action: QueueAction, opts: { autoplay?: boolean; forceReload?: boolean } = {}) {
    const before = currentItem(this.queue);
    this.queue = queueReducer(this.queue, action);
    if ((this.hidden || this.casting) && this.skipExternal(action.type === 'previous' ? 'previous' : 'next') && this.casting && !this.hidden) {
      this.flash('Spotify and YouTube songs can\'t be cast, so they\'re skipped.');
    }
    const after = currentItem(this.queue);
    if (before?.uid !== after?.uid || opts.forceReload) this.endListen(this.movedOn);
    this.movedOn = false;

    if (!after) {
      this.engine.stop();
    } else if (before?.uid !== after.uid || opts.forceReload) {
      this.wantPlay = opts.autoplay ?? true;
      this.engine.load(after.track, { autoplay: this.wantPlay, startAt: this.resumeAt?.(after.track) });
    }
    this.engine.preload(this.nextPlayable());
    this.persist();
    this.publish();
    this.topUpRadio();
  }

  // ---------- endless radio ----------

  /** Where endless radio gets its songs (the backend's radio). */
  setRadioSource(fn: RadioSource | null) { this.radioSource = fn; this.topUpRadio(); }

  setEndless(on: boolean) {
    if (this.endless === on) return;
    this.endless = on;
    try { this.storage?.setItem(ENDLESS_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
    this.publish();
    this.topUpRadio();
  }

  /**
   * With endless on, ask for similar songs when the queue is about to run out (fewer than two left).
   * Repeat keeps its own meaning: with repeat on, the queue loops instead. If the queue already ended
   * while waiting, the first new song starts.
   */
  private topUpRadio() {
    if (!this.endless || !this.radioSource || this.radioPending || this.queue.repeat !== 'off') return;
    const cur = currentItem(this.queue);
    // A radio station or podcast episode has nothing like it in the library to pick from.
    if (!cur || cur.track.providerId === 'radio' || cur.track.providerId === 'podcast') return;
    const idx = this.queue.order.indexOf(cur.uid);
    const left = this.queue.ended ? 0 : this.queue.order.length - 1 - idx;
    if (left >= RADIO_LOW_WATER) return;
    const byUid = new Map(this.queue.items.map((i) => [i.uid, i.track]));
    const seeds = this.queue.order.slice(Math.max(0, idx - 4), idx + 1).map((u) => byUid.get(u)).filter((t): t is Track => Boolean(t));
    // Leave out what's still to come and what was heard lately; songs from earlier in the queue may come back.
    const upcoming = this.queue.order.slice(idx).map((u) => byUid.get(u)?.id).filter((x): x is string => Boolean(x));
    const recent = [...new Set([...upcoming, ...this.history.slice(0, 10).map((t) => t.id)])];
    const src = this.radioSource;
    this.radioPending = true;
    src(seeds, recent, RADIO_BATCH)
      // A small library may have nothing left: then only the upcoming songs are left out.
      .then((tracks) => (tracks.length || recent.length === upcoming.length ? tracks : src(seeds, upcoming, RADIO_BATCH)))
      .then((tracks) => {
      this.radioPending = false;
      if (!this.endless) return;
      const cur2 = currentItem(this.queue);
      const at = cur2 ? this.queue.order.indexOf(cur2.uid) : -1;
      const ahead = new Set(this.queue.order.slice(Math.max(0, at)).map((u) => this.queue.items.find((i) => i.uid === u)?.track.id));
      const fresh = tracks.filter((t) => !ahead.has(t.id) && !this.hiddenProviders.has(t.providerId));
      if (!fresh.length) return;
      const wasEnded = this.queue.ended;
      const before = new Set(this.queue.items.map((i) => i.uid));
      this.queue = queueReducer(this.queue, { type: 'enqueue', tracks: fresh });
      const first = this.queue.items.find((i) => !before.has(i.uid));
      if (wasEnded && first) {
        this.apply({ type: 'jump', uid: first.uid }, { forceReload: true });
        return;
      }
      this.engine.preload(this.nextPlayable());
      this.persist();
      this.publish();
    }).catch(() => { this.radioPending = false; });
  }

  /** While hidden, move past songs only the (visible) external player can play. */
  private skipExternal(dir: 'next' | 'previous'): boolean {
    let skipped = false;
    for (let guard = this.queue.order.length; guard > 0; guard--) {
      const cur = currentItem(this.queue);
      if (!cur || !this.blocked(cur.track) || this.queue.ended) return skipped;
      const more = dir === 'next' ? hasNext(this.queue) : hasPrevious(this.queue);
      if (!more) return skipped;
      this.queue = queueReducer(this.queue, { type: dir });
      skipped = true;
    }
    return skipped;
  }

  /**
   * A cast device connected (pred = which songs it can play) or the session ended (null). The current song moves
   * over at the same spot: to the device, playing if it was, or back to the phone, paused. A current song the device
   * can't play is skipped.
   */
  setCasting(pred: ((t: Track) => boolean) | null) {
    this.casting = pred;
    const cur = currentItem(this.queue);
    if (!cur) return;
    const st = this.engine.state;
    const playing = st.status === 'playing' || st.status === 'loading';
    if (pred && !pred(cur.track)) {
      this.engine.pause();
      this.flash(`"${cur.track.title}" can't be cast, so it was skipped.`);
      this.apply({ type: 'next' }, { autoplay: playing });
      return;
    }
    this.wantPlay = pred ? playing : false;
    this.engine.load(cur.track, { autoplay: this.wantPlay, startAt: st.currentTime || undefined });
    this.engine.preload(this.nextPlayable());
    this.publish();
  }

  /**
   * Tell the player whether the app is visible. Going to the background while a YouTube song plays
   * pauses it (YouTube only plays visibly) and moves on to the next song our engine can play. When the
   * screen merely went off (power button), the song is paused instead and continues when the phone wakes.
   */
  /** Tunebridge 2: let YouTube songs keep playing with the app hidden, the screen off or in the car. */
  setBackgroundVideo(on: boolean) {
    if (this.backgroundVideo === on) return;
    const before = this.hidden;
    this.backgroundVideo = on;
    if (before !== this.hidden) this.hiddenChanged('background');
  }

  setHidden(hidden: boolean, opts: { screenOff?: boolean } = {}) {
    if (this.appHidden === hidden) return;
    const before = this.hidden;
    this.appHidden = hidden;
    if (before !== this.hidden) this.hiddenChanged(opts.screenOff ? 'screenOff' : 'background');
    if (!hidden) this.publish(); // back in sight: show the current position at once
  }

  /**
   * Android Auto connected or disconnected. In the car YouTube songs are skipped like in the background
   * (they need a visible video, which Android Auto doesn't allow while driving).
   */
  setInCar(on: boolean) {
    if (this.inCar === on) return;
    const before = this.hidden;
    this.inCar = on;
    if (before !== this.hidden) this.hiddenChanged('car');
  }

  private hiddenChanged(why: 'background' | 'screenOff' | 'car') {
    const hidden = this.hidden;
    const cur = currentItem(this.queue);
    if (!hidden) {
      const resume = this.resumeOnWake;
      this.resumeOnWake = null;
      if (cur && resume === cur.uid && this.engine.state.status === 'paused') this.engine.play();
    }
    if (!hidden || !cur || !this.visibleOnly(cur.track)) { if (cur) this.engine.preload(this.nextPlayable()); return; }
    const wasPlaying = this.engine.state.status === 'playing' || this.engine.state.status === 'loading';
    this.engine.pause();
    if (!wasPlaying) return;
    if (why === 'screenOff') { this.resumeOnWake = cur.uid; return; }
    const uid = cur.uid;
    this.flash(why === 'car'
      ? 'YouTube songs can\'t play in the car, so they\'re skipped.'
      : 'YouTube songs can\'t play with the screen off, so they were skipped. Use “Open in YouTube Music” to keep listening to them.');
    this.apply({ type: 'next' });
    if (currentItem(this.queue)?.uid === uid || this.visibleOnly(currentItem(this.queue)?.track)) this.engine.pause();
  }

  /** The song that plays next, as far as is known now (for fetching its cover early). */
  upNext(): Track | null { return this.nextPlayable(); }

  /** The next track to preload: while hidden, YouTube songs will be skipped, so look past them. */
  private nextPlayable(): Track | null {
    if (this.queue.ended) return null;
    if (!this.hidden && !this.casting) return peekNext(this.queue)?.track ?? null;
    let q = this.queue;
    for (let guard = q.order.length; guard > 0; guard--) {
      const n = peekNext(q)?.track;
      if (!n || !this.blocked(n)) return n ?? null;
      q = queueReducer(q, { type: 'next', auto: true });
    }
    return null;
  }

  // ---------- play counting ----------

  private trackListen(st: EngineState) {
    if (!st.trackId) return;
    if (this.listen?.track.id !== st.trackId) {
      const cur = currentItem(this.queue)?.track;
      // A radio station is live: it never counts as a play or a skip.
      if (!cur || cur.id !== st.trackId || cur.providerId === 'radio') return;
      this.listen = { track: cur, heard: 0, lastPos: null, counted: false, startedAt: Date.now() };
    }
    const l = this.listen;
    const pos = st.currentTime;
    // Only steady progress counts: seeking (a jump) or going back adds nothing. Externals report less often.
    if (st.status === 'playing' && l.lastPos != null) {
      const d = pos - l.lastPos;
      if (d > 0 && d <= 10) l.heard += d;
    }
    l.lastPos = pos;
    const threshold = playThreshold(st.duration ?? l.track.durationSec);
    if (!l.counted && threshold != null && l.heard >= threshold) {
      l.counted = true;
      this.onListen?.(l.track.id, 'play', listenInfo(l));
    }
  }

  /** The current song is left: a skip if the user moved on before it counted as played. */
  private endListen(movedOn: boolean) {
    const l = this.listen;
    this.listen = null;
    if (!l || l.counted) return;
    const outcome = listenOutcome(l.heard, this.engine.state.duration ?? l.track.durationSec, movedOn);
    if (outcome) this.onListen?.(l.track.id, outcome, listenInfo(l));
  }

  private onEnded() {
    // A live station never ends by itself: its connection dropped.
    if (this.retryStation('the station stopped sending')) return;
    this.consecutiveErrors = 0;
    const wasRepeatOne = this.queue.repeat === 'one';
    if (this.sleep?.endOfTrack) {
      // Sleep timer "end of song": move to the next song but don't start it.
      this.clearSleep();
      this.apply({ type: 'next', auto: true }, { forceReload: wasRepeatOne, autoplay: false });
      if (this.queue.ended) this.engine.finish();
      this.publish();
      return;
    }
    this.apply({ type: 'next', auto: true }, { forceReload: wasRepeatOne });
    if (this.queue.ended) { this.engine.finish(); this.publish(); }
  }

  /** Asked after a song fails: a source's own reason (e.g. the phone's SoundCloud proxy), logged under its area. */
  explainError?: (trackId: string) => Promise<{ area: string; reason: string } | null> | null;

  /**
   * Another playable copy of a YouTube song its owner won't let play outside YouTube (or that was removed), or null.
   * The caller also moves likes and playlist places to it.
   */
  findReplacement?: (track: Track) => Promise<Track | null>;
  private replaceTried = new Set<string>();

  /** Swaps every queue entry of `from` for `to` and plays it where `from` was. */
  private swapIn(from: Track, to: Track) {
    this.queue = { ...this.queue, items: this.queue.items.map((i) => (i.track.id === from.id ? { ...i, track: to } : i)) };
    this.history = this.history.map((t) => (t.id === from.id ? to : t));
    try { this.storage?.setItem(HISTORY_KEY, JSON.stringify(this.history)); } catch { /* ignore */ }
    this.persist();
    const cur = this.queue.items.find((i) => i.uid === this.queue.order[this.queue.position]);
    if (cur && cur.track.id === to.id) this.engine.load(to, { autoplay: this.wantPlay });
    this.publish();
  }

  private onError(_trackId: string, message: string) {
    const cur = this.snapshot.current;
    if (!this.quietErrors && this.retryStation(message)) return;
    const title = cur?.title ?? 'track';
    logError('playback', `${title}${cur ? ` – ${cur.artist} (${cur.providerId})` : ''}: ${message}${this.quietErrors ? ' (skipped quietly at start-up)' : ''}`, _trackId);
    const why = this.explainError?.(_trackId);
    if (why) void why.then((w) => { if (w) logError(w.area, `${title}: ${w.reason}`, _trackId); }, () => {});
    if (cur && cur.id === _trackId && this.findReplacement && cur.providerId === 'youtube' && BLOCKED_VIDEO.test(message) && !this.replaceTried.has(cur.id)) {
      this.replaceTried.add(cur.id);
      const quiet = this.quietErrors;
      if (!quiet) { this.notice = `"${title}" can't play here. Looking for another copy…`; this.publish(); }
      this.findReplacement(cur).then((r) => {
        if (this.snapshot.current?.id !== cur.id) return; // the user moved on meanwhile
        if (r) {
          logInfo('playback', `${title}: playing another copy (${r.id}) instead of the blocked ${cur.id}`, cur.id);
          if (!quiet) this.flash(`Playing another copy of "${title}".`);
          this.swapIn(cur, r);
        } else {
          if (this.notice?.startsWith(`"${title}" can't play here`)) this.notice = null;
          this.failed(cur, message);
        }
      }, (e: unknown) => {
        logWarn('playback', `${title}: couldn't look for another copy: ${e instanceof Error ? e.message : String(e)}`, cur.id);
        if (this.snapshot.current?.id === cur.id) this.failed(cur, message);
      });
      return;
    }
    this.failed(cur, message);
  }

  /** Moves on from a song that couldn't play (or says so when nothing else can). */
  private failed(cur: Track | null | undefined, message: string) {
    const title = cur?.title ?? 'track';
    this.consecutiveErrors++;
    const canSkip = this.consecutiveErrors < Math.max(1, this.queue.order.length) && hasNext(this.queue);
    if (this.quietErrors) {
      // Just after start-up: move on quietly, playing only if playback was asked for.
      if (canSkip) this.apply({ type: 'next' }, { autoplay: this.wantPlay });
      else this.publish();
      return;
    }
    // Skip broken tracks, but don't spin forever if every source is down.
    // In plain words, by where the song comes from; the exact message is in the error log above.
    const plain = cur ? plainSongError(message, cur.providerId) : plainError(message).text;
    if (canSkip) {
      this.flash(`Skipped "${title}". ${plain}`);
      this.apply({ type: 'next' });
    } else {
      this.flash(`Can't play "${title}". ${plain}`);
      this.publish();
    }
  }

  /**
   * A station that drops while it should be playing is connected again after 2, 5, 10, 15, 15 and 15 s
   * (about a minute); then it stops with a message. Nothing else in the queue starts meanwhile.
   */
  private retryStation(message: string): boolean {
    const cur = this.snapshot.current;
    if (!cur || !isRadioTrack(cur) || !this.wantPlay) return false;
    let r = this.stationRetry;
    if (!r || r.id !== cur.id) r = this.stationRetry = { id: cur.id, tries: 0, timer: null };
    if (r.timer) return true;
    if (r.tries >= STATION_RETRY_SEC.length) {
      logError('playback', `${cur.title} (radio): couldn't reconnect: ${message}`, cur.id);
      this.stationRetry = null;
      this.wantPlay = false;
      this.engine.pause();
      this.flash(`Couldn't reconnect to "${cur.title}". Check your connection and press play to try again.`);
      this.publish();
      return true;
    }
    if (r.tries === 0) logWarn('playback', `${cur.title} (radio): connection dropped (${message}), reconnecting`);
    const wait = STATION_RETRY_SEC[r.tries++];
    this.notice = `Reconnecting to "${cur.title}"…`;
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    const retry = r;
    retry.timer = setTimeout(() => {
      retry.timer = null;
      const now = this.snapshot.current;
      if (this.stationRetry !== retry || !now || now.id !== retry.id || !this.wantPlay) return;
      this.engine.load(now, { autoplay: true });
    }, wait * 1000);
    this.publish();
    return true;
  }

  private stopStationRetry() {
    if (this.stationRetry?.timer) clearTimeout(this.stationRetry.timer);
    if (this.stationRetry && this.notice?.startsWith('Reconnecting')) this.notice = null;
    this.stationRetry = null;
  }

  /** What a station says is on air (from its stream), for the station with this track id. */
  setOnAir(trackId: string, onAir: OnAir | null) {
    this.onAir = onAir;
    this.onAirFor = onAir ? trackId : null;
    this.publish();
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
  /** Shows a short message (e.g. from a player of another service). */
  showNotice(msg: string) { logWarn('player', msg); this.flash(msg); this.publish(); }

  // ---------- public API ----------
  /** The user started playback: from now on a failing song is reported (quiet skipping is only for the restored song). */
  private userStarted() { this.quietErrors = false; this.consecutiveErrors = 0; this.stopStationRetry(); }
  /** Songs heard lately (Recently played), which a shuffle puts towards the end. */
  private recentIds(): string[] { return this.history.map((t) => t.id); }
  /** Shuffle: a new smart order every time, starting on a song not heard lately. */
  shuffleTracks(tracks: Track[]) {
    if (!tracks.length) return;
    this.userStarted();
    this.movedOn = true;
    if (!this.queue.shuffle) this.queue = { ...this.queue, shuffle: true };
    this.apply({ type: 'set', tracks, shuffleStart: true, recent: this.recentIds() }, { forceReload: true });
  }
  playTracks(tracks: Track[], startIndex = 0) {
    this.userStarted();
    this.movedOn = true;
    this.apply({ type: 'set', tracks, startIndex }, { forceReload: true });
  }
  enqueue(tracks: Track[]) { if (tracks.length) this.apply({ type: 'enqueue', tracks }, { autoplay: this.queue.order.length === 0 }); }
  playNext(tracks: Track[]) { if (tracks.length) this.apply({ type: 'playNext', tracks }, { autoplay: this.queue.order.length === 0 }); }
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
  private hiddenProviders = new Set<string>();
  /**
   * Streaming services switched off in Settings: their songs leave the queue and are left out of Recently played
   * (kept there, so they come back when switched on).
   */
  setHiddenProviders(ids: Iterable<string>) {
    this.hiddenProviders = new Set(ids);
    for (const it of this.queue.items.filter((i) => this.hiddenProviders.has(i.track.providerId))) this.remove(it.uid);
    this.publish();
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
  jump(uid: string) { this.userStarted(); this.movedOn = true; this.apply({ type: 'jump', uid }, { forceReload: true }); }
  clear() { this.apply({ type: 'clear' }); }

  next() { this.userStarted(); this.movedOn = true; this.apply({ type: 'next' }); }
  previous() {
    this.quietErrors = false;
    if (this.engine.state.currentTime > RESTART_THRESHOLD_SEC || !hasPrevious(this.queue)) {
      // Starting the song over: a new listen (the earlier one counts only if it was a play).
      this.endListen(false);
      this.engine.seek(0);
      if (this.engine.state.status === 'paused') this.engine.play();
      return;
    }
    this.movedOn = true;
    this.apply({ type: 'previous' });
  }

  /**
   * Whether play / next / previous would land on a song that only plays visibly (YouTube), so a
   * home-screen widget button opens the app (and its floating window) for it instead of skipping it.
   */
  landsOnVisibleOnly(kind: 'play' | 'next' | 'previous'): boolean {
    const cur = currentItem(this.queue);
    if (!cur) return false;
    if (kind === 'play') return this.visibleOnly(cur.track);
    if (kind === 'previous' && (this.engine.state.currentTime > RESTART_THRESHOLD_SEC || !hasPrevious(this.queue))) return this.visibleOnly(cur.track);
    if (kind === 'next' && (this.queue.ended || !hasNext(this.queue))) return false;
    return this.visibleOnly(currentItem(queueReducer(this.queue, { type: kind }))?.track);
  }

  toggle() {
    this.resumeOnWake = null;
    if (!this.snapshot.current) return;
    if (this.queue.ended) { this.queue = { ...this.queue, ended: false }; this.wantPlay = true; this.engine.play(); this.publish(); return; }
    this.wantPlay = this.engine.state.status !== 'playing' && this.engine.state.status !== 'loading';
    if (this.wantPlay) this.quietErrors = false;
    // Still waiting for the library: the saved song starts playing once it's handed over (it reads wantPlay).
    if (this.restoring) { this.publish(); return; }
    this.engine.toggle();
  }
  play() { this.resumeOnWake = null; this.wantPlay = true; this.quietErrors = false; if (!this.restoring) this.engine.play(); }
  pause() { this.resumeOnWake = null; this.wantPlay = false; this.stopStationRetry(); this.engine.pause(); }
  seek(sec: number) { this.engine.seek(sec); }
  /** Whether the current song can be jumped within (not TIDAL songs in TIDAL's embed). */
  canSeek(track: Track | null | undefined = this.snapshot.current) { return this.engine.canSeek(track); }
  // ---------- sleep timer ----------
  /** Stop after `minutes`, or at the end of the current song; null turns it off. */
  setSleepTimer(opt: { minutes: number } | { endOfTrack: true } | null) {
    this.clearSleep();
    if (opt && 'minutes' in opt && opt.minutes > 0) {
      this.sleep = { endsAt: Date.now() + opt.minutes * 60_000, endOfTrack: false };
      this.sleepTimer = setInterval(() => this.tickSleep(), 1000);
    } else if (opt && 'endOfTrack' in opt) {
      this.sleep = { endsAt: null, endOfTrack: true };
      this.engine.crossfadeBlocked = true;
    }
    this.publish();
  }

  private tickSleep() {
    const s = this.sleep;
    if (!s || s.endsAt === null) return;
    const left = (s.endsAt - Date.now()) / 1000;
    if (left > SLEEP_FADE_SEC) return;
    if (left > 0) { this.engine.setMasterFade(left / SLEEP_FADE_SEC); return; }
    this.resumeOnWake = null;
    this.engine.pause();
    this.clearSleep();
    this.publish();
  }

  private clearSleep() {
    if (this.sleepTimer) clearInterval(this.sleepTimer);
    this.sleepTimer = null;
    if (this.sleep?.endOfTrack) this.engine.crossfadeBlocked = false;
    if (this.sleep) this.engine.setMasterFade(1);
    this.sleep = null;
  }

  setVolume(v: number) { this.engine.setVolume(v); this.persist(); }
  setMuted(m: boolean) { this.engine.setMuted(m); this.persist(); }
  setShuffle(on: boolean) { this.apply({ type: 'setShuffle', shuffle: on, recent: this.recentIds() }); }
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
    try { this.endless = this.storage.getItem(ENDLESS_KEY) === '1'; } catch { /* unavailable */ }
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
        this.quietErrors = true;
        this.wantPlay = false;
        const start = () => {
          this.restoring = false;
          // Something else was started meanwhile: that load already happened.
          if (currentItem(this.queue)?.uid !== cur.uid) return;
          this.engine.load(cur.track, { autoplay: this.wantPlay, startAt: this.resumeAt?.(cur.track) });
          this.engine.preload(peekNext(this.queue)?.track ?? null);
        };
        if (this.ready) {
          this.restoring = true;
          this.ready.then(start, start);
        } else start();
      }
      this.publish();
    } catch { /* corrupt state: start fresh */ }
  }
}

/** What a listen tells the backend: when it started and the song (it may not be in the library, e.g. a YouTube search result). */
function listenInfo(l: { track: Track; startedAt: number }): ListenInfo {
  const t = l.track;
  return { startedAt: l.startedAt, title: t.title, artist: t.artist, album: t.album ?? null, albumArtist: t.albumArtist ?? null, durationSec: t.durationSec ?? null };
}
