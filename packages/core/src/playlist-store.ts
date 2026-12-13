import type { Playlist, PlaylistSummary } from './playlist';
import { playlistArt } from './playlist-art';
import type { Track } from './track';

/**
 * In-memory playlist store with the same behaviour as the server's SQLite playlists:
 * entries reference tracks by global id (so sources can be mixed), keep a title/artist
 * snapshot, and survive the source disappearing (shown as unavailable).
 */
interface StoredEntry { trackId: string; title: string | null; artist: string | null }
interface StoredPlaylist { id: number; name: string; createdAt: string; updatedAt: string; entries: StoredEntry[] }
export interface PlaylistStoreData { nextId: number; playlists: StoredPlaylist[] }

export class PlaylistError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

type Lookup = (ids: string[]) => Map<string, Track>;

export class PlaylistStore {
  private data: PlaylistStoreData;

  constructor(private lookup: Lookup, data?: PlaylistStoreData, private now: () => string = () => new Date().toISOString()) {
    this.data = data ? structuredClone(data) : { nextId: 1, playlists: [] };
  }

  toJSON(): PlaylistStoreData { return structuredClone(this.data); }

  list(): PlaylistSummary[] {
    return this.data.playlists
      .map((p) => {
        const local = p.entries.filter((e) => e.trackId.startsWith('local:')).length;
        const found = this.lookup(p.entries.map((e) => e.trackId));
        const art = playlistArt(p.entries.map((e) => found.get(e.trackId)));
        return { id: p.id, name: p.name, updatedAt: p.updatedAt, trackCount: p.entries.length, localCount: local, streamingCount: p.entries.length - local, art };
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  get(id: number): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    const tracks = this.lookup(p.entries.map((e) => e.trackId));
    return {
      id: p.id, name: p.name, updatedAt: p.updatedAt,
      entries: p.entries.map((e, position) => {
        const track = tracks.get(e.trackId) ?? null;
        return { position, trackId: e.trackId, track, ...(track ? {} : { missing: { title: e.title, artist: e.artist } }) };
      }),
    };
  }

  create(name: string, trackIds: string[] = []): Playlist {
    const clean = this.name(name);
    const entries = this.entries(trackIds);
    const t = this.now();
    const p: StoredPlaylist = { id: this.data.nextId++, name: clean, createdAt: t, updatedAt: t, entries };
    this.data.playlists.push(p);
    return this.get(p.id)!;
  }

  rename(id: number, name: string): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    p.name = this.name(name);
    p.updatedAt = this.now();
    return this.get(id);
  }

  setEntries(id: number, trackIds: string[]): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    // Keep snapshots of entries that are currently unavailable but kept by the caller.
    const old = new Map(p.entries.map((e) => [e.trackId, e]));
    const known = this.lookup(trackIds);
    const unknown = trackIds.filter((t) => !known.has(t) && !old.has(t));
    if (unknown.length) throw new PlaylistError(`unknown track ids: ${unknown.slice(0, 5).join(', ')}`);
    p.entries = trackIds.map((tid) => { const t = known.get(tid); return t ? { trackId: tid, title: t.title, artist: t.artist } : old.get(tid)!; });
    p.updatedAt = this.now();
    return this.get(id);
  }

  /** Undo: put back an earlier list of entries; songs no longer in the library keep their saved title/artist. */
  restoreEntries(id: number, entries: { trackId: string; title: string | null; artist: string | null }[]): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    const clean = cleanEntrySnapshots(entries);
    const known = this.lookup(clean.map((e) => e.trackId));
    p.entries = clean.map((e) => { const t = known.get(e.trackId); return t ? { trackId: e.trackId, title: t.title, artist: t.artist } : e; });
    p.updatedAt = this.now();
    return this.get(id);
  }

  append(id: number, trackIds: string[]): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    p.entries.push(...this.entries(trackIds));
    p.updatedAt = this.now();
    return this.get(id);
  }

  removeAt(id: number, position: number): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    p.entries = p.entries.filter((_, i) => i !== position);
    p.updatedAt = this.now();
    return this.get(id);
  }

  /** Take these tracks out of every playlist (songs removed from the library). Returns entries removed. */
  removeTracks(trackIds: Iterable<string>): number {
    const ids = new Set(trackIds);
    let n = 0;
    for (const p of this.data.playlists) {
      const kept = p.entries.filter((e) => !ids.has(e.trackId));
      if (kept.length !== p.entries.length) { n += p.entries.length - kept.length; p.entries = kept; p.updatedAt = this.now(); }
    }
    return n;
  }

  delete(id: number): boolean {
    const before = this.data.playlists.length;
    this.data.playlists = this.data.playlists.filter((p) => p.id !== id);
    return this.data.playlists.length !== before;
  }

  private find(id: number) { return this.data.playlists.find((p) => p.id === id); }

  private name(name: string): string {
    if (typeof name !== 'string' || !name.trim()) throw new PlaylistError('name is required');
    return name.trim().slice(0, 200);
  }

  private entries(trackIds: string[]): StoredEntry[] {
    const known = this.lookup(trackIds);
    const unknown = trackIds.filter((t) => !known.has(t));
    if (unknown.length) throw new PlaylistError(`unknown track ids: ${unknown.slice(0, 5).join(', ')}`);
    return trackIds.map((tid) => { const t = known.get(tid)!; return { trackId: tid, title: t.title, artist: t.artist }; });
  }
}

/** Playlist entries (id + title/artist snapshot) from untrusted input. */
export function cleanEntrySnapshots(raw: unknown): { trackId: string; title: string | null; artist: string | null }[] {
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 500) : null);
  return raw.slice(0, 100000).flatMap((r) => {
    if (!r || typeof r !== 'object') return [];
    const o = r as Record<string, unknown>;
    const trackId = typeof o.trackId === 'string' ? o.trackId.slice(0, 300) : '';
    return trackId.includes(':') ? [{ trackId, title: str(o.title), artist: str(o.artist) }] : [];
  });
}
