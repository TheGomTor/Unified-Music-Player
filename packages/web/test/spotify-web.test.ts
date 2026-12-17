import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@ump/core';
import { SpotifyInAppPlayer, SpotifyWebDriver, testSpotifyInApp, toState } from '../src/spotify/webPlayer';

type Cb = (...a: any[]) => void;
/** A stand-in for Spotify's Web Playback SDK. */
class FakeSdkPlayer {
  static last: FakeSdkPlayer | null = null;
  static mode: 'ok' | 'account' | 'init' = 'ok';
  cbs = new Map<string, Cb[]>();
  calls: string[] = [];
  constructor(readonly o: { name: string; getOAuthToken: (cb: (t: string) => void) => void }) { FakeSdkPlayer.last = this; }
  addListener(ev: string, cb: Cb) { this.cbs.set(ev, [...(this.cbs.get(ev) ?? []), cb]); return true; }
  emit(ev: string, d: unknown) { for (const cb of this.cbs.get(ev) ?? []) cb(d); }
  async connect() {
    setTimeout(() => {
      if (FakeSdkPlayer.mode === 'account') this.emit('account_error', { message: 'Premium required' });
      else if (FakeSdkPlayer.mode === 'init') this.emit('initialization_error', { message: 'EME failed' });
      else this.emit('ready', { device_id: 'dev1' });
    }, 0);
    return true;
  }
  disconnect() { this.calls.push('disconnect'); }
  async pause() { this.calls.push('pause'); }
  async resume() { this.calls.push('resume'); }
  async seek(ms: number) { this.calls.push(`seek ${ms}`); }
  async setVolume(v: number) { this.calls.push(`volume ${v}`); }
  current: unknown = null;
  async getCurrentState() { return this.current; }
  state(uri: string, paused: boolean, position: number, duration = 200_000, linked?: string) {
    this.current = { paused, position, duration, track_window: { current_track: { uri, linked_from: { uri: linked ?? null } } } };
    this.emit('player_state_changed', { paused, position, duration, track_window: { current_track: { uri, linked_from: { uri: linked ?? null } } } });
  }
}

const track = (id: string): Track => ({ id: `spotify:${id}`, providerId: 'spotify', sourceId: id, kind: 'stream', title: 'T', artist: 'A', album: 'B', durationSec: 200 } as unknown as Track);
const tokens = (playbackScopes = true) => async () => ({ token: 'TOKEN', playbackScopes });
const tick = () => new Promise((r) => setTimeout(r, 5));

let requests: { url: string; init: RequestInit }[];
const api = (status = 204) => (async (url: string, init: RequestInit) => { requests.push({ url, init }); return new Response(null, { status }); }) as unknown as typeof fetch;

beforeEach(() => {
  requests = [];
  FakeSdkPlayer.mode = 'ok';
  vi.stubGlobal('window', { Spotify: { Player: FakeSdkPlayer } });
  vi.stubGlobal('navigator', { requestMediaKeySystemAccess: async () => ({}) });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Spotify inside Tunebridge (Web Playback SDK)', () => {
  it('reports a relinked song as the song that was asked for', () => {
    expect(toState({ paused: false, position: 5, duration: 9, track_window: { current_track: { uri: 'spotify:track:new', linked_from: { uri: 'spotify:track:old' } } } }))
      .toEqual({ uri: 'spotify:track:old', paused: false, positionMs: 5, durationMs: 9 });
    expect(toState(null)).toBeNull();
  });

  it('plays a queue song on its own device, mirrors the state and reports the end', async () => {
    const driver = new SpotifyWebDriver(tokens(), api());
    const p = new SpotifyInAppPlayer(driver, () => true);
    expect(p.handles(track('x'))).toBe(true);
    expect(new SpotifyInAppPlayer(driver, () => false).handles(track('x'))).toBe(false);
    const states: any[] = []; let ended = 0;
    p.load(track('x'), { autoplay: true }, { state: (s: unknown) => states.push(s), ended: () => { ended++; }, error: (m: string) => { throw new Error(m); } } as any);
    await tick(); await tick();
    expect(requests[0].url).toBe('https://api.spotify.com/v1/me/player/play?device_id=dev1');
    expect(JSON.parse(String(requests[0].init.body))).toEqual({ uris: ['spotify:track:x'] });
    expect((requests[0].init.headers as Record<string, string>).Authorization).toBe('Bearer TOKEN');
    const sdk = FakeSdkPlayer.last!;
    sdk.state('spotify:track:x', false, 1000);
    expect(states.at(-1)).toMatchObject({ status: 'playing', currentTime: 1, duration: 200 });
    p.seek(30); await tick();
    expect(sdk.calls).toContain('seek 30000');
    p.setVolume(0.5, false);
    expect(sdk.calls).toContain('volume 0.5');
    sdk.state('spotify:track:x', true, 0);
    expect(ended).toBe(1);
    p.stop();
  });

  it('explains what is missing: DRM, the playback permission, Premium', async () => {
    vi.stubGlobal('navigator', {});
    await expect(new SpotifyWebDriver(tokens(), api()).connect()).rejects.toMatchObject({ step: 'drm' });
    vi.stubGlobal('navigator', { requestMediaKeySystemAccess: async () => ({}) });
    await expect(new SpotifyWebDriver(tokens(false), api()).connect()).rejects.toMatchObject({ step: 'signin' });
    FakeSdkPlayer.mode = 'account';
    await expect(new SpotifyWebDriver(tokens(), api()).connect()).rejects.toThrow(/Premium/);
  });

  it('runs the in-app test step by step', async () => {
    const driver = new SpotifyWebDriver(tokens(), api());
    const run = testSpotifyInApp(driver, tokens(), async () => 'spotify:track:t1');
    for (let i = 0; i < 5; i++) await tick();
    FakeSdkPlayer.last!.state('spotify:track:t1', false, 2500);
    const r = await run;
    expect(r.ok).toBe(true);
    expect(r.steps.map((s) => s.ok)).toEqual([true, true, true, true, true, true]);

    FakeSdkPlayer.mode = 'init';
    const bad = await testSpotifyInApp(new SpotifyWebDriver(tokens(), api()), tokens(), async () => 'spotify:track:t1');
    expect(bad.ok).toBe(false);
    expect(bad.steps.at(-1)).toMatchObject({ label: "Spotify's player started", ok: false });
    expect(bad.steps.at(-1)!.detail).toMatch(/EME failed/);
  });

  it('counts a song as playing from the current position, not only from change events', async () => {
    const driver = new SpotifyWebDriver(tokens(), api());
    const run = testSpotifyInApp(driver, tokens(), async () => 'spotify:track:t1');
    for (let i = 0; i < 5; i++) await tick();
    const sdk = FakeSdkPlayer.last!;
    sdk.state('spotify:track:t1', false, 0); // the start event: position 0
    sdk.current = { paused: false, position: 3000, duration: 200_000, track_window: { current_track: { uri: 'spotify:track:t1' } } };
    const r = await run;
    expect(r.ok).toBe(true);
    expect(r.steps.at(-1)!.detail).toBe('3 s heard');
  });

  it('Tunebridge 2: starts Spotify again after it paused by itself while out of sight, once the call is over', async () => {
    const doc = new EventTarget();
    vi.stubGlobal('document', doc);
    const p = new SpotifyInAppPlayer(new SpotifyWebDriver(tokens(), api()), () => true);
    p.resumeOwnPauses = true;
    let calls = 0;
    p.inCall = async () => calls++ < 1;
    p.load(track('x'), { autoplay: true }, { state: () => {}, ended: () => {}, error: (m: string) => { throw new Error(m); } } as any);
    await tick(); await tick();
    const sdk = FakeSdkPlayer.last!;
    sdk.state('spotify:track:x', false, 50_000);
    doc.dispatchEvent(new Event('umphidden'));
    const before = requests.length + sdk.calls.length;
    sdk.state('spotify:track:x', true, 60_000);
    await new Promise((r) => setTimeout(r, 3500));
    expect(calls).toBe(2);
    expect(requests.length + sdk.calls.length).toBeGreaterThan(before);
    p.stop();
  }, 10_000);

  it('leaves a pause alone in 1.x, while on screen, and when the user paused', async () => {
    const doc = new EventTarget();
    vi.stubGlobal('document', doc);
    const run = async (setup: (p: SpotifyInAppPlayer, sdk: FakeSdkPlayer) => void) => {
      const p = new SpotifyInAppPlayer(new SpotifyWebDriver(tokens(), api()), () => true);
      p.load(track('x'), { autoplay: true }, { state: () => {}, ended: () => {}, error: (m: string) => { throw new Error(m); } } as any);
      await tick(); await tick();
      const sdk = FakeSdkPlayer.last!;
      sdk.state('spotify:track:x', false, 50_000);
      setup(p, sdk);
      const before = requests.length + sdk.calls.filter((c) => c === 'resume').length;
      sdk.state('spotify:track:x', true, 60_000);
      await new Promise((r) => setTimeout(r, 400));
      const after = requests.length + sdk.calls.filter((c) => c === 'resume').length;
      p.stop();
      return after - before;
    };
    expect(await run(() => { doc.dispatchEvent(new Event('umphidden')); })).toBe(0);
    expect(await run((p) => { p.resumeOwnPauses = true; doc.dispatchEvent(new Event('umpvisible')); })).toBe(0);
  });
});
