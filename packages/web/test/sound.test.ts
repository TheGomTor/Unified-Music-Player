import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DEFAULT_SOUND, type SoundSettings, type Track } from '@ump/core';
import { PlaybackEngine, type AudioLike } from '../src/player/engine';
import { PlayerController } from '../src/player/controller';
import type { SoundProcessor } from '../src/player/soundGraph';
import { FakeAudio } from './fake-audio';

const tr = (id: string, album: string, extra: Partial<Track> = {}): Track => ({
  id: `local:${id}`, providerId: 'local', sourceId: id, kind: 'local', title: id, artist: 'A', album, durationSec: 100, hasArtwork: false, ...extra,
});
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Records what the engine asks of the sound processing. */
class FakeProcessor implements SoundProcessor {
  routed = new Set<AudioLike>();
  gains = new Map<AudioLike, number>();
  levels = new Map<AudioLike, number>();
  applied: SoundSettings | null = null;
  route(el: AudioLike) { this.routed.add(el); return true; }
  isRouted(el: AudioLike) { return this.routed.has(el); }
  apply(s: SoundSettings) { this.applied = s; }
  setGain(el: AudioLike, g: number) { this.gains.set(el, g); }
  levelDb(el: AudioLike) { return this.levels.get(el) ?? -20; }
  resume() {}
}

let now = 0;
let timers: (() => void)[] = [];
let proc: FakeProcessor;
let engine: PlaybackEngine;
let player: PlayerController;
const sound = (patch: Partial<SoundSettings>) => engine.setSound({ ...DEFAULT_SOUND, ...patch });
const playing = () => FakeAudio.all.filter((a) => !a.paused);
const step = (ms: number) => { now += ms; timers.forEach((t) => t()); };

beforeEach(() => {
  FakeAudio.reset();
  now = 0;
  timers = [];
  proc = new FakeProcessor();
  engine = new PlaybackEngine(() => new FakeAudio(), (t) => (t.id.endsWith('remote') ? `https://music.example/${t.id}` : `/s/${t.id}`), {
    processor: () => proc,
    sameOrigin: (u) => u.startsWith('/'),
    now: () => now,
    setInterval: (fn) => { timers.push(fn); return timers.length - 1; },
    clearInterval: (id) => { timers[id as number] = () => {}; },
  });
  player = new PlayerController(engine, null, 1);
});

describe('crossfade', () => {
  it('fades the next song in over the last seconds, then stops the old one', async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: true } });
    player.playTracks([tr('a', 'X'), tr('b', 'Y')]);
    await flush();
    const first = playing()[0];
    first.tick(90);
    expect(playing()).toHaveLength(1);
    first.tick(94.5); // 5.5 s left: start
    expect(playing()).toHaveLength(2);
    expect(player.getSnapshot().current!.id).toBe('local:b'); // the queue has moved on
    expect(engine.state.status).toBe('playing');
    const second = playing().find((a) => a !== first)!;
    expect(second.volume).toBe(0);
    step(3000);
    expect(first.volume).toBeCloseTo(Math.SQRT1_2, 2);
    expect(second.volume).toBeCloseTo(Math.SQRT1_2, 2);
    step(3100);
    expect(playing()).toEqual([second]);
    expect(second.volume).toBe(1);
  });

  it('keeps songs from the same album gapless', async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: true } });
    player.playTracks([tr('a', 'X'), tr('b', 'X')]);
    await flush();
    playing()[0].tick(97);
    expect(playing()).toHaveLength(1);
    expect(player.getSnapshot().current!.id).toBe('local:a');
  });

  it('a skip during the fade stops both and plays what was picked', async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: false } });
    player.playTracks([tr('a', 'X'), tr('b', 'Y'), tr('c', 'Z')]);
    await flush();
    playing()[0].tick(95);
    expect(playing()).toHaveLength(2);
    player.next();
    await flush();
    expect(playing().map((a) => a.src)).toEqual(['/s/local:c']);
  });

  it("doesn't fade into the next song when blocked (sleep timer at the end of a song)", async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: false } });
    engine.crossfadeBlocked = true;
    player.playTracks([tr('a', 'X'), tr('b', 'Y')]);
    await flush();
    playing()[0].tick(97);
    expect(playing()).toHaveLength(1);
  });
});

describe('sound processing', () => {
  it('routes only when a setting needs it, and only same-origin songs', async () => {
    player.playTracks([tr('a', 'X'), tr('b-remote', 'Y')]);
    await flush();
    expect(proc.routed.size).toBe(0); // nothing switched on: untouched
    sound({ mono: true });
    expect(proc.applied!.mono).toBe(true);
    const a = playing()[0];
    expect(proc.isRouted(a)).toBe(true);
    // The next song is from another server: it gets a plain element (a routed one would play silence).
    player.next();
    await flush();
    const b = playing()[0];
    expect(b.src).toBe('https://music.example/local:b-remote');
    expect(proc.isRouted(b)).toBe(false);
  });

  it('levels with ReplayGain: louder through processing, only quieter without', async () => {
    sound({ levelling: true });
    player.playTracks([tr('q', 'X', { replayGainDb: 6 })]);
    await flush();
    const a = playing()[0];
    expect(proc.gains.get(a)).toBeCloseTo(1.995, 2);
    engine.setVolume(0.5);
    expect(proc.gains.get(a)).toBeCloseTo(0.998, 2);

    const plain = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`);
    plain.setSound({ ...DEFAULT_SOUND, levelling: true });
    plain.load(tr('l', 'X', { replayGainDb: -6 }));
    await flush();
    expect(FakeAudio.all.find((x) => x.src === '/s/local:l')!.volume).toBeCloseTo(0.501, 2);
  });

  it('sets the speed on the audio elements', async () => {
    sound({ speed: 1.5 });
    player.playTracks([tr('a', 'X')]);
    await flush();
    expect(playing()[0].playbackRate).toBe(1.5);
    expect(playing()[0].preservesPitch).toBe(true);
  });

  it('skips leading silence and moves on after trailing silence', async () => {
    sound({ skipSilence: true });
    player.playTracks([tr('a', 'X'), tr('b', 'Y')]);
    await flush();
    const a = playing()[0];
    proc.levels.set(a, -90);
    a.tick(0.2);
    expect(a.currentTime).toBeCloseTo(0.7);
    proc.levels.set(a, -20);
    a.tick(1);
    a.tick(50);
    expect(a.currentTime).toBe(50); // silence in the middle isn't touched
    proc.levels.set(a, -90);
    a.tick(92);
    expect(player.getSnapshot().current!.id).toBe('local:a');
    now += 1300;
    a.tick(93.3);
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:b');
  });

  it('fades everything for the sleep timer', async () => {
    player.playTracks([tr('a', 'X')]);
    await flush();
    engine.setMasterFade(0.25);
    expect(playing()[0].volume).toBe(0.25);
    engine.setMasterFade(1);
    expect(playing()[0].volume).toBe(1);
  });
});

describe('sleep timer', () => {
  it('fades out over the last seconds, then pauses and restores the volume', async () => {
    vi.useFakeTimers();
    try {
      player.playTracks([tr('a', 'X'), tr('b', 'Y')]);
      await vi.advanceTimersByTimeAsync(0);
      const a = playing()[0];
      player.setSleepTimer({ minutes: 1 });
      expect(player.getSnapshot().sleep?.endsAt).toBe(Date.now() + 60_000);
      await vi.advanceTimersByTimeAsync(55_000);
      expect(a.volume).toBeCloseTo(0.5, 1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(a.paused).toBe(true);
      expect(player.getSnapshot().sleep).toBeNull();
      expect(a.volume).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it('cancelling restores the volume', async () => {
    vi.useFakeTimers();
    try {
      player.playTracks([tr('a', 'X')]);
      await vi.advanceTimersByTimeAsync(0);
      const a = playing()[0];
      player.setSleepTimer({ minutes: 1 });
      await vi.advanceTimersByTimeAsync(58_000);
      expect(a.volume).toBeLessThan(0.5);
      player.setSleepTimer(null);
      expect(a.volume).toBe(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(a.paused).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('end of song: no crossfade, next song loaded but not started', async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: false } });
    player.playTracks([tr('a', 'X'), tr('b', 'Y')]);
    await flush();
    player.setSleepTimer({ endOfTrack: true });
    const a = playing()[0];
    a.tick(97);
    expect(playing()).toHaveLength(1);
    a.end();
    await flush();
    expect(playing()).toHaveLength(0);
    expect(player.getSnapshot().current?.id).toBe('local:b');
    expect(player.getSnapshot().sleep).toBeNull();
    expect(engine.crossfadeBlocked).toBe(false);
  });
});

describe('which sound options apply to a song', () => {
  const external = (prefix: string, extra: Partial<import('../src/player/engine').ExternalPlayer> = {}) => ({
    handles: (t: Track) => t.id.startsWith(prefix), load() {}, play() {}, pause() {}, seek() {}, stop() {}, setVolume() {}, ...extra,
  });

  it('gives own same-origin songs everything, and remote ones all but the Web Audio effects', () => {
    expect(engine.soundSupport(tr('a', 'X'))).toEqual({ effects: true, eq: true, levelling: true, crossfade: true, speed: true, fade: true });
    expect(engine.soundSupport(tr('remote', 'X'))).toEqual({ effects: false, eq: false, levelling: false, crossfade: true, speed: true, fade: true });
    // ReplayGain levelling only needs the element's volume.
    expect(engine.soundSupport(tr('remote', 'X', { replayGainDb: -3 })).levelling).toBe(true);
  });

  it('gives YouTube speed and the sleep fade, and Spotify only the sleep timer (no phone equalizer)', () => {
    engine.addExternalPlayer(external('youtube:', { setSpeed() {}, effectsTarget: 'youtube' }));
    engine.addExternalPlayer({ ...external('spotify:'), controlsVolume: false, effectsTarget: 'spotify' });
    expect(engine.soundSupport(tr('x', 'X', { id: 'youtube:v1' }))).toEqual({ effects: false, eq: false, levelling: false, crossfade: false, speed: true, fade: true });
    expect(engine.soundSupport(tr('x', 'X', { id: 'spotify:t1' }))).toEqual({ effects: false, eq: false, levelling: false, crossfade: false, speed: false, fade: false });
  });

  it('offers crossfade only to players whose own song fades too, and nothing an embedded player can\'t do (Mixcloud, TIDAL)', () => {
    engine.addExternalPlayer({ ...external('inapp:'), overlapEnd: true });
    engine.addExternalPlayer(external('mixcloud:'));
    expect(engine.soundSupport(tr('x', 'X', { id: 'inapp:1' })).crossfade).toBe(true);
    expect(engine.soundSupport(tr('x', 'X', { id: 'mixcloud:a~b' }))).toEqual({ effects: false, eq: false, levelling: false, crossfade: false, speed: false, fade: true });
  });
});

describe('Spotify and YouTube: phone equalizer and one-sided crossfade', () => {
  class FakeExternal {
    readonly controlsVolume = false;
    readonly effectsTarget = 'spotify';
    loads: string[] = [];
    events: import('../src/player/engine').ExternalEvents | null = null;
    handles(t: Track) { return t.id.startsWith('spotify:'); }
    load(t: Track, _o: unknown, ev: import('../src/player/engine').ExternalEvents) { this.loads.push(t.id); this.events = ev; ev.state({ status: 'playing' }); }
    play() {} pause() {} seek() {} stop() {} setVolume() {}
  }
  class FakeEffects {
    targets: (string | null)[] = [];
    eqs: SoundSettings['eq'][] = [];
    allowed = new Set(['spotify']);
    setTarget(t: string | null) { this.targets.push(t); }
    setEq(s: SoundSettings) { this.eqs.push(s.eq); }
    supports(t: string) { return this.allowed.has(t); }
  }
  let ext: FakeExternal;
  let fx: FakeEffects;
  const sp = (id: string, album: string) => tr(id, album, { id: `spotify:${id}`, providerId: 'spotify', kind: 'streaming' });

  beforeEach(() => {
    ext = new FakeExternal();
    fx = new FakeEffects();
    engine = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`, {
      processor: () => proc,
      externalEffects: fx,
      sameOrigin: (u) => u.startsWith('/'),
      now: () => now,
      setInterval: (fn) => { timers.push(fn); return timers.length - 1; },
      clearInterval: (id) => { timers[id as number] = () => {}; },
    });
    engine.addExternalPlayer(ext);
    player = new PlayerController(engine, null, 1);
  });

  it('points the phone equalizer at Spotify while a Spotify song plays, and shows the EQ only where it reaches', async () => {
    sound({ eq: { enabled: true, preampDb: 0, gains: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0], presetId: null } });
    expect(fx.eqs.at(-1)!.gains[0]).toBe(3);
    player.playTracks([sp('s1', 'Y'), tr('b', 'X')]);
    await flush();
    expect(fx.targets.at(-1)).toBe('spotify');
    expect(engine.soundSupport(sp('s1', 'Y')).eq).toBe(true);
    fx.allowed.clear();
    expect(engine.soundSupport(sp('s1', 'Y')).eq).toBe(false);
    player.next();
    await flush();
    expect(fx.targets.at(-1)).toBeNull(); // our own songs use the app's own EQ
  });

  it('fades our song out while the next Spotify song starts', async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: true } });
    player.playTracks([tr('a', 'X'), sp('s1', 'Y')]);
    await flush();
    const first = playing()[0];
    first.tick(90);
    expect(ext.loads).toEqual([]);
    first.tick(94.5);
    expect(ext.loads).toEqual(['spotify:s1']); // Spotify starts now
    expect(player.getSnapshot().current!.id).toBe('spotify:s1');
    expect(first.paused).toBe(false);
    step(3000);
    expect(first.volume).toBeCloseTo(Math.SQRT1_2, 2);
    step(3100);
    expect(first.paused).toBe(true);
    expect(playing()).toHaveLength(0);
  });

  it('fades our song in after a Spotify song ends', async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: true } });
    player.playTracks([sp('s1', 'Y'), tr('b', 'X')]);
    await flush();
    ext.events!.ended();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:b');
    const el = playing()[0];
    expect(el.volume).toBe(0);
    step(3000);
    expect(el.volume).toBeCloseTo(Math.SQRT1_2, 2);
    step(3100);
    expect(el.volume).toBe(1);
  });

  it('starts at full volume when the Spotify song was skipped, not ended', async () => {
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: true } });
    player.playTracks([sp('s1', 'Y'), tr('b', 'X')]);
    await flush();
    player.next();
    await flush();
    expect(playing()[0].volume).toBe(1);
  });
});

describe('Spotify inside Tunebridge: two-sided crossfade', () => {
  /** An in-app player: its volume works and it can fade out its song while ours starts. */
  class InAppExternal {
    readonly controlsVolume = true;
    readonly effectsTarget = 'youtube';
    readonly overlapEnd = true;
    loads: string[] = [];
    calls: string[] = [];
    volumes: number[] = [];
    events: import('../src/player/engine').ExternalEvents | null = null;
    handles(t: Track) { return t.id.startsWith('spotify:'); }
    load(t: Track, _o: unknown, ev: import('../src/player/engine').ExternalEvents) { this.loads.push(t.id); this.events = ev; ev.state({ status: 'playing', duration: 100 }); }
    play() {} pause() { this.calls.push('pause'); } seek() {} stop() { this.calls.push('stop'); }
    setVolume(v: number) { this.volumes.push(v); }
  }
  let ext: InAppExternal;
  const sp = (id: string, album: string) => tr(id, album, { id: `spotify:${id}`, providerId: 'spotify', kind: 'streaming' });

  beforeEach(() => {
    ext = new InAppExternal();
    engine = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`, {
      processor: () => proc,
      sameOrigin: (u) => u.startsWith('/'),
      now: () => now,
      setInterval: (fn) => { timers.push(fn); return timers.length - 1; },
      clearInterval: (id) => { timers[id as number] = () => {}; },
    });
    engine.addExternalPlayer(ext);
    player = new PlayerController(engine, null, 1);
    sound({ crossfade: { seconds: 6, keepAlbumsGapless: true } });
  });

  it('fades Spotify in while our song fades out', async () => {
    player.playTracks([tr('a', 'X'), sp('s1', 'Y')]);
    await flush();
    const first = playing()[0];
    first.tick(94.5);
    expect(ext.loads).toEqual(['spotify:s1']);
    expect(ext.volumes.at(-1)).toBe(0);
    step(3000);
    expect(ext.volumes.at(-1)).toBeCloseTo(Math.SQRT1_2, 2);
    expect(first.volume).toBeCloseTo(Math.SQRT1_2, 2);
    step(3100);
    expect(ext.volumes.at(-1)).toBe(1);
    expect(first.paused).toBe(true);
  });

  it('starts our next song before the Spotify song ends and fades Spotify out', async () => {
    player.playTracks([sp('s1', 'Y'), tr('b', 'X')]);
    await flush();
    ext.events!.state({ currentTime: 80 });
    expect(player.getSnapshot().current!.id).toBe('spotify:s1');
    ext.events!.state({ currentTime: 94.5 });
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:b');
    expect(ext.calls).not.toContain('stop'); // still playing, fading out
    const el = playing()[0];
    step(3000);
    expect(ext.volumes.at(-1)).toBeCloseTo(Math.SQRT1_2, 2);
    expect(el.volume).toBeCloseTo(Math.SQRT1_2, 2);
    step(3100);
    expect(ext.calls).toContain('stop');
    expect(el.volume).toBe(1);
    // Spotify's own end event afterwards doesn't skip our song.
    ext.events!.ended();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:b');
  });

  it('keeps albums gapless and stops a fading Spotify song on pause', async () => {
    player.playTracks([sp('s1', 'X'), tr('b', 'X')]);
    await flush();
    ext.events!.state({ currentTime: 98 });
    await flush();
    expect(player.getSnapshot().current!.id).toBe('spotify:s1'); // same album: no crossfade

    player.playTracks([sp('s2', 'Y'), tr('c', 'X')]);
    await flush();
    ext.events!.state({ currentTime: 95 });
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:c');
    player.pause();
    expect(ext.calls.at(-1)).toBe('stop');
  });
});

describe('visualizer', () => {
  it('routes our own song only while it shows, without changing settings, and reads nothing from others', async () => {
    const spec = new Uint8Array(8);
    (proc as FakeProcessor & { readSpectrum?: unknown }).readSpectrum = (el: AudioLike, out: Uint8Array) => { if (!proc.routed.has(el)) return false; out.fill(200); return true; };
    player.playTracks([tr('a', 'X'), tr('b-remote', 'Y')]);
    await flush();
    expect(proc.routed.size).toBe(0); // default sound: nothing needs Web Audio
    expect(engine.canVisualize(tr('a', 'X'))).toBe(true);
    expect(engine.canVisualize(tr('b-remote', 'Y'))).toBe(false); // another origin: its sound can't be read
    expect(engine.readSpectrum(spec)).toBe(false);
    const stop = engine.startVisualizing();
    expect(proc.routed.size).toBe(1);
    expect(engine.readSpectrum(spec)).toBe(true);
    expect(spec[0]).toBe(200);
    expect(playing()[0].volume).toBe(1);
    stop(); stop();
    player.next();
    await flush();
    expect(engine.readSpectrum(spec)).toBe(false);
  });
});
