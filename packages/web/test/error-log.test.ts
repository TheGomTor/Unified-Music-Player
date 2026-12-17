import { describe, it, expect, beforeEach } from 'vitest';
import type { Track } from '@ump/core';
import { _setLogStore, clearLog, formatLog, getLog, logError, logWarn, MAX_ENTRIES, scrub } from '../src/log/errorLog';
import { PlaybackEngine } from '../src/player/engine';
import { PlayerController } from '../src/player/controller';
import { FakeAudio } from './fake-audio';

class MemStore { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } }
let clock = 0;
let store: MemStore;
beforeEach(() => {
  store = new MemStore();
  clock = Date.parse('2026-12-01T10:00:00Z');
  _setLogStore(store, () => new Date(clock));
});

describe('error log', () => {
  it('keeps errors and warnings on the device, newest last, at most 500', () => {
    logError('sync', 'subsonic: timeout');
    logWarn('spotify', 'reconnecting');
    expect(getLog().map((e) => [e.level, e.area, e.message])).toEqual([['error', 'sync', 'subsonic: timeout'], ['warn', 'spotify', 'reconnecting']]);
    for (let i = 0; i < MAX_ENTRIES + 20; i++) { clock += 60_000; logError('x', `e${i}`); }
    expect(getLog()).toHaveLength(MAX_ENTRIES);
    expect(getLog().at(-1)!.message).toBe(`e${MAX_ENTRIES + 19}`);
    // Survives a restart.
    _setLogStore(store);
    expect(getLog()).toHaveLength(MAX_ENTRIES);
    clearLog();
    expect(getLog()).toEqual([]);
  });

  it('gives a new list after every change (for the Settings list to update)', () => {
    const before = getLog();
    logWarn('eq', 'refused');
    expect(getLog()).not.toBe(before);
    expect(getLog()).toBe(getLog());
  });

  it('counts the same message repeated within seconds instead of filling the log', () => {
    logError('spotify', 'no connection');
    clock += 2000; logError('spotify', 'no connection');
    clock += 2000; logError('spotify', 'no connection');
    expect(getLog().map((e) => e.message)).toEqual(['no connection (×3)']);
    clock += 60_000; logError('spotify', 'no connection');
    expect(getLog()).toHaveLength(2);
  });

  it('never keeps tokens, keys, passwords or e-mail addresses', () => {
    const s = scrub('GET https://music.example/rest/stream?u=bjorn&t=abc123&s=salt&id=5 Bearer eyJhbGciOi.x.y key=AIzaSyA1234567890abcdefghijk mail me@example.com refresh_token=zzz');
    expect(s).not.toMatch(/bjorn|abc123|salt|eyJ|AIzaSyA1234567890|me@example|zzz/);
    expect(s).toContain('id=5');
    logError('settings', new Error('token=secret123 rejected'));
    expect(JSON.stringify([...store.m.values()])).not.toContain('secret123');
  });

  it('also removes keys written as JSON', () => {
    const s = scrub('refused: {"access_token":"tok\\"en1","token_type":"Bearer","refresh_token": "r2", \'password\': \'pw3\', "title":"Song"}');
    expect(s).not.toMatch(/tok\\|en1|r2|pw3/);
    expect(s).toContain('"title":"Song"');
    expect(s).toContain('"access_token":"…"');
  });

  it('also removes camelCase keys, header values, client ids, signed addresses and private keys', () => {
    const s = scrub([
      '{"refreshToken":"rt1","accessToken":"at2","clientSecret":"cs3","title":"Song"}',
      'X-Emby-Token: et4 X-Plex-Token=pt5 Authorization: Bearer bt6',
      'https://api.example/x?client_id=ci7&track_authorization=ta8&listenToken=lt9&page=2',
      '"session":"se10" nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
      'key ' + 'ab'.repeat(32),
    ].join(' '));
    expect(s).not.toMatch(/rt1|at2|cs3|et4|pt5|bt6|ci7|ta8|lt9|se10|nsec1q|abab/);
    expect(s).toContain('"title":"Song"');
    expect(s).toContain('page=2');
  });

  it('formats a shareable text file, newest first, with details indented', () => {
    logError('crash', 'App crashed: java.lang.IllegalStateException', 'line one\nline two');
    clock += 60_000; logWarn('eq', 'refused');
    const text = formatLog(['Tunebridge error log', 'App 1.2.10']);
    const lines = text.split('\n');
    expect(lines.slice(0, 3)).toEqual(['Tunebridge error log', 'App 1.2.10', '2 entries (newest first)']);
    expect(lines[4]).toMatch(/WARN .*\[eq\]  refused$/);
    expect(lines[5]).toMatch(/ERROR .*\[crash\]  App crashed/);
    expect(lines.slice(6)).toEqual(['    line one', '    line two']);
  });

  it('logs songs that fail to play, including the quiet skips at start-up', async () => {
    FakeAudio.reset();
    const engine = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`);
    const player = new PlayerController(engine, null, 1);
    const tr = (id: string): Track => ({ id: `local:${id}`, providerId: 'local', sourceId: id, kind: 'local', title: id, artist: 'A', album: 'B', durationSec: 100, hasArtwork: false });
    FakeAudio.failing.add('/s/local:a');
    player.playTracks([tr('a'), tr('b')]);
    await new Promise((r) => setTimeout(r, 0));
    expect(getLog().at(-1)).toMatchObject({ level: 'error', area: 'playback' });
    expect(getLog().at(-1)!.message).toMatch(/^a – A \(local\): /);
  });
});
