import type { Track } from './track';

/**
 * Shared playlists: one playlist several people edit, kept in a Google Drive folder that's shared by link.
 * Nobody overwrites anyone: each member writes only their own file in the folder, holding the changes they made
 * (add a song after another one, remove a song, rename). Every phone reads all the files and merges the changes in
 * time order, so everyone ends up with the same list. Pure logic: no I/O (see SharedDriveClient for the Drive side).
 */

export const SHARED_FORMAT = 'tunebridge-shared-playlist';
export const SHARED_VERSION = 1;
/** Member files are called member-<member id>.json. */
export const SHARED_FILE_PREFIX = 'member-';

/** What a song in a shared playlist carries, so other phones can find or save it (never a local path or stream address). */
export interface SharedSong {
  id: string;
  providerId: string;
  sourceId: string;
  kind: Track['kind'];
  title: string;
  artist: string;
  album: string;
  albumArtist?: string | null;
  durationSec: number | null;
  year?: number | null;
  genre?: string | null;
  trackNo?: number | null;
  discNo?: number | null;
  artworkUrl?: string | null;
}

export type SharedOp =
  | { t: number; seq: number; op: 'add'; uid: string; after: string | null; song: SharedSong }
  | { t: number; seq: number; op: 'remove'; uid: string }
  | { t: number; seq: number; op: 'name'; name: string };

/** A change before it gets its time and number. */
export type SharedChange = SharedOp extends infer O ? (O extends SharedOp ? Omit<O, 't' | 'seq'> : never) : never;

export interface SharedMember { id: string; name: string }
export interface SharedMemberFile { format: typeof SHARED_FORMAT; version: number; member: SharedMember; ops: SharedOp[] }
export interface SharedEntry { uid: string; song: SharedSong; addedBy: string }
export interface SharedMerged { name: string | null; entries: SharedEntry[]; members: SharedMember[] }

/** Songs from these services can be played on anyone's phone (each saves them to its own library). */
export const PORTABLE_PROVIDERS = new Set(['youtube', 'spotify', 'tidal', 'soundcloud', 'audius', 'mixcloud']);
export const isPortableSong = (s: { providerId: string }) => PORTABLE_PROVIDERS.has(s.providerId);

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ID = /^[A-Za-z0-9._:~-]{1,200}$/;

/** A song as shared: the track's describing fields only. */
export function sharedSongOf(t: Track): SharedSong {
  const s: SharedSong = {
    id: t.id, providerId: t.providerId, sourceId: t.sourceId, kind: t.kind, title: t.title, artist: t.artist, album: t.album,
    albumArtist: t.albumArtist ?? null, durationSec: t.durationSec ?? null, year: t.year ?? null, genre: t.genre ?? null,
    trackNo: t.trackNo ?? null, discNo: t.discNo ?? null,
  };
  // Covers on the web (streaming songs) travel along; phone-only cover addresses mean nothing elsewhere.
  if (t.artworkUrl && /^https:\/\//.test(t.artworkUrl)) s.artworkUrl = t.artworkUrl;
  return s;
}

/** A shared song as a track this phone can save (streaming songs). */
export function trackOfSharedSong(s: SharedSong): Track {
  return {
    id: s.id, providerId: s.providerId, sourceId: s.sourceId, kind: s.kind, title: s.title, artist: s.artist, album: s.album,
    albumArtist: s.albumArtist ?? null, durationSec: s.durationSec, year: s.year ?? null, genre: s.genre ?? null,
    trackNo: s.trackNo ?? null, discNo: s.discNo ?? null, hasArtwork: Boolean(s.artworkUrl), ...(s.artworkUrl ? { artworkUrl: s.artworkUrl } : {}),
  };
}

function cleanSong(v: any): SharedSong | null {
  if (!v || typeof v !== 'object') return null;
  const id = str(v.id, 200), providerId = str(v.providerId, 40), sourceId = str(v.sourceId, 200);
  if (!ID.test(id) || !providerId || !id.startsWith(`${providerId}:`)) return null;
  const s: SharedSong = {
    id, providerId, sourceId: sourceId || id.slice(providerId.length + 1), kind: v.kind === 'local' ? 'local' : 'streaming',
    title: str(v.title) || 'Unknown title', artist: str(v.artist) || 'Unknown Artist', album: str(v.album),
    albumArtist: str(v.albumArtist) || null, durationSec: num(v.durationSec), year: num(v.year), genre: str(v.genre, 100) || null,
    trackNo: num(v.trackNo), discNo: num(v.discNo),
  };
  const art = str(v.artworkUrl, 2000);
  if (/^https:\/\//.test(art)) s.artworkUrl = art;
  return s;
}

function cleanOp(v: any): SharedOp | null {
  if (!v || typeof v !== 'object') return null;
  const t = num(v.t), seq = num(v.seq);
  if (t === null || seq === null) return null;
  if (v.op === 'add') {
    const song = cleanSong(v.song);
    if (!song || !ID.test(str(v.uid, 200))) return null;
    const after = v.after === null ? null : str(v.after, 200);
    if (after !== null && !ID.test(after)) return null;
    return { t, seq, op: 'add', uid: v.uid, after, song };
  }
  if (v.op === 'remove') return ID.test(str(v.uid, 200)) ? { t, seq, op: 'remove', uid: v.uid } : null;
  if (v.op === 'name') { const name = str(v.name, 200).trim(); return name ? { t, seq, op: 'name', name } : null; }
  return null;
}

/** A member file read from Drive, cleaned; null when it isn't one. Bad changes inside are left out, not the whole file. */
export function parseMemberFile(json: unknown): SharedMemberFile | null {
  const v = json as any;
  if (!v || v.format !== SHARED_FORMAT || typeof v.version !== 'number' || v.version > SHARED_VERSION) return null;
  const id = str(v.member?.id, 100);
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(id)) return null;
  const ops = Array.isArray(v.ops) ? v.ops.slice(0, 50_000).map(cleanOp).filter((o: SharedOp | null): o is SharedOp => o !== null) : [];
  return { format: SHARED_FORMAT, version: SHARED_VERSION, member: { id, name: str(v.member?.name, 100).trim() || 'Someone' }, ops };
}

export function memberFile(member: SharedMember, ops: SharedOp[]): SharedMemberFile {
  return { format: SHARED_FORMAT, version: SHARED_VERSION, member, ops };
}

/**
 * Everyone's changes applied in time order (ties: member id, then their own order). Adds go right after the song they
 * were placed after (removed songs stay as invisible markers so later adds still find their place; an unknown place
 * means the end); a uid added twice counts once; the latest name wins.
 */
export function mergeShared(files: { member: SharedMember; ops: SharedOp[] }[]): SharedMerged {
  const all = files.flatMap((f) => f.ops.map((op) => ({ op, by: f.member.id })));
  all.sort((a, b) => a.op.t - b.op.t || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0) || a.op.seq - b.op.seq);
  const list: { uid: string; song: SharedSong; addedBy: string; gone: boolean }[] = [];
  const at = new Map<string, number>();
  const reindex = (from: number) => { for (let i = from; i < list.length; i++) at.set(list[i].uid, i); };
  const removedEarly = new Set<string>();
  let name: string | null = null;
  for (const { op, by } of all) {
    if (op.op === 'name') { name = op.name; continue; }
    if (op.op === 'remove') {
      const i = at.get(op.uid);
      if (i === undefined) removedEarly.add(op.uid); // a remove seen before its add (clocks out of step)
      else list[i].gone = true;
      continue;
    }
    if (at.has(op.uid)) continue;
    const anchor = op.after === null ? -1 : at.get(op.after);
    const pos = anchor === undefined ? list.length : anchor + 1;
    list.splice(pos, 0, { uid: op.uid, song: op.song, addedBy: by, gone: removedEarly.has(op.uid) });
    reindex(pos);
  }
  return {
    name,
    entries: list.filter((e) => !e.gone).map(({ uid, song, addedBy }) => ({ uid, song, addedBy })),
    members: files.map((f) => f.member),
  };
}

/**
 * Turns a local edit into changes: `before` is the list as it was (each place's uid and track id), `after` the new
 * track ids in order. Places kept in the same order stay; the others become removes and adds (a move is a remove and
 * an add). `newUid` makes ids for added places, `songOf` describes a track id (null: left out).
 */
export function diffShared(
  before: { uid: string; trackId: string }[],
  after: string[],
  newUid: () => string,
  songOf: (trackId: string) => SharedSong | null,
): SharedChange[] {
  const n = before.length, m = after.length;
  // Longest common run of track ids, by dynamic programming (playlists are at most a few thousand songs).
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[i * w + j] = before[i].trackId === after[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  }
  const keptAt = new Array<string | null>(m).fill(null);
  const kept = new Set<number>();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (before[i].trackId === after[j]) { keptAt[j] = before[i].uid; kept.add(i); i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
    else j++;
  }
  const ops: SharedChange[] = [];
  before.forEach((b, i) => { if (!kept.has(i)) ops.push({ op: 'remove', uid: b.uid }); });
  let prev: string | null = null;
  for (let j = 0; j < m; j++) {
    const k = keptAt[j];
    if (k) { prev = k; continue; }
    const song = songOf(after[j]);
    if (!song) continue;
    const uid = newUid();
    ops.push({ op: 'add', uid, after: prev, song });
    prev = uid;
  }
  return ops;
}

/** The Drive folder id in a shared-playlist link (or a bare id); null when the text holds none. */
export function sharedFolderIdFrom(text: string): string | null {
  const s = text.trim();
  const m = /drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?(?:.*&)?id=)([A-Za-z0-9_-]{10,})/.exec(s)
    ?? /^([A-Za-z0-9_-]{20,})$/.exec(s);
  return m ? m[1] : null;
}

/** The link to send: opens the folder in Drive, and Tunebridge reads the id out of it. */
export const sharedFolderLink = (folderId: string) => `https://drive.google.com/drive/folders/${folderId}?usp=sharing`;

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface SharedDriveFile { id: string; name: string; modifiedTime?: string }

export class SharedDriveError extends Error {
  constructor(message: string, readonly status = 500) { super(message); }
}

/**
 * The few Drive calls shared playlists need (full Drive access: members write into a folder someone else made).
 * `baseUrl` replaces both API addresses in tests.
 */
export class SharedDriveClient {
  private fetchImpl: typeof fetch;
  constructor(private cfg: { token: () => Promise<string>; baseUrl?: string }, fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((...a) => globalThis.fetch(...a));
  }

  private async call<T>(url: string, init: { method?: string; body?: string; type?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.cfg.token()}` };
    if (init.body !== undefined) headers['Content-Type'] = init.type ?? 'application/json';
    let res: Response;
    try { res = await this.fetchImpl(url, { method: init.method ?? 'GET', headers, ...(init.body !== undefined ? { body: init.body } : {}) }); } catch (e) {
      throw new SharedDriveError(`Can't reach Google Drive: ${(e as Error).message}`, 503);
    }
    if (res.status === 401) throw new SharedDriveError('Google Drive sign-in expired — open the shared playlist and sign in again', 401);
    if (res.status === 404) throw new SharedDriveError('That shared playlist no longer exists, or its link was turned off', 404);
    if (res.status === 403) {
      let reason = '';
      try { reason = (await res.json())?.error?.message ?? ''; } catch { /* no body */ }
      throw new SharedDriveError(/not been used|disabled/i.test(reason)
        ? 'The Google Drive API isn\'t turned on in your Google Cloud project — see the Google Drive guide'
        : `Google Drive refused: ${reason || 'no access to this shared playlist'}`, 403);
    }
    if (!res.ok) throw new SharedDriveError(`Google Drive answered HTTP ${res.status}`, res.status);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  private api(path: string, q: Record<string, string> = {}) {
    const u = new URL(`${this.cfg.baseUrl ?? DRIVE_API}${path}`);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    return u.toString();
  }
  private upload(path: string) { return `${this.cfg.baseUrl ? `${this.cfg.baseUrl}/upload` : DRIVE_UPLOAD}${path}?uploadType=media`; }

  /** The signed-in person's name, shown to the other members. */
  async me(): Promise<string> {
    const r = await this.call<{ user?: { displayName?: string } }>(this.api('/about', { fields: 'user(displayName)' }));
    return r.user?.displayName?.trim() || 'Someone';
  }

  /** A new folder in My Drive that anyone with the link can edit. */
  async createSharedFolder(name: string): Promise<string> {
    const f = await this.call<{ id: string }>(this.api('/files', { fields: 'id' }), { method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER_MIME }) });
    await this.call(this.api(`/files/${encodeURIComponent(f.id)}/permissions`), { method: 'POST', body: JSON.stringify({ type: 'anyone', role: 'writer' }) });
    return f.id;
  }

  async folder(id: string): Promise<{ id: string; name: string }> {
    const f = await this.call<{ id: string; name: string; mimeType: string; trashed?: boolean }>(this.api(`/files/${encodeURIComponent(id)}`, { fields: 'id,name,mimeType,trashed' }));
    if (f.mimeType !== FOLDER_MIME || f.trashed) throw new SharedDriveError('That link isn\'t a shared playlist', 404);
    return { id: f.id, name: f.name };
  }

  /** The member files in the folder. */
  async memberFiles(folderId: string): Promise<SharedDriveFile[]> {
    const out: SharedDriveFile[] = [];
    let pageToken = '';
    for (let page = 0; page < 20; page++) {
      const r = await this.call<{ files?: SharedDriveFile[]; nextPageToken?: string }>(this.api('/files', {
        q: `'${folderId.replace(/[^A-Za-z0-9_-]/g, '')}' in parents and trashed = false and name contains '${SHARED_FILE_PREFIX}'`,
        fields: 'nextPageToken,files(id,name,modifiedTime)', pageSize: '200', ...(pageToken ? { pageToken } : {}),
      }));
      out.push(...(r.files ?? []).filter((f) => f.name.startsWith(SHARED_FILE_PREFIX) && f.name.endsWith('.json')));
      if (!r.nextPageToken) break;
      pageToken = r.nextPageToken;
    }
    return out;
  }

  async read(fileId: string): Promise<unknown> {
    return this.call<unknown>(this.api(`/files/${encodeURIComponent(fileId)}`, { alt: 'media' }));
  }

  /** Creates this member's file in the folder (metadata first, then the content). */
  async create(folderId: string, name: string, content: unknown): Promise<string> {
    const f = await this.call<{ id: string }>(this.api('/files', { fields: 'id' }), { method: 'POST', body: JSON.stringify({ name, parents: [folderId], mimeType: 'application/json' }) });
    await this.write(f.id, content);
    return f.id;
  }

  async write(fileId: string, content: unknown): Promise<void> {
    await this.call(this.upload(`/files/${encodeURIComponent(fileId)}`), { method: 'PATCH', body: JSON.stringify(content) });
  }
}
