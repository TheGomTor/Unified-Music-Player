import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * plex.tv (PIN sign-in, account, resources) and one Plex Media Server under /pms, in one process.
 * The server lists a home-network address that never answers, then the working one.
 */
export async function startFakePlex(opts: { songs?: number } = {}) {
  const accountToken = 'acct-tok', serverToken = 'srv-tok', serverId = 'abc123';
  const state = { pinChecks: 0, linkAfter: 2, linked: true, serverDown: false, sectionsCalls: 0, headers: [] as Record<string, string>[] };
  const n = opts.songs ?? 6;
  const audio = Buffer.from('fLaCfakeaudio');
  const music = Array.from({ length: n }, (_, i) => ({
    ratingKey: String(100 + i), title: `Track ${i + 1}`, grandparentTitle: 'The Band', parentTitle: i < 3 ? 'Album A' : 'Album B',
    ...(i === 0 ? { originalTitle: 'The Band feat. Guest' } : {}), index: i + 1, parentIndex: 1, parentYear: 1999, duration: (200 + i) * 1000,
    thumb: i === 1 ? `/library/metadata/${100 + i}/thumb/1` : undefined, parentThumb: '/library/metadata/50/thumb/9',
    Media: [{ container: 'flac', Part: [{ key: `/library/parts/${900 + i}/1/file.flac` }] }],
  }));
  const audiobooks = [{ ratingKey: '7', title: 'Chapter 1', grandparentTitle: 'Narrator', parentTitle: 'Book', Media: [{ Part: [{ key: '/library/parts/7/1/a.mp3' }] }] }];
  let base = '';
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    const h = req.headers as Record<string, string>;
    state.headers.push(h);
    const json = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const tok = h['x-plex-token'];
    // plex.tv
    if (u.pathname === '/api/v2/pins' && req.method === 'POST') return json(201, { id: 42, code: 'AB7Z', expiresAt: '2030-01-01T00:00:00Z' });
    if (u.pathname === '/api/v2/pins/42') { state.pinChecks++; return json(200, { id: 42, authToken: state.linked && state.pinChecks >= state.linkAfter ? accountToken : null }); }
    if (u.pathname === '/api/v2/pins/43') { res.writeHead(404); return res.end(); }
    if (u.pathname === '/api/v2/user') return tok === accountToken ? json(200, { friendlyName: 'anna' }) : (res.writeHead(401), res.end());
    if (u.pathname === '/api/v2/resources') {
      if (tok !== accountToken) { res.writeHead(401); return res.end(); }
      return json(200, [
        { name: 'Phone', provides: 'client,player', clientIdentifier: 'phone' },
        { name: 'Living Room', provides: 'server', clientIdentifier: serverId, owned: true, accessToken: serverToken,
          connections: [{ uri: `${base}/relay`, local: false, relay: true }, { uri: 'http://127.0.0.1:9', local: true, relay: false }, { uri: `${base}/pms`, local: false, relay: false }] },
      ]);
    }
    // Plex Media Server
    if (u.pathname.startsWith('/pms/')) {
      if (state.serverDown) { res.destroy(); return; }
      const qTok = tok ?? u.searchParams.get('X-Plex-Token');
      if (qTok !== serverToken) { res.writeHead(401); return res.end(); }
      const p = u.pathname.slice(4);
      if (p === '/identity') return json(200, { MediaContainer: { machineIdentifier: serverId } });
      if (p === '/library/sections') { state.sectionsCalls++; return json(200, { MediaContainer: { Directory: [{ key: '1', type: 'artist', title: 'Music' }, { key: '2', type: 'movie', title: 'Films' }, { key: '3', type: 'artist', title: 'Audiobooks' }] } }); }
      const m = /^\/library\/sections\/(\d)\/all$/.exec(p);
      if (m) {
        const all = m[1] === '1' ? music : audiobooks;
        const s = Number(u.searchParams.get('X-Plex-Container-Start')), l = Number(u.searchParams.get('X-Plex-Container-Size'));
        return json(200, { MediaContainer: { totalSize: all.length, Metadata: all.slice(s, s + l) } });
      }
      if (p.startsWith('/library/parts/')) {
        const range = /bytes=(\d+)-(\d*)/.exec(String(h.range ?? ''));
        if (range) {
          const s = Number(range[1]), e = range[2] ? Number(range[2]) : audio.length - 1;
          res.writeHead(206, { 'content-range': `bytes ${s}-${e}/${audio.length}` }); return res.end(audio.subarray(s, e + 1));
        }
        res.writeHead(200); return res.end(audio);
      }
    }
    if (u.pathname.startsWith('/relay/')) { res.writeHead(500); return res.end(); }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url: base, accountToken, serverToken, serverId, state, close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}
