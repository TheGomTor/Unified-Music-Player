import { describe, expect, it } from 'vitest';
import {
  diffShared, memberFile, mergeShared, parseMemberFile, sharedFolderIdFrom, sharedSongOf, SharedDriveClient, type SharedOp, type SharedSong,
} from '../src/sharedPlaylist';
import type { Track } from '../src/track';

const song = (id: string, title = id): SharedSong => ({ id: `youtube:${id}`, providerId: 'youtube', sourceId: id, kind: 'streaming', title, artist: 'A', album: '', durationSec: 200 });
const add = (t: number, uid: string, after: string | null, id = uid): SharedOp => ({ t, seq: t, op: 'add', uid, after, song: song(id) });
const ids = (m: ReturnType<typeof mergeShared>) => m.entries.map((e) => e.uid);

describe('shared playlists: merging', () => {
  it('applies everyone\'s changes in time order', () => {
    const anna = { member: { id: 'anna1', name: 'Anna' }, ops: [add(1, 'a', null), add(3, 'c', 'a'), { t: 5, seq: 5, op: 'name', name: 'Road trip' } as SharedOp] };
    const ben = { member: { id: 'ben01', name: 'Ben' }, ops: [add(2, 'b', 'a'), { t: 4, seq: 4, op: 'remove', uid: 'a' } as SharedOp] };
    const m = mergeShared([anna, ben]);
    // c was placed right after a at t=3, so before b (placed after a at t=2).
    expect(ids(m)).toEqual(['c', 'b']);
    expect(m.name).toBe('Road trip');
    expect(m.entries[1].addedBy).toBe('ben01');
    // The same files in another order give the same list.
    expect(ids(mergeShared([ben, anna]))).toEqual(['c', 'b']);
  });

  it('keeps removed songs as markers, so later adds still find their place', () => {
    const m = mergeShared([{ member: { id: 'm1xx', name: 'X' }, ops: [add(1, 'a', null), add(2, 'b', 'a'), { t: 3, seq: 3, op: 'remove', uid: 'a' }, add(4, 'c', 'a')] }]);
    expect(ids(m)).toEqual(['c', 'b']);
  });

  it('copes with clocks out of step: unknown places go last, early removes still count, repeats count once', () => {
    const m = mergeShared([
      { member: { id: 'm1xx', name: 'X' }, ops: [add(5, 'a', null), add(6, 'b', 'zzz'), add(7, 'a', null)] },
      { member: { id: 'm2xx', name: 'Y' }, ops: [{ t: 1, seq: 1, op: 'remove', uid: 'b' }] },
    ]);
    expect(ids(m)).toEqual(['a']);
  });
});

describe('shared playlists: local edits become changes', () => {
  let n = 0;
  const uid = () => `u${++n}`;
  const songOf = (id: string) => song(id.replace('youtube:', ''));
  const before = [{ uid: 'a', trackId: 'youtube:a' }, { uid: 'b', trackId: 'youtube:b' }, { uid: 'c', trackId: 'youtube:c' }];

  it('adds and removes only what changed', () => {
    const ops = diffShared(before, ['youtube:a', 'youtube:x', 'youtube:c'], uid, songOf);
    expect(ops).toEqual([{ op: 'remove', uid: 'b' }, { op: 'add', uid: expect.any(String), after: 'a', song: song('x') }]);
    expect(diffShared(before, before.map((b) => b.trackId), uid, songOf)).toEqual([]);
  });

  it('a move is a remove and an add, and merging gives the new order', () => {
    const ops = diffShared(before, ['youtube:c', 'youtube:a', 'youtube:b'], uid, songOf);
    expect(ops.filter((o) => o.op === 'remove')).toHaveLength(1);
    const base: SharedOp[] = [add(1, 'a', null), add(2, 'b', 'a'), add(3, 'c', 'b')];
    const later = ops.map((o, i) => ({ ...o, t: 10 + i, seq: 10 + i }) as SharedOp);
    const m = mergeShared([{ member: { id: 'm1xx', name: 'X' }, ops: [...base, ...later] }]);
    expect(m.entries.map((e) => e.song.id)).toEqual(['youtube:c', 'youtube:a', 'youtube:b']);
  });

  it('handles the same song twice and adds at the start', () => {
    const ops = diffShared([{ uid: 'a', trackId: 'youtube:a' }], ['youtube:a', 'youtube:a'], uid, songOf);
    expect(ops).toEqual([{ op: 'add', uid: expect.any(String), after: 'a', song: song('a') }]);
    expect(diffShared([{ uid: 'a', trackId: 'youtube:a' }], ['youtube:z', 'youtube:a'], uid, songOf)[0]).toMatchObject({ op: 'add', after: null });
  });
});

describe('shared playlists: files and links', () => {
  it('reads member files and leaves out what is broken', () => {
    const f = parseMemberFile({ ...memberFile({ id: 'anna1', name: ' Anna ' }, [add(1, 'a', null)]), ops: [add(1, 'a', null), { t: 'x' }, { t: 1, seq: 1, op: 'add', uid: 'b', after: null, song: { id: 'evil' } }] });
    expect(f?.member).toEqual({ id: 'anna1', name: 'Anna' });
    expect(f?.ops).toHaveLength(1);
    expect(parseMemberFile({ format: 'other' })).toBeNull();
    expect(parseMemberFile({ ...memberFile({ id: '../x', name: 'a' }, []) })).toBeNull();
  });

  it('shares only a song\'s description, with web covers', () => {
    const t: Track = { id: 'local:12', providerId: 'local', sourceId: '12', kind: 'local', title: 'T', artist: 'A', album: 'B', durationSec: 100, hasArtwork: true, artworkUrl: '/_ump_art_/5', url: 'content://x' };
    const s = sharedSongOf(t);
    expect(s).not.toHaveProperty('url');
    expect(s).not.toHaveProperty('artworkUrl');
    expect(sharedSongOf({ ...t, artworkUrl: 'https://i.ytimg.com/x.jpg' }).artworkUrl).toBe('https://i.ytimg.com/x.jpg');
  });

  it('finds the folder in a link', () => {
    expect(sharedFolderIdFrom('Join! https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp_-9?usp=sharing')).toBe('1AbCdEfGhIjKlMnOp_-9');
    expect(sharedFolderIdFrom('https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOp')).toBe('1AbCdEfGhIjKlMnOp');
    expect(sharedFolderIdFrom('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp')).toBe('1AbCdEfGhIjKlMnOp');
    expect(sharedFolderIdFrom('hello')).toBeNull();
  });
});

describe('shared playlists: Drive calls', () => {
  it('creates a link-editable folder, writes and reads member files', async () => {
    const calls: { method: string; url: string; body?: string }[] = [];
    const files = new Map<string, string>();
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ method: init.method ?? 'GET', url, body: init.body as string | undefined });
      const u = new URL(url);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (u.pathname === '/files' && init.method === 'POST') return json({ id: `f${calls.length}` });
      if (u.pathname.endsWith('/permissions')) return json({ id: 'p' });
      if (u.pathname.startsWith('/upload/files/')) { files.set(u.pathname.split('/').pop()!, init.body as string); return json({}); }
      if (u.pathname === '/files') return json({ files: [{ id: 'f3', name: 'member-anna1.json' }, { id: 'zz', name: 'notes.txt' }] });
      if (u.searchParams.get('alt') === 'media') return new Response(files.get(u.pathname.split('/').pop()!)!, { status: 200 });
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;
    const c = new SharedDriveClient({ token: async () => 'tok', baseUrl: 'http://drive' }, fetchImpl);
    const folder = await c.createSharedFolder('Road trip');
    expect(JSON.parse(calls[1].body!)).toEqual({ type: 'anyone', role: 'writer' });
    const id = await c.create(folder, 'member-anna1.json', { hello: 1 });
    expect(JSON.parse(calls[2].body!)).toMatchObject({ parents: [folder] });
    expect(await c.memberFiles(folder)).toEqual([{ id: 'f3', name: 'member-anna1.json' }]);
    expect(await c.read(id)).toEqual({ hello: 1 });
    await expect(new SharedDriveClient({ token: async () => 'tok', baseUrl: 'http://drive' }, (async () => new Response('', { status: 404 })) as unknown as typeof fetch).folder('x'))
      .rejects.toThrow(/no longer exists/);
  });
});
