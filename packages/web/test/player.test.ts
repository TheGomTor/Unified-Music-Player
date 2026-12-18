import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Track } from '@ump/core';
import { PlaybackEngine, describeMediaError, mediaErrorDetails, type ExternalPlayer, type ExternalEvents } from '../src/player/engine';
import { PlayerController, type StorageLike } from '../src/player/controller';
import { FakeAudio } from './fake-audio';

const tr = (id: string, providerId = id.startsWith('L') ? 'local' : 'mock'): Track => ({
  id: `${providerId}:${id}`, providerId, sourceId: id, kind: providerId === 'local' ? 'local' : 'streaming',
  title: id, artist: 'A', album: 'B', durationSec: 100, hasArtwork: false,
});
const url = (t: Track) => `/s/${t.id}`;
const flush = () => new Promise((r) => setTimeout(r, 0));

let engine: PlaybackEngine;
let player: PlayerController;
const active = () => FakeAudio.all.find((a) => !a.paused) ?? null;

beforeEach(() => {
  FakeAudio.reset();
  vi.useRealTimers();
  engine = new PlaybackEngine(() => new FakeAudio(), url);
  player = new PlayerController(engine, null, 1);
});

describe('PlaybackEngine', () => {
  it('loads and plays a track, reporting state', async () => {
    const states: string[] = [];
    engine.on('state', (s) => states.push(s.status));
    engine.load(tr('L1'));
    await flush();
    expect(engine.state).toMatchObject({ status: 'playing', trackId: 'local:L1' });
    expect(states).toContain('loading');
    expect(active()!.src).toBe('/s/local:L1');
  });

  it('hands URLs an attached stream player takes to it, and lets go when the element moves on', async () => {
    const attached: string[] = []; const released: string[] = [];
    const e = new PlaybackEngine(() => new FakeAudio(), (t) => (t.providerId === 'sc' ? `/sc/${t.sourceId}.m3u8` : `/s/${t.id}`), {
      attachStream: (_el, u) => (u.endsWith('.m3u8') ? (attached.push(u), () => { released.push(u); }) : null),
    });
    e.load(tr('A', 'sc'), { autoplay: false });
    expect(attached).toEqual(['/sc/A.m3u8']);
    expect(FakeAudio.all.some((a) => a.src === '/sc/A.m3u8')).toBe(false); // the element's own src isn't used
    e.preload(tr('B', 'sc'));
    expect(attached).toEqual(['/sc/A.m3u8', '/sc/B.m3u8']);
    e.load(tr('L1'), { autoplay: false });
    expect(released).toContain('/sc/A.m3u8');
    expect(FakeAudio.all.some((a) => a.src === '/s/local:L1')).toBe(true);
  });

  it('swaps to the preloaded element for gapless transitions (no reload)', async () => {
    engine.load(tr('L1'));
    engine.preload(tr('S2'));
    const standby = FakeAudio.all.find((a) => a.src === '/s/mock:S2')!;
    const loadsBefore = standby.loads;
    expect(engine.preloadedTrackId).toBe('mock:S2');
    engine.load(tr('S2'));
    await flush();
    expect(standby.loads).toBe(loadsBefore); // reused buffered element
    expect(active()).toBe(standby);
    expect(engine.preloadedTrackId).toBeNull();
    expect(FakeAudio.all.find((a) => a !== standby)!.src).toBe(''); // old slot released
  });

  it('ignores events from the standby element', async () => {
    engine.load(tr('L1'));
    await flush();
    engine.preload(tr('S2'));
    const standby = FakeAudio.all.find((a) => a.src === '/s/mock:S2')!;
    const ended = vi.fn();
    engine.on('ended', ended);
    standby.tick(50);
    standby.end();
    expect(ended).not.toHaveBeenCalled();
    expect(engine.state.currentTime).toBe(0);
  });

  it('a failed preload is dropped, then retried on demand', async () => {
    FakeAudio.failing.add('/s/mock:S2');
    engine.load(tr('L1'));
    engine.preload(tr('S2'));
    expect(engine.preloadedTrackId).toBeNull();
    FakeAudio.failing.clear();
    engine.load(tr('S2'));
    await flush();
    expect(engine.state).toMatchObject({ status: 'playing', trackId: 'mock:S2' });
  });

  it('treats autoplay-policy rejection as paused, not an error', async () => {
    FakeAudio.playRejection = 'NotAllowedError';
    engine.load(tr('L1'));
    await flush();
    expect(engine.state.status).toBe('paused');
  });

  it('clamps seek and volume and applies volume to both slots', async () => {
    engine.load(tr('L1'));
    engine.seek(500);
    expect(engine.state.currentTime).toBeCloseTo(99.95);
    engine.seek(-3);
    expect(engine.state.currentTime).toBe(0);
    engine.setVolume(2);
    expect(engine.state.volume).toBe(1);
    engine.setVolume(0.3);
    expect(FakeAudio.all.every((a) => a.volume === 0.3)).toBe(true);
    engine.setMuted(true);
    expect(FakeAudio.all.every((a) => a.muted)).toBe(true);
  });

  it('describes media errors', () => {
    expect(describeMediaError({ code: 4 })).toMatch(/not supported/);
    expect(describeMediaError(null)).toMatch(/unknown/);
    const buffered = { length: 1, start: () => 0, end: () => 221.3 };
    expect(mediaErrorDetails({ error: { code: 3, message: 'PIPELINE_ERROR_DECODE: opus decode failed' }, currentTime: 221.26, duration: 234.36, readyState: 2, networkState: 1, buffered }, 'm4a'))
      .toBe('code 3 · "PIPELINE_ERROR_DECODE: opus decode failed" · at 221.3 of 234.4 s · buffered 0.0-221.3 · ready 2, network 1 · file m4a');
    expect(mediaErrorDetails({ error: null, currentTime: 0, duration: NaN, readyState: 0, networkState: 3 })).toBe('code ? · at 0.0 of NaN s · ready 0, network 3');
  });
});

describe('PlayerController', () => {
  const mixed = () => [tr('L1'), tr('S2'), tr('L3'), tr('S4')];

  it('plays a mixed local/streaming queue end to end with gapless preload', async () => {
    player.playTracks(mixed());
    await flush();
    const seen: string[] = [player.getSnapshot().current!.id];
    for (let i = 0; i < 3; i++) {
      expect(engine.preloadedTrackId).toBe(mixed()[i + 1].id);
      active()!.end();
      await flush();
      seen.push(player.getSnapshot().current!.id);
    }
    expect(seen).toEqual(mixed().map((t) => t.id));
    expect(engine.preloadedTrackId).toBeNull(); // nothing after last
    active()!.end();
    await flush();
    expect(player.getSnapshot().queue.ended).toBe(true);
    expect(player.getSnapshot().engine.status).toBe('paused');
  });

  it('repeat one restarts the same track via the preloaded copy', async () => {
    player.playTracks(mixed());
    player.setRepeat('one');
    expect(engine.preloadedTrackId).toBe('local:L1');
    await flush();
    active()!.end();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L1');
    expect(player.getSnapshot().engine.status).toBe('playing');
  });

  it('repeat all wraps to the start', async () => {
    player.playTracks(mixed(), 3);
    player.setRepeat('all');
    expect(engine.preloadedTrackId).toBe('local:L1');
    await flush();
    active()!.end();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L1');
  });

  it('previous restarts the track after 3s, otherwise goes back', async () => {
    player.playTracks(mixed(), 2);
    await flush();
    active()!.tick(10);
    expect(player.getSnapshot().canPrevious).toBe(true);
    player.previous();
    expect(player.getSnapshot().current!.id).toBe('local:L3');
    expect(engine.state.currentTime).toBe(0);
    player.previous();
    expect(player.getSnapshot().current!.id).toBe('mock:S2');
  });

  it('skips tracks that fail to play and reports a notice', async () => {
    FakeAudio.failing.add('/s/mock:S2');
    player.playTracks(mixed());
    // Preload of S2 failed silently; when L1 ends, S2 is loaded fresh, errors, and is skipped.
    await flush();
    active()!.end();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L3');
    expect(player.getSnapshot().notice).toMatch(/Skipped "S2"/);
  });

  it('asks the source of a failed song why, and logs the answer', async () => {
    const { getLog } = await import('../src/log/errorLog');
    const asked: string[] = [];
    player.explainError = (id) => { asked.push(id); return Promise.resolve(id === 'mock:S2' ? { area: 'soundcloud', reason: 'asking for the stream address: SoundCloud answered 403' } : null); };
    FakeAudio.failing.add('/s/mock:S2');
    player.playTracks(mixed());
    await flush();
    active()!.end();
    await flush();
    expect(asked).toContain('mock:S2');
    expect(getLog().some((e) => e.area === 'soundcloud' && /S2: asking for the stream address: SoundCloud answered 403/.test(e.message))).toBe(true);
  });

  it('stops skipping when every track fails', async () => {
    for (const t of mixed()) FakeAudio.failing.add(url(t));
    player.playTracks(mixed());
    await flush();
    const s = player.getSnapshot();
    expect(s.engine.status).toBe('error');
    expect(s.notice).toMatch(/Can't play/);
  });

  it('enqueue on an empty player starts playback; playNext is preloaded', async () => {
    player.enqueue([tr('L1')]);
    await flush();
    expect(player.getSnapshot().engine.status).toBe('playing');
    player.playNext([tr('S9')]);
    expect(engine.preloadedTrackId).toBe('mock:S9');
  });

  it('removing the current track moves on; clearing stops', async () => {
    player.playTracks(mixed());
    await flush();
    player.remove(player.getSnapshot().queue.order[0]);
    await flush();
    expect(player.getSnapshot().current!.id).toBe('mock:S2');
    expect(player.getSnapshot().engine.status).toBe('playing');
    player.clear();
    expect(player.getSnapshot().engine.status).toBe('idle');
    expect(player.getSnapshot().current).toBeNull();
  });

  it('removeTracks drops every queue entry of removed songs and keeps playing', async () => {
    player.playTracks([tr('L1'), tr('S2'), tr('L1'), tr('S4')]);
    await flush();
    player.removeTracks(['local:L1', 'mock:nope']);
    await flush();
    const s = player.getSnapshot();
    expect(s.queue.items.map((i) => i.track.id)).toEqual(['mock:S2', 'mock:S4']);
    expect(s.current!.id).toBe('mock:S2');
    expect(s.engine.status).toBe('playing');
  });

  it('shuffle keeps the current track and re-arms preload', async () => {
    player.playTracks(Array.from({ length: 8 }, (_, i) => tr(`L${i}`)), 2);
    player.toggleShuffle();
    const s = player.getSnapshot();
    expect(s.current!.id).toBe('local:L2');
    const nextUid = s.queue.order[1];
    expect(engine.preloadedTrackId).toBe(s.queue.items.find((i) => i.uid === nextUid)!.track.id);
  });

  it('Shuffle starts a new order every time, on a song not heard lately', async () => {
    const tracks = Array.from({ length: 30 }, (_, i) => tr(`L${i}`));
    const firsts = new Set<string>();
    const orders = new Set<string>();
    for (let k = 0; k < 6; k++) {
      player.shuffleTracks(tracks);
      await flush();
      const s = player.getSnapshot();
      expect(s.queue.shuffle).toBe(true);
      expect(s.queue.position).toBe(0);
      firsts.add(s.current!.id);
      orders.add(s.queue.order.map((u) => s.queue.items.find((i) => i.uid === u)!.track.id).join());
    }
    expect(orders.size).toBe(6);
    expect(firsts.size).toBeGreaterThan(1);
  });

  it('notifies subscribers and keeps snapshot identity stable between changes', () => {
    const cb = vi.fn();
    player.subscribe(cb);
    const a = player.getSnapshot();
    expect(player.getSnapshot()).toBe(a);
    player.playTracks(mixed());
    expect(cb).toHaveBeenCalled();
    expect(player.getSnapshot()).not.toBe(a);
  });

  it('persists queue/volume and restores without autoplay', async () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
    const p1 = new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage, 1);
    p1.playTracks(mixed(), 1);
    p1.setRepeat('all');
    p1.setVolume(0.4);
    await flush();

    FakeAudio.reset();
    const e2 = new PlaybackEngine(() => new FakeAudio(), url);
    const p2 = new PlayerController(e2, storage, 1);
    const s = p2.getSnapshot();
    expect(s.current!.id).toBe('mock:S2');
    expect(s.queue.repeat).toBe('all');
    expect(s.engine).toMatchObject({ status: 'paused', volume: 0.4 });
    expect(FakeAudio.all.every((a) => a.paused)).toBe(true);
    expect(e2.preloadedTrackId).toBe('local:L3');
  });

  it('after start-up, skips a saved song that fails without a notice (and without starting playback)', async () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
    const p1 = new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage, 1);
    p1.playTracks(mixed(), 1);
    await flush();

    FakeAudio.reset();
    FakeAudio.failing.add('/s/mock:S2');
    const p2 = new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage, 1);
    await flush();
    const s = p2.getSnapshot();
    expect(s.current!.id).toBe('local:L3');
    expect(s.notice).toBeNull();
    expect(s.engine.status).toBe('paused');
    expect(FakeAudio.all.every((a) => a.paused)).toBe(true);
  });

  it('after start-up, play continues from the song it skipped to; once a song has played, failures show a notice again', async () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
    const p1 = new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage, 1);
    p1.playTracks(mixed(), 1);
    await flush();

    FakeAudio.reset();
    FakeAudio.failing.add('/s/mock:S2');
    const p2 = new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage, 1);
    await flush();
    p2.toggle();
    await flush();
    let s = p2.getSnapshot();
    expect(s.notice).toBeNull();
    expect(s.current!.id).toBe('local:L3');
    expect(s.engine.status).toBe('playing');

    // Once a song has played, a failing song is reported as before.
    FakeAudio.failing.add('/s/local:L1');
    p2.jump(s.queue.items.find((i) => i.track.id === 'local:L1')!.uid);
    await flush();
    s = p2.getSnapshot();
    expect(s.notice).toMatch(/Skipped|Can.t play/);
  });

  it('records recently played songs (deduped, newest first, persisted, pruned on removal)', async () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
    const p1 = new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage, 1);
    expect(p1.getSnapshot().history).toEqual([]);
    p1.playTracks([tr('L1'), tr('S2'), tr('L1')]);
    await flush();
    p1.next(); await flush();
    p1.next(); await flush();
    expect(p1.getSnapshot().history.map((t) => t.id)).toEqual(['local:L1', 'mock:S2']);

    const p2 = new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage, 1);
    expect(p2.getSnapshot().history.map((t) => t.id)).toEqual(['local:L1', 'mock:S2']); // restored, nothing re-recorded
    p2.removeTracks(['mock:S2']);
    expect(p2.getSnapshot().history.map((t) => t.id)).toEqual(['local:L1']);
    p2.clearHistory();
    expect(p2.getSnapshot().history).toEqual([]);
    expect(mem.get('ump.history.v1')).toBe('[]');
  });

  it('survives corrupt persisted state', () => {
    const storage: StorageLike = { getItem: () => '{not json', setItem: () => {} };
    expect(() => new PlayerController(new PlaybackEngine(() => new FakeAudio(), url), storage)).not.toThrow();
  });
});

/** Stands in for the YouTube IFrame player. */
class FakeExternal implements ExternalPlayer {
  log: string[] = [];
  events: ExternalEvents | null = null;
  track: Track | null = null;
  hidden = false;
  handles(t: Track) { return t.providerId === 'youtube'; }
  load(t: Track, o: { autoplay: boolean }, ev: ExternalEvents) {
    this.track = t; this.events = ev; this.log.push(`load ${t.id} ${o.autoplay}`);
    if (o.autoplay && !this.hidden) ev.state({ status: 'playing' }); else ev.state({ status: 'paused' });
  }
  play() { this.log.push('play'); if (!this.hidden) this.events?.state({ status: 'playing' }); }
  pause() { this.log.push('pause'); this.events?.state({ status: 'paused' }); }
  seek(s: number) { this.log.push(`seek ${s}`); }
  stop() { this.log.push('stop'); this.events = null; }
  setVolume() { /* not tracked */ }
}

describe('endless radio', () => {
  it('adds similar songs before the queue runs out, only when switched on', async () => {
    const calls: { seeds: string[]; exclude: string[] }[] = [];
    let n = 0;
    player.setRadioSource(async (seeds, exclude) => {
      calls.push({ seeds: seeds.map((t) => t.id), exclude });
      return [tr(`L${100 + ++n}`), tr(`L${100 + ++n}`), tr('L3')]; // L3 is still to come
    });
    player.playTracks([tr('L1'), tr('L2'), tr('L3')]);
    await flush();
    expect(calls).toHaveLength(0); // off by default
    player.setEndless(true);
    expect(player.getSnapshot().endless).toBe(true);
    await flush();
    expect(calls).toHaveLength(0); // two songs left: not yet
    player.next();
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].seeds).toEqual(['local:L1', 'local:L2']);
    expect(calls[0].exclude).toEqual(expect.arrayContaining(['local:L2', 'local:L3']));
    expect(player.getSnapshot().queue.items.map((i) => i.track.id)).toEqual(['local:L1', 'local:L2', 'local:L3', 'local:L101', 'local:L102']);
    expect(engine.preloadedTrackId).toBe('local:L3');
  });

  it('continues with the new songs if the queue ended while waiting, and leaves repeat alone', async () => {
    let resolve: (t: Track[]) => void = () => {};
    let calls = 0;
    player.setRadioSource(() => { calls++; return new Promise((r) => { resolve = r; }); });
    player.setEndless(true);
    player.playTracks([tr('L1')]);
    await flush();
    expect(calls).toBe(1);
    active()!.end();
    await flush();
    expect(player.getSnapshot().queue.ended).toBe(true);
    resolve([tr('L9')]);
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L9');
    expect(active()!.src).toBe('/s/local:L9');


    // With repeat on, the queue loops instead: radio isn't asked.
    let c2 = 0;
    const p2 = new PlayerController(engine, null, 1);
    p2.setRadioSource(async () => { c2++; return []; });
    p2.cycleRepeat();
    p2.setEndless(true);
    p2.playTracks([tr('L2')]);
    await flush();
    expect(c2).toBe(0);
  });

  it('remembers the switch', () => {
    const store = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } };
    new PlayerController(engine, storage, 1).setEndless(true);
    expect(new PlayerController(engine, storage, 1).getSnapshot().endless).toBe(true);
  });
});

describe('YouTube songs in the queue (external player)', () => {
  let ext: FakeExternal;
  beforeEach(() => { ext = new FakeExternal(); engine.setExternalPlayer(ext); });
  const yt = (id: string) => tr(id, 'youtube');

  it('hands YouTube songs to the external player and auto-advances between sources', async () => {
    player.playTracks([tr('L1'), yt('Y1'), tr('L2')]);
    await flush();
    expect(engine.preloadedTrackId).toBeNull(); // YouTube songs are never preloaded into <audio>
    active()!.end();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('youtube:Y1');
    expect(ext.log).toEqual(['load youtube:Y1 true']);
    expect(active()).toBeNull(); // our audio is stopped
    expect(engine.state.status).toBe('playing');
    expect(engine.preloadedTrackId).toBe('local:L2');

    player.toggle();
    expect(ext.log.at(-1)).toBe('pause');
    player.seek(30);
    expect(ext.log.at(-1)).toBe('seek 30');
    player.toggle();
    expect(ext.log.at(-1)).toBe('play');

    ext.events!.ended();
    await flush();
    expect(ext.log.at(-1)).toBe('stop');
    expect(player.getSnapshot().current!.id).toBe('local:L2');
    expect(active()!.src).toBe('/s/local:L2');
  });

  it('skips a YouTube song that fails, like any broken track', async () => {
    player.playTracks([yt('Y1'), tr('L1')]);
    ext.events!.error('This video was removed');
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L1');
    expect(player.getSnapshot().notice).toMatch(/removed/);
  });

  it('plays another copy of a YouTube song its owner blocks outside YouTube', async () => {
    const asked: string[] = [];
    player.findReplacement = async (t) => { asked.push(t.id); return t.id === 'youtube:Y1' ? { ...yt('Y9'), title: t.title } : null; };
    player.playTracks([tr('L1'), yt('Y1'), tr('L2')], 1);
    await flush();
    ext.events!.error("The owner doesn't allow this video to play outside YouTube.");
    await flush();
    expect(asked).toEqual(['youtube:Y1']);
    expect(player.getSnapshot().current!.id).toBe('youtube:Y9');
    expect(player.getSnapshot().queue.items.map((i) => i.track.id)).toEqual(['local:L1', 'youtube:Y9', 'local:L2']);
    expect(ext.log.at(-1)).toBe('load youtube:Y9 true');
    expect(player.getSnapshot().notice).toMatch(/another copy/);

    // The copy fails too, or nothing is found: skipped like any broken song, and not looked up twice.
    ext.events!.error("The owner doesn't allow this video to play outside YouTube.");
    await flush();
    expect(asked).toEqual(['youtube:Y1', 'youtube:Y9']);
    expect(player.getSnapshot().current!.id).toBe('local:L2');
    player.findReplacement = undefined;
  });

  it('skips other YouTube errors without looking for a copy', async () => {
    let asked = 0;
    player.findReplacement = async () => { asked++; return null; };
    player.playTracks([yt('Y1'), tr('L1')]);
    ext.events!.error('YouTube player error 5000.');
    await flush();
    expect(asked).toBe(0);
    expect(player.getSnapshot().current!.id).toBe('local:L1');
    player.findReplacement = undefined;
  });

  it('tells the widget which buttons land on a YouTube song', async () => {
    player.playTracks([tr('L1'), yt('Y1'), tr('L2')]);
    await flush();
    expect(player.landsOnVisibleOnly('play')).toBe(false);
    expect(player.landsOnVisibleOnly('next')).toBe(true);
    expect(player.landsOnVisibleOnly('previous')).toBe(false); // first song: previous restarts it
    player.next();
    await flush();
    expect(player.landsOnVisibleOnly('play')).toBe(true);
    expect(player.landsOnVisibleOnly('next')).toBe(false);
    expect(player.landsOnVisibleOnly('previous')).toBe(false);
  });

  it('in the background, skips YouTube songs so local songs keep playing', async () => {
    player.playTracks([yt('Y1'), tr('L1'), yt('Y2'), yt('Y3'), tr('L2')]);
    expect(engine.state.status).toBe('playing');
    ext.hidden = true;
    player.setHidden(true);
    await flush();
    expect(ext.log).toContain('pause');
    expect(player.getSnapshot().current!.id).toBe('local:L1');
    expect(engine.preloadedTrackId).toBe('local:L2'); // looks past Y2 and Y3
    expect(player.getSnapshot().notice).toMatch(/Open in YouTube Music/);

    active()!.end();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L2');
    expect(ext.log.filter((l) => l.startsWith('load'))).toEqual(['load youtube:Y1 true']);

    // Back in the app, YouTube songs play again.
    player.setHidden(false);
    ext.hidden = false;
    player.jump(player.getSnapshot().queue.items[2].uid);
    expect(ext.log.at(-1)).toBe('load youtube:Y2 true');
  });

  it('out of sight, the screen hears about progress at most every 5 s, but play/pause at once', async () => {
    let now = 1_000;
    player.now = () => now;
    player.playTracks([tr('L1')]);
    await flush();
    let calls = 0;
    player.subscribe(() => { calls++; });
    const tick = (t: number) => { active()!.currentTime = t; active()!.dispatchEvent(new Event('timeupdate')); };
    tick(1); tick(2);
    expect(calls).toBe(2); // in sight: every tick
    player.setHidden(true);
    calls = 0;
    now += 1000; tick(3); now += 1000; tick(4);
    expect(calls).toBe(0);
    expect(player.getSnapshot().engine.currentTime).toBe(4); // the snapshot still follows
    now += 5000; tick(9);
    expect(calls).toBe(1);
    player.pause();
    expect(calls).toBeGreaterThan(1); // a pause goes out at once
    calls = 0;
    player.setHidden(false);
    expect(calls).toBe(1); // back in sight: updated at once
  });

  it('casting: hands the current song over at its spot, skips songs the device can\'t play, and comes back paused', async () => {
    class FakeCast extends FakeExternal {
      connected = false;
      handles(t: Track) { return this.connected && (t.providerId === 'local' || t.providerId === 'subsonic'); }
    }
    const cast = new FakeCast();
    engine.addExternalPlayer(cast, { first: true });
    const castable = (t: Track) => t.providerId === 'local' || t.providerId === 'subsonic';
    player.playTracks([tr('L1'), yt('Y1'), tr('L2')]);
    await flush();
    active()!.currentTime = 42;
    active()!.dispatchEvent(new Event('timeupdate'));
    cast.connected = true;
    player.setCasting(castable);
    expect(cast.log.at(-1)).toBe('load local:L1 true');
    expect(active()).toBeNull(); // the phone stops playing
    // The YouTube song is skipped while casting.
    cast.events!.ended();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L2');
    expect(cast.log.at(-1)).toBe('load local:L2 true');
    expect(ext.log).toEqual([]);
    expect(player.getSnapshot().notice).toMatch(/can't be cast/);
    // The device disconnects: the song comes back to the phone, paused.
    cast.connected = false;
    player.setCasting(null);
    expect(cast.log.at(-1)).toBe('stop');
    expect(engine.state.trackId).toBe('local:L2');
    expect(engine.state.status).toBe('paused');
  });

  it('casting starts on a YouTube song: it moves on to the next song the device can play', async () => {
    player.playTracks([yt('Y1'), tr('L1')]);
    player.setCasting((t) => t.providerId === 'local');
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L1');
    expect(player.getSnapshot().notice).toMatch(/can't be cast/);
  });

  it('Tunebridge 2: YouTube songs keep playing hidden, with the screen off and in the car', async () => {
    player.setBackgroundVideo(true);
    player.playTracks([yt('Y1'), tr('L1'), yt('Y2')]);
    player.setHidden(true);
    player.setHidden(true, { screenOff: true });
    player.setInCar(true);
    await flush();
    expect(player.getSnapshot().current!.id).toBe('youtube:Y1');
    expect(ext.log).not.toContain('pause');
    expect(player.getSnapshot().notice).toBeNull();
    player.next();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L1');
    expect(engine.preloadedTrackId).toBeNull(); // YouTube songs are never preloaded
    player.next();
    await flush();
    expect(ext.log.at(-1)).toBe('load youtube:Y2 true');
  });

  it('when the screen goes off, pauses the YouTube song and continues it on wake instead of skipping', async () => {
    player.playTracks([yt('Y1'), tr('L1')]);
    ext.hidden = true;
    player.setHidden(true, { screenOff: true });
    await flush();
    expect(player.getSnapshot().current!.id).toBe('youtube:Y1');
    expect(ext.log.at(-1)).toBe('pause');
    expect(player.getSnapshot().notice).toBeNull();
    ext.hidden = false;
    player.setHidden(false);
    expect(ext.log.at(-1)).toBe('play');
    // Paused by hand while the screen was off: waking doesn't start it again.
    player.setHidden(true, { screenOff: true });
    player.pause();
    const n = ext.log.length;
    player.setHidden(false);
    expect(ext.log.length).toBe(n);
  });

  it('in the car (Android Auto), skips YouTube songs even with the phone in front', async () => {
    player.playTracks([yt('Y1'), tr('L1'), yt('Y2'), tr('L2')]);
    player.setInCar(true);
    await flush();
    expect(ext.log).toContain('pause');
    expect(player.getSnapshot().current!.id).toBe('local:L1');
    expect(engine.preloadedTrackId).toBe('local:L2'); // looks past Y2
    expect(player.getSnapshot().notice).toMatch(/in the car/);
    // The screen going off in the car changes nothing; leaving the car lets YouTube songs play again.
    player.setHidden(true, { screenOff: true });
    player.setHidden(false);
    player.setInCar(false);
    player.jump(player.getSnapshot().queue.items[2].uid);
    expect(ext.log.at(-1)).toBe('load youtube:Y2 true');
  });

  it('a paused YouTube song stays put in the background; nothing left to play stops there', async () => {
    player.playTracks([yt('Y1'), tr('L1')]);
    player.pause();
    player.setHidden(true);
    expect(player.getSnapshot().current!.id).toBe('youtube:Y1');
    player.setHidden(false);

    const p2 = new PlayerController(engine, null, 1);
    p2.playTracks([yt('Y1'), yt('Y2')]);
    ext.hidden = true;
    p2.setHidden(true);
    expect(p2.getSnapshot().current!.id).toBe('youtube:Y2');
    expect(p2.getSnapshot().engine.status).toBe('paused');
  });
});

describe('createVisibility', () => {
  it('tells a screen-off apart from leaving the app, whichever event comes first', async () => {
    const { createVisibility } = await import('../src/youtube/externalPlayer');
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const g = globalThis as { document?: unknown };
    const before = g.document;
    g.document = doc;
    const document = doc;
    const seen: [boolean, boolean][] = [];
    const v = createVisibility((h, off) => seen.push([h, off]), 0);
    document.dispatchEvent(new Event('umpscreenoff'));
    document.dispatchEvent(new Event('umphidden'));
    await flush();
    document.dispatchEvent(new Event('umpvisible'));
    document.dispatchEvent(new Event('umphidden'));
    await flush();
    document.dispatchEvent(new Event('umpvisible'));
    v.dispose();
    g.document = before;
    expect(seen).toEqual([[true, true], [false, false], [true, false], [false, false]]);
  });
});

describe('songs restored before their player exists', () => {
  it('hands a saved YouTube/Spotify song over to its player once it is added', () => {
    FakeAudio.reset();
    const yt: Track = { id: 'youtube:v1', providerId: 'youtube', sourceId: 'v1', kind: 'streaming', title: 'Y', artist: 'A', album: 'B', durationSec: 100, hasArtwork: false };
    const loads: { id: string; autoplay: boolean }[] = [];
    const engine = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`);
    engine.load(yt, { autoplay: false }); // the restore at start-up, before the YouTube player was set up
    engine.addExternalPlayer({
      handles: (t: Track) => t.id.startsWith('youtube:'),
      load: (t: Track, o: { autoplay: boolean }) => { loads.push({ id: t.id, autoplay: o.autoplay }); },
      play() {}, pause() {}, seek() {}, stop() {}, setVolume() {},
    });
    expect(loads).toEqual([{ id: 'youtube:v1', autoplay: false }]);
    expect(engine.isExternal(yt)).toBe(true);
    expect(FakeAudio.all.every((a) => !a.src || !a.src.includes('youtube'))).toBe(true); // our <audio> let go of it
  });
});

describe('play counting (Last.fm rule)', () => {
  const steps = (a: FakeAudio, from: number, to: number) => { for (let t = from; t <= to; t++) a.tick(t); };

  it('counts a play after half the song, a skip when moving on early, and nothing for seeking', async () => {
    const heard: string[] = [];
    player.onListen = (id, o) => heard.push(`${id}:${o}`);
    player.playTracks([tr('L1'), tr('L2'), tr('L3'), tr('L4')]);
    await flush();
    steps(active()!, 1, 49);
    expect(heard).toEqual([]);
    active()!.tick(50);
    expect(heard).toEqual(['local:L1:play']); // 50 s of a 100 s song
    player.next();
    await flush();
    expect(heard).toEqual(['local:L1:play']); // already counted, no skip
    steps(active()!, 1, 10);
    player.next();
    await flush();
    expect(heard).toEqual(['local:L1:play', 'local:L2:skip']);
    // L3: seeking far ahead doesn't count as listening; leaving it after an error or a stop isn't a skip.
    active()!.tick(1);
    active()!.tick(90);
    active()!.tick(91);
    player.jump(player.getSnapshot().queue.items[3].uid);
    await flush();
    expect(heard).toEqual(['local:L1:play', 'local:L2:skip', 'local:L3:skip']);
  });

  it('a song that ends by itself before the threshold (seeked to the end) is not a skip', async () => {
    const heard: string[] = [];
    player.onListen = (id, o) => heard.push(`${id}:${o}`);
    player.playTracks([tr('L1'), tr('L2')]);
    await flush();
    active()!.tick(1);
    active()!.tick(99);
    (active() as unknown as { dispatchEvent(e: Event): void }).dispatchEvent(new Event('ended'));
    await flush();
    expect(heard).toEqual([]);
  });

  it('restarting with previous starts a new listen', async () => {
    const heard: string[] = [];
    player.onListen = (id, o) => heard.push(`${id}:${o}`);
    player.playTracks([tr('L1'), tr('L2')], 1);
    await flush();
    steps(active()!, 1, 60);
    player.previous(); // > 3 s in: back to the start of the same song
    await flush();
    steps(active()!, 0, 50);
    expect(heard).toEqual(['local:L2:play', 'local:L2:play']);
  });
});

describe('Radio & Podcasts in the player', () => {
  it('starts a podcast episode where it was left, and the next one from the start', async () => {
    const ep = (id: string): Track => ({ ...tr(id, 'podcast'), url: `https://p/${id}.mp3`, durationSec: 3600 });
    player.resumeAt = (t) => (t.id === 'podcast:E1' ? 1234 : undefined);
    player.playTracks([ep('E1'), ep('E2')]);
    await flush();
    expect(active()!.currentTime).toBe(1234);
    player.next();
    await flush();
    expect(engine.state.trackId).toBe('podcast:E2');
    expect(active()!.currentTime).toBe(0);
  });

  it('a radio station rejoins the live point when played again, never a saved spot', async () => {
    const station: Track = { ...tr('S1', 'radio'), durationSec: null, url: 'https://r/s1' };
    player.resumeAt = () => 120;
    player.playTracks([station]);
    await flush();
    const el = active()!;
    expect(el.currentTime).toBe(0);
    el.currentTime = 300;
    player.pause();
    await flush();
    const before = el.loads;
    player.play();
    await flush();
    expect(active()!.loads).toBe(before + 1); // reconnected, not resumed from the buffer
    expect(active()!.currentTime).toBe(0);
    expect(player.getSnapshot().engine.status === 'playing' || player.getSnapshot().engine.status === 'loading').toBe(true);
  });

  it('connects a station afresh every time, so the phone cannot replay audio it kept', async () => {
    const station: Track = { ...tr('S1', 'radio'), durationSec: null, url: 'https://r/s1' };
    player.playTracks([station, tr('L1')]);
    await flush();
    const first = active()!.src;
    expect(first).toMatch(/^\/s\/radio:S1\?ump_live=/);
    // Never preloaded (a buffered station would be old by the time it plays).
    expect(FakeAudio.all.some((a) => a.paused && a.src.includes('radio:S1'))).toBe(false);
    player.next();
    await flush();
    player.playTracks([station]);
    await new Promise((r) => setTimeout(r, 5));
    await flush();
    expect(active()!.src).toMatch(/ump_live=/);
    expect(active()!.src).not.toBe(first);
  });

  it('plays a station from its plain address if it refuses the fresh-connection mark', async () => {
    FakeAudio.failingIf = (src) => src.includes('ump_live');
    const errors: string[] = [];
    engine.on('error', (id) => errors.push(id));
    player.playTracks([{ ...tr('S2', 'radio'), durationSec: null, url: 'https://r/s2' }]);
    await flush(); await flush();
    expect(active()!.src).toBe('/s/radio:S2');
    expect(player.getSnapshot().engine.status).not.toBe('error');
    expect(errors).toEqual([]);
  });

  it('reconnects a station that drops instead of moving on, and gives up after about a minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const station: Track = { ...tr('S1', 'radio'), durationSec: null, url: 'https://r/s1' };
      player.playTracks([station, tr('L1')]);
      await vi.advanceTimersByTimeAsync(1);
      const loads = () => FakeAudio.all.reduce((n, a) => n + (a.src.includes('radio:S1') ? a.loads : 0), 0);
      const el = () => [...FakeAudio.all].reverse().find((x) => x.src.includes('radio:S1'))!;
      const before = loads();
      el().dispatchEvent(new Event('ended')); // the stream stopped
      await vi.advanceTimersByTimeAsync(1);
      expect(player.getSnapshot().current?.id).toBe('radio:S1');
      expect(player.getSnapshot().notice).toMatch(/Reconnecting/);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(1);
      expect(loads()).toBeGreaterThan(before);
      // Every try fails: after 6 tries it stops with a message, still on the station.
      FakeAudio.failingIf = () => true;
      const notices: string[] = [];
      player.subscribe(() => { const n = player.getSnapshot().notice; if (n && notices.at(-1) !== n) notices.push(n); });
      el().dispatchEvent(new Event('error'));
      for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(15000);
      const snap = player.getSnapshot();
      expect(snap.current?.id).toBe('radio:S1');
      expect(notices.at(-1)).toMatch(/Couldn't reconnect/);
      expect(snap.engine.status).not.toBe('playing');
    } finally { vi.useRealTimers(); FakeAudio.failingIf = null; }
  });

  it('asks the phone to look for the song on air only while a station plays', async () => {
    const { connectOnAir } = await import('../src/radio/onAir');
    const calls: string[] = [];
    const handlers: Record<string, (e: { id: string; title: string }) => void> = {};
    const native = {
      watch: async (o: { id: string; url: string }) => { calls.push(`watch ${o.id}`); },
      unwatch: async () => { calls.push('unwatch'); },
      addListener: async (ev: string, cb: (e: { id: string; title: string }) => void) => { handlers[ev] = cb; return { remove: async () => {} }; },
    };
    const stop = connectOnAir(player, native as never);
    const station: Track = { ...tr('S1', 'radio'), durationSec: null, url: 'https://r/s1' };
    player.playTracks([station]);
    await flush();
    expect(calls).toEqual(['watch S1']);
    handlers.title({ id: 'S1', title: 'Toto - Africa' });
    expect(player.getSnapshot().onAir?.title).toBe('Africa');
    player.pause(); await flush();
    expect(calls.at(-1)).toBe('unwatch');
    player.playTracks([tr('L1')]); await flush();
    expect(calls.filter((c) => c.startsWith('watch'))).toHaveLength(1);
    stop();
  });

  it('shows what a station says is on air, and keeps the songs per station', async () => {
    const { noteOnAir, stationPlayed } = await import('../src/radio/onAir');
    const station: Track = { ...tr('S1', 'radio'), title: 'Jacaranda FM', durationSec: null, url: 'https://r/s1' };
    player.playTracks([station]);
    await flush();
    noteOnAir(player, 'S1', 'Toto - Africa', 1000);
    expect(player.getSnapshot().onAir).toEqual({ artist: 'Toto', title: 'Africa', at: 1000 });
    noteOnAir(player, 'OTHER', 'X - Y', 2000); // another station's report is ignored
    expect(player.getSnapshot().onAir?.title).toBe('Africa');
    noteOnAir(player, 'S1', 'Jacaranda FM', 3000); // just its own name: nothing on air
    expect(player.getSnapshot().onAir).toBeNull();
    expect(stationPlayed('radio:S1').map((a) => a.title)).toEqual(['Africa']);
    player.playTracks([tr('L1')]);
    await flush();
    expect(player.getSnapshot().onAir).toBeNull();
  });

  it('a radio station never counts as a play or skip, and endless radio leaves it alone', async () => {
    const station: Track = { ...tr('S1', 'radio'), durationSec: null, url: 'https://r/s1' };
    const listens: string[] = [];
    player.onListen = (id, outcome) => listens.push(`${id} ${outcome}`);
    const radio = vi.fn(async (_seeds: Track[], _exclude: string[], _count: number) => [tr('L9')]);
    player.setRadioSource(radio);
    player.setEndless(true);
    player.playTracks([station]);
    await flush();
    for (let i = 1; i <= 300; i++) { active()!.currentTime = i; active()!.dispatchEvent(new Event('timeupdate')); }
    player.playTracks([tr('L1')]);
    await flush();
    expect(listens).toEqual([]);
    expect(radio.mock.calls.filter((c) => c[0].some((t) => t.providerId === 'radio'))).toEqual([]);
  });
});

describe('restoring the saved song waits for the library', () => {
  it('hands the saved song to the player only once the backend is ready, and plays it if play was pressed meanwhile', async () => {
    const storage = new Map<string, string>();
    const store = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); }, removeItem: (k: string) => { storage.delete(k); } };
    const song = { id: 'local:1', providerId: 'local', sourceId: '1', kind: 'local' as const, title: 'Carry on', artist: 'Kansas', album: '', durationSec: 300, hasArtwork: false };
    storage.set('ump.player.v1', JSON.stringify({ tracks: [song], position: 0, shuffle: false, repeat: 'off', volume: 1, muted: false }));
    const loads: { id: string; autoplay: boolean }[] = [];
    const engine = {
      state: { status: 'idle' },
      on: () => {}, setVolume: () => {}, setMuted: () => {}, preload: () => {}, play: () => { throw new Error('nothing loaded yet'); },
      toggle: () => { throw new Error('nothing loaded yet'); },
      load: (t: { id: string }, o: { autoplay: boolean }) => { loads.push({ id: t.id, autoplay: o.autoplay }); },
      isExternal: () => false,
    };
    let release!: () => void;
    const ready = new Promise<void>((r) => { release = r; });
    const c = new PlayerController(engine as never, store, 1, ready);
    expect(c.getSnapshot().current?.id).toBe('local:1');
    expect(loads).toEqual([]);
    c.play();
    release(); await ready; await Promise.resolve();
    expect(loads).toEqual([{ id: 'local:1', autoplay: true }]);
  });
});

import { describeHlsError } from '../src/player/hlsStream';
describe('HLS stream errors', () => {
  it('say which part failed and what the phone answered', () => {
    expect(describeHlsError({ type: 'networkError', details: 'fragLoadError', frag: { url: 'https://localhost/_ump_scseg_/7/3', sn: 3 }, response: { code: 502, text: 'Bad Gateway' } }))
      .toBe('networkError: fragLoadError · part 3 · answered 502 Bad Gateway');
    expect(describeHlsError({ type: 'networkError', details: 'fragLoadError', frag: { url: '/_ump_scseg_/7/0', sn: 'initSegment' }, response: { code: 0 } }))
      .toBe('networkError: fragLoadError · start part 0 · no answer (connection failed)');
  });
});

import { probePart } from '../src/player/hlsStream';
describe('HLS part probe', () => {
  it('reports what a part request got, or why it failed', async () => {
    const ok = (async () => new Response(new Uint8Array(5), { status: 200, headers: { 'content-type': 'audio/mp4', 'content-length': '5' } })) as unknown as typeof fetch;
    expect(await probePart('/x', ok)).toBe('200 audio/mp4, 5 bytes (said 5)');
    const bad = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    expect(await probePart('/x', bad)).toBe('failed: TypeError: Failed to fetch');
  });
});
