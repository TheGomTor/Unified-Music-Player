import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A tiny Jellyfin stand-in: public info, password sign-in, paged songs, Range streams, sign-out. */
/** With `emby`, it acts like an Emby server: API only under /emby, token read from X-Emby-Token. */
export async function startFakeJellyfin(opts: { songs?: number; pageCheck?: boolean; emby?: boolean } = {}) {
  const user = 'anna', password = 's3cret pw', token = 'tok-123', userId = 'u1';
  const songCount = opts.songs ?? 7;
  const state = { logouts: 0, authHeaders: [] as string[], pages: 0, revoked: false };
  const audio = Buffer.from('ID3fakeaudiodata');
  const items = Array.from({ length: songCount }, (_, i) => ({
    Id: `s${i + 1}`, Name: `Song ${i + 1}`, Type: 'Audio', Album: i < 4 ? 'First Album' : 'Second Album', AlbumId: i < 4 ? 'al1' : 'al2',
    AlbumArtist: 'Band', Artists: i === 0 ? ['Band', 'Guest'] : ['Band'], IndexNumber: i + 1, ParentIndexNumber: 1, ProductionYear: 2001,
    Genres: ['Rock'], RunTimeTicks: (180 + i) * 1e7, Container: 'flac', ...(i === 1 ? { ImageTags: { Primary: 'x' } } : { AlbumPrimaryImageTag: i < 4 ? 'y' : undefined }),
    ...(i === 2 ? { NormalizationGain: -6.5 } : {}),
  }));
  const tokenOf = (req: IncomingMessage) => opts.emby
    ? String(req.headers['x-emby-token'] ?? '') || undefined
    : /Token="([^"]*)"/.exec(String(req.headers.authorization ?? ''))?.[1];
  const server = createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (opts.emby) {
      if (!u.pathname.startsWith('/emby/')) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<html>Emby web app</html>'); }
      u.pathname = u.pathname.slice('/emby'.length);
    }
    const json = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (u.pathname === '/System/Info/Public') return json(200, opts.emby ? { ServerName: 'Home Emby', Version: '4.8.10.0', Id: 'srv' } : { ServerName: 'Home Jelly', Version: '10.10.3', ProductName: 'Jellyfin Server', Id: 'srv' });
    if (u.pathname === '/Users/AuthenticateByName' && req.method === 'POST') {
      state.authHeaders.push(String((opts.emby ? req.headers['x-emby-authorization'] : req.headers.authorization) ?? ''));
      let body = ''; for await (const c of req) body += c;
      const b = JSON.parse(body);
      if (b.Username !== user || b.Pw !== password) { res.writeHead(401); return res.end(); }
      state.revoked = false;
      return json(200, { AccessToken: token, User: { Id: userId, Name: 'Anna' }, ServerId: 'srv' });
    }
    if (u.pathname === '/Sessions/Logout') { state.logouts++; state.revoked = true; res.writeHead(204); return res.end(); }
    if (u.pathname === `/Users/${userId}/Items`) {
      if (tokenOf(req) !== token || state.revoked) { res.writeHead(401); return res.end(); }
      state.pages++;
      const start = Number(u.searchParams.get('StartIndex') ?? 0), limit = Number(u.searchParams.get('Limit') ?? 100);
      return json(200, { Items: items.slice(start, start + limit), TotalRecordCount: items.length });
    }
    const m = /^\/Audio\/([^/]+)\/stream$/.exec(u.pathname);
    if (m) {
      if (u.searchParams.get('api_key') !== token || state.revoked) { res.writeHead(401); return res.end(); }
      const range = /bytes=(\d+)-(\d*)/.exec(String(req.headers.range ?? ''));
      if (range) {
        const s = Number(range[1]), e = range[2] ? Number(range[2]) : audio.length - 1;
        res.writeHead(206, { 'content-range': `bytes ${s}-${e}/${audio.length}`, 'content-type': 'audio/flac' });
        return res.end(audio.subarray(s, e + 1));
      }
      res.writeHead(200, { 'content-type': 'audio/flac' }); return res.end(audio);
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, user, password, token, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}
