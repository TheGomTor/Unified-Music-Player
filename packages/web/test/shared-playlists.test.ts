import { describe, it, expect } from 'vitest';
import { youtubeToTrack } from '@ump/core';
import { DeviceBackend, type DeviceDeps, type NativeAudioTrack } from '../src/backend/device';
import { MemoryKV } from '../src/backend/kv';

const row = (id: number, over: Partial<NativeAudioTrack> = {}): NativeAudioTrack => ({
  id: String(id), title: `Song ${id}`, artist: 'Phone Artist', album: 'Phone Album', albumId: '77', track: id,
  durationMs: 180500, mimeType: 'audio/mpeg', uri: `content://media/external/audio/media/${id}`, displayName: `song${id}.mp3`, ...over,
});

/** A tiny in-memory Google Drive: folders, link sharing, member files, per-token users. */
function fakeDrive() {
  const files = new Map<string, { id: string; name: string; mimeType: string; parent?: string; body?: string; modified: number; anyoneWriter?: boolean; owner: string }>();
  const users: Record<string, string> = { 'tok-anna': 'Anna', 'tok-ben': 'Ben' };
  let n = 0, clock = 0;
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const who = users[String((init.headers as Record<string, string>)?.Authorization ?? '').replace('Bearer ', '')];
    const json = (code: number, b: unknown) => new Response(JSON.stringify(b), { status: code });
    if (!who) return json(401, {});
    const method = init.method ?? 'GET';
    calls.push(`${who} ${method} ${u.pathname}`);
    const canSee = (f: { owner: string; anyoneWriter?: boolean; parent?: string }): boolean =>
      f.owner === who || Boolean(f.anyoneWriter) || Boolean(f.parent && files.get(f.parent) && canSee(files.get(f.parent)!));
    if (u.pathname === '/about') return json(200, { user: { displayName: who } });
    if (u.pathname === '/files' && method === 'POST') {
      const meta = JSON.parse(init.body as string);
      const parent = meta.parents?.[0];
      if (parent && !(files.get(parent) && canSee(files.get(parent)!))) return json(404, {});
      const id = `1FakeDriveId${String(++n).padStart(6, "0")}`;
      files.set(id, { id, name: meta.name, mimeType: meta.mimeType, parent, modified: ++clock, owner: who });
      return json(200, { id });
    }
    const perm = /^\/files\/([^/]+)\/permissions$/.exec(u.pathname);
    if (perm) { const f = files.get(perm[1]); if (!f || f.owner !== who) return json(404, {}); f.anyoneWriter = true; return json(200, { id: 'p' }); }
    const up = /^\/upload\/files\/([^/]+)$/.exec(u.pathname);
    if (up) { const f = files.get(up[1]); if (!f || !canSee(f)) return json(404, {}); f.body = init.body as string; f.modified = ++clock; return json(200, {}); }
    if (u.pathname === '/files') {
      const parent = /'([^']+)' in parents/.exec(u.searchParams.get('q') ?? '')?.[1];
      const list = [...files.values()].filter((f) => f.parent === parent && canSee(f) && f.name.includes('member-'))
        .map((f) => ({ id: f.id, name: f.name, modifiedTime: String(f.modified) }));
      return json(200, { files: list });
    }
    const one = /^\/files\/([^/]+)$/.exec(u.pathname);
    if (one) {
      const f = files.get(one[1]);
      if (!f || !canSee(f)) return json(404, {});
      if (u.searchParams.get('alt') === 'media') return new Response(f.body ?? '', { status: 200 });
      return json(200, { id: f.id, name: f.name, mimeType: f.mimeType });
    }
    return json(404, {});
  }) as unknown as typeof fetch;
  return { files, fetchImpl, calls };
}

function phone(drive: ReturnType<typeof fakeDrive>, token: string, rows: NativeAudioTrack[], over: Partial<DeviceDeps> = {}) {
  const deps: DeviceDeps = {
    kv: new MemoryKV(),
    mediaLibrary: { permission: async () => 'granted', list: async () => rows },
    secrets: { get: async () => null, set: async () => {}, remove: async () => {} },
    localMediaUrl: (id) => `/_ump_media_/${id}`,
    localArtworkUrl: (id) => `/_ump_art_/${id}`,
    objectUrl: () => 'blob:x',
    googleNative: { available: async () => ({ available: true }), authorize: async () => ({ token }) } as unknown as DeviceDeps['googleNative'],
    sharedBaseUrl: 'http://drive', fetch: drive.fetchImpl,
    ...over,
  };
  return { b: new DeviceBackend(deps), deps };
}

const yt = (id: string, title: string) => youtubeToTrack({ videoId: id, title, channelTitle: 'Band', artist: 'Band', durationSec: 200 } as never);
const titles = async (b: DeviceBackend, id: number) => (await b.playlist(id)).entries.map((e) => e.track?.title ?? `(${e.missing?.title})`);

describe('shared playlists between two phones', () => {
  it('shares, joins, and merges both people\'s edits', async () => {
    const drive = fakeDrive();
    const anna = phone(drive, 'tok-anna', [row(1, { title: 'Hey Jude', artist: 'The Beatles' }), row(2, { title: 'Only Anna Has This' })]);
    const ben = phone(drive, 'tok-ben', [row(9, { title: 'Hey Jude', artist: 'The Beatles' })]);
    await anna.b.refreshAll(); await ben.b.refreshAll();
    await anna.b.saveTracks([yt('aaaaaaaaaaa', 'Stream One')]);

    const pl = await anna.b.createPlaylist('Road trip', ['local:1', 'local:2', 'youtube:aaaaaaaaaaa']);
    const link = await anna.b.shared!.share(pl.id, 'Road trip');
    expect(link).toMatch(/^https:\/\/drive\.google\.com\/drive\/folders\/1FakeDriveId\d+\?usp=sharing$/);
    expect((await anna.b.playlist(pl.id)).source).toMatchObject({ service: 'shared' });

    // Ben joins with the link: his own copy of Hey Jude stands in for Anna's file, the YouTube song is saved
    // to his library, and the song only Anna has shows as unavailable.
    const benId = await ben.b.shared!.join(`Join! ${link}`);
    const benPl = await ben.b.playlist(benId);
    expect(benPl.name).toBe('Road trip');
    expect(benPl.entries.map((e) => e.trackId)).toEqual(['local:9', 'local:2', 'youtube:aaaaaaaaaaa']);
    expect(await titles(ben.b, benId)).toEqual(['Hey Jude', '(Only Anna Has This)', 'Stream One']);
    expect((await ben.b.shared!.info(benId))!.members.map((m) => m.name)).toEqual(['Ben', 'Anna']);

    // Both edit at once: Ben adds a song and removes the unavailable one, Anna renames and moves the YouTube song first.
    await ben.b.saveTracks([yt('bbbbbbbbbbb', 'Stream Two')]);
    await ben.b.appendToPlaylist(benId, ['youtube:bbbbbbbbbbb']);
    await ben.b.setPlaylistEntries(benId, ['local:9', 'youtube:aaaaaaaaaaa', 'youtube:bbbbbbbbbbb']);
    await anna.b.setPlaylistEntries(pl.id, ['youtube:aaaaaaaaaaa', 'local:1', 'local:2']);
    await anna.b.renamePlaylist(pl.id, 'Summer road trip');
    await ben.b.shared!.syncAll(); await anna.b.shared!.syncAll(); await ben.b.shared!.syncAll();

    const a = await anna.b.playlist(pl.id), bb = await ben.b.playlist(benId);
    expect(a.name).toBe('Summer road trip');
    expect(bb.name).toBe('Summer road trip');
    expect(await titles(anna.b, pl.id)).toEqual(['Stream One', 'Hey Jude', 'Stream Two']);
    expect(await titles(ben.b, benId)).toEqual(['Stream One', 'Hey Jude', 'Stream Two']);
    // Each phone wrote only its own file.
    const memberFiles = [...drive.files.values()].filter((f) => f.name.startsWith('member-'));
    expect(memberFiles.map((f) => f.owner).sort()).toEqual(['Anna', 'Ben']);
  });

  it('leaving keeps the others\' playlist, a bad link is refused, and a later start picks up changes', async () => {
    const drive = fakeDrive();
    const anna = phone(drive, 'tok-anna', []);
    const ben = phone(drive, 'tok-ben', []);
    await anna.b.saveTracks([yt('aaaaaaaaaaa', 'Stream One')]);
    const pl = await anna.b.createPlaylist('Mix', ['youtube:aaaaaaaaaaa']);
    const link = await anna.b.shared!.share(pl.id, 'Mix');
    await expect(ben.b.shared!.join('not a link')).rejects.toThrow(/isn't a shared playlist link/);
    const benId = await ben.b.shared!.join(link);
    expect(await titles(ben.b, benId)).toEqual(['Stream One']);

    // Ben's phone restarts (same storage): it still knows the playlist and syncs Anna's new song.
    await anna.b.saveTracks([yt('ccccccccccc', 'Stream Three')]);
    await anna.b.appendToPlaylist(pl.id, ['youtube:ccccccccccc']);
    await anna.b.shared!.syncAll();
    const again = new DeviceBackend(ben.deps);
    await again.shared!.syncAll();
    expect(await titles(again, benId)).toEqual(['Stream One', 'Stream Three']);

    await again.deletePlaylist(benId);
    expect(await again.shared!.info(benId)).toBeNull();
    await anna.b.shared!.syncAll();
    expect(await titles(anna.b, pl.id)).toEqual(['Stream One', 'Stream Three']);
  });

  it('shows a sync problem instead of losing changes', async () => {
    const drive = fakeDrive();
    let offline = false;
    const flaky = (async (u: string, i: RequestInit) => { if (offline) throw new TypeError('Failed to fetch'); return drive.fetchImpl(u, i); }) as unknown as typeof fetch;
    const anna = phone({ ...drive, fetchImpl: flaky }, 'tok-anna', []);
    await anna.b.saveTracks([yt('aaaaaaaaaaa', 'Stream One'), yt('bbbbbbbbbbb', 'Stream Two')]);
    const pl = await anna.b.createPlaylist('Mix', ['youtube:aaaaaaaaaaa']);
    await anna.b.shared!.share(pl.id, 'Mix');
    offline = true;
    await anna.b.appendToPlaylist(pl.id, ['youtube:bbbbbbbbbbb']);
    await anna.b.shared!.syncAll();
    const info = await anna.b.shared!.info(pl.id);
    expect(info!.error).toMatch(/Can't reach Google Drive/);
    expect(info!.pending).toBe(true);
    expect(await titles(anna.b, pl.id)).toEqual(['Stream One', 'Stream Two']);
    offline = false;
    await anna.b.shared!.syncAll();
    expect((await anna.b.shared!.info(pl.id))!).toMatchObject({ error: null, pending: false });
  });
});
