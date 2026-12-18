import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DEMO_CATALOG, youtubeToTrack, type Track } from '@ump/core';
import { DeviceBackend, nativeToRecord, type DeviceDeps, type NativeAudioTrack, type PermissionResult } from '../src/backend/device';
import { MemoryKV } from '../src/backend/kv';
import { startFakeSubsonic } from '../../server/test/fake-subsonic';
import { startFakeJellyfin } from './fake-jellyfin';
import { startFakeFunkwhale } from './fake-funkwhale';
import { startFakePlex } from './fake-plex';
import { startFakeDrive, DRIVE_FOLDER_MIME, type FakeDriveFile } from './fake-drive';
import { startFakeGraph, type FakeItem } from './fake-onedrive';

const row = (id: number, over: Partial<NativeAudioTrack> = {}): NativeAudioTrack => ({
  id: String(id), title: `Song ${id}`, artist: 'Phone Artist', album: 'Phone Album', albumId: '77', track: id,
  durationMs: 180500, mimeType: 'audio/mpeg', uri: `content://media/external/audio/media/${id}`, displayName: `song${id}.mp3`, ...over,
});

function makeDeps(over: Partial<DeviceDeps> = {}) {
  const state = { perm: 'granted' as PermissionResult, rows: [row(1), row(2, { title: 'Déjà Vu', artist: 'Café Strings' })], revoked: [] as string[], secrets: new Map<string, string>(), objectUrls: 0 };
  const deps: DeviceDeps = {
    demo: true,
    kv: new MemoryKV(),
    mediaLibrary: { permission: async () => state.perm, list: async () => state.rows },
    secrets: { get: async (k) => state.secrets.get(k) ?? null, set: async (k, v) => void state.secrets.set(k, v), remove: async (k) => void state.secrets.delete(k) },
    localMediaUrl: (id) => `/_ump_media_/${id}`,
    localArtworkUrl: (id) => `/_ump_art_/${id}`,
    objectUrl: () => `blob:demo-${++state.objectUrls}`,
    revokeObjectUrl: (u) => void state.revoked.push(u),
    ...over,
  };
  return { deps, state };
}

describe('nativeToRecord (MediaStore → catalog)', () => {
  it('decodes disc/track numbers, durations and formats', () => {
    expect(nativeToRecord(row(1, { track: 2005, durationMs: 61234, mimeType: 'audio/flac' }))).toMatchObject({
      providerId: 'local', sourceId: '1', kind: 'local', trackNo: 5, discNo: 2, durationSec: 61.234, format: 'flac', artworkRef: '77', uri: 'content://media/external/audio/media/1',
    });
    expect(nativeToRecord(row(1, { track: 3 }))).toMatchObject({ trackNo: 3, discNo: null });
    expect(nativeToRecord(row(1, { track: 0, durationMs: 0 }))).toMatchObject({ trackNo: null, durationSec: null });
  });
  it('cleans MediaStore placeholders and falls back to the file name', () => {
    const r = nativeToRecord(row(9, { title: null, artist: '<unknown>', album: null, mimeType: null, displayName: 'Voice Memo 3.m4a' }));
    expect(r).toMatchObject({ title: 'Voice Memo 3', artist: 'Unknown Artist', album: 'Unknown Album', format: 'm4a' });
  });
});

describe('DeviceBackend: editing phone songs\' info', () => {
  /** Fake native side: keeps "file tags" per id and updates the MediaStore rows like a rescan would. */
  function withTagWriter() {
    const made = makeDeps();
    const files = new Map<string, { title: string; artist: string; album: string }>([
      ['1', { title: 'Song 1', artist: 'Phone Artist', album: 'Phone Album' }],
      ['2', { title: 'Déjà Vu', artist: 'Café Strings', album: 'Phone Album' }],
    ]);
    const calls: string[] = [];
    made.state.rows.push(row(3, { mimeType: 'audio/opus', displayName: 'x.opus' }));
    made.deps.mediaLibrary!.writeTags = async (id, tags) => {
      calls.push(`${id}:${tags.title}`);
      if (tags.title === 'DENY') throw new Error("You didn't allow the app to change this file");
      const original = files.get(id)!;
      files.set(id, { ...tags });
      const i = made.state.rows.findIndex((r) => r.id === id);
      made.state.rows[i] = { ...made.state.rows[i], title: tags.title || `song${id}`, artist: tags.artist || '<unknown>', album: tags.album || null };
      return { original, track: made.state.rows[i] };
    };
    return { ...made, files, calls };
  }

  it('writes tags, keeps the first original, survives a rescan and restart, and resets', async () => {
    const { deps, files, calls } = withTagWriter();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    expect(await b.tagInfo('local:1')).toEqual({ editable: true, original: null, cover: { editable: false, changed: false } });

    const t = await b.editTags('local:1', { title: '  New Name ', artist: 'Björk', album: '' });
    expect(t).toMatchObject({ id: 'local:1', title: 'New Name', artist: 'Björk', album: 'Unknown Album' });
    expect(t).not.toHaveProperty('uri');
    expect(files.get('1')).toEqual({ title: 'New Name', artist: 'Björk', album: '' });
    await b.editTags('local:1', { title: 'Second', artist: 'B', album: 'C' });
    expect((await b.tagInfo('local:1')).original).toEqual({ title: 'Song 1', artist: 'Phone Artist', album: 'Phone Album' });
    expect((await b.tracks({ q: 'second' })).tracks.map((x) => x.id)).toEqual(['local:1']);

    await b.refreshAll();
    expect((await b.tracks({ q: 'second' })).total).toBe(1);
    const b2 = new DeviceBackend(deps);
    expect((await b2.tagInfo('local:1')).original?.title).toBe('Song 1');

    const reset = await b2.resetTags('local:1');
    expect(reset).toMatchObject({ title: 'Song 1', artist: 'Phone Artist', album: 'Phone Album' });
    expect(files.get('1')).toEqual({ title: 'Song 1', artist: 'Phone Artist', album: 'Phone Album' });
    expect((await b2.tagInfo('local:1')).original).toBeNull();
    // Reset with nothing to reset doesn't touch the file.
    const n = calls.length;
    await b2.resetTags('local:1');
    expect(calls.length).toBe(n);
  });

  const one = async (b: DeviceBackend, id: string) => (await b.tracks({ limit: 500 })).tracks.find((x) => x.id === id)!;

  it('changes a phone song\'s cover in its file, shows it from the file, and puts the original back', async () => {
    const made = withTagWriter();
    // Song 1 has no cover of its own (albumId 0 → nothing to show).
    made.state.rows[0] = { ...made.state.rows[0], albumId: null };
    const art: string[] = [];
    made.deps.mediaLibrary!.writeArt = async (id, a) => {
      art.push('reset' in a ? `${id}:reset` : `${id}:${a.mime}:${a.width}x${a.height}:${a.image}`);
      if ('image' in a && a.image === 'DENY') throw new Error("You didn't allow the app to change this file");
      return { track: made.state.rows.find((r) => r.id === id) };
    };
    let t = Date.parse('2026-12-17T10:00:00Z');
    const b = new DeviceBackend({ ...made.deps, now: () => t });
    await b.refreshAll();
    const song = await one(b, 'local:1');
    expect(song.hasArtwork).toBe(false);
    expect(await b.tagInfo('local:1')).toMatchObject({ cover: { editable: true, changed: false } });

    const changed = await b.setSongCover!('local:1', { data: 'QUJD', mime: 'image/jpeg', width: 600, height: 600 });
    expect(art).toEqual(['1:image/jpeg:600x600:QUJD']);
    expect(changed).toMatchObject({ id: 'local:1', title: 'Song 1', hasArtwork: true });
    const url1 = b.artworkUrl(changed);
    expect(url1).toBe(`/_ump_art_/s1-${t}`);
    expect((await b.tagInfo('local:1')).cover).toEqual({ editable: true, changed: true });
    // Another song of the album keeps the album's cover.
    expect(b.artworkUrl(await one(b, 'local:2'))).toBe('/_ump_art_/77');

    // A second change gets a new address, so nothing old is shown from a cache; kept across a restart.
    t += 60_000;
    await b.setSongCover!('local:1', { data: 'REVG', mime: 'image/jpeg', width: 10, height: 20 });
    const b2 = new DeviceBackend({ ...made.deps, now: () => t });
    const again = await one(b2, 'local:1');
    expect(b2.artworkUrl(again)).toBe(`/_ump_art_/s1-${t}`);
    expect(again.hasArtwork).toBe(true);

    const back = await b2.resetSongCover!('local:1');
    expect(art.at(-1)).toBe('1:reset');
    expect(back.hasArtwork).toBe(false);
    expect((await b2.tagInfo('local:1')).cover).toEqual({ editable: true, changed: false });

    // Refused by the user: nothing changes.
    await expect(b2.setSongCover!('local:1', { data: 'DENY', mime: 'image/jpeg', width: 1, height: 1 })).rejects.toThrow(/allow/);
    expect((await b2.tagInfo('local:1')).cover?.changed).toBe(false);
    // Only own phone songs of a supported type.
    await expect(b2.setSongCover!('local:3', { data: 'QUJD', mime: 'image/jpeg', width: 1, height: 1 })).rejects.toThrow(/OPUS/);
  });

  it('refuses streaming songs, unsupported formats and empty titles, and keeps state when the user says no', async () => {
    const { deps, files } = withTagWriter();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const mock = `mock:${DEMO_CATALOG[0].sourceId}`;
    expect((await b.tagInfo(mock)).editable).toBe(false);
    expect((await b.tagInfo('local:3')).editable).toBe(false);
    await expect(b.editTags(mock, { title: 'a', artist: 'b', album: 'c' })).rejects.toThrow(/stored on this phone/);
    await expect(b.editTags('local:3', { title: 'a', artist: 'b', album: 'c' })).rejects.toThrow(/OPUS/);
    await expect(b.editTags('local:1', { title: ' ', artist: 'b', album: 'c' })).rejects.toThrow(/title/);
    await expect(b.editTags('local:1', { title: 'DENY', artist: 'b', album: 'c' })).rejects.toThrow(/allow/);
    expect((await b.tagInfo('local:1')).original).toBeNull();
    expect(files.get('1')?.title).toBe('Song 1');
    expect((await b.tracks({ q: 'song 1' })).total).toBe(1);
    // In a browser preview there is no native side: nothing is editable.
    const web = new DeviceBackend({ ...deps, mediaLibrary: null });
    expect((await web.tagInfo('local:1')).editable).toBe(false);
  });
});

describe('DeviceBackend: downloading missing covers', () => {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 7]);
  function artDeps(over: { type?: string; down?: boolean } = {}) {
    const made = makeDeps();
    // Album 77 ("Phone Album") has no art on the phone; album 88 has its own.
    made.state.rows.push(row(5, { album: 'Has Art', albumId: '88', title: 'Covered' }));
    const hits: string[] = [];
    const urls: string[] = [];
    made.deps.fetch = (async (input: string | URL | Request) => {
      const u = String(input);
      hits.push(u);
      if (u.startsWith('/_ump_art_/')) return new Response(u.endsWith('/88') ? JPEG : 'no', { status: u.endsWith('/88') ? 200 : 404 });
      if (over.down) throw new TypeError('Failed to fetch');
      const url = new URL(u);
      if (url.pathname === '/ws/2/release-group/') {
        const q = url.searchParams.get('query') ?? '';
        const [, name, artist] = q.match(/:"([^"]*)" AND artist:"([^"]*)"/) ?? [];
        return Response.json({ 'release-groups': [{ id: 'rg1', score: 100, title: name, 'artist-credit': [{ name: artist }] }] });
      }
      if (url.pathname.startsWith('/caa/')) return new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    made.deps.objectUrl = (_d, mime) => { const u = `blob:art-${urls.length + 1}-${mime}`; urls.push(u); return u; };
    made.deps.musicBrainzUrl = 'https://mb.test/ws/2';
    made.deps.coverArtUrl = 'https://mb.test/caa';
    made.deps.artMinIntervalMs = 0;
    made.deps.genreMinIntervalMs = 0;
    made.deps.connectionType = () => over.type;
    return { ...made, hits, urls };
  }
  /** Wait (up to 5 s) until the background cover search is idle and `done` holds. */
  const until = async (b: DeviceBackend, done: (s: Awaited<ReturnType<DeviceBackend['artwork']['status']>>) => boolean = () => true) => {
    for (let i = 0; i < 500; i++) {
      const s = await b.artwork.status();
      if (!s.running && done(s)) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('cover search did not finish');
  };
  const settle = async (b: DeviceBackend) => { await b.refreshAll(); await b.artwork.fetchNow(); await until(b); };

  it('finds covers for phone albums without art, keeps own art, and reuses everything after a restart', async () => {
    const { deps, hits } = artDeps({ type: 'wifi' });
    const b = new DeviceBackend(deps);
    await settle(b);
    const songs = (await b.tracks({ source: 'local' })).tracks;
    const bare = songs.filter((t) => t.album === 'Phone Album');
    expect(bare.length).toBe(2);
    for (const t of bare) {
      expect(t.hasArtwork).toBe(true);
      expect(b.artworkUrl(t)).toMatch(/^blob:art-1-image\/jpeg$/);
    }
    const covered = songs.find((t) => t.album === 'Has Art')!;
    expect(b.artworkUrl(covered)).toBe('/_ump_art_/88');
    // Demo songs keep their generated covers and are never searched.
    const demo = (await b.tracks({ source: 'streaming' })).tracks[0];
    expect(b.artworkUrl(demo)).toMatch(/^data:image\/svg/);
    // One search per album+artist (the two songs have different artists); the phone album with art isn't searched.
    expect(hits.filter((h) => h.includes('/ws/2/release-group/')).map((h) => decodeURIComponent(h).match(/artist:"([^"]+)"/)![1])).toEqual(['Phone Artist', 'Café Strings']);
    expect(await b.artwork.status()).toMatchObject({ enabled: true, wifiOnly: true, found: 2, missing: 0, lastError: null });

    const n = hits.length;
    const b2 = new DeviceBackend({ ...deps });
    await settle(b2);
    expect((await b2.tracks({ q: 'song 1' })).tracks[0].hasArtwork).toBe(true);
    expect(b2.artworkUrl((await b2.tracks({ q: 'song 1' })).tracks[0])).toMatch(/^blob:/);
    expect(hits.slice(n).filter((h) => !h.startsWith('/_ump_art_/') && !h.includes('api.deezer.com'))).toEqual([]);
  });

  it('downloads a cover for a phone song whose own cover check got no answer (added folders too)', async () => {
    const made = artDeps({ type: 'wifi' });
    const base = made.deps.fetch!;
    const fid = 'd0000000000000009';
    made.deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === `/_ump_art_/${fid}`) throw new TypeError('Failed to fetch');
      return base(input, init);
    }) as typeof fetch;
    made.deps.mediaLibrary = {
      ...made.deps.mediaLibrary!, listFolders: async () => [], pickFolder: async () => null, removeFolder: async () => {},
      listFolderTracks: async () => [row(0, { id: fid, title: 'Carry on Wayward Son', artist: 'Kansas', album: 'Leftoverture', albumId: fid, relativePath: 'Music/', displayName: 'kansas.mp3' })],
    };
    const b = new DeviceBackend(made.deps);
    await settle(b);
    const song = (await b.tracks({ q: 'wayward' })).tracks[0];
    expect(song.hasArtwork).toBe(true);
    expect(b.artworkUrl(song)).toMatch(/^blob:art-/);
    expect(made.hits.some((h) => decodeURIComponent(h).includes('Leftoverture'))).toBe(true);
    expect((await b.artwork.status()).missing).toBe(0);
  });

  it('waits for Wi-Fi, can be turned off, and shows no cover until one is found', async () => {
    const { deps, hits } = artDeps({ type: 'cellular' });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    await b.artwork.status();
    const t = (await b.tracks({ q: 'song 1' })).tracks[0];
    expect(hits.some((h) => h.includes('mb.test'))).toBe(false);
    // Album checked and has no art of its own: no broken image.
    expect(t.hasArtwork).toBe(false);
    expect(b.artworkUrl({ ...t, hasArtwork: true })).toBeNull();
    expect((await b.artwork.status()).lastError).toBe('Waiting for Wi-Fi');

    await b.artwork.setOptions({ enabled: false });
    await b.artwork.setOptions({ wifiOnly: false });
    expect(hits.some((h) => h.includes('mb.test'))).toBe(false);
    await b.artwork.setOptions({ enabled: true });
    await until(b, (st) => st.found === 2);
    expect((await b.artwork.status()).found).toBe(2);
    expect(await new DeviceBackend(deps).artwork.status()).toMatchObject({ enabled: true, wifiOnly: false });
  });

  it('reports being offline and tries again next time', async () => {
    const { deps } = artDeps({ down: true });
    const b = new DeviceBackend(deps);
    await settle(b);
    expect(await b.artwork.status()).toMatchObject({ found: 0, missing: 2 });
    expect((await b.artwork.status()).lastError).toMatch(/unreachable/);
  });
});

describe('DeviceBackend', () => {
  it('syncs phone music + demo stream into one searchable library', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const { stats, providers } = await b.providers();
    expect(stats).toMatchObject({ total: 2 + DEMO_CATALOG.length, local: 2, streaming: DEMO_CATALOG.length });
    expect(providers.map((p) => [p.id, p.available])).toEqual([['local', true], ['mock', true]]);
    expect((await b.tracks({ q: 'deja cafe' })).tracks.map((t) => t.title)).toEqual(['Déjà Vu']);
    expect((await b.tracks({ source: 'local' })).total).toBe(2);
    const t = (await b.tracks({ source: 'local' })).tracks[0] as unknown as Record<string, unknown>;
    expect(t).not.toHaveProperty('uri');
  });

  it('persists catalog and playlists across restarts', async () => {
    const { deps } = makeDeps();
    const b1 = new DeviceBackend(deps);
    await b1.refreshAll();
    const pl = await b1.createPlaylist('Mixed', ['local:1', `mock:${DEMO_CATALOG[0].sourceId}`]);
    const b2 = new DeviceBackend({ ...deps, mediaLibrary: null });
    expect((await b2.tracks({})).total).toBe(2 + DEMO_CATALOG.length);
    expect((await b2.playlist(pl.id)).entries.map((e) => e.track?.title)).toEqual(['Song 1', DEMO_CATALOG[0].title]);
  });

  it('keeps the previous phone catalog and explains when permission is denied', async () => {
    const { deps, state } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    state.perm = 'denied';
    await b.refreshAll();
    const { providers, refresh, stats } = await b.providers();
    expect(providers[0]).toMatchObject({ id: 'local', available: false, status: expect.stringMatching(/Permissions/) });
    expect(refresh.lastResults.local.errors[0]).toMatch(/denied/);
    expect(stats.local).toBe(2);
    expect(refresh.lastResults.mock.errors).toEqual([]);
  });

  it('removes deleted songs on rescan; playlists keep them as unavailable', async () => {
    const { deps, state } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const pl = await b.createPlaylist('P', ['local:2']);
    state.rows = [row(1)];
    await b.refreshAll();
    expect((await b.providers()).stats.local).toBe(1);
    expect((await b.playlist(pl.id)).entries[0]).toMatchObject({ track: null, missing: { title: 'Déjà Vu' } });
  });

  it('coalesces concurrent refreshes', async () => {
    const { deps } = makeDeps();
    let calls = 0;
    deps.mediaLibrary = { permission: async () => 'granted', list: async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return [row(1)]; } };
    const b = new DeviceBackend(deps);
    await Promise.all([b.refreshAll(), b.refreshAll(), b.refreshAll()]);
    expect(calls).toBe(1);
  });

  it('builds playable URLs per source (content URI, cached demo blobs)', async () => {
    const { deps, state } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const local = (await b.tracks({ source: 'local' })).tracks.find((t) => t.id === 'local:1')!;
    expect(b.streamUrl(local)).toBe('/_ump_media_/1');
    expect(b.artworkUrl(local)).toBe('/_ump_art_/77');

    const demo = (await b.tracks({ provider: 'mock', limit: 100 })).tracks;
    const u1 = b.streamUrl(demo[0]);
    expect(b.streamUrl(demo[0])).toBe(u1); // cached, not re-synthesized
    for (const t of demo.slice(1, 7)) b.streamUrl(t);
    expect(state.revoked).toEqual([u1]); // LRU keeps 6
    expect(b.artworkUrl(demo[0])).toMatch(/^data:image\/svg\+xml/);
    expect(b.streamUrl({ ...local, providerId: 'spotify', id: 'spotify:x' })).toMatch(/^about:invalid/);
  });

  it('maps playlist errors like the server (404 / 400)', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    await expect(b.playlist(99)).rejects.toMatchObject({ statusCode: 404 });
    await expect(b.createPlaylist('x', ['local:nope'])).rejects.toMatchObject({ statusCode: 400 });
    await expect(b.createPlaylist('  ')).rejects.toThrow(/name/);
  });

  it('works without the native library (browser preview): demo only', async () => {
    const { deps } = makeDeps({ mediaLibrary: null });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const { providers, stats } = await b.providers();
    expect(providers[0]).toMatchObject({ id: 'local', available: false, status: expect.stringMatching(/Android app/) });
    expect(stats.total).toBe(DEMO_CATALOG.length);
  });
});

describe('DeviceBackend + Subsonic', () => {
  let fake: Awaited<ReturnType<typeof startFakeSubsonic>>;
  beforeEach(async () => { fake = await startFakeSubsonic(); });
  afterEach(() => fake.close());

  it('validates and tests the connection before saving', async () => {
    const { deps, state } = makeDeps();
    const b = new DeviceBackend(deps);
    expect(await b.settings.saveSubsonic({ url: 'not a url', user: 'a', password: 'b' })).toMatchObject({ ok: false, message: /full server address/ });
    expect(await b.settings.saveSubsonic({ url: 'ftp://x', user: 'a', password: 'b' })).toMatchObject({ ok: false });
    expect(await b.settings.saveSubsonic({ url: fake.url, user: fake.user, password: 'wrong' })).toMatchObject({ ok: false, message: /40/ });
    expect(await b.settings.getSubsonic()).toBeNull();
    expect(state.secrets.size).toBe(0);
  });

  it('saves the password only in secure storage, syncs, streams with token auth, and disconnects', async () => {
    const { deps, state } = makeDeps();
    const kv = deps.kv as MemoryKV;
    const b = new DeviceBackend(deps);
    const r = await b.settings.saveSubsonic({ url: `${fake.url}/`, user: fake.user, password: fake.password, transcodeFormat: 'mp3' });
    expect(r).toMatchObject({ ok: true, message: /Connected/ });
    expect(state.secrets.get('subsonic.password')).toBe(fake.password);
    expect(JSON.stringify([...kv.data])).not.toContain(fake.password);
    expect(await b.settings.getSubsonic()).toEqual({ url: fake.url, user: fake.user, transcodeFormat: 'mp3', hasPassword: true });

    await b.refreshAll();
    const { stats, providers } = await b.providers();
    expect(stats.byProvider.subsonic).toBe(7);
    expect(providers.find((p) => p.id === 'subsonic')).toMatchObject({ available: true });
    const song = (await b.tracks({ provider: 'subsonic', limit: 1 })).tracks[0];
    const url = new URL(b.streamUrl(song));
    expect(url.pathname).toBe('/rest/stream.view');
    expect(url.searchParams.get('format')).toBe('mp3');
    expect(url.toString()).not.toContain(fake.password);
    const res = await fetch(url, { headers: { range: 'bytes=0-3' } });
    expect(res.status).toBe(206);
    expect(new URL(b.artworkUrl(song)!).searchParams.get('id')).toMatch(/^al-/);

    // restart: settings and password come back
    const b2 = new DeviceBackend(deps);
    expect((await b2.settings.getSubsonic())?.hasPassword).toBe(true);
    expect(new URL(b2.streamUrl(song)).searchParams.get('u')).toBe(fake.user);

    const pl = await b.createPlaylist('S', [song.id]);
    await b.settings.removeSubsonic();
    expect(state.secrets.size).toBe(0);
    expect((await b.providers()).stats.byProvider.subsonic).toBeUndefined();
    expect((await b.playlist(pl.id)).entries[0].track).toBeNull();
  });

  it('keeps the Subsonic catalog when the server is down during a rescan', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.settings.saveSubsonic({ url: fake.url, user: fake.user, password: fake.password });
    await b.refreshAll();
    await fake.close();
    await b.refreshAll();
    const { stats, providers, refresh } = await b.providers();
    expect(stats.byProvider.subsonic).toBe(7);
    expect(providers.find((p) => p.id === 'subsonic')!.available).toBe(false);
    expect(refresh.lastResults.subsonic.errors[0]).toMatch(/unreachable/);
    fake = await startFakeSubsonic(); // for afterEach
  });
});

describe('DeviceBackend + Jellyfin', () => {
  let fake: Awaited<ReturnType<typeof startFakeJellyfin>>;
  beforeEach(async () => { fake = await startFakeJellyfin(); });
  afterEach(() => fake.close());

  it('checks the address and the sign-in before saving anything', async () => {
    const { deps, state } = makeDeps();
    const b = new DeviceBackend(deps);
    expect(await b.settings.saveJellyfin!({ url: '', user: 'a', password: 'b' })).toMatchObject({ ok: false, message: /server address/ });
    expect(await b.settings.saveJellyfin!({ url: 'ftp://x', user: 'a', password: 'b' })).toMatchObject({ ok: false });
    expect(await b.settings.saveJellyfin!({ url: fake.url, user: fake.user, password: 'wrong' })).toMatchObject({ ok: false, message: /refused the sign-in/ });
    expect(await b.settings.getJellyfin!()).toBeNull();
    expect(state.secrets.size).toBe(0);
  });

  it('keeps only the token, syncs every song, streams with Range, survives a restart and signs out', async () => {
    const { deps, state } = makeDeps();
    const kv = deps.kv as MemoryKV;
    const b = new DeviceBackend(deps);
    const r = await b.settings.saveJellyfin!({ url: `${fake.url}/web/index.html`, user: fake.user, password: fake.password });
    expect(r).toMatchObject({ ok: true, message: /Signed in to Home Jelly \(Jellyfin 10\.10\.3\) as Anna/ });
    expect(fake.state.authHeaders[0]).toMatch(/^MediaBrowser Client="Tunebridge", Device="Android", DeviceId="tunebridge-[0-9a-f]+"/);
    expect(state.secrets.get('jellyfin.token')).toBe(fake.token);
    const stored = JSON.stringify([...kv.data]) + JSON.stringify([...state.secrets]);
    expect(stored).not.toContain(fake.password);
    expect(JSON.stringify([...kv.data])).not.toContain(fake.token);
    expect(await b.settings.getJellyfin!()).toEqual({ url: fake.url, user: 'Anna', serverName: 'Home Jelly', signedIn: true });

    await b.refreshAll();
    const { stats, providers } = await b.providers();
    expect(stats.byProvider.jellyfin).toBe(7);
    expect(providers.find((p) => p.id === 'jellyfin')).toMatchObject({ available: true, status: '7 songs on Home Jelly' });
    const songs = (await b.tracks({ provider: 'jellyfin', limit: 50 })).tracks;
    const s1 = songs.find((t) => t.sourceId === 's1')!;
    expect(s1).toMatchObject({ title: 'Song 1', artist: 'Band; Guest', album: 'First Album', albumArtist: 'Band', trackNo: 1, durationSec: 180, format: 'flac', genre: 'Rock', year: 2001 });
    expect(songs.find((t) => t.sourceId === 's3')!.replayGainDb).toBe(-6.5);
    const url = new URL(b.streamUrl(s1));
    expect(url.pathname).toBe('/Audio/s1/stream');
    expect(url.searchParams.get('static')).toBe('true');
    const res = await fetch(url, { headers: { range: 'bytes=0-3' } });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe('ID3f');
    expect(new URL(b.artworkUrl(songs.find((t) => t.sourceId === 's2')!)!).pathname).toBe('/Items/s2/Images/Primary');
    expect(new URL(b.artworkUrl(s1)!).pathname).toBe('/Items/al1/Images/Primary');
    expect(b.artworkUrl(songs.find((t) => t.sourceId === 's6')!)).toBeNull();
    // Songs with several artists count under each.
    expect((await b.artists({})).artists.map((a) => a.name)).toEqual(expect.arrayContaining(['Band', 'Guest']));

    const b2 = new DeviceBackend(deps);
    expect((await b2.settings.getJellyfin!())?.signedIn).toBe(true);
    expect(new URL(b2.streamUrl(s1)).searchParams.get('api_key')).toBe(fake.token);

    const pl = await b.createPlaylist('J', [s1.id]);
    await b.settings.removeJellyfin!();
    expect(fake.state.logouts).toBe(1);
    expect(state.secrets.has('jellyfin.token')).toBe(false);
    expect((await b.providers()).stats.byProvider.jellyfin).toBeUndefined();
    expect((await b.playlist(pl.id)).entries[0].track).toBeNull();
  });

  it('keeps the catalog when the server is down, and a restored backup without the sign-in asks to sign in again', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.settings.saveJellyfin!({ url: fake.url, user: fake.user, password: fake.password });
    await b.refreshAll();
    await fake.close();
    await b.refreshAll();
    const { stats, providers, refresh } = await b.providers();
    expect(stats.byProvider.jellyfin).toBe(7);
    expect(providers.find((p) => p.id === 'jellyfin')!.available).toBe(false);
    expect(refresh.lastResults.jellyfin.errors[0]).toMatch(/unreachable/);
    fake = await startFakeJellyfin(); // for afterEach

    const backup = await b.exportBackup();
    expect(JSON.stringify(backup)).not.toContain('tok-123');
    const other = makeDeps();
    const b3 = new DeviceBackend(other.deps);
    await b3.importBackup(backup);
    const b4 = new DeviceBackend(other.deps);
    expect(await b4.settings.getJellyfin!()).toMatchObject({ serverName: 'Home Jelly', signedIn: false });
    expect((await b4.providers()).providers.find((p) => p.id === 'jellyfin')).toMatchObject({ available: false, status: /sign in again/ });
  });
});

describe('DeviceBackend + Emby', () => {
  let fake: Awaited<ReturnType<typeof startFakeJellyfin>>;
  beforeEach(async () => { fake = await startFakeJellyfin({ emby: true }); });
  afterEach(() => fake.close());

  it('finds the API under /emby, keeps only its own token and syncs next to Jellyfin', async () => {
    const { deps, state } = makeDeps();
    const b = new DeviceBackend(deps);
    expect(await b.settings.saveEmby!({ url: fake.url, user: fake.user, password: 'wrong' })).toMatchObject({ ok: false, message: /Emby refused the sign-in/ });
    const r = await b.settings.saveEmby!({ url: fake.url, user: fake.user, password: fake.password });
    expect(r).toMatchObject({ ok: true, message: /Signed in to Home Emby \(Emby 4\.8\.10\.0\) as Anna/ });
    expect(fake.state.authHeaders.at(-1)).toMatch(/^MediaBrowser Client="Tunebridge"/);
    expect(state.secrets.get('emby.token')).toBe(fake.token);
    expect(state.secrets.has('jellyfin.token')).toBe(false);
    expect(await b.settings.getEmby!()).toEqual({ url: `${fake.url}/emby`, user: 'Anna', serverName: 'Home Emby', signedIn: true });
    expect(await b.settings.getJellyfin!()).toBeNull();

    await b.refreshAll();
    const { stats, providers } = await b.providers();
    expect(stats.byProvider.emby).toBe(7);
    expect(providers.find((p) => p.id === 'emby')).toMatchObject({ displayName: 'Emby', available: true, status: '7 songs on Home Emby' });
    const s1 = (await b.tracks({ provider: 'emby', limit: 50 })).tracks.find((t) => t.sourceId === 's1')!;
    expect(s1.id).toBe('emby:s1');
    const url = new URL(b.streamUrl(s1));
    expect(url.pathname).toBe('/emby/Audio/s1/stream');
    const res = await fetch(url, { headers: { range: 'bytes=0-3' } });
    expect(res.status).toBe(206);
    expect(new URL(b.artworkUrl(s1)!).pathname).toBe('/emby/Items/al1/Images/Primary');

    const b2 = new DeviceBackend(deps);
    expect((await b2.settings.getEmby!())?.signedIn).toBe(true);
    await b.settings.removeEmby!();
    expect(fake.state.logouts).toBe(1);
    expect(state.secrets.has('emby.token')).toBe(false);
    expect((await b.providers()).stats.byProvider.emby).toBeUndefined();
  });

  it('points a Jellyfin server to the Jellyfin card', async () => {
    const jf = await startFakeJellyfin();
    try {
      const { deps } = makeDeps();
      const b = new DeviceBackend(deps);
      expect(await b.settings.saveEmby!({ url: jf.url, user: jf.user, password: jf.password })).toMatchObject({ ok: false, message: /Jellyfin server/ });
    } finally { await jf.close(); }
  });
});

describe('DeviceBackend + Funkwhale', () => {
  let fake: Awaited<ReturnType<typeof startFakeFunkwhale>>;
  beforeEach(async () => { fake = await startFakeFunkwhale(); });
  afterEach(() => fake.close());

  const signIn = async (b: DeviceBackend, opened: string[]) => {
    const r = await b.funkwhale.signIn(fake.url);
    expect(r).toMatchObject({ ok: true, message: /Home Whale/ });
    const page = new URL(opened.at(-1)!);
    fake.state.codeChallenge = page.searchParams.get('code_challenge')!;
    await b.funkwhale.completeSignIn(`unifiedplayer://funkwhale-callback?code=good-code&state=${page.searchParams.get('state')}`);
    await b.whenIdle();
  };

  it('signs in through the server page, keeps tokens only in the keystore and syncs songs and favourites', async () => {
    const { deps, state } = makeDeps();
    const opened: string[] = [];
    const b = new DeviceBackend({ ...deps, funkwhaleOpenUrl: (u) => opened.push(u) });
    expect(await b.funkwhale.signIn('ftp://x')).toMatchObject({ ok: false });
    await signIn(b, opened);
    expect(new URL(opened[0]).pathname).toBe('/authorize');
    expect(fake.state.apps).toBe(1);
    expect(await b.funkwhale.status()).toMatchObject({ signedIn: true, user: 'anna@whale.test', serverName: 'Home Whale', pending: false, error: null });
    expect(state.secrets.get('funkwhale.refreshToken')).toBe('ref-1');
    expect(state.secrets.get('funkwhale.listenToken')).toBe('listen-1');
    const kvText = JSON.stringify([...(deps.kv as MemoryKV).data]);
    expect(kvText).not.toContain('ref-1');
    expect(kvText).not.toContain('csecret');

    const { stats, providers } = await b.providers();
    // 5 own songs (paged), favourite 2 is a duplicate, 9 is new, 10 can't be played.
    expect(stats.byProvider.funkwhale).toBe(6);
    expect(providers.find((p) => p.id === 'funkwhale')).toMatchObject({ available: true, status: '6 songs on Home Whale' });
    const songs = (await b.tracks({ provider: 'funkwhale', limit: 50 })).tracks;
    const t1 = songs.find((t) => t.sourceId === '1')!;
    expect(t1).toMatchObject({ title: 'Track 1', artist: 'Ana & Bo', albumArtist: 'Ana', year: 2019, durationSec: 201, format: 'flac', genre: 'Jazz' });
    expect(songs.find((t) => t.sourceId === '9')!.artist).toBe('Old Style');
    expect(b.artworkUrl(t1)).toBe(`${fake.url}/media/a.jpg`);
    const res = await fetch(b.streamUrl(t1), { headers: { range: 'bytes=0-3' } });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe('fLaC');

    // After a restart the songs still play, and a sync renews the access token with the refresh token.
    const b2 = new DeviceBackend(deps);
    expect((await b2.funkwhale.status()).signedIn).toBe(true);
    expect(new URL(b2.streamUrl(t1)).searchParams.get('token')).toBe('listen-1');
    await b2.refreshAll();
    expect(fake.state.tokenCalls).toEqual(['authorization_code', 'refresh_token']);

    // Signing in again on the same server doesn't register the app twice.
    await signIn(b, opened);
    expect(fake.state.apps).toBe(1);

    await b.funkwhale.signOut();
    expect([...state.secrets.keys()].filter((k) => k.startsWith('funkwhale.'))).toEqual([]);
    expect((await b.providers()).stats.byProvider.funkwhale).toBeUndefined();
  });

  it('a wrong or cancelled sign-in says why, and an ended sign-in keeps the songs', async () => {
    const { deps } = makeDeps();
    const opened: string[] = [];
    const b = new DeviceBackend({ ...deps, funkwhaleOpenUrl: (u) => opened.push(u) });
    await b.funkwhale.signIn(fake.url);
    await b.funkwhale.completeSignIn('unifiedplayer://funkwhale-callback?error=access_denied');
    expect(await b.funkwhale.status()).toMatchObject({ signedIn: false, error: /cancelled/ });
    await b.funkwhale.signIn(fake.url);
    await b.funkwhale.completeSignIn('unifiedplayer://funkwhale-callback?code=good-code&state=wrong');
    expect((await b.funkwhale.status()).error).toMatch(/didn't match/);

    await signIn(b, opened);
    expect((await b.providers()).stats.byProvider.funkwhale).toBe(6);
    fake.state.revoked = true;
    const b2 = new DeviceBackend(deps);
    await b2.refreshAll();
    const { stats, providers } = await b2.providers();
    expect(stats.byProvider.funkwhale).toBe(6);
    expect(providers.find((p) => p.id === 'funkwhale')).toMatchObject({ available: false, status: /sign in again/ });
  });
});

describe('DeviceBackend + Plex', () => {
  let fake: Awaited<ReturnType<typeof startFakePlex>>;
  beforeEach(async () => { fake = await startFakePlex(); });
  afterEach(() => fake.close());
  const plexDeps = () => makeDeps({ plexTvUrl: fake.url, plexProbeMs: 1500 });

  async function signIn(b: DeviceBackend) {
    expect(await b.settings.startPlexSignIn!()).toEqual({ code: 'AB7Z', expiresAt: '2030-01-01T00:00:00Z' });
    expect(await b.settings.checkPlexSignIn!()).toBe('waiting');
    return b.settings.checkPlexSignIn!();
  }

  it('signs in with a plex.tv/link code, keeps tokens only in the keystore and finds the music libraries', async () => {
    const { deps, state } = plexDeps();
    const kv = deps.kv as MemoryKV;
    const b = new DeviceBackend(deps);
    expect(await b.settings.getPlex!()).toBeNull();
    expect(await signIn(b)).toEqual({ ok: true, message: 'Signed in as anna: 1 server, 2 music libraries' });
    expect(fake.state.headers.some((h) => h['x-plex-product'] === 'Tunebridge' && /^tunebridge-[0-9a-f]+$/.test(h['x-plex-client-identifier']))).toBe(true);
    expect(state.secrets.get('plex.token')).toBe(fake.accountToken);
    expect(JSON.parse(state.secrets.get('plex.serverTokens')!)).toEqual({ [fake.serverId]: fake.serverToken });
    const stored = JSON.stringify([...kv.data]);
    expect(stored).not.toContain(fake.accountToken);
    expect(stored).not.toContain(fake.serverToken);
    expect(await b.settings.getPlex!()).toEqual({
      account: 'anna', signedIn: true,
      servers: [{ id: fake.serverId, name: 'Living Room', reachable: true, libraries: [{ key: '1', title: 'Music', on: true }, { key: '3', title: 'Audiobooks', on: true }] }],
    });
  });

  it('syncs the chosen libraries over the address that answers, streams with Range, and signs out', async () => {
    const { deps, state } = plexDeps();
    const b = new DeviceBackend(deps);
    await signIn(b);
    await b.settings.setPlexLibrary!(fake.serverId, '3', false);
    await b.refreshAll();
    const { stats, providers } = await b.providers();
    expect(stats.byProvider.plex).toBe(6);
    expect(providers.find((p) => p.id === 'plex')).toMatchObject({ available: true, status: '6 songs' });
    const songs = (await b.tracks({ provider: 'plex', limit: 50 })).tracks;
    const t1 = songs.find((t) => t.title === 'Track 1')!;
    expect(t1).toMatchObject({ id: `plex:${fake.serverId}.100`, artist: 'The Band feat. Guest', albumArtist: 'The Band', album: 'Album A', durationSec: 200, year: 1999, format: 'flac', trackNo: 1 });
    const url = new URL(b.streamUrl(t1));
    expect(url.origin + url.pathname).toBe(`${fake.url}/pms/library/parts/900/1/file.flac`);
    expect(url.searchParams.get('X-Plex-Token')).toBe(fake.serverToken);
    const res = await fetch(url, { headers: { range: 'bytes=0-3' } });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe('fLaC');
    expect(new URL(b.artworkUrl(songs.find((t) => t.title === 'Track 2')!)!).searchParams.get('url')).toBe('/library/metadata/101/thumb/1');
    expect(new URL(b.artworkUrl(t1)!).searchParams.get('url')).toBe('/library/metadata/50/thumb/9');
    expect((await b.artists({})).artists.map((a) => a.name)).toEqual(expect.arrayContaining(['The Band', 'Guest']));

    // Turning the audiobooks back on adds them at the next sync.
    await b.settings.setPlexLibrary!(fake.serverId, '3', true);
    await b.refreshAll();
    expect((await b.providers()).stats.byProvider.plex).toBe(7);

    // A restart keeps the sign-in; songs play before the next sync.
    const b2 = new DeviceBackend(deps);
    expect((await b2.settings.getPlex!())?.signedIn).toBe(true);
    expect(b2.streamUrl(t1)).toContain('X-Plex-Token=');

    const pl = await b.createPlaylist('P', [t1.id]);
    await b.settings.removePlex!();
    expect(state.secrets.has('plex.token')).toBe(false);
    expect(state.secrets.has('plex.serverTokens')).toBe(false);
    expect((await b.providers()).stats.byProvider.plex).toBeUndefined();
    expect((await b.playlist(pl.id)).entries[0].track).toBeNull();
  });

  it('keeps the songs when the server can\'t be reached, and an expired code says so', async () => {
    const { deps } = plexDeps();
    const b = new DeviceBackend(deps);
    await signIn(b);
    await b.refreshAll();
    fake.state.serverDown = true;
    await b.refreshAll();
    const { stats, providers, refresh } = await b.providers();
    expect(stats.byProvider.plex).toBe(7);
    expect(providers.find((p) => p.id === 'plex')).toMatchObject({ available: false, status: /Remote Access/ });
    expect(refresh.lastResults.plex.errors[0]).toMatch(/Living Room/);
    expect((await b.settings.getPlex!())!.servers[0].reachable).toBe(false);

    const b2 = new DeviceBackend(plexDeps().deps);
    await b2.settings.startPlexSignIn!();
    (b2 as unknown as { plexPin: { id: number } }).plexPin = { id: 43 };
    expect(await b2.settings.checkPlexSignIn!()).toEqual({ ok: false, message: 'The code expired — start again' });
  });
});

describe('DeviceBackend + Google Drive', () => {
  const F = DRIVE_FOLDER_MIME;
  const files: FakeDriveFile[] = [
    { id: 'music0000001', name: 'Music', mimeType: F, parent: 'root' },
    { id: 'photos000001', name: 'Photos', mimeType: F, parent: 'root' },
    { id: 'album0000001', name: 'Blue Album', mimeType: F, parent: 'music0000001' },
    { id: 'song00000001', name: '01 Intro.mp3', mimeType: 'audio/mpeg', parent: 'album0000001', modifiedTime: '2026-01-01T00:00:00Z', size: '100' },
    { id: 'song00000002', name: '02 Second.flac', mimeType: 'application/octet-stream', parent: 'album0000001', modifiedTime: '2026-01-01T00:00:00Z', size: '200' },
    { id: 'cover0000001', name: 'cover.jpg', mimeType: 'image/jpeg', parent: 'album0000001' },
    { id: 'song00000003', name: 'Loose Track.m4a', mimeType: 'audio/mp4', parent: 'music0000001', modifiedTime: '2026-01-01T00:00:00Z', size: '300' },
    { id: 'loop00000001', name: 'Loop', mimeType: F, parent: 'album0000001' },
    { id: 'shared000001', name: 'Band Demos', mimeType: F, parent: 'elsewhere', shared: true },
  ];
  let fake: Awaited<ReturnType<typeof startFakeDrive>>;
  beforeEach(async () => { fake = await startFakeDrive(files, { pageSize: 2 }); });
  afterEach(() => fake.close());

  function driveDeps() {
    const reads: string[] = [];
    const google = { granted: true, available: async () => ({ available: true }), authorize: async (o: { interactive: boolean; scope?: string }) => {
      expect(o.scope).toBe('drive');
      if (!google.granted) throw Object.assign(new Error('Sign in with Google again in Settings'), { code: 'NEEDS_SIGN_IN' });
      return { token: fake.state.token };
    } };
    const native = {
      fail: new Set<string>(),
      kept: [] as string[],
      signedOut: 0,
      readTags: async ({ fileId }: { fileId: string }) => {
        reads.push(fileId);
        if (native.fail.has(fileId)) throw new Error('timeout');
        if (fileId === 'song00000001') return { title: 'Intro', artist: 'Blue Band', album: 'Blue', albumArtist: 'Blue Band', track: '1/9', year: '2004-05-01', durationMs: '61000', genre: 'Rock', hasCover: true };
        if (fileId === 'song00000002') return { title: 'Second', artist: 'Blue Band', album: 'Blue', track: '2', durationMs: '120400', hasCover: false };
        return { hasCover: false };
      },
      keepCovers: async ({ ids }: { ids: string[] }) => { native.kept = ids; },
      signOut: async () => { native.signedOut++; },
    };
    const made = makeDeps({ googleNative: google, driveNative: native, driveBaseUrl: fake.url });
    return { ...made, google, native, reads };
  }

  it('signs in, browses folders and plays every song in a picked folder and the folders inside it', async () => {
    const { deps, native, reads } = driveDeps();
    const b = new DeviceBackend(deps);
    const drive = b.drive!;
    expect(await drive.status()).toMatchObject({ available: true, signedIn: false, folders: [] });
    await drive.signIn();
    expect(await drive.browse('root')).toEqual([{ id: 'music0000001', name: 'Music' }, { id: 'photos000001', name: 'Photos' }]);
    expect(await drive.browse('music0000001')).toEqual([{ id: 'album0000001', name: 'Blue Album' }]);
    expect(await drive.browse('shared')).toEqual([{ id: 'shared000001', name: 'Band Demos' }]);
    await drive.addFolder({ id: 'music0000001', name: 'Music' });
    await b.refreshAll();
    const { stats, providers } = await b.providers();
    expect(stats.byProvider.gdrive).toBe(3);
    expect(providers.find((p) => p.id === 'gdrive')).toMatchObject({ available: true, status: '3 songs in 1 Drive folder' });
    const songs = (await b.tracks({ provider: 'gdrive', limit: 10 })).tracks;
    const intro = songs.find((t) => t.sourceId === 'song00000001')!;
    expect(intro).toMatchObject({ title: 'Intro', artist: 'Blue Band', album: 'Blue', trackNo: 1, year: 2004, durationSec: 61, format: 'mp3', hasArtwork: true, kind: 'streaming' });
    expect(songs.find((t) => t.sourceId === 'song00000003')).toMatchObject({ title: 'Loose Track', album: 'Music', artist: 'Unknown Artist', hasArtwork: false });
    expect(b.streamUrl(intro)).toBe('/_ump_drive_/song00000001');
    expect(b.artworkUrl(intro)).toBe('/_ump_drive_art_/song00000001');
    expect(native.kept).toEqual(['song00000001']);
    // Library › Folders shows Drive as its own top-level folder, with the folders inside as in Drive.
    const top = await b.folder('');
    expect(top.folders.find((f) => f.name === 'Google Drive')?.trackCount).toBe(3);
    expect(top.folders.map((f) => f.name)).toContain('On this phone');
    const music = await b.folder('Google Drive/Music');
    expect(music.folders.map((f) => [f.name, f.trackCount])).toEqual([['Blue Album', 2]]);
    expect(music.tracks.map((t) => t.title)).toEqual(['Loose Track']);
    expect((await b.folderTracks('Google Drive')).map((t) => t.sourceId).sort()).toEqual(['song00000001', 'song00000002', 'song00000003']);
    expect(reads.sort()).toEqual(['song00000001', 'song00000002', 'song00000003']);

    // A rescan reads only new or changed files.
    reads.length = 0;
    files.find((f) => f.id === 'song00000002')!.modifiedTime = '2026-02-02T00:00:00Z';
    await b.refreshAll();
    expect(reads).toEqual(['song00000002']);
    files.find((f) => f.id === 'song00000002')!.modifiedTime = '2026-01-01T00:00:00Z';

    // Signing out drops the songs; playlists keep them as unavailable.
    const pl = await b.createPlaylist('D', [intro.id]);
    await drive.signOut();
    expect(native.signedOut).toBe(1);
    expect((await b.providers()).stats.byProvider.gdrive).toBeUndefined();
    expect((await b.playlist(pl.id)).entries[0].track).toBeNull();
    expect(await drive.status()).toMatchObject({ signedIn: false, folders: [], songs: 0 });
  });

  it('keeps the songs when Drive fails, says when the API is off, and retries unreadable files', async () => {
    const { deps, native } = driveDeps();
    const b = new DeviceBackend(deps);
    await b.drive!.signIn();
    await b.drive!.addFolder({ id: 'album0000001', name: 'Blue Album' });
    native.fail.add('song00000002');
    await b.refreshAll();
    let songs = (await b.tracks({ provider: 'gdrive', limit: 10 })).tracks;
    expect(songs.find((t) => t.sourceId === 'song00000002')!.title).toBe('02 Second');
    expect((await b.drive!.status()).error).toMatch(/Couldn't read 1 file/);
    native.fail.clear();
    await b.refreshAll();
    songs = (await b.tracks({ provider: 'gdrive', limit: 10 })).tracks;
    expect(songs.find((t) => t.sourceId === 'song00000002')!.title).toBe('Second');
    expect((await b.drive!.status()).error).toBeNull();

    fake.state.disabled = true;
    await b.refreshAll();
    const { stats, providers, refresh } = await b.providers();
    expect(stats.byProvider.gdrive).toBe(2);
    expect(providers.find((p) => p.id === 'gdrive')!.available).toBe(false);
    expect(refresh.lastResults.gdrive.errors[0]).toMatch(/Drive API isn't turned on/);

    // Removing the last folder drops the songs at the next sync.
    fake.state.disabled = false;
    await b.drive!.removeFolder('album0000001');
    await b.refreshAll();
    expect((await b.providers()).stats.byProvider.gdrive).toBeUndefined();
  });
});

describe('DeviceBackend + OneDrive', () => {
  const items: FakeItem[] = [
    { id: 'MUSIC!1', name: 'Music', parent: 'root', folder: true },
    { id: 'ALB!2', name: 'Live', parent: 'MUSIC!1', folder: true },
    { id: 'S!3', name: '01 Opening.mp3', parent: 'ALB!2', mimeType: 'audio/mpeg', size: 100, modified: '2026-01-01T00:00:00Z' },
    { id: 'S!4', name: '02 Encore.flac', parent: 'ALB!2', mimeType: 'application/octet-stream', size: 200, modified: '2026-01-01T00:00:00Z' },
    { id: 'DOC!5', name: 'notes.txt', parent: 'MUSIC!1', mimeType: 'text/plain' },
  ];
  let fake: Awaited<ReturnType<typeof startFakeGraph>>;
  beforeEach(async () => { fake = await startFakeGraph(items, { pageSize: 2, owner: 'Sam Tester' }); });
  afterEach(() => fake.close());

  function oneDriveDeps(opts: { configured?: boolean; signInResult?: { ok: boolean; error?: string } } = {}) {
    const listeners = new Set<(r: { ok: boolean; error?: string }) => void>();
    const native = {
      signedIn: true, signIns: 0, signedOut: 0, reads: [] as string[], kept: [] as string[],
      info: async () => ({ configured: opts.configured ?? true }),
      signIn: async () => {
        native.signIns++;
        setTimeout(() => { for (const l of [...listeners]) l(opts.signInResult ?? { ok: true }); }, 5);
      },
      token: async () => {
        if (!native.signedIn) throw Object.assign(new Error('Sign in to OneDrive again in Settings'), { code: 'NEEDS_SIGN_IN' });
        return { token: fake.state.token };
      },
      addListener: async (_e: 'signInResult', cb: (r: { ok: boolean; error?: string }) => void) => {
        listeners.add(cb);
        return { remove: async () => { listeners.delete(cb); } };
      },
      readTags: async ({ fileId }: { fileId: string }) => {
        native.reads.push(fileId);
        return fileId === 'me1~S!3' ? { title: 'Opening', artist: 'The Band', album: 'Live at Home', track: '1', durationMs: '200000', hasCover: true } : { hasCover: false };
      },
      keepCovers: async ({ ids }: { ids: string[] }) => { native.kept = ids; },
      signOut: async () => { native.signedOut++; },
    };
    return { ...makeDeps({ oneDriveNative: native, oneDriveBaseUrl: fake.url }), native, listeners };
  }

  it('signs in through the browser, shows the account and plays the picked folder\'s songs', async () => {
    const { deps, native, listeners } = oneDriveDeps();
    const b = new DeviceBackend(deps);
    const od = b.onedrive!;
    expect(await od.status()).toMatchObject({ available: true, signedIn: false, folders: [] });
    await od.signIn();
    expect(native.signIns).toBe(1);
    expect(listeners.size).toBe(0);
    expect(await od.status()).toMatchObject({ signedIn: true, account: 'Sam Tester' });
    expect(await od.browse('root')).toEqual([{ id: 'me1~MUSIC!1', name: 'Music' }]);
    await od.addFolder({ id: 'me1~MUSIC!1', name: 'Music' });
    await b.refreshAll();
    const { stats, providers } = await b.providers();
    expect(stats.byProvider.onedrive).toBe(2);
    expect(providers.find((p) => p.id === 'onedrive')).toMatchObject({ available: true, status: '2 songs in 1 OneDrive folder' });
    const songs = (await b.tracks({ provider: 'onedrive', limit: 10 })).tracks;
    const opening = songs.find((t) => t.sourceId === 'me1~S!3')!;
    expect(opening).toMatchObject({ title: 'Opening', album: 'Live at Home', durationSec: 200, hasArtwork: true, kind: 'streaming' });
    expect(songs.find((t) => t.sourceId === 'me1~S!4')).toMatchObject({ title: '02 Encore', album: 'Live', format: 'flac' });
    expect(b.streamUrl(opening)).toBe('/_ump_onedrive_/me1~S!3');
    expect(b.artworkUrl(opening)).toBe('/_ump_onedrive_art_/me1~S!3');
    expect(native.kept).toEqual(['me1~S!3']);

    native.reads.length = 0;
    await b.refreshAll();
    expect(native.reads).toEqual([]);

    const pl = await b.createPlaylist('O', [opening.id]);
    await od.signOut();
    expect(native.signedOut).toBe(1);
    expect((await b.providers()).stats.byProvider.onedrive).toBeUndefined();
    expect((await b.playlist(pl.id)).entries[0].track).toBeNull();
    expect(await od.status()).toMatchObject({ signedIn: false, folders: [], songs: 0 });
  });

  it('reports a cancelled sign-in, a missing registration and an ended sign-in', async () => {
    const cancelled = oneDriveDeps({ signInResult: { ok: false, error: 'Sign-in was cancelled' } });
    const b = new DeviceBackend(cancelled.deps);
    await expect(b.onedrive!.signIn()).rejects.toThrow('Sign-in was cancelled');
    expect(await b.onedrive!.status()).toMatchObject({ signedIn: false });

    const none = oneDriveDeps({ configured: false });
    const b2 = new DeviceBackend(none.deps);
    expect(await b2.onedrive!.status()).toMatchObject({ available: false });
    await expect(b2.onedrive!.signIn()).rejects.toThrow(/no Microsoft app registration/);
    expect(none.native.signIns).toBe(0);

    const ended = oneDriveDeps();
    const b3 = new DeviceBackend(ended.deps);
    await b3.onedrive!.signIn();
    await b3.onedrive!.addFolder({ id: 'me1~ALB!2', name: 'Live' });
    await b3.refreshAll();
    ended.native.signedIn = false;
    await b3.refreshAll();
    expect((await b3.providers()).stats.byProvider.onedrive).toBe(2);
    expect(await b3.onedrive!.status()).toMatchObject({ signedIn: false });
  });
});

describe('DeviceBackend change notifications', () => {
  it('notifies subscribers when a refresh starts, progresses and ends', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    const seen: boolean[] = [];
    const off = b.subscribe(() => { b.providers().then((p) => seen.push(p.refresh.running)); });
    await b.refreshAll();
    await new Promise((r) => setTimeout(r, 0));
    off();
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(seen.at(-1)).toBe(false);
    await b.refreshAll();
    expect(seen.length).toBeLessThan(10); // unsubscribed
  });
});

describe('DeviceBackend removed songs', () => {
  it('deletes removed songs for good: phone files after consent, refused ones kept, never back', async () => {
    const asked: string[][] = [];
    let allow = false;
    const { deps, state } = makeDeps();
    deps.mediaLibrary = { ...deps.mediaLibrary!, deleteFiles: async (ids) => { asked.push(ids); return allow ? ids : []; } };
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const demo = `mock:${DEMO_CATALOG[0].sourceId}`;
    await b.setRating(demo, 4);
    await b.removeTracks([demo, 'local:1', 'local:2']);

    // Refused by Android: the phone song stays in Removed, the streaming one is deleted.
    expect(await b.deleteRemoved(['local:1', demo, 'nope'])).toEqual({ deleted: 1, kept: 1 });
    expect(asked).toEqual([['1']]);
    expect((await b.removedTracks()).tracks.map((t) => t.id).sort()).toEqual(['local:1', 'local:2']);
    expect(await b.restoreTracks([demo])).toEqual({ restored: 0 });
    expect((await b.trackStats([demo]))[demo]?.rating ?? null).toBeNull();

    allow = true;
    expect(await b.deleteRemoved('all')).toEqual({ deleted: 2, kept: 0 });
    expect(asked[1].sort()).toEqual(['1', '2']);
    expect((await b.removedTracks()).tracks).toEqual([]);
    expect(await b.restoreTracks('all')).toEqual({ restored: 0 });
    expect(await b.deleteRemoved('all')).toEqual({ deleted: 0, kept: 0 });

    // Even if a sync still lists them, deleted songs never come back (also after a restart).
    const b2 = new DeviceBackend(deps);
    await b2.refreshAll();
    const ids = (await b2.tracks({ limit: 1000 })).tracks.map((t) => t.id);
    expect(ids).not.toContain('local:1');
    expect(ids).not.toContain(demo);
    expect((await b2.removedTracks()).tracks).toEqual([]);
    expect(state.rows).toHaveLength(2);
    // Backups don't carry deleted songs.
    expect((await b2.exportBackup()).removed).toEqual([]);
  });

  it('hides removed songs, drops them from playlists, survives rescans and restarts until restored', async () => {
    const { deps, state } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const demo = `mock:${DEMO_CATALOG[0].sourceId}`, demo2 = `mock:${DEMO_CATALOG[1].sourceId}`;
    const total = (await b.providers()).stats.total;
    const pl = await b.createPlaylist('Mix', [demo, 'local:1', demo, demo2]);
    let changes = 0;
    b.subscribe(() => changes++);

    expect(await b.removeTracks([demo, 'local:1', 'local:1', 'mock:nope'])).toEqual({ removed: 2, playlistEntries: 3 });
    expect(changes).toBeGreaterThan(0);
    expect((await b.providers()).stats).toMatchObject({ total: total - 2, local: 1 });
    expect((await b.tracks({ limit: 1000 })).tracks.map((t) => t.id)).not.toContain(demo);
    expect((await b.playlist(pl.id)).entries.map((e) => e.trackId)).toEqual([demo2]);
    expect(b.streamUrl({ id: demo, providerId: 'mock', sourceId: DEMO_CATALOG[0].sourceId } as never)).toMatch(/^about:invalid/);

    // A rescan (phone still has song 1) and an app restart don't bring them back.
    await b.refreshAll();
    const b2 = new DeviceBackend(deps);
    await b2.refreshAll();
    expect((await b2.tracks({ limit: 1000 })).tracks.map((t) => t.id)).not.toContain('local:1');
    const removed = (await b2.removedTracks()).tracks;
    expect(removed.map((t) => t.id).sort()).toEqual([demo, 'local:1'].sort());
    expect(removed.every((t) => t.available)).toBe(true);

    // A removed phone song deleted from the phone stays listed, marked unavailable.
    state.rows = state.rows.filter((r) => r.id !== '1');
    await b2.refreshAll();
    expect((await b2.removedTracks()).tracks.find((t) => t.id === 'local:1')).toMatchObject({ available: false, title: 'Song 1' });

    expect(await b2.restoreTracks([demo, 'mock:nope'])).toEqual({ restored: 1 });
    expect((await b2.tracks({ limit: 1000 })).tracks.map((t) => t.id)).toContain(demo);
    expect((await b2.playlist(pl.id)).entries).toHaveLength(1); // playlists aren't refilled
    expect(await b2.restoreTracks('all')).toEqual({ restored: 1 });
    expect((await b2.removedTracks()).tracks).toEqual([]);
    expect((await new DeviceBackend(deps).removedTracks()).tracks).toEqual([]);
  });
});

describe('DeviceBackend YouTube Music search', () => {
  function fakeYouTube(validKey = 'GOODKEY') {
    const calls: { url: URL; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
      if (url.searchParams.get('key') !== validKey) return json(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', errors: [{ reason: 'badRequest' }] } });
      if (url.pathname.endsWith('/search')) {
        const q = url.searchParams.get('q')!;
        return json(200, { nextPageToken: url.searchParams.get('pageToken') ? undefined : 'P2', items: [{ id: { videoId: `v-${q}` }, snippet: { title: `${q} song`, channelTitle: 'Artist - Topic' } }] });
      }
      return json(200, { items: (url.searchParams.get('id') ?? '').split(',').filter(Boolean).map((id) => ({ id, contentDetails: { duration: 'PT2M' } })) });
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
  }

  it('tests the key before saving it to secure storage, then searches with caching', async () => {
    const { fetchImpl, calls } = fakeYouTube();
    const { deps, state } = makeDeps({ fetch: fetchImpl, youtubeHeaders: { 'X-Android-Package': 'io.example' } });
    const b = new DeviceBackend(deps);
    expect(await b.youtube.hasKey()).toBe(false);
    await expect(b.youtube.search('x')).rejects.toThrow(/Settings/);

    expect(await b.youtube.saveKey('  ')).toMatchObject({ ok: false });
    expect(await b.youtube.saveKey('BAD KEY')).toMatchObject({ ok: false, message: expect.stringMatching(/no spaces/) });
    expect(await b.youtube.saveKey('WRONG')).toMatchObject({ ok: false, message: expect.stringMatching(/rejected the API key/) });
    expect(state.secrets.size).toBe(0);

    expect(await b.youtube.saveKey(' GOODKEY ')).toMatchObject({ ok: true });
    expect(state.secrets.get('youtube.apiKey')).toBe('GOODKEY');
    expect(JSON.stringify((deps.kv as MemoryKV).data)).not.toContain('GOODKEY'); // never in IndexedDB

    const before = calls.length;
    const p1 = await b.youtube.search('Daft  Punk');
    expect(p1.items[0]).toMatchObject({ videoId: 'v-Daft Punk', artist: 'Artist', durationSec: 120 });
    expect(p1.nextPageToken).toBe('P2');
    expect(calls.length).toBe(before + 2);
    await b.youtube.search(' daft punk '); // same query: served from cache, no quota spent
    expect(calls.length).toBe(before + 2);
    expect((await b.youtube.search('Daft Punk', 'P2')).nextPageToken).toBeNull();
    expect(calls.length).toBe(before + 4);
    expect(calls.every((c) => c.headers['X-Android-Package'] === 'io.example')).toBe(true);

    // The key survives an app restart.
    const b2 = new DeviceBackend(deps);
    expect(await b2.youtube.hasKey()).toBe(true);

    await b2.youtube.removeKey();
    expect(state.secrets.has('youtube.apiKey')).toBe(false);
    expect(await b2.youtube.hasKey()).toBe(false);
  });
});

describe('DeviceBackend likes and saved YouTube songs', () => {
  const yt = (id: string, over: Partial<Track> = {}): Track => youtubeToTrack(
    { videoId: id, title: `Video ${id}`, artist: 'Tuber', channelTitle: 'Tuber - Topic', durationSec: 200, thumbnailUrl: null, publishedAt: null }, over.album ? { title: over.album, artist: 'Tuber' } : undefined);

  it('brings a liked YouTube album up to date: new songs saved, dropped ones out unless liked or in a playlist', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const alb = (ids: string[]) => ids.map((id, i) => ({ ...yt(id, { album: 'Big Mix' }), trackNo: i + 1 }));
    await b.saveTracks(alb(['a', 'b', 'c', 'd']));
    await b.setAlbumLiked('Big Mix', 'Tuber', true);
    await b.saveTracks([yt('other', { album: 'Other' })]);
    await b.setTracksLiked(['youtube:c'], true);
    await b.removeTracks(['youtube:d']);

    const r = await b.syncSavedAlbum('Big Mix', 'Tuber', alb(['e', 'a', 'f']));
    expect(r).toEqual({ added: 2, removed: 1 }); // b dropped; c is liked, d is in Removed
    const ids = (await b.tracks({ q: '', limit: 100 })).tracks.filter((t) => t.album === 'Big Mix').map((t) => t.id).sort();
    expect(ids).toEqual(['youtube:a', 'youtube:c', 'youtube:e', 'youtube:f']);
    expect((await b.tracks({ q: 'Video other' })).tracks).toHaveLength(1);
    expect((await b.tracks({ q: 'Video a' })).tracks.find((t) => t.id === 'youtube:a')?.trackNo).toBe(2);
    expect((await b.removedTracks()).tracks.map((t) => t.id)).toContain('youtube:d');
    expect(await b.syncSavedAlbum('Big Mix', 'Tuber', alb(['e', 'a', 'f']))).toEqual({ added: 0, removed: 0 });
  });

  it('replaces a blocked YouTube song by another copy: likes and playlist places move to it', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    await b.saveTracks([yt('old')]);
    await b.setTracksLiked(['youtube:old'], true);
    const pl = await b.createPlaylist('Mix', ['local:1', 'youtube:old']);
    expect(await b.replaceSavedTrack('youtube:old', yt('new'))).toBe(true);
    expect((await b.likes()).tracks.map((t) => t.trackId)).toEqual(['youtube:new']);
    expect((await b.playlist(pl.id)).entries.map((e) => e.track?.id)).toEqual(['local:1', 'youtube:new']);
    expect((await b.removedTracks()).tracks.map((t) => t.id)).toContain('youtube:old');
    // A song that isn't saved is left alone.
    expect(await b.replaceSavedTrack('youtube:never', yt('other'))).toBe(false);
    expect((await b.tracks({ q: 'Video other' })).tracks).toHaveLength(0);
  });

  it('saves YouTube songs into the library, mixes them with local songs, and keeps likes across restarts', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const song = yt('abc', { album: 'Tube Album' });
    await b.saveTracks([song, { ...song, id: 'local:1', providerId: 'local' } as Track]); // only YouTube songs are added

    const found = (await b.tracks({ q: 'Video abc' })).tracks;
    expect(found.map((t) => t.id)).toEqual(['youtube:abc']);
    expect(found[0]).toMatchObject({ kind: 'streaming', album: 'Tube Album', hasArtwork: true });
    expect(b.artworkUrl(found[0])).toBe('https://i.ytimg.com/vi/abc/mqdefault.jpg');
    expect((await b.albums({ q: 'Tube Album' })).albums[0]).toMatchObject({ album: 'Tube Album', artist: 'Tuber', trackCount: 1 });
    expect((await b.browseSongs({ artist: 'tuber' })).map((t) => t.id)).toContain('youtube:abc');
    expect((await b.genres()).genres).toEqual(expect.any(Array));
    expect((await b.years()).decades).toEqual(expect.any(Array));

    // A mixed playlist and liked songs.
    const pl = await b.createPlaylist('Mix', ['local:1', 'youtube:abc', 'local:2']);
    expect(pl.entries.map((e) => e.track?.id)).toEqual(['local:1', 'youtube:abc', 'local:2']);
    await b.setTracksLiked(['youtube:abc', 'local:2', 'youtube:notSaved'], true);
    expect((await b.likes()).tracks.map((t) => t.trackId).sort()).toEqual(['local:2', 'youtube:abc']);
    await b.setAlbumLiked('Tube Album', 'Tuber', true);

    // A sync of the other sources doesn't drop saved YouTube songs; a restart keeps everything.
    await b.refreshAll();
    const b2 = new DeviceBackend(deps);
    expect((await b2.tracks({ q: 'Video abc' })).tracks).toHaveLength(1);
    expect((await b2.likedSongs()).entries.map((e) => e.track?.id).sort()).toEqual(['local:2', 'youtube:abc']);
    expect((await b2.likes()).albums.map((a) => a.album)).toEqual(['Tube Album']);

    // Removing drops the like; saving it again (a manual re-add) brings the song back.
    await b2.removeTracks(['youtube:abc']);
    expect((await b2.likes()).tracks.map((t) => t.trackId)).toEqual(['local:2']);
    expect((await b2.tracks({ q: 'Video abc' })).tracks).toHaveLength(0);
    await b2.saveTracks([song]);
    expect((await b2.tracks({ q: 'Video abc' })).tracks).toHaveLength(1);
    expect((await b2.removedTracks()).tracks).toEqual([]);

    const saved = (await b2.likes()).tracks;
    await b2.setTracksLiked(['local:2'], false);
    expect((await b2.restoreLikedTracks(saved)).tracks).toEqual(saved);
    await b2.setTracksLiked(['local:2'], false);
    await b2.setAlbumLiked('tube album', 'TUBER', false);
    expect(await b2.likes()).toEqual({ tracks: [], albums: [] });
  });
});

describe('DeviceBackend: the demo stream is gone', () => {
  it('has no demo provider by default and deletes demo songs left from older versions everywhere', async () => {
    const { deps } = makeDeps();
    const old = new DeviceBackend(deps); // an older version, with the demo stream
    await old.refreshAll();
    const [d1, d2, d3] = DEMO_CATALOG.map((d) => `mock:${d.sourceId}`);
    await old.setTracksLiked([d1, 'local:1'], true);
    await old.createPlaylist('Mixed', [d1, 'local:2', d2]);
    await old.removeTracks([d3]);

    const b = new DeviceBackend({ ...deps, demo: false });
    await b.refreshAll();
    expect((await b.providers()).providers.map((p) => p.id)).toEqual(['local']);
    expect((await b.tracks({ provider: 'mock' })).total).toBe(0);
    expect((await b.likedSongs()).entries.map((e) => e.trackId)).toEqual(['local:1']);
    const [pl] = (await b.playlists()).playlists;
    expect((await b.playlist(pl.id)).entries.map((e) => e.trackId)).toEqual(['local:2']);
    expect((await b.removedTracks()).tracks).toEqual([]);
    // Stays gone after a restart.
    const again = new DeviceBackend({ ...deps, demo: false });
    expect((await again.tracks({})).tracks.every((t) => t.providerId !== 'mock')).toBe(true);
  });
});

describe('play counts and ratings on the phone', () => {
  it('records plays, skips and ratings, sorts by them and keeps them across restarts', async () => {
    const { deps } = makeDeps({ demo: false });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    expect(await b.trackStats(['local:1'])).toEqual({});
    await b.recordListen('local:2', 'play');
    await b.recordListen('local:2', 'skip');
    expect((await b.setRating('local:1', 5)).rating).toBe(5);
    expect((await b.tracks({ sort: 'plays' })).tracks[0].id).toBe('local:2');
    expect((await b.tracks({ sort: 'rating' })).tracks[0].id).toBe('local:1');
    const b2 = new DeviceBackend(deps);
    expect(await b2.trackStats(['local:1', 'local:2'])).toEqual({
      'local:1': { plays: 0, skips: 0, lastPlayed: null, rating: 5 },
      'local:2': { plays: 1, skips: 1, lastPlayed: expect.any(String), rating: 0 },
    });
  });

  it('picks endless radio songs from the library, leaving out removed songs', async () => {
    const { deps } = makeDeps({ demo: false });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const all = (await b.tracks({})).tracks;
    expect(all.length).toBeGreaterThanOrEqual(2);
    let out = await b.radio([all[0]], [], 10);
    expect(out.map((t) => t.id).sort()).toEqual(all.slice(1).map((t) => t.id).sort());
    expect(out[0]).not.toHaveProperty('addedAt');
    await b.removeTracks([all[1].id]);
    out = await b.radio([all[0]], [], 10);
    expect(out.map((t) => t.id)).not.toContain(all[1].id);
    expect(out).toHaveLength(all.length - 2);
  });

  it('keeps smart playlists: ready-made ones, own rules, edits and deletes, across restarts', async () => {
    const { deps } = makeDeps({ demo: false });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    expect((await b.smartPlaylists()).playlists.map((p) => p.name)).toEqual(['Most played', 'Not heard lately', 'Recently added', 'Top rated']);
    await b.recordListen('local:2', 'play');
    await b.setRating('local:1', 5);
    expect((await b.smartPlaylist('builtin-mostPlayed')).tracks.map((t) => t.id)).toEqual(['local:2']);
    expect((await b.smartPlaylist('builtin-topRated')).tracks.map((t) => t.id)).toEqual(['local:1']);
    const mine = await b.createSmartPlaylist({ name: 'Two', match: 'all', rules: [], limit: 2, sort: 'default' });
    expect((await b.smartPlaylist(mine.id)).summary.trackCount).toBe(2);
    await b.updateSmartPlaylist(mine.id, { name: 'Rated', match: 'all', rules: [{ field: 'rating', op: 'atLeast', value: 1 }], limit: null, sort: 'rating' });
    await b.deleteSmartPlaylist('builtin-notLately');
    const b2 = new DeviceBackend(deps);
    const names = (await b2.smartPlaylists()).playlists.map((p) => p.name);
    expect(names).toEqual(['Most played', 'Recently added', 'Top rated', 'Rated']);
    expect((await b2.smartPlaylist(mine.id)).tracks.map((t) => t.id)).toEqual(['local:1']);
  });
});

describe('lyrics on the phone', () => {
  const song = { id: 'youtube:abc', providerId: 'youtube', sourceId: 'abc', kind: 'streaming' as const, title: 'Queen - Bohemian Rhapsody (Official Video)', artist: 'Queen Official', album: '', durationSec: 359, hasArtwork: true };
  const lrclib = (body: unknown) => {
    const calls: string[] = [];
    const fn = (async (url: string) => {
      if (!String(url).startsWith('http://lrclib.test')) return new Response('', { status: 404 }); // cover-art probes
      calls.push(String(url));
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    return { fn, calls };
  };

  it('reads a phone song\'s own lyrics first, else LRCLIB, and remembers them', async () => {
    const net = lrclib([{ duration: 359, syncedLyrics: '[00:01.00]Is this the real life' }]);
    const reads: string[] = [];
    const made = makeDeps({ demo: false, fetch: net.fn, lrclibUrl: 'http://lrclib.test' });
    made.deps.mediaLibrary = { ...made.deps.mediaLibrary!, readLyrics: async (id) => { reads.push(id); return id === '1' ? 'Own words' : null; } };
    const b = new DeviceBackend(made.deps);
    await b.refreshAll();
    const local = (await b.tracks({})).tracks.find((t) => t.id === 'local:1')!;
    expect(await b.lyrics(local)).toMatchObject({ status: 'found', lyrics: { synced: false, source: 'file', lines: [{ text: 'Own words' }] } });
    const yt = await b.lyrics(song);
    expect(yt).toMatchObject({ status: 'found', lyrics: { synced: true, source: 'lrclib' } });
    expect(net.calls[0]).toContain('track_name=Bohemian+Rhapsody&artist_name=Queen');
    await b.lyrics(song);
    await b.lyrics(local);
    expect(net.calls.length).toBe(1);
    expect(reads).toEqual(['1']);
  });

  it('searches LRCLIB, keeps a pick for good, and goes back to automatic', async () => {
    const net = lrclib([{ id: 9, trackName: 'Bohemian Rhapsody', artistName: 'Queen', duration: 359, syncedLyrics: '[00:01.00]Is this the real life' }]);
    const made = makeDeps({ demo: false, fetch: net.fn, lrclibUrl: 'http://lrclib.test' });
    const b = new DeviceBackend(made.deps);
    const results = await b.searchLyrics({ title: 'Bohemian Rhapsody', artist: 'Queen', durationSec: 359 });
    expect(results).toMatchObject([{ id: 9, synced: true }]);
    expect(net.calls.at(-1)).toContain('/api/search?track_name=Bohemian+Rhapsody&artist_name=Queen');
    const mine = await b.pickLyrics(song, { source: 'mine', text: 'My own words' });
    expect(mine).toMatchObject({ status: 'found', picked: true, lyrics: { source: 'mine', lines: [{ text: 'My own words' }] } });
    const again = new DeviceBackend(made.deps);
    expect(await again.lyrics(song)).toMatchObject({ picked: true, lyrics: { source: 'mine' } });
    await expect(again.pickLyrics(song, { source: 'mine', text: '   ' })).rejects.toThrow();
    const auto = await again.pickLyrics(song, null);
    expect(auto.picked).toBeFalsy();
    expect(auto).toMatchObject({ lyrics: { source: 'lrclib', synced: true } });
    expect(await made.deps.kv.get(`lyrics.fix.${song.id}`)).toBeFalsy();
  });

  it('respects online lookup off and Wi-Fi only', async () => {
    let type = 'cellular';
    const net = lrclib([]);
    const { deps } = makeDeps({ demo: false, fetch: net.fn, lrclibUrl: 'http://lrclib.test', connectionType: () => type });
    const b = new DeviceBackend(deps);
    await b.lyricsSettings!.set({ wifiOnly: true });
    expect((await b.lyrics(song)).status).toBe('off');
    type = 'wifi';
    expect((await b.lyrics(song)).status).toBe('none');
    await b.lyricsSettings!.set({ online: false });
    expect(await new DeviceBackend(deps).lyricsSettings!.get()).toEqual({ online: false, wifiOnly: true });
    expect((await b.lyrics({ ...song, id: 'youtube:other', sourceId: 'other' })).status).toBe('off');
  });
});

describe('artist info on the phone', () => {
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  const mb = () => {
    const calls: string[] = [];
    const fn = (async (input: string) => {
      const u = new URL(input); calls.push(u.pathname);
      if (u.pathname === '/ws/2/artist/') return json({ artists: [{ id: 'a1', name: 'Aurora Lane', score: 100 }] });
      if (u.pathname === '/ws/2/artist/a1') return json({ id: 'a1', name: 'Aurora Lane', type: 'Group' });
      if (u.pathname === '/ws/2/release-group') return json({ 'release-groups': [], 'release-group-count': 0 });
      return json({});
    }) as unknown as typeof fetch;
    return { fn, calls };
  };

  it('keeps what it found, and respects off and Wi-Fi only', async () => {
    let type = 'cellular';
    const net = mb();
    const { deps } = makeDeps({ demo: false, fetch: net.fn, musicBrainzUrl: 'https://mb.test/ws/2', artMinIntervalMs: 0, connectionType: () => type });
    const b = new DeviceBackend(deps);
    await b.artistInfoSettings!.set({ wifiOnly: true });
    expect((await b.artistInfo('Aurora Lane')).status).toBe('off');
    expect(net.calls).toHaveLength(0);
    type = 'wifi';
    expect((await b.artistInfo('Aurora Lane')).info?.kind).toBe('Group');
    const n = net.calls.length;
    const again = new DeviceBackend(deps);
    expect((await again.artistInfo('AURORA LANE')).status).toBe('found');
    expect(net.calls).toHaveLength(n);
    await b.artistInfoSettings!.set({ online: false });
    expect(await again.artistInfoSettings!.get()).toEqual({ online: true, wifiOnly: true });
    expect(await new DeviceBackend(deps).artistInfoSettings!.get()).toEqual({ online: false, wifiOnly: true });
  });
});

describe('similar music on the phone', () => {
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  it('looks up Deezer once and follows the artist info switch', async () => {
    let type = 'cellular';
    const calls: string[] = [];
    const fn = (async (input: string) => {
      const u = new URL(input); calls.push(u.pathname);
      if (u.pathname === '/search/artist') return json({ data: [{ id: 1, name: 'Aurora Lane' }] });
      if (u.pathname === '/artist/1/related') return json({ data: [{ id: 2, name: 'Night Coast', picture_medium: 'https://img.test/2.jpg' }] });
      return json({ data: [] });
    }) as unknown as typeof fetch;
    const { deps } = makeDeps({ demo: false, fetch: fn, deezerUrl: 'https://dz.test', connectionType: () => type });
    const b = new DeviceBackend(deps);
    await b.artistInfoSettings!.set({ wifiOnly: true });
    expect((await b.similarMusic('Aurora Lane')).status).toBe('off');
    expect(calls).toHaveLength(0);
    type = 'wifi';
    expect((await b.similarMusic('Aurora Lane')).info?.artists.map((a) => a.name)).toEqual(['Night Coast']);
    const n = calls.length;
    expect((await new DeviceBackend(deps).similarMusic('aurora lane')).status).toBe('found');
    expect(calls).toHaveLength(n);
  });
});

describe('backup and M3U on the phone', () => {
  const yt = { id: 'youtube:vid1', providerId: 'youtube', sourceId: 'vid1', kind: 'streaming' as const, title: 'YT Song', artist: 'YT Artist', album: 'YT Album', durationSec: 200, hasArtwork: true };
  it('backs up and merges into another phone without losing what is there', async () => {
    const a = makeDeps({ demo: false });
    const b1 = new DeviceBackend(a.deps);
    await b1.refreshAll();
    await b1.saveTracks!([yt]);
    const pl = await b1.createPlaylist('Road trip');
    await b1.setPlaylistEntries(pl.id, ['local:2', 'youtube:vid1', 'local:1']);
    await b1.setTracksLiked(['local:1', 'youtube:vid1'], true);
    await b1.recordListen('local:2', 'play');
    await b1.setRating('local:2', 4);
    await b1.createSmartPlaylist({ name: 'Mine', match: 'all', rules: [{ field: 'rating', op: 'atLeast', value: 1 }], limit: null, sort: 'rating' });
    await a.deps.kv.set('settings.lyrics.v1', { online: false, wifiOnly: false });
    const data = JSON.parse(JSON.stringify(await b1.exportBackup()));
    expect(JSON.stringify(data)).not.toMatch(/password/i);

    const b = makeDeps({ demo: false });
    const b2 = new DeviceBackend(b.deps);
    await b2.refreshAll();
    await b2.createPlaylist('Already here');
    await b2.recordListen('local:2', 'play');
    await b2.recordListen('local:2', 'play');
    const r = await b2.importBackup(data);
    expect(r).toMatchObject({ playlists: 1, likedSongs: 2, savedTracks: 1, stats: 1, smart: 1, settings: 1 });
    const lists = (await b2.playlists()).playlists.map((p) => p.name).sort();
    expect(lists).toEqual(['Already here', 'Road trip']);
    const road = (await b2.playlists()).playlists.find((p) => p.name === 'Road trip')!;
    expect((await b2.playlist(road.id)).entries.map((e) => e.track?.title)).toEqual(['Déjà Vu', 'YT Song', 'Song 1']);
    expect(await b2.trackStats(['local:2'])).toEqual({ 'local:2': { plays: 2, skips: 0, lastPlayed: expect.any(String), rating: 4 } });
    expect(await b.deps.kv.get('settings.lyrics.v1')).toEqual({ online: false, wifiOnly: false });
    // A second restore adds nothing.
    expect(await b2.importBackup(data)).toMatchObject({ playlists: 0, likedSongs: 0, smart: 0, stats: 0, savedTracks: 0, settings: 0 });
  });

  it('restoring on another phone matches phone songs by title and artist, never by Android\'s number alone', async () => {
    const a = makeDeps({ demo: false });
    a.state.rows = [row(1, { title: 'Alpha' }), row(2, { title: 'Beta' }), row(3, { title: 'Gamma' })];
    const b1 = new DeviceBackend(a.deps);
    await b1.refreshAll();
    const pl = await b1.createPlaylist('Mix');
    await b1.setPlaylistEntries(pl.id, ['local:1', 'local:2', 'local:3']);
    await b1.setTracksLiked(['local:2'], true);
    await b1.setRating('local:2', 5);
    await b1.removeTracks(['local:3']);
    const data = JSON.parse(JSON.stringify(await b1.exportBackup()));
    // Removed long ago on the old phone.
    data.removed[0].removedAt = '2020-01-01T00:00:00.000Z';

    // The other phone numbers its songs differently: 1 is Beta, 2 is Gamma, 3 is someone else's song; Alpha isn't there.
    const b = makeDeps({ demo: false });
    b.state.rows = [row(1, { title: 'Beta' }), row(2, { title: 'Gamma' }), row(3, { title: 'Delta' })];
    const b2 = new DeviceBackend(b.deps);
    await b2.refreshAll();
    await b2.importBackup(data);
    const mix = (await b2.playlists()).playlists.find((p) => p.name === 'Mix')!;
    // Gamma was removed in the backup, so it's left out; Alpha isn't here and shows as unavailable.
    expect((await b2.playlist(mix.id)).entries.map((e) => [e.track?.title ?? e.missing?.title, e.track?.id ?? null])).toEqual([['Alpha', null], ['Beta', 'local:1']]);
    expect((await b2.likedSongs()).entries.map((e) => e.track?.id)).toEqual(['local:1']);
    expect((await b2.trackStats(['local:1', 'local:2']))['local:1']?.rating).toBe(5);
    // Gamma (local:2 here) is removed, not Delta (local:3); and with a fresh date, so Auto delete waits a week.
    const removed = (await b2.removedTracks()).tracks;
    expect(removed.map((t) => [t.id, t.title])).toEqual([['local:2', 'Gamma']]);
    expect(Date.parse(removed[0].removedAt)).toBeGreaterThan(Date.parse('2025-01-01'));
    expect((await b2.tracks({ limit: 100 })).tracks.map((t) => t.title).sort()).toEqual(['Beta', 'Delta']);
  });

  it('never deletes a phone file that no longer is the removed song', async () => {
    const asked: string[][] = [];
    const { deps, state } = makeDeps({ demo: false });
    deps.mediaLibrary = { ...deps.mediaLibrary!, deleteFiles: async (ids) => { asked.push(ids); return ids; } };
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    await b.removeTracks(['local:1', 'local:2']);
    // Android now gives number 1 to another song (e.g. after a reset).
    state.rows = [row(1, { title: 'Someone else' }), row(2, { title: 'Déjà Vu', artist: 'Café Strings' })];
    await b.refreshAll();
    expect(await b.deleteRemoved('all')).toEqual({ deleted: 1, kept: 0 });
    expect(asked).toEqual([['2']]);
    expect((await b.removedTracks()).tracks).toEqual([]);
    expect((await b.tracks({ limit: 100 })).tracks.map((t) => t.title)).toEqual(['Someone else']);
  });

  it('keeps the phone songs when a scan suddenly finds none or far fewer, until the next scan agrees', async () => {
    const { deps, state } = makeDeps({ demo: false });
    state.rows = Array.from({ length: 60 }, (_, i) => row(i + 1));
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const count = async () => (await b.tracks({ limit: 1000 })).total;
    expect(await count()).toBe(60);
    state.rows = [];
    await b.refreshAll();
    expect(await count()).toBe(60); // kept
    state.rows = Array.from({ length: 60 }, (_, i) => row(i + 1));
    await b.refreshAll();
    expect(await count()).toBe(60);
    // A real clear-out: kept once, taken when the next scan finds the same.
    state.rows = state.rows.slice(0, 20);
    await b.refreshAll();
    expect(await count()).toBe(60);
    const again = new DeviceBackend(deps); // also across a restart
    await again.refreshAll();
    expect((await again.tracks({ limit: 1000 })).total).toBe(20);
    // Removing a few songs normally is taken at once.
    state.rows = state.rows.slice(0, 15);
    await again.refreshAll();
    expect((await again.tracks({ limit: 1000 })).total).toBe(15);
  });

  it('writes and reads M3U playlists with phone file paths', async () => {
    const { deps, state } = makeDeps({ demo: false });
    state.rows = [row(1, { relativePath: 'Music/Phone Artist/' }), row(2, { title: 'Déjà Vu', artist: 'Café Strings', relativePath: 'Download/' })];
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const text = await b.playlistM3U(['local:2', 'local:1'], 'Mix');
    expect(text).toContain('#EXTINF:181,Café Strings - Déjà Vu\n/storage/emulated/0/Download/song2.mp3');
    const r = await b.importM3U('#EXTM3U\nE:\\Phone Artist\\song1.mp3\n#EXTINF:1,cafe strings - deja vu\nx.mp3\nunknown.mp3\n', 'From PC');
    expect(r).toMatchObject({ name: 'From PC', matched: 2 });
    expect(r.unmatched.map((e) => e.location)).toEqual(['unknown.mp3']);
    expect((await b.playlist(r.playlistId)).entries.map((e) => e.trackId)).toEqual(['local:1', 'local:2']);
    expect((await b.tracks({})).tracks[0]).not.toHaveProperty('path');
  });

  it('browses folders and hides switched-off folders everywhere, kept across restarts', async () => {
    const { deps, state } = makeDeps({ demo: false });
    state.rows = [row(1, { relativePath: 'Music/Phone Artist/' }), row(2, { title: 'Voice', relativePath: 'WhatsApp/Media/' }), row(3, { relativePath: 'Music/' })];
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const top = await b.folder('');
    expect(top.folders.map((f) => [f.name, f.trackCount])).toEqual([['Music', 2], ['WhatsApp', 1]]);
    expect((await b.folder('Music')).folders.map((f) => f.path)).toEqual(['Music/Phone Artist']);
    expect((await b.folderTracks('Music')).map((t) => t.id)).toEqual(['local:3', 'local:1']);
    await b.setFolderExcluded('WhatsApp', true);
    expect((await b.tracks({})).tracks.map((t) => t.id).sort()).toEqual(['local:1', 'local:3']);
    expect((await b.folder('')).path).toBe('Music'); // the only top folder left opens directly
    expect((await b.musicFolders()).folders.find((f) => f.path === 'WhatsApp/Media')).toMatchObject({ excluded: true, trackCount: 1 });
    const b2 = new DeviceBackend(deps);
    expect((await b2.tracks({})).total).toBe(2);
    await b2.setFolderExcluded('WhatsApp/Media', false);
    expect((await b2.tracks({})).total).toBe(3);
    await expect(b2.setFolderExcluded('', true)).rejects.toThrow();
  });

  it('hides voice notes and recordings by default, with a switch kept across restarts', async () => {
    const { deps, state } = makeDeps({ demo: false });
    state.rows = [row(1, { relativePath: 'Music/' }), row(2, { title: 'PTT-2026', relativePath: 'Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes/202650/' }),
      row(3, { title: 'Call', relativePath: 'MIUI/sound_recorder/call_rec/' }), row(4, { title: 'Standup', relativePath: 'Documents/Zoom/2026-12-15/' })];
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    expect((await b.tracks({})).tracks.map((t) => t.id)).toEqual(['local:1']);
    expect(await b.recordings()).toEqual({ hidden: true, count: 3, ids: ['local:2', 'local:3', 'local:4'] });
    expect((await b.musicFolders()).folders.map((f) => f.path)).toEqual(['Music']);
    await b.setRecordingsHidden(false);
    expect((await b.tracks({})).total).toBe(4);
    const pl = await b.createPlaylist('Mix');
    await b.setPlaylistEntries(pl.id, ['local:1', 'local:2']);
    await b.setRecordingsHidden(true);
    expect((await b.playlist(pl.id))!.entries.map((e) => e.track?.id ?? null)).toEqual(['local:1', null]); // unavailable while hidden
    await b.setRecordingsHidden(false);
    const b2 = new DeviceBackend(deps);
    expect((await b2.recordings()).hidden).toBe(false);
    expect((await b2.tracks({})).total).toBe(4);
  });
});

describe('DeviceBackend: duplicates and batch editing', () => {
  it('finds copies and merges them: playlists, likes and play counts move to the kept one', async () => {
    const { deps, state } = makeDeps({ demo: false });
    state.rows = [row(1), row(2, { title: 'Song 1 (Remastered)', mimeType: 'audio/flac', displayName: 'song2.flac', durationMs: 181000 }), row(3, { title: 'Other' })];
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const groups = await b.duplicates();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ keep: 'local:2' });
    expect(groups[0].tracks.map((t) => t.id)).toEqual(['local:2', 'local:1']);

    const pl = await b.createPlaylist('Mix', ['local:3', 'local:1']);
    const both = await b.createPlaylist('Both', ['local:2', 'local:1']);
    await b.setTracksLiked(['local:1'], true);
    await b.recordListen('local:1', 'play');
    await b.setRating('local:1', 4);

    expect(await b.mergeDuplicates([{ keep: 'local:2', remove: ['local:1'] }])).toEqual({ removed: 1, playlists: 2 });
    expect((await b.playlist(pl.id)).entries.map((e) => e.trackId)).toEqual(['local:3', 'local:2']);
    expect((await b.playlist(both.id)).entries.map((e) => e.trackId)).toEqual(['local:2']);
    expect((await b.likes()).tracks.map((t) => t.trackId)).toEqual(['local:2']);
    expect((await b.trackStats(['local:2', 'local:1']))['local:2']).toMatchObject({ plays: 1, rating: 4 });
    expect((await b.removedTracks()).tracks.map((t) => t.id)).toEqual(['local:1']);
    expect(await b.duplicates()).toEqual([]);
    expect(await b.mergeDuplicates([{ keep: 'local:2', remove: ['local:1'] }])).toEqual({ removed: 0, playlists: 0 });
  });

  it('edits artist and album of several songs, asking once for access', async () => {
    const { deps, state } = makeDeps({ demo: false });
    state.rows = [row(1), row(2), row(3, { mimeType: 'audio/opus', displayName: 'x.opus' })];
    const asked: string[][] = [];
    deps.mediaLibrary!.requestWriteAccess = async (ids) => { asked.push(ids); return true; };
    deps.mediaLibrary!.writeTags = async (id, tags) => {
      const i = state.rows.findIndex((r) => r.id === id);
      const original = { title: state.rows[i].title ?? '', artist: state.rows[i].artist ?? '', album: state.rows[i].album ?? '' };
      state.rows[i] = { ...state.rows[i], title: tags.title, artist: tags.artist, album: tags.album };
      return { original, track: state.rows[i] };
    };
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const tracks = (await b.tracks({})).tracks;
    const r = await b.editTagsMany(tracks, { album: 'Greatest Hits' });
    expect(asked).toEqual([['1', '2']]);
    expect(r.updated.map((t) => [t.title, t.artist, t.album])).toEqual([['Song 1', 'Phone Artist', 'Greatest Hits'], ['Song 2', 'Phone Artist', 'Greatest Hits']]);
    expect(r.failed.map((f) => f.track.id)).toEqual(['local:3']);
    expect((await b.tagInfo('local:1')).original).toMatchObject({ album: 'Phone Album' });
    deps.mediaLibrary!.requestWriteAccess = async () => false;
    await expect(b.editTagsMany(tracks, { artist: 'X' })).rejects.toThrow(/didn't allow/);
  });
});

describe('DeviceBackend: listening history and scrobbling', () => {
  const KEY = 'a'.repeat(32), SECRET = 'b'.repeat(32);

  function fakeServers(state: { online: boolean; lastfm: URLSearchParams[]; lb: any[]; libre?: URLSearchParams[]; libreAllowed?: boolean }) {
    return (async (url: string, init?: RequestInit) => {
      if (!state.online) throw new TypeError('Failed to fetch');
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (url.startsWith('http://lf/')) {
        const p = init?.body ? new URLSearchParams(String(init.body)) : new URL(url).searchParams;
        const method = p.get('method');
        if (method === 'auth.getToken') return json({ token: 'TOK' });
        if (method === 'auth.getSession') return json({ session: { name: 'bjorn', key: 'SESSION' } });
        if (method === 'track.scrobble') { state.lastfm.push(p); return json({ scrobbles: {} }); }
      }
      if (url.startsWith('http://libre/2.0/')) {
        const p = init?.body ? new URLSearchParams(String(init.body)) : new URL(url).searchParams;
        const method = p.get('method');
        if (method === 'auth.getToken') return json({ token: 'LTOK' });
        if (method === 'auth.getSession') return state.libreAllowed === false ? json({ error: 14, message: 'Unauthorized Token' }) : json({ session: { name: 'libreuser', key: 'LSESSION' } });
        if (method === 'track.scrobble') { (state.libre ??= []).push(p); return json({ scrobbles: {} }); }
      }
      if (url === 'http://lb/1/validate-token') return json({ valid: true, user_name: 'lbuser' });
      if (url === 'http://lb/1/submit-listens') { state.lb.push(JSON.parse(String(init!.body))); return json({ status: 'ok' }); }
      return json({ error: 'nope' }, 404);
    }) as unknown as typeof fetch;
  }

  it('keeps a history of plays for stats and the yearly recap', async () => {
    let now = new Date(2026, 5, 10, 12).getTime();
    const { deps } = makeDeps({ demo: false, now: () => now });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    await b.recordListen('local:1', 'play', { startedAt: now - 60_000, title: 'Song 1', artist: 'Artist', album: 'Album', durationSec: 180 });
    await b.recordListen('local:1', 'skip', { startedAt: now, title: 'Song 1', artist: 'Artist', album: 'Album', durationSec: 180 });
    // A YouTube song that was never saved still counts, from what the player sent.
    await b.recordListen('youtube:abc', 'play', { startedAt: now, title: 'Clip', artist: 'Channel', album: null, durationSec: 200 });
    const s = await b.listeningStats('week');
    expect(s.plays).toBe(2);
    expect(s.seconds).toBe(380);
    expect(s.topSongs.map((x) => [x.trackId, !!x.track])).toEqual([['youtube:abc', false], ['local:1', true]]); // same plays: more time first
    expect((await b.yearRecap(2026))?.plays).toBe(2);
    expect(await b.yearRecap(2025)).toBeNull();

    // Kept across restarts.
    now += 1000;
    const again = new DeviceBackend(deps);
    expect((await again.listeningStats('all')).plays).toBe(2);
  });

  it('signs in to Last.fm and ListenBrainz with keys in the keystore only, and queues plays while offline', async () => {
    const net = { online: true, lastfm: [] as URLSearchParams[], lb: [] as any[] };
    const { deps, state } = makeDeps({ demo: false, fetch: fakeServers(net), lastfmBase: 'http://lf/', listenbrainzBase: 'http://lb' });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const sc = b.scrobble;

    expect((await sc.startLastfm('short', SECRET)).ok).toBe(false);
    const start = await sc.startLastfm(KEY, SECRET);
    expect(start.ok).toBe(true);
    expect(start.url).toBe(`https://www.last.fm/api/auth/?api_key=${KEY}&token=TOK`);
    expect((await sc.status()).lastfm).toMatchObject({ waiting: true, user: null });
    expect(await sc.finishLastfm()).toMatchObject({ ok: true });
    expect(await sc.saveListenBrainz('0123456789abcdef-0123-4567')).toMatchObject({ ok: true, message: 'Signed in to ListenBrainz as lbuser' });
    expect(await sc.status()).toMatchObject({ lastfm: { user: 'bjorn' }, listenbrainz: { user: 'lbuser' } });
    expect(state.secrets.get('lastfm.session')).toBe('SESSION');
    // Nothing secret in IndexedDB.
    const kvText = JSON.stringify([...(deps.kv as MemoryKV).data.values()]);
    for (const secret of [SECRET, 'SESSION', '0123456789abcdef-0123-4567']) expect(kvText).not.toContain(secret);

    await b.recordListen('local:1', 'play', { startedAt: Date.now() - 60_000, title: 'Song 1', artist: 'Artist', album: 'Album', durationSec: 180 });
    await sc.flush();
    expect(net.lastfm).toHaveLength(1);
    expect(net.lastfm[0].get('track[0]')).toBe('Song 1');
    expect(net.lastfm[0].get('sk')).toBe('SESSION');
    expect(net.lb[0].payload[0].track_metadata.track_name).toBe('Song 1');

    // Offline: kept and sent later.
    net.online = false;
    await b.recordListen('local:2', 'play', { startedAt: Date.now(), title: 'Déjà Vu', artist: 'Café Strings', album: null, durationSec: 100 });
    await sc.flush();
    expect((await sc.status()).queued).toBe(1);
    net.online = true;
    await sc.flush();
    expect((await sc.status()).queued).toBe(0);
    expect(net.lastfm).toHaveLength(2);
    expect(net.lb).toHaveLength(2);

    // Spotify songs can be left out.
    await sc.setIncludeSpotify(false);
    await b.recordListen('spotify:x', 'play', { startedAt: Date.now(), title: 'S', artist: 'A', album: null, durationSec: 100 });
    await sc.flush();
    expect(net.lastfm).toHaveLength(2);

    await sc.signOutLastfm();
    expect(state.secrets.has('lastfm.apiKey')).toBe(false);
    expect((await sc.status()).lastfm).toMatchObject({ user: null, configured: false });
  });

  it('signs in to Libre.fm in the browser with no key of the user’s own, and sends plays there', async () => {
    const net = { online: true, lastfm: [] as URLSearchParams[], lb: [] as any[], libre: [] as URLSearchParams[], libreAllowed: false };
    const { deps, state } = makeDeps({ demo: false, fetch: fakeServers(net), librefmBase: 'http://libre/2.0/' });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const sc = b.scrobble;
    const start = await sc.startLibrefm();
    expect(start).toMatchObject({ ok: true });
    expect(start.url).toMatch(/^http:\/\/libre\/api\/auth\/\?api_key=[0-9a-f]{32}&token=LTOK$/);
    expect((await sc.status()).librefm).toEqual({ user: null, waiting: true });
    // Not allowed yet: says so, and stays quiet when checked on returning to the app.
    expect((await sc.finishLibrefm()).message).toMatch(/isn't allowed yet/);
    expect((await sc.finishLibrefm(true)).message).toBe('');
    net.libreAllowed = true;
    expect(await sc.finishLibrefm()).toMatchObject({ ok: true, message: 'Signed in to Libre.fm as libreuser' });
    expect(state.secrets.get('librefm.session')).toBe('LSESSION');
    expect(JSON.stringify([...(deps.kv as MemoryKV).data.values()])).not.toContain('LSESSION');

    await b.recordListen('local:1', 'play', { startedAt: Date.now() - 60_000, title: 'Song 1', artist: 'Artist', album: 'Album', durationSec: 180 });
    await sc.flush();
    expect(net.libre).toHaveLength(1);
    expect(net.libre[0].get('track[0]')).toBe('Song 1');
    expect(net.libre[0].get('sk')).toBe('LSESSION');
    expect(net.lastfm).toHaveLength(0);

    await sc.signOutLibrefm();
    expect(state.secrets.has('librefm.session')).toBe(false);
    expect((await sc.status()).librefm).toEqual({ user: null, waiting: false });
  });
});

describe('DeviceBackend: folders added by hand', () => {
  const fid = (n: number) => `d${String(n).padStart(16, '0')}`;
  const folderRow = (n: number, over: Partial<NativeAudioTrack> = {}) => row(0, {
    id: fid(n), title: `Folder song ${n}`, albumId: fid(n), relativePath: 'Music/Mine/', displayName: `f${n}.flac`, mimeType: 'audio/flac',
    uri: `content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2FMine%2Ff${n}.flac`, ...over,
  });

  function withFolders(folderRows: NativeAudioTrack[]) {
    const made = makeDeps({ demo: false });
    const folders = [{ uri: 'content://tree/music', name: 'Music', path: 'Music', storage: 'Internal storage' }];
    const progress: number[] = [];
    made.deps.mediaLibrary = {
      ...made.deps.mediaLibrary!,
      listFolders: async () => folders,
      pickFolder: async () => folders[0],
      removeFolder: async () => { folders.length = 0; },
      listFolderTracks: async (on) => { on?.({ processed: folderRows.length, total: folderRows.length }); progress.push(folderRows.length); return folders.length ? folderRows : []; },
    };
    return { ...made, folders, progress };
  }

  it('adds the folder songs to the phone music, plays them and shows their covers', async () => {
    const { deps, progress } = withFolders([folderRow(1), folderRow(2, { albumId: null })]);
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    const local = (await b.tracks({ source: 'local' })).tracks;
    expect(local.map((t) => t.title).sort()).toEqual(['Déjà Vu', 'Folder song 1', 'Folder song 2', 'Song 1']);
    const f1 = local.find((t) => t.title === 'Folder song 1')!;
    expect(f1).toMatchObject({ id: `local:${fid(1)}`, format: 'flac', hasArtwork: true });
    expect(b.streamUrl(f1)).toBe(`/_ump_media_/${fid(1)}`);
    expect(b.artworkUrl(f1)).toBe(`/_ump_art_/${fid(1)}`);
    expect(local.find((t) => t.title === 'Folder song 2')!.hasArtwork).toBe(false);
    expect(progress).toEqual([2]);
    expect((await b.providers()).providers.find((p) => p.id === 'local')!.status).toBe('4 songs on this phone (2 from added folders)');
    expect((await b.folder('')).folders.map((f) => f.name)).toContain('Music');
  });

  it("keeps a file Android also lists only once, as Android's song", async () => {
    const { deps, state } = withFolders([folderRow(1, { relativePath: 'Music/', displayName: 'SONG1.mp3' }), folderRow(2)]);
    state.rows = [row(1, { relativePath: 'Music/', displayName: 'song1.mp3' })];
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    expect((await b.tracks({ source: 'local' })).tracks.map((t) => t.id).sort()).toEqual(['local:1', `local:${fid(2)}`]);
  });

  it('reads added folders even without the music permission', async () => {
    const { deps, state } = withFolders([folderRow(1)]);
    state.perm = 'denied';
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    expect((await b.tracks({ source: 'local' })).tracks.map((t) => t.id)).toEqual([`local:${fid(1)}`]);
    const p = (await b.providers()).providers.find((x) => x.id === 'local')!;
    expect(p).toMatchObject({ available: true, status: '1 songs on this phone (1 from added folders) · music access off: only added folders are read' });
  });

  it('lists, adds and removes folders; removed ones drop out at the next scan', async () => {
    const { deps } = withFolders([folderRow(1)]);
    const b = new DeviceBackend(deps);
    expect(b.addedFolders).toBeDefined();
    expect(await b.addedFolders!.add()).toMatchObject({ name: 'Music' });
    await b.refreshAll();
    expect((await b.providers()).stats.local).toBe(3);
    await b.addedFolders!.remove('content://tree/music');
    expect(await b.addedFolders!.list()).toEqual([]);
    await b.refreshAll();
    expect((await b.providers()).stats.local).toBe(2);
  });

  it('has no added folders without the native support (browser preview)', () => {
    expect(new DeviceBackend(makeDeps().deps).addedFolders).toBeUndefined();
  });
});

describe('SoundCloud on the phone (Tunebridge 2)', () => {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const ID = 'c'.repeat(32);
  const mp3 = { url: 'https://sc.test/media/p', format: { protocol: 'progressive', mime_type: 'audio/mpeg' } };
  const raw = (id: number, over: Record<string, unknown> = {}) => ({ id, kind: 'track', title: `Wave ${id}`, duration: 180000, full_duration: 180000, policy: 'ALLOW', artwork_url: `https://i1.sndcdn.com/artworks-${id}-large.jpg`, user: { id: 9, username: 'Night Coast' }, media: { transcodings: [mp3] }, ...over });
  const fake = () => {
    const ids: string[] = [];
    const fn = (async (input: string) => {
      const u = new URL(input);
      if (u.host === 'site.test') return new Response(`<script>x={client_id:"${ID}"}</script>`);
      if (u.searchParams.get('client_id') !== ID) return json({}, 401);
      if (u.pathname === '/search/tracks') return json({ collection: [raw(1), raw(2, { policy: 'SNIP' })] });
      if (u.pathname === '/resolve') return json({ kind: 'user', id: 9, username: 'Night Coast' });
      if (u.pathname === '/users/9/playlists') return json({ collection: [{ id: 70, title: 'Late drives', track_count: 1, tracks: [raw(3)] }] });
      if (u.pathname === '/playlists/70') return json({ id: 70, title: 'Late drives', tracks: [raw(3)] });
      return json({ collection: [] });
    }) as unknown as typeof fetch;
    return { fn, ids, native: { setClientId: async (o: { id: string }) => { ids.push(o.id); } } };
  };

  it('searches full songs only, saves liked ones with their cover and plays them through the proxy', async () => {
    const f = fake();
    const { deps } = makeDeps({ demo: false, fetch: f.fn, soundcloud: true, soundCloudNative: f.native, soundCloudBaseUrl: 'https://api.test', soundCloudSiteUrl: 'https://site.test/' });
    const b = new DeviceBackend(deps);
    const page = await b.soundcloud!.searchTracks('wave');
    expect(page.items.map((t) => t.id)).toEqual(['soundcloud:1']);
    expect(f.ids).toEqual([ID]);
    expect(b.streamUrl(page.items[0])).toBe('/_ump_sc_/1.m3u8');
    await b.saveTracks!(page.items);
    await b.setTracksLiked(['soundcloud:1'], true);
    const saved = (await b.tracks({ provider: 'soundcloud' })).tracks;
    expect(saved.map((t) => t.title)).toEqual(['Wave 1']);
    expect(b.artworkUrl(saved[0])).toBe('https://i1.sndcdn.com/artworks-1-t500x500.jpg');
    // The found ID is kept for next time.
    expect(await deps.kv.get('soundcloud.clientId.v1')).toBe(ID);
  });

  it('imports a picked playlist from a public profile, marked as SoundCloud', async () => {
    const f = fake();
    const { deps } = makeDeps({ demo: false, fetch: f.fn, soundcloud: true, soundCloudBaseUrl: 'https://api.test', soundCloudSiteUrl: 'https://site.test/' });
    const b = new DeviceBackend(deps);
    expect((await b.soundcloud!.setProfile('soundcloud.com/night-coast')).ok).toBe(true);
    const choices = await b.soundcloud!.importChoices();
    expect(choices.map((c) => c.name)).toContain('Late drives');
    await b.soundcloud!.importSelected(['70']);
    const pl = (await b.playlists()).playlists.find((p) => p.name === 'Late drives')!;
    expect(pl.source).toEqual({ service: 'soundcloud', remoteId: '70' });
    expect((await b.playlist(pl.id)).entries.map((e) => e.track?.id)).toEqual(['soundcloud:3']);
  });

  it('is off without the Tunebridge 2 switch', () => {
    const { deps } = makeDeps({ demo: false });
    const b = new DeviceBackend(deps);
    expect(b.soundcloud).toBeUndefined();
    expect(b.streamUrl({ id: 'soundcloud:1', providerId: 'soundcloud', sourceId: '1', kind: 'streaming', title: 'x', artist: 'y', album: 'z', durationSec: 1, hasArtwork: false })).toMatch(/^about:invalid/);
  });
});

describe('DeviceBackend: saving the library one source at a time', () => {
  /** A MemoryKV that records which keys were written. */
  function countingKv() {
    const kv = new MemoryKV();
    const writes: string[] = [];
    const set = kv.set.bind(kv);
    kv.set = async (k, v) => { writes.push(k); await set(k, v); };
    return { kv, writes };
  }

  it('writes only the sources that changed, and reloads them after a restart', async () => {
    const { kv, writes } = countingKv();
    const { deps, state } = makeDeps({ kv, demo: false });
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    expect(writes).toContain('catalog.v2.local');
    expect(writes).toContain('catalog.v2.providers');
    expect(writes).not.toContain('catalog.v1');

    // A rescan with nothing new writes nothing.
    writes.length = 0;
    await b.refreshAll();
    expect(writes.filter((k) => k.startsWith('catalog.'))).toEqual([]);

    // A new phone song: only the phone's list is written, the source list stays.
    state.rows.push(row(3, { title: 'Third' }));
    await b.refreshAll();
    expect(writes.filter((k) => k.startsWith('catalog.'))).toEqual(['catalog.v2.local']);

    const b2 = new DeviceBackend(deps);
    expect((await b2.tracks({})).tracks.map((t) => t.id).sort()).toEqual(['local:1', 'local:2', 'local:3']);
  });

  it('moves a library saved by an older version to per-source saving', async () => {
    const { deps } = makeDeps({ demo: false });
    const old = [
      { ...nativeToRecord(row(1)), id: 'local:1', hasArtwork: true, addedAt: '2024-01-01T00:00:00.000Z' },
      { providerId: 'youtube', sourceId: 'abc', id: 'youtube:abc', kind: 'streaming', title: 'Saved', artist: 'Someone', album: 'Mix', durationSec: 200, hasArtwork: true, artworkRef: 'abc', addedAt: '2024-01-02T00:00:00.000Z' },
    ];
    await deps.kv.set('catalog.v1', old);
    const b = new DeviceBackend({ ...deps, mediaLibrary: null });
    expect((await b.tracks({})).tracks.map((t) => t.id).sort()).toEqual(['local:1', 'youtube:abc']);
    expect(await deps.kv.get('catalog.v1')).toBeUndefined();
    expect((await deps.kv.get<string[]>('catalog.v2.providers'))?.sort()).toEqual(['local', 'youtube']);
    expect((await deps.kv.get<{ id: string }[]>('catalog.v2.youtube'))?.map((e) => e.id)).toEqual(['youtube:abc']);
    const again = new DeviceBackend({ ...deps, mediaLibrary: null });
    expect((await again.tracks({})).total).toBe(2);
  });
});

describe('Audius on the phone (both editions)', () => {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify({ data: o }), { status, headers: { 'content-type': 'application/json' } });
  const art = { '480x480': 'https://cn.test/art/480.jpg' };
  const raw = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Glow ${id}`, duration: 190, artwork: art, is_streamable: true, user: { id: 'u9', name: 'Neon Fields', handle: 'neonfields' }, ...over });
  const fn = (async (input: string) => {
    const u = new URL(input);
    if (u.searchParams.get('app_name') !== 'Tunebridge') return json({}, 400);
    if (u.pathname === '/v1/tracks/search') return json([raw('Ab1'), raw('Gat3', { is_stream_gated: true })]);
    return json([]);
  }) as unknown as typeof fetch;

  it('is on by itself, searches full songs only, saves liked ones with their cover and plays them through the proxy', async () => {
    const { deps } = makeDeps({ demo: false, fetch: fn, audiusBaseUrl: 'https://au.test/v1' });
    const b = new DeviceBackend(deps);
    const page = await b.audius!.searchTracks('glow');
    expect(page.items.map((t) => t.id)).toEqual(['audius:Ab1']);
    expect(b.streamUrl(page.items[0])).toBe('/_ump_audius_/Ab1');
    await b.saveTracks!(page.items);
    await b.setTracksLiked(['audius:Ab1'], true);
    const saved = (await b.tracks({ provider: 'audius' })).tracks;
    expect(saved.map((t) => [t.title, t.artist])).toEqual([['Glow Ab1', 'Neon Fields']]);
    expect(b.artworkUrl(saved[0])).toBe('https://cn.test/art/480.jpg');
  });

  it('can be left out', () => {
    const { deps } = makeDeps({ demo: false, audius: false });
    const b = new DeviceBackend(deps);
    expect(b.audius).toBeUndefined();
    expect(b.streamUrl({ id: 'audius:Ab1', providerId: 'audius', sourceId: 'Ab1', kind: 'streaming', title: 'x', artist: 'y', album: 'z', durationSec: 1, hasArtwork: false })).toMatch(/^about:invalid/);
  });
});

describe('Streaming covers after a restart', () => {
  it('a TIDAL or Spotify song restored from the saved queue keeps the cover it carries', async () => {
    const { deps } = makeDeps();
    const b = new DeviceBackend(deps);
    await b.ready;
    const base = { kind: 'streaming' as const, title: 'Billie Jean', artist: 'Michael Jackson', album: 'Thriller', albumArtist: null, trackNo: null, discNo: null, year: null, genre: null, durationSec: 293, format: null, hasArtwork: false };
    const tidal = { ...base, id: 'tidal:1', providerId: 'tidal', sourceId: '1', artworkUrl: 'https://resources.tidal.com/c/640.jpg' };
    const spotify = { ...base, id: 'spotify:a', providerId: 'spotify', sourceId: 'a', artworkUrl: 'https://i.scdn.co/image/x' };
    expect(b.artworkUrl(tidal)).toBe('https://resources.tidal.com/c/640.jpg');
    expect(b.artworkUrl(spotify)).toBe('https://i.scdn.co/image/x');
    expect(b.artworkUrl({ ...tidal, artworkUrl: undefined })).toBeNull();
  });
});

describe('Mixcloud on the phone (both editions)', () => {
  const pics = { extra_large: 'https://mc.test/xl.jpg' };
  const raw = (slug: string, extra: Record<string, unknown> = {}) => ({ key: `/dj-sam/${slug}/`, name: `Set ${slug}`, audio_length: 3600, pictures: pics, user: { username: 'dj-sam', name: 'DJ Sam' }, ...extra });
  const fn = (async (input: string) => {
    const u = new URL(input);
    const body = u.pathname === '/search/' ? { data: [raw('one'), raw('select', { is_exclusive: true })] } : { data: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;

  it('searches mixes (Select ones left out), saves liked ones with their cover, and plays them in the widget', async () => {
    const { deps } = makeDeps({ demo: false, fetch: fn, mixcloudBaseUrl: 'https://mc.test' });
    const b = new DeviceBackend(deps);
    const page = await b.mixcloud!.searchMixes('house');
    expect(page.items.map((t) => t.id)).toEqual(['mixcloud:dj-sam~one']);
    expect(b.streamUrl(page.items[0])).toMatch(/^about:invalid#plays-in-the-mixcloud-player/);
    await b.saveTracks!(page.items);
    await b.setTracksLiked(['mixcloud:dj-sam~one'], true);
    const saved = (await b.tracks({ provider: 'mixcloud' })).tracks;
    expect(saved.map((t) => [t.title, t.artist, t.durationSec])).toEqual([['Set one', 'DJ Sam', 3600]]);
    expect(b.artworkUrl(saved[0])).toBe('https://mc.test/xl.jpg');
  });

  it('can be left out', () => {
    const { deps } = makeDeps({ demo: false, mixcloud: false });
    expect(new DeviceBackend(deps).mixcloud).toBeUndefined();
  });
});

describe('DeviceBackend storage', () => {
  it('says what is stored, clears caches but keeps lyrics fixes, and tidies up what nothing uses', async () => {
    let now = Date.parse('2026-12-16T12:00:00Z');
    const { deps } = makeDeps({ demo: false, now: () => now, storageEstimate: async () => ({ usage: 123456 }) });
    const kv = deps.kv as MemoryKV;
    await kv.set('art.tracks.v1', [['local:1', 'aaa'], ['youtube:gone', 'bbb']]);
    await kv.set('art.lookups.v1', [{ key: 'k1', status: 'found', hash: 'bbb', checkedAt: '2026-01-01' }, { key: 'k2', status: 'none', hash: null, checkedAt: '2026-01-01' }]);
    for (const h of ['aaa', 'bbb', 'ccc']) await kv.set(`art.img.${h}`, { mime: 'image/jpeg', data: new Uint8Array(1000) });
    await kv.set('lyrics.local:1', { at: '2026-12-01', lyrics: null });
    await kv.set('lyrics.youtube:gone', { at: '2026-12-01', lyrics: null });
    await kv.set('lyrics.fix.youtube:gone', { offset: 0.5 });
    await kv.set('artistInfo.old', { at: now - 200 * 86400_000, status: 'none', info: null });
    await kv.set('similar.new', { at: now - 86400_000, status: 'none', info: null });
    const b = new DeviceBackend(deps);
    await b.refreshAll();

    const use = await b.storage!.usage();
    expect(use.total).toBe(123456);
    const covers = use.groups.find((g) => g.group === 'covers')!;
    expect(covers.bytes).toBeGreaterThan(3000);
    expect(use.groups.find((g) => g.group === 'library')!.bytes).toBeGreaterThan(0);
    expect(use.caches).toBeGreaterThan(0);

    const t = await b.storage!.tidy();
    expect(t).toEqual({ lyrics: 1, artists: 1, covers: 2, ran: true });
    expect(await kv.get('lyrics.local:1')).toBeTruthy();
    expect(await kv.get('lyrics.youtube:gone')).toBeUndefined();
    expect(await kv.get('lyrics.fix.youtube:gone')).toBeTruthy(); // fixes stay
    expect(await kv.get('artistInfo.old')).toBeUndefined();
    expect(await kv.get('similar.new')).toBeTruthy();
    expect(await kv.get('art.img.aaa')).toBeTruthy();
    expect(await kv.get('art.img.bbb')).toBeUndefined();
    expect(await kv.get('art.img.ccc')).toBeUndefined();
    expect((await kv.get<{ key: string }[]>('art.lookups.v1'))!.map((l) => l.key)).toEqual(['k2']);

    // At most once a week unless asked.
    now += 86400_000;
    expect((await b.storage!.tidy()).ran).toBe(false);
    expect((await b.storage!.tidy(true)).ran).toBe(true);

    expect((await b.storage!.clearCaches()).cleared).toBe(2); // lyrics.local:1 + similar.new
    expect(await kv.get('lyrics.fix.youtube:gone')).toBeTruthy();
    expect((await b.storage!.usage()).caches).toBe(0);
  });
});

describe('DeviceBackend: Android restored its own backup onto another phone', () => {
  it('drops Removed phone songs whose number now belongs to another song, so that song shows and nothing is deleted', async () => {
    const asked: string[][] = [];
    const { deps, state } = makeDeps({ demo: false });
    deps.mediaLibrary = { ...deps.mediaLibrary!, deleteFiles: async (ids) => { asked.push(ids); return ids; } };
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    await b.removeTracks(['local:1']);
    // Same stored data, a phone where number 1 is another song.
    state.rows = [row(1, { title: 'Not removed' }), row(2, { title: 'Déjà Vu', artist: 'Café Strings' })];
    const other = new DeviceBackend(deps);
    await other.refreshAll();
    expect((await other.removedTracks()).tracks).toEqual([]);
    expect((await other.tracks({ limit: 10 })).tracks.map((t) => t.title).sort()).toEqual(['Déjà Vu', 'Not removed']);
    expect(await other.deleteRemoved('all')).toEqual({ deleted: 0, kept: 0 });
    expect(asked).toEqual([]);
  });
});

describe('DeviceBackend: genres for songs without one', () => {
  function genreDeps() {
    const reads: string[][] = [];
    const net: string[] = [];
    const made = makeDeps({
      demo: false, deezerUrl: 'https://dz.test', genreMinIntervalMs: 0, connectionType: () => 'wifi',
      fetch: (async (input: string | URL | Request) => {
        const u = new URL(String(input));
        if (u.host !== 'dz.test') return new Response('{}', { status: 404 });
        const path = u.pathname + (u.searchParams.get('q') ? `?${u.searchParams.get('q')}` : '');
        net.push(path);
        if (path === '/search/album?artist:"Café Strings" album:"Phone Album"') return Response.json({ data: [{ id: 5, title: 'Phone Album', artist: { name: 'Cafe Strings' } }] });
        if (path === '/album/5') return Response.json({ id: 5, genres: { data: [{ name: 'Rap/Hip Hop' }] } });
        return Response.json({ data: [] });
      }) as typeof fetch,
    });
    made.deps.mediaLibrary!.readGenres = async (ids) => { reads.push(ids); return { '1': '(17)', '2': '' }; };
    return { ...made, reads, net };
  }
  const genreOf = async (b: DeviceBackend, title: string) => (await b.tracks({ q: title })).tracks[0]?.genre ?? null;
  const waitFor = async (fn: () => Promise<boolean>) => {
    for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 5)); }
    throw new Error('genres did not fill');
  };

  it('reads phone files first, looks the rest up online, and remembers both after a restart', async () => {
    const { deps, reads, net } = genreDeps();
    const b = new DeviceBackend(deps);
    await b.refreshAll();
    await waitFor(async () => (await genreOf(b, 'Déjà Vu')) === 'Hip-Hop');
    expect(await genreOf(b, 'Song 1')).toBe('Rock'); // the file's numbered ID3v1 genre
    expect(reads).toEqual([['1', '2']]);
    expect(net).toEqual(['/search/album?artist:"Café Strings" album:"Phone Album"', '/album/5']); // Song 1 had its own
    const g = await b.genres();
    expect(JSON.stringify(g)).toContain('Hip-Hop');

    const b2 = new DeviceBackend({ ...deps });
    await b2.refreshAll();
    await new Promise((r) => setTimeout(r, 30));
    expect(await genreOf(b2, 'Song 1')).toBe('Rock');
    expect(await genreOf(b2, 'Déjà Vu')).toBe('Hip-Hop');
    expect(reads).toHaveLength(1);
    expect(net).toHaveLength(2);
  });

  it('keeps a song\'s own genre and looks nothing up while Artist info is off', async () => {
    const { deps, net, state } = genreDeps();
    state.rows = [row(1, { genre: 'Afrikaans' }), row(2, { title: 'Déjà Vu', artist: 'Café Strings' })];
    const b = new DeviceBackend(deps);
    await b.artistInfoSettings.set({ online: false });
    await b.refreshAll();
    await new Promise((r) => setTimeout(r, 30));
    expect(await genreOf(b, 'Song 1')).toBe('Afrikaans');
    expect(await genreOf(b, 'Déjà Vu')).toBeNull();
    expect(net).toEqual([]);
  });
});
