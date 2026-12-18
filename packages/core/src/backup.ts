/**
 * Backup files: playlists, likes, Removed, play counts/ratings, smart playlists, saved streaming songs and
 * settings in one JSON file. Restoring merges: nothing already in the app is lost. Pure (no I/O); the
 * backends collect and apply the parts. Never holds keys, tokens or passwords.
 */
import type { Track } from './track';
import type { LikesState } from './likes';
import type { PlaylistSource } from './playlist';
import type { TrackStats } from './stats';
import type { SmartPlaylist } from './smart';
import { normalizeSound } from './sound';
import { normalizeText } from './catalog';

export const BACKUP_FORMAT = 'tunebridge-backup';
export const BACKUP_VERSION = 1;

export interface BackupPlaylist {
  name: string;
  createdAt?: string | null;
  source?: PlaylistSource;
  /** In order; title/artist so songs missing on the other device still show what they were. */
  entries: { trackId: string; title: string | null; artist: string | null }[];
}
export interface BackupRemoved { id: string; providerId: string; kind: Track['kind']; title: string; artist: string; album: string; removedAt: string }

export interface BackupData {
  playlists: BackupPlaylist[];
  likes: LikesState;
  removed: BackupRemoved[];
  stats: [string, TrackStats][];
  smart: SmartPlaylist[];
  /** Spotify/YouTube songs saved into the library (phone): needed for playlists and likes to find them. */
  savedTracks: Track[];
  /** Settings kept by the backend (phone: lyrics, cover art, Spotify client ID, Subsonic address). No secrets. */
  backendSettings: Record<string, unknown>;
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  /** "Tunebridge 1.2.22 (Android)" */
  app?: string;
  data: BackupData;
  /** App settings kept by the UI (localStorage `ump.*` values as stored). */
  ui: Record<string, string>;
}

export interface BackupResult {
  playlists: number;
  likedSongs: number;
  likedAlbums: number;
  removed: number;
  stats: number;
  smart: number;
  savedTracks: number;
  settings: number;
}
export const EMPTY_RESULT: BackupResult = Object.freeze({ playlists: 0, likedSongs: 0, likedAlbums: 0, removed: 0, stats: 0, smart: 0, savedTracks: 0, settings: 0 }) as BackupResult;

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Reads a backup file; throws a plain message if it isn't one. */
export function parseBackup(text: string): BackupFile {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text); } catch { throw new Error("This isn't a Tunebridge backup file (it couldn't be read)."); }
  if (!raw || typeof raw !== 'object' || raw.format !== BACKUP_FORMAT) throw new Error("This isn't a Tunebridge backup file.");
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of Tunebridge. Update the app, then try again.');
  const d = (raw.data && typeof raw.data === 'object' ? raw.data : {}) as Record<string, unknown>;
  const likes = (d.likes && typeof d.likes === 'object' ? d.likes : {}) as Record<string, unknown>;
  const ui: Record<string, string> = {};
  if (raw.ui && typeof raw.ui === 'object') for (const [k, v] of Object.entries(raw.ui)) if (k.startsWith('ump.') && typeof v === 'string') ui[k] = v;
  return {
    format: BACKUP_FORMAT,
    version: raw.version,
    createdAt: str(raw.createdAt) ?? '',
    ...(str(raw.app) ? { app: str(raw.app)! } : {}),
    ui,
    data: {
      playlists: arr<BackupPlaylist>(d.playlists).filter((p) => p && typeof p.name === 'string' && Array.isArray(p.entries)).map((p) => ({
        name: p.name, ...(str(p.createdAt) ? { createdAt: str(p.createdAt) } : {}),
        ...(p.source && typeof p.source.remoteId === 'string' && (p.source.service === 'spotify' || p.source.service === 'youtube' || p.source.service === 'shared') ? { source: { service: p.source.service, remoteId: p.source.remoteId } } : {}),
        entries: p.entries.filter((e) => e && typeof e.trackId === 'string' && e.trackId.includes(':')).map((e) => ({ trackId: e.trackId, title: str(e.title), artist: str(e.artist) })),
      })),
      likes: { tracks: arr(likes.tracks), albums: arr(likes.albums) },
      removed: arr<BackupRemoved>(d.removed).filter((r) => r && typeof r.id === 'string' && r.id.includes(':')),
      stats: arr<[string, TrackStats]>(d.stats).filter((x) => Array.isArray(x) && typeof x[0] === 'string' && x[1] && typeof x[1] === 'object'),
      smart: arr<SmartPlaylist>(d.smart).filter((s) => s && typeof s.id === 'string'),
      savedTracks: arr<Track>(d.savedTracks).filter((t) => t && typeof t.id === 'string' && typeof t.title === 'string' && t.id.includes(':')),
      backendSettings: d.backendSettings && typeof d.backendSettings === 'object' ? (d.backendSettings as Record<string, unknown>) : {},
    },
  };
}

export function makeBackup(data: BackupData, ui: Record<string, string>, createdAt: string, app?: string): BackupFile {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt, ...(app ? { app } : {}), data, ui };
}

/** "tunebridge-backup-2026-12-14.json" */
export function backupFileName(createdAt: string): string {
  return `tunebridge-backup-${createdAt.slice(0, 10) || 'export'}.json`;
}

/**
 * Stats after a merge, only for songs that change: the higher play and skip counts, the later last
 * play, and this device's rating unless it has none.
 */
export function mergeStats(current: (id: string) => TrackStats | undefined, incoming: [string, TrackStats][]): [string, TrackStats][] {
  const out: [string, TrackStats][] = [];
  for (const [id, b] of incoming) {
    const a = current(id);
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    const bLast = typeof b.lastPlayed === 'string' ? b.lastPlayed : null;
    const rating = n(b.rating) <= 5 ? n(b.rating) : 0;
    const next: TrackStats = {
      plays: Math.max(a?.plays ?? 0, n(b.plays)),
      skips: Math.max(a?.skips ?? 0, n(b.skips)),
      lastPlayed: [a?.lastPlayed ?? null, bLast].filter((x): x is string => Boolean(x)).sort().pop() ?? null,
      rating: a?.rating || rating,
    };
    if (!next.plays && !next.skips && !next.rating && !next.lastPlayed) continue;
    if (a && a.plays === next.plays && a.skips === next.skips && a.lastPlayed === next.lastPlayed && a.rating === next.rating) continue;
    out.push([id, next]);
  }
  return out;
}

/**
 * Backup playlists to add: one already here with the same name and songs, or imported from the same
 * Spotify/YouTube playlist, is skipped (so restoring twice adds nothing). Others are added, even if a
 * playlist with the same name exists (kept side by side).
 */
export function playlistsToAdd(current: { name: string; source?: PlaylistSource | null; trackIds: string[] }[], incoming: BackupPlaylist[]): BackupPlaylist[] {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  return incoming.filter((p) => !current.some((c) =>
    (p.source && c.source && c.source.service === p.source.service && c.source.remoteId === p.source.remoteId)
    || (c.name.trim().toLowerCase() === p.name.trim().toLowerCase() && same(c.trackIds, p.entries.map((e) => e.trackId)))));
}

/** Smart playlists to add: skipped if one with the same id, or the same name and rules, is here. */
export function smartToAdd(current: SmartPlaylist[], incoming: SmartPlaylist[]): SmartPlaylist[] {
  const sig = (s: SmartPlaylist) => `${s.name.trim().toLowerCase()}|${s.match}|${JSON.stringify(s.rules)}`;
  const ids = new Set(current.map((s) => s.id)), sigs = new Set(current.map(sig));
  return incoming.filter((s) => !ids.has(s.id) && !sigs.has(sig(s)));
}

/**
 * UI settings to write on restore: a setting this device doesn't have yet is taken from the backup;
 * saved EQ presets are combined (by name). Settings already set here stay as they are.
 */
export function mergeUiSettings(current: (key: string) => string | null, incoming: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(incoming)) {
    const here = current(k);
    if (here == null) { out[k] = v; continue; }
    if (k === 'ump.sound.v1') {
      try {
        const a = normalizeSound(JSON.parse(here)), b = normalizeSound(JSON.parse(v));
        const names = new Set(a.customPresets.map((p) => p.name.toLowerCase()));
        const extra = b.customPresets.filter((p) => !names.has(p.name.toLowerCase()));
        if (extra.length) out[k] = JSON.stringify({ ...a, customPresets: [...a.customPresets, ...extra] });
      } catch { /* keep this device's */ }
    }
  }
  return out;
}

/** "3 playlists, 120 liked songs, ratings for 40 songs" */
export function describeBackupResult(r: BackupResult): string {
  const p = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    r.playlists && p(r.playlists, 'playlist'),
    r.smart && p(r.smart, 'smart playlist'),
    r.likedSongs && p(r.likedSongs, 'liked song'),
    r.likedAlbums && p(r.likedAlbums, 'liked album'),
    r.stats && `play counts/ratings for ${p(r.stats, 'song')}`,
    r.removed && p(r.removed, 'removed song'),
    r.savedTracks && p(r.savedTracks, 'saved streaming song'),
    r.settings && p(r.settings, 'setting'),
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing new (everything in the backup is already here)';
}

/** A song's title and artist, compared case-, accent- and space-insensitively. */
export function sameSongKey(title: string | null | undefined, artist: string | null | undefined): string {
  const n = (x: string | null | undefined) => normalizeText((x ?? '').trim().replace(/\s+/g, ' '));
  return `${n(title)}\u0000${n(artist)}`;
}

/** Id given to a phone song from a backup that isn't on this phone: it never matches a song, so it shows as unavailable. */
export const MISSING_PHONE_PREFIX = 'local:missing-';

interface SongHere { id: string; title: string; artist: string }

/**
 * Phone songs (`local:<n>`) are numbered by Android, and the numbers differ between phones (and after a reset), so a
 * backup's phone song is the same song here only when its title and artist match. Returns the id to use here: the same id
 * when it matches, else the phone song here with that title and artist, else null (not on this phone). Other sources'
 * ids are the same everywhere and pass unchanged. A phone song with no title known from the backup gives null.
 */
export function phoneIdMapper(data: Pick<BackupData, 'removed' | 'likes' | 'playlists'>, here: { get(id: string): SongHere | null; phoneSongs(): Iterable<SongHere> }) {
  const known = new Map<string, { title: string | null; artist: string | null }>();
  for (const r of data.removed) known.set(r.id, { title: r.title, artist: r.artist });
  for (const t of data.likes.tracks) if (!known.has(t.trackId)) known.set(t.trackId, { title: t.title, artist: t.artist });
  for (const p of data.playlists) for (const e of p.entries) if (!known.has(e.trackId) && e.title) known.set(e.trackId, { title: e.title, artist: e.artist });
  let byKey: Map<string, string> | null = null;
  const find = (key: string) => {
    if (!byKey) {
      byKey = new Map();
      for (const s of here.phoneSongs()) { const k = sameSongKey(s.title, s.artist); if (!byKey.has(k)) byKey.set(k, s.id); }
    }
    return byKey.get(key) ?? null;
  };
  return (id: string, snap?: { title?: string | null; artist?: string | null }): string | null => {
    if (!id.startsWith('local:') || id.startsWith(MISSING_PHONE_PREFIX)) return id;
    const s = snap?.title ? snap : known.get(id);
    if (!s?.title) return null;
    const key = sameSongKey(s.title, s.artist);
    const same = here.get(id);
    if (same && sameSongKey(same.title, same.artist) === key) return id;
    return find(key);
  };
}
