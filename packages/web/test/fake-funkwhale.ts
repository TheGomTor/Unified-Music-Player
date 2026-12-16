import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A tiny Funkwhale: nodeinfo, app registration, OAuth code + refresh (PKCE checked), me, paged tracks, favourites, listen with Range. */
export async function startFakeFunkwhale(opts: { pageSize?: number } = {}) {
  const state = { apps: 0, tokenCalls: [] as string[], codeChallenge: '', revoked: false, listenToken: 'listen-1' };
  const audio = Buffer.from('fLaCfakeaudio');
  let base = '';
  const track = (id: number, extra: Record<string, unknown> = {}) => ({
    id, title: `Track ${id}`, position: id, disc_number: 1,
    artist_credit: [{ credit: 'Ana', joinphrase: ' & ' }, { credit: 'Bo', joinphrase: '' }],
    album: { title: 'Album A', release_date: '2019-04-01', artist_credit: [{ credit: 'Ana', joinphrase: '' }], cover: { urls: { medium_square_crop: '/media/a.jpg' } } },
    uploads: [{ uuid: `u${id}`, listen_url: `/api/v1/listen/t${id}/?upload=u${id}`, duration: 200 + id, extension: 'flac' }],
    tags: ['Jazz'], ...extra,
  });
  const mine = [1, 2, 3, 4, 5].map((i) => track(i));
  const favourites = [{ id: 1, track: track(2) }, { id: 2, track: track(9, { artist_credit: undefined, artist: { name: 'Old Style' } }) }, { id: 3, track: track(10, { uploads: [] }) }];
  const access = 'acc-1', refresh = 'ref-1';
  const server = createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x');
    const json = (code: number, b: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    let body = ''; for await (const c of req) body += c;
    if (u.pathname === '/api/v1/instance/nodeinfo/2.0/') return json(200, { software: { name: 'funkwhale', version: '1.4.0' }, metadata: { nodeName: 'Home Whale' } });
    if (u.pathname === '/api/v1/oauth/apps/' && req.method === 'POST') { state.apps++; return json(201, { client_id: 'cid', client_secret: 'csecret', ...JSON.parse(body) }); }
    if (u.pathname === '/api/v1/oauth/token/' && req.method === 'POST') {
      const p = new URLSearchParams(body); state.tokenCalls.push(p.get('grant_type')!);
      if (p.get('client_id') !== 'cid' || p.get('client_secret') !== 'csecret') return json(401, { error: 'invalid_client' });
      if (p.get('grant_type') === 'authorization_code') {
        const ch = createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url');
        if (p.get('code') !== 'good-code' || ch !== state.codeChallenge) return json(400, { error: 'invalid_grant' });
      } else if (p.get('refresh_token') !== refresh || state.revoked) return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: access, refresh_token: refresh, expires_in: 36000, token_type: 'Bearer' });
    }
    if (u.pathname.startsWith('/api/v1/listen/')) {
      if (u.searchParams.get('token') !== state.listenToken) { res.writeHead(401); return res.end(); }
      const m = /bytes=(\d+)-(\d*)/.exec(String(req.headers.range ?? ''));
      if (m) { const s = Number(m[1]), e = m[2] ? Number(m[2]) : audio.length - 1; res.writeHead(206, { 'content-range': `bytes ${s}-${e}/${audio.length}` }); return res.end(audio.subarray(s, e + 1)); }
      res.writeHead(200); return res.end(audio);
    }
    if (req.headers.authorization !== `Bearer ${access}` || state.revoked) return json(401, { detail: 'no' });
    if (u.pathname === '/api/v1/users/me/') return json(200, { username: 'anna', full_username: 'anna@whale.test', tokens: { listen: state.listenToken } });
    const size = opts.pageSize ?? 2;
    const page = Number(u.searchParams.get('page') ?? 1);
    const paged = (all: unknown[]) => {
      const results = all.slice((page - 1) * size, page * size);
      const more = page * size < all.length;
      const next = new URL(u.pathname + u.search, base); next.searchParams.set('page', String(page + 1));
      return json(200, { count: all.length, next: more ? next.toString() : null, results });
    };
    if (u.pathname === '/api/v1/tracks/') {
      if (u.searchParams.get('scope') === 'subscribed') return json(400, { scope: ['Invalid'] });
      return paged(mine);
    }
    if (u.pathname === '/api/v1/favorites/tracks/') return paged(favourites);
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url: base, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}
