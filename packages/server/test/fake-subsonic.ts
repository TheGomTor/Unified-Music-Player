import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { SubsonicSong } from '../src/providers/subsonic';

/**
 * Minimal Subsonic-compatible server for adapter tests. Verifies salted-token auth,
 * paginates search3, optionally rejects empty searches (to exercise the album-walk fallback),
 * serves `stream` with HTTP Range support and `getCoverArt`.
 */
export interface FakeSubsonicOptions {
  user?: string;
  password?: string;
  songs?: SubsonicSong[];
  emptySearchSupported?: boolean;
  audio?: Buffer;
}

export async function startFakeSubsonic(opts: FakeSubsonicOptions = {}) {
  const user = opts.user ?? 'alice';
  const password = opts.password ?? 's3cret';
  const state = {
    songs: opts.songs ?? makeSongs(7),
    emptySearchSupported: opts.emptySearchSupported ?? true,
    audio: opts.audio ?? Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256)),
    requests: [] as URL[],
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    state.requests.push(url);
    const q = url.searchParams;
    const send = (payload: object, status = 'ok') =>
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ 'subsonic-response': { status, version: '1.16.1', type: 'fake', serverVersion: '0.1', ...payload } }));
    const fail = (code: number, message: string) => send({ error: { code, message } }, 'failed');

    const m = url.pathname.match(/^\/rest\/(\w+)(\.view)?$/);
    if (!m) return res.writeHead(404).end();
    if (q.get('u') !== user || q.get('t') !== crypto.createHash('md5').update(password + (q.get('s') ?? '')).digest('hex') || q.has('p')) {
      return fail(40, 'Wrong username or password');
    }
    switch (m[1]) {
      case 'ping': return send({});
      case 'search3': {
        const query = q.get('query') ?? '';
        if (!query && !state.emptySearchSupported) return fail(10, 'Required parameter is missing: query');
        const count = Number(q.get('songCount') ?? 20), offset = Number(q.get('songOffset') ?? 0);
        const hits = state.songs.filter((s) => !query || s.title.toLowerCase().includes(query.toLowerCase()));
        return send({ searchResult3: { song: hits.slice(offset, offset + count) } });
      }
      case 'getAlbumList2': {
        const albums = [...new Set(state.songs.map((s) => s.album!))].sort();
        const size = Number(q.get('size') ?? 10), offset = Number(q.get('offset') ?? 0);
        return send({ albumList2: { album: albums.slice(offset, offset + size).map((a) => ({ id: `al-${a}`, name: a })) } });
      }
      case 'getAlbum': {
        const name = q.get('id')!.replace(/^al-/, '');
        return send({ album: { id: q.get('id'), name, song: state.songs.filter((s) => s.album === name) } });
      }
      case 'stream': {
        if (!state.songs.some((s) => s.id === q.get('id'))) return fail(70, 'Song not found');
        const total = state.audio.length;
        const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
        const ct = q.get('format') === 'mp3' ? 'audio/mpeg' : 'audio/flac';
        if (range) {
          const start = Number(range[1]), end = range[2] ? Number(range[2]) : total - 1;
          res.writeHead(206, { 'content-type': ct, 'content-range': `bytes ${start}-${end}/${total}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes' });
          return res.end(state.audio.subarray(start, end + 1));
        }
        res.writeHead(200, { 'content-type': ct, 'content-length': total, 'accept-ranges': 'bytes' });
        return res.end(state.audio);
      }
      case 'getCoverArt':
        if (q.get('id') === 'missing') return fail(70, 'Cover art not found');
        return res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from('\x89PNG fake'));
      default:
        return fail(0, `unknown method ${m[1]}`);
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`, user, password, state,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

export function makeSongs(n: number): SubsonicSong[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `song-${i + 1}`, title: `Remote Song ${i + 1}`, artist: i % 2 ? 'Remote Artist' : 'Aurora Lane',
    album: `Remote Album ${Math.floor(i / 3) + 1}`, track: (i % 3) + 1, duration: 180 + i, suffix: 'flac',
    contentType: 'audio/flac', coverArt: `al-${Math.floor(i / 3) + 1}`, year: 2020, genre: 'Rock',
  }));
}
