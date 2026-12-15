import type { Track } from './track';

/**
 * Google Drive folders as a music source (read-only). Environment-agnostic: `fetch` and the token are injected.
 * Only file lists come from here; the phone streams files and reads their tags itself (DrivePlugin / MediaWebViewClient).
 */
export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_FOLDER = 'application/vnd.google-apps.folder';
export const DRIVE_AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'wav', 'wma', 'alac', 'aiff', 'aif', 'mka'];

export interface DriveFile { id: string; name: string; mimeType: string; modifiedTime?: string; size?: string; parents?: string[] }
export interface DriveFolder { id: string; name: string }
/** An audio file found under a picked folder, with its folder path ("Music/Albums/X") from the picked folder down. */
export interface DriveAudio extends DriveFile { folder: string }

export class DriveError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message); }
}

export function isDriveAudio(f: Pick<DriveFile, 'name' | 'mimeType'>): boolean {
  if (f.mimeType === DRIVE_FOLDER) return false;
  if (f.mimeType.startsWith('audio/')) return true;
  const ext = /\.([a-z0-9]{2,5})$/i.exec(f.name)?.[1]?.toLowerCase();
  return Boolean(ext && DRIVE_AUDIO_EXTENSIONS.includes(ext));
}

export interface DriveClientConfig { token: () => Promise<string>; baseUrl?: string; pageSize?: number; maxFiles?: number }

export class DriveClient {
  private fetchImpl: typeof fetch;
  constructor(readonly cfg: DriveClientConfig, fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((...a) => globalThis.fetch(...a));
  }

  private async get<T = any>(path: string, params: Record<string, string | number | boolean>): Promise<T> {
    const u = new URL(`${this.cfg.baseUrl ?? DRIVE_API}${path}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    let res: Response;
    try { res = await this.fetchImpl(u.toString(), { headers: { Authorization: `Bearer ${await this.cfg.token()}` } }); } catch (e) {
      if (e instanceof DriveError) throw e;
      throw new DriveError(`Can't reach Google Drive: ${(e as Error).message}`, 503);
    }
    if (res.status === 401) throw new DriveError('Google Drive sign-in expired — sign in again in Settings', 401);
    if (res.status === 403) {
      let reason = '';
      try { reason = (await res.json())?.error?.message ?? ''; } catch { /* no body */ }
      throw new DriveError(/not been used|disabled/i.test(reason)
        ? 'The Google Drive API isn\'t turned on in your Google Cloud project — see the Google Drive guide'
        : `Google Drive refused: ${reason || 'no access'}`, 403);
    }
    if (res.status === 404) throw new DriveError('That Drive folder no longer exists or isn\'t shared with you', 404);
    if (!res.ok) throw new DriveError(`Google Drive answered HTTP ${res.status}`);
    return res.json() as Promise<T>;
  }

  /** Every file and folder directly in a folder ("root" = My Drive). */
  async children(folderId: string, onlyFolders = false): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let pageToken: string | undefined;
    const q = `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false${onlyFolders ? ` and mimeType = '${DRIVE_FOLDER}'` : ''}`;
    do {
      const r = await this.get<{ files?: DriveFile[]; nextPageToken?: string }>('/files', {
        q, fields: 'nextPageToken, files(id, name, mimeType, modifiedTime, size)', pageSize: this.cfg.pageSize ?? 1000,
        orderBy: 'folder,name', supportsAllDrives: true, includeItemsFromAllDrives: true,
        ...(pageToken ? { pageToken } : {}),
      });
      out.push(...(r.files ?? []));
      pageToken = r.nextPageToken;
    } while (pageToken);
    return out;
  }

  /** Folders to pick from ("root" = My Drive; "shared" = Shared with me). */
  async folders(parent: string): Promise<DriveFolder[]> {
    if (parent === 'shared') {
      const r = await this.get<{ files?: DriveFile[] }>('/files', { q: `sharedWithMe = true and mimeType = '${DRIVE_FOLDER}' and trashed = false`, fields: 'files(id, name, mimeType)', pageSize: 1000, orderBy: 'name' });
      return (r.files ?? []).map((f) => ({ id: f.id, name: f.name }));
    }
    return (await this.children(parent, true)).map((f) => ({ id: f.id, name: f.name }));
  }

  /** Every audio file in a folder and the folders inside it (each folder once, at most maxFiles files). */
  async *walk(root: DriveFolder): AsyncGenerator<DriveAudio> {
    const seen = new Set<string>([root.id]);
    const queue: { id: string; path: string }[] = [{ id: root.id, path: root.name }];
    let n = 0;
    const max = this.cfg.maxFiles ?? 50000;
    while (queue.length) {
      const { id, path } = queue.shift()!;
      for (const f of await this.children(id)) {
        if (f.mimeType === DRIVE_FOLDER) {
          if (!seen.has(f.id)) { seen.add(f.id); queue.push({ id: f.id, path: `${path}/${f.name}` }); }
        } else if (isDriveAudio(f)) {
          yield { ...f, folder: path };
          if (++n >= max) return;
        }
      }
    }
  }
}

/** Tags read from the file on the phone (MediaMetadataRetriever; numbers as text). */
export interface DriveTags {
  title?: string | null; artist?: string | null; album?: string | null; albumArtist?: string | null; genre?: string | null;
  year?: string | number | null; track?: string | number | null; disc?: string | number | null; durationMs?: string | number | null;
  hasCover?: boolean;
}

const leadingInt = (v: unknown): number | null => {
  const m = /^\s*(\d+)/.exec(String(v ?? ''));
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const clean = (v: unknown) => { const s = String(v ?? '').trim(); return s && s !== '<unknown>' ? s : null; };

export type DriveTrackRecord = Omit<Track, 'id' | 'hasArtwork'> & { artworkRef: string | null; path: string; hasArtwork: boolean };

export function driveRecord(f: DriveAudio, tags: DriveTags | null, providerId = 'gdrive'): DriveTrackRecord {
  const base = f.name.replace(/\.[^.]+$/, '');
  const folderName = f.folder.split('/').pop() || null;
  const year = leadingInt(tags?.year);
  const dur = Number(tags?.durationMs);
  return {
    providerId, sourceId: f.id, kind: 'streaming',
    title: clean(tags?.title) ?? base,
    artist: clean(tags?.artist) ?? clean(tags?.albumArtist) ?? 'Unknown Artist',
    album: clean(tags?.album) ?? folderName ?? 'Unknown Album',
    albumArtist: clean(tags?.albumArtist),
    trackNo: leadingInt(tags?.track),
    discNo: leadingInt(tags?.disc),
    year: year && year >= 1000 && year <= 9999 ? year : null,
    genre: clean(tags?.genre),
    durationSec: Number.isFinite(dur) && dur > 0 ? Math.round(dur / 1000) : null,
    format: /\.([a-z0-9]{2,5})$/i.exec(f.name)?.[1]?.toLowerCase() ?? (f.mimeType.split('/')[1] || null),
    artworkRef: tags?.hasCover ? f.id : null,
    hasArtwork: Boolean(tags?.hasCover),
    path: `${f.folder}/${f.name}`,
  };
}

/** Whether a file changed since its tags were read. */
export function driveFileChanged(f: Pick<DriveFile, 'modifiedTime' | 'size'>, known: { modifiedTime?: string; size?: string } | undefined): boolean {
  return !known || known.modifiedTime !== f.modifiedTime || known.size !== f.size;
}
