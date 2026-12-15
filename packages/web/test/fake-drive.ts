import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const FOLDER = 'application/vnd.google-apps.folder';
export interface FakeDriveFile { id: string; name: string; mimeType: string; parent: string; modifiedTime?: string; size?: string; shared?: boolean }

/** Drive v3 `files.list` for parents/folder/sharedWithMe queries, with paging and a Bearer check. */
export async function startFakeDrive(files: FakeDriveFile[], opts: { pageSize?: number } = {}) {
  const state = { token: 'drive-tok', calls: 0, disabled: false };
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    const json = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.headers.authorization !== `Bearer ${state.token}`) return json(401, { error: { message: 'Invalid Credentials' } });
    if (state.disabled) return json(403, { error: { message: 'Google Drive API has not been used in project 1 before or it is disabled.' } });
    if (u.pathname !== '/files') return json(404, {});
    state.calls++;
    const q = u.searchParams.get('q') ?? '';
    const parent = /'([^']+)' in parents/.exec(q)?.[1];
    let list = files.filter((f) => (q.includes('sharedWithMe = true') ? f.shared : f.parent === parent));
    if (q.includes(`mimeType = '${FOLDER}'`)) list = list.filter((f) => f.mimeType === FOLDER);
    const size = opts.pageSize ?? Number(u.searchParams.get('pageSize') ?? 100);
    const start = Number(u.searchParams.get('pageToken') ?? 0);
    const page = list.slice(start, start + size).map(({ parent: _p, shared: _s, ...f }) => f);
    return json(200, { files: page, ...(start + size < list.length ? { nextPageToken: String(start + size) } : {}) });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}
export { FOLDER as DRIVE_FOLDER_MIME };
