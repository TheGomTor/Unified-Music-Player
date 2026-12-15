import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** One item in the fake drive(s); `parent` is "root" or another item's id, `drive` defaults to "me1". */
export interface FakeItem {
  id: string; name: string; parent: string; drive?: string; folder?: boolean; mimeType?: string;
  size?: number; modified?: string; shared?: boolean;
  /** A shortcut in My files that points to a folder in another drive. */
  remote?: { id: string; drive: string; name: string };
}

/** Microsoft Graph children/sharedWithMe/drive-owner, with @odata.nextLink paging and a Bearer check. */
export async function startFakeGraph(items: FakeItem[], opts: { pageSize?: number; owner?: string } = {}) {
  const state = { token: 'graph-tok', calls: 0 };
  let url = '';
  const view = (it: FakeItem) => ({
    id: it.id, name: it.name, size: it.size, lastModifiedDateTime: it.modified,
    parentReference: { driveId: it.drive ?? 'me1' },
    ...(it.folder ? { folder: { childCount: 0 } } : {}),
    ...(it.mimeType ? { file: { mimeType: it.mimeType } } : {}),
    ...(it.remote ? { remoteItem: { id: it.remote.id, name: it.remote.name, folder: {}, parentReference: { driveId: it.remote.drive } } } : {}),
  });
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    const json = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.headers.authorization !== `Bearer ${state.token}`) return json(401, { error: { message: 'InvalidAuthenticationToken' } });
    state.calls++;
    if (u.pathname === '/me/drive') return json(200, { owner: { user: { displayName: opts.owner ?? 'Sam Tester' } } });
    let list: FakeItem[];
    let m: RegExpExecArray | null;
    if (u.pathname === '/me/drive/root/children') list = items.filter((i) => i.parent === 'root' && (i.drive ?? 'me1') === 'me1');
    else if (u.pathname === '/me/drive/sharedWithMe') list = items.filter((i) => i.shared);
    else if ((m = /^\/drives\/([^/]+)\/items\/([^/]+)\/children$/.exec(u.pathname))) {
      const [drive, id] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])];
      if (!items.some((i) => i.id === id && (i.drive ?? 'me1') === drive)) return json(404, { error: { message: 'itemNotFound' } });
      list = items.filter((i) => i.parent === id && (i.drive ?? 'me1') === drive);
    } else return json(404, { error: { message: 'no route' } });
    if (!u.searchParams.get('$select')?.includes('remoteItem')) return json(400, { error: { message: 'select missing' } });
    const size = opts.pageSize ?? Number(u.searchParams.get('$top') ?? 200);
    const start = Number(u.searchParams.get('skip') ?? 0);
    const page = list.slice(start, start + size).map(view);
    const next = new URL(u.toString().replace('http://x', url));
    next.searchParams.set('skip', String(start + size));
    return json(200, { value: page, ...(start + size < list.length ? { '@odata.nextLink': next.toString() } : {}) });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}
