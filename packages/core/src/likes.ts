import { albumKey } from './browse';

/** A liked song: global id plus a snapshot so it still shows when its source is offline or removed. */
export interface LikedTrack { trackId: string; title: string; artist: string; album: string; likedAt: string }
/** A liked album, keyed like browse albums (album artist + album, case/accent-insensitive). */
export interface LikedAlbum { key: string; album: string; artist: string; likedAt: string }
export interface LikesState { tracks: LikedTrack[]; albums: LikedAlbum[] }

/**
 * The "Liked" lists shared by every source (local, streaming, YouTube). Pure: the backends persist
 * `toJSON()`. Newest likes first.
 */
export class LikesStore {
  private tracks = new Map<string, LikedTrack>();
  private albums = new Map<string, LikedAlbum>();

  constructor(state?: Partial<LikesState> | null) {
    for (const t of state?.tracks ?? []) if (t?.trackId) this.tracks.set(t.trackId, t);
    for (const a of state?.albums ?? []) if (a?.key) this.albums.set(a.key, a);
  }

  static albumKey(album: string, artist: string) { return albumKey(artist, album); }

  setTracks(tracks: { id: string; title: string; artist: string; album: string }[], liked: boolean, now = new Date().toISOString()): number {
    let n = 0;
    for (const t of tracks) {
      if (liked && !this.tracks.has(t.id)) { this.tracks.set(t.id, { trackId: t.id, title: t.title, artist: t.artist, album: t.album, likedAt: now }); n++; }
      else if (!liked && this.tracks.delete(t.id)) n++;
    }
    return n;
  }

  /** Undo an unlike: put liked songs back exactly as they were (snapshot and like time kept). */
  restoreTracks(entries: LikedTrack[]): number {
    let n = 0;
    for (const e of cleanLikedTracks(entries)) {
      if (!this.tracks.has(e.trackId)) { this.tracks.set(e.trackId, e); n++; }
    }
    return n;
  }

  setAlbum(album: string, artist: string, liked: boolean, now = new Date().toISOString()): LikedAlbum | null {
    const key = albumKey(artist, album);
    if (!liked) { this.albums.delete(key); return null; }
    const a = this.albums.get(key) ?? { key, album, artist, likedAt: now };
    this.albums.set(key, a);
    return a;
  }

  /** Unlike albums by key. */
  removeAlbums(keys: Iterable<string>): number {
    let n = 0;
    for (const k of keys) if (this.albums.delete(k)) n++;
    return n;
  }

  /** Undo an album unlike: put them back exactly (like time kept). */
  restoreAlbums(entries: LikedAlbum[]): number {
    let n = 0;
    for (const a of cleanLikedAlbums(entries)) if (!this.albums.has(a.key)) { this.albums.set(a.key, a); n++; }
    return n;
  }

  /** Drop likes of songs removed from the library. */
  forget(trackIds: Iterable<string>): number {
    let n = 0;
    for (const id of trackIds) if (this.tracks.delete(id)) n++;
    return n;
  }

  hasTrack(id: string) { return this.tracks.has(id); }
  hasAlbum(album: string, artist: string) { return this.albums.has(albumKey(artist, album)); }

  toJSON(): LikesState {
    const newest = <T extends { likedAt: string }>(a: T, b: T) => b.likedAt.localeCompare(a.likedAt);
    return { tracks: [...this.tracks.values()].sort(newest), albums: [...this.albums.values()].sort(newest) };
  }
}

/** Liked-song entries from untrusted input (API body, storage): well-formed ones only, one per id. */
export function cleanLikedTracks(raw: unknown): LikedTrack[] {
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
  const seen = new Set<string>();
  const out: LikedTrack[] = [];
  for (const r of raw.slice(0, 100000)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const trackId = str(o.trackId, 300);
    const likedAt = str(o.likedAt, 40);
    if (!trackId.includes(':') || seen.has(trackId) || Number.isNaN(Date.parse(likedAt))) continue;
    seen.add(trackId);
    out.push({ trackId, title: str(o.title), artist: str(o.artist), album: str(o.album), likedAt });
  }
  return out;
}

/** Liked-album entries from untrusted input; the key is recomputed from album + artist. */
export function cleanLikedAlbums(raw: unknown): LikedAlbum[] {
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
  const seen = new Set<string>();
  const out: LikedAlbum[] = [];
  for (const r of raw.slice(0, 100000)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const album = str(o.album), artist = str(o.artist), likedAt = str(o.likedAt, 40);
    if (!album || Number.isNaN(Date.parse(likedAt))) continue;
    const key = albumKey(artist, album);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, album, artist, likedAt });
  }
  return out;
}
