import type { Playlist, PlaylistSource, PlaylistSummary } from './playlist';
import { playlistArt } from './playlist-art';
import type { Track } from './track';
import { mergePlaylistIds } from './duplicates';

/**
 * In-memory playlist store with the same behaviour as the server's SQLite playlists:
 * entries reference tracks by global id (so sources can be mixed), keep a title/artist
 * snapshot, and survive the source disappearing (shown as unavailable).
 */
interface StoredEntry { trackId: string; title: string | null; artist: string | null }
interface StoredPlaylist { id: number; name: string; createdAt: string; updatedAt: string; entries: StoredEntry[]; source?: PlaylistSource }
export interface PlaylistStoreData { nextId: number; playlists: StoredPlaylist[] }

export class PlaylistError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

type Lookup = (ids: string[]) => Map<string, Track>;

/** "spotify" from "spotify:abc". */
const providerOf = (trackId: string) => trackId.slice(0, Math.max(0, trackId.indexOf(':')));

export class PlaylistStore {
  private data: PlaylistStoreData;
  /**
   * Providers switched off (phone app): their entries are left out of what reads return and kept, in place,
   * by writes, so they come back when the provider is switched on again.
   */
  private hiddenProviders = new Set<string>();

  constructor(private lookup: Lookup, data?: PlaylistStoreData, private now: () => string = () => new Date().toISOString()) {
    this.data = data ? structuredClone(data) : { nextId: 1, playlists: [] };
  }

  toJSON(): PlaylistStoreData { return structuredClone(this.data); }

  setHiddenProviders(ids: Iterable<string>) { this.hiddenProviders = new Set(ids); }

  private hiddenEntry(e: StoredEntry) { return this.hiddenProviders.has(providerOf(e.trackId)); }

  /** A playlist whose songs are all from switched-off providers is hidden as a whole. */
  private shown(p: StoredPlaylist) { return !p.entries.length || p.entries.some((e) => !this.hiddenEntry(e)); }

  /**
   * The new visible list with the hidden entries put back where they were: each hidden entry keeps its place
   * among the old entries, the visible slots take the new list in order, and the rest goes at the end.
   */
  private withHidden<T>(old: StoredEntry[], visible: T[], wrap: (e: StoredEntry) => T): T[] {
    if (!this.hiddenProviders.size || !old.some((e) => this.hiddenEntry(e))) return visible;
    const out: T[] = [];
    let i = 0;
    for (const e of old) {
      if (this.hiddenEntry(e)) out.push(wrap(e));
      else if (i < visible.length) out.push(visible[i++]);
    }
    return [...out, ...visible.slice(i)];
  }

  list(): PlaylistSummary[] {
    return this.data.playlists
      .filter((p) => this.shown(p))
      .map((p) => {
        const entries = p.entries.filter((e) => !this.hiddenEntry(e));
        const local = entries.filter((e) => e.trackId.startsWith('local:')).length;
        const found = this.lookup(entries.map((e) => e.trackId));
        const art = playlistArt(entries.map((e) => found.get(e.trackId)));
        return { id: p.id, name: p.name, updatedAt: p.updatedAt, trackCount: entries.length, localCount: local, streamingCount: entries.length - local, art, ...(p.source ? { source: { ...p.source } } : {}) };
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  get(id: number): Playlist | null {
    const p = this.find(id);
    return p && this.shown(p) ? this.view(p) : null;
  }

  /** What writes return: the playlist as shown, even when only hidden songs are left in it. */
  private view(p: StoredPlaylist): Playlist {
    const tracks = this.lookup(p.entries.map((e) => e.trackId));
    return {
      id: p.id, name: p.name, updatedAt: p.updatedAt, ...(p.source ? { source: { ...p.source } } : {}),
      // position stays the stored index (hidden entries keep theirs), so removeAt still finds the right one.
      entries: p.entries.flatMap((e, position) => {
        if (this.hiddenEntry(e)) return [];
        const track = tracks.get(e.trackId) ?? null;
        return [{ position, trackId: e.trackId, track, ...(track ? {} : { missing: { title: e.title, artist: e.artist } }) }];
      }),
    };
  }

  create(name: string, trackIds: string[] = []): Playlist {
    const clean = this.name(name);
    const entries = this.entries(trackIds);
    const t = this.now();
    const p: StoredPlaylist = { id: this.data.nextId++, name: clean, createdAt: t, updatedAt: t, entries };
    this.data.playlists.push(p);
    return this.view(p);
  }

  rename(id: number, name: string): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    p.name = this.name(name);
    p.updatedAt = this.now();
    return this.view(p);
  }

  setEntries(id: number, visibleIds: string[]): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    const trackIds = this.withHidden(p.entries, visibleIds, (e) => e.trackId);
    // Keep snapshots of entries that are currently unavailable but kept by the caller.
    const old = new Map(p.entries.map((e) => [e.trackId, e]));
    const known = this.lookup(trackIds);
    const unknown = trackIds.filter((t) => !known.has(t) && !old.has(t));
    if (unknown.length) throw new PlaylistError(`unknown track ids: ${unknown.slice(0, 5).join(', ')}`);
    p.entries = trackIds.map((tid) => { const t = known.get(tid); return t ? { trackId: tid, title: t.title, artist: t.artist } : old.get(tid)!; });
    p.updatedAt = this.now();
    return this.view(p);
  }

  /** Undo: put back an earlier list of entries; songs no longer in the library keep their saved title/artist. */
  restoreEntries(id: number, entries: { trackId: string; title: string | null; artist: string | null }[]): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    const clean = this.withHidden(p.entries, cleanEntrySnapshots(entries), (e) => e);
    const known = this.lookup(clean.map((e) => e.trackId));
    p.entries = clean.map((e) => { const t = known.get(e.trackId); return t ? { trackId: e.trackId, title: t.title, artist: t.artist } : e; });
    p.updatedAt = this.now();
    return this.view(p);
  }

  append(id: number, trackIds: string[]): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    p.entries.push(...this.entries(trackIds));
    p.updatedAt = this.now();
    return this.view(p);
  }

  removeAt(id: number, position: number): Playlist | null {
    const p = this.find(id);
    if (!p) return null;
    p.entries = p.entries.filter((_, i) => i !== position);
    p.updatedAt = this.now();
    return this.view(p);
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

  /**
   * Duplicates tidied up: in every playlist a removed copy becomes the kept song in its place (or just
   * goes, when the kept one is already there). Returns the number of playlists changed.
   */
  replaceTracks(replace: Map<string, string>): number {
    let n = 0;
    for (const p of this.data.playlists) {
      const ids = mergePlaylistIds(p.entries.map((e) => e.trackId), replace);
      if (!ids) continue;
      const old = new Map(p.entries.map((e) => [e.trackId, e]));
      const known = this.lookup(ids.filter((id) => !old.has(id)));
      p.entries = ids.map((id) => old.get(id) ?? { trackId: id, title: known.get(id)?.title ?? null, artist: known.get(id)?.artist ?? null });
      p.updatedAt = this.now();
      n++;
    }
    return n;
  }

  /** Every stored entry in order, also hidden ones (shared playlists compare these to find a change). */
  rawEntries(id: number): { trackId: string; title: string | null; artist: string | null }[] | null {
    const p = this.find(id);
    return p ? p.entries.map((e) => ({ ...e })) : null;
  }

  /** Playlists with this kind of source (also hidden ones). */
  withSource(service: PlaylistSource['service']): { id: number; name: string; remoteId: string }[] {
    return this.data.playlists.filter((p) => p.source?.service === service).map((p) => ({ id: p.id, name: p.name, remoteId: p.source!.remoteId }));
  }

  /** Replaces the whole list as is, hidden entries included (a shared playlist brought up to date). */
  replaceAll(id: number, entries: { trackId: string; title: string | null; artist: string | null }[], name?: string): boolean {
    const p = this.find(id);
    if (!p) return false;
    const same = p.entries.length === entries.length && p.entries.every((e, i) => e.trackId === entries[i].trackId && e.title === entries[i].title && e.artist === entries[i].artist);
    const clean = name ? this.name(name) : p.name;
    if (same && clean === p.name) return false;
    p.entries = entries.map((e) => ({ trackId: e.trackId, title: e.title, artist: e.artist }));
    p.name = clean;
    p.updatedAt = this.now();
    return true;
  }

  /** The playlist exists, even if hidden because its service is switched off. */
  /** Whether any playlist (also hidden entries) holds this song. */
  containsTrack(trackId: string): boolean { return this.data.playlists.some((p) => p.entries.some((e) => e.trackId === trackId)); }

  has(id: number): boolean { return Boolean(this.find(id)); }

  /** Marks (or unmarks, with null) a playlist as imported from Spotify/YouTube. */
  setSource(id: number, source: PlaylistSource | null): boolean {
    const p = this.find(id);
    if (!p) return false;
    if (source) p.source = { service: source.service, remoteId: source.remoteId };
    else delete p.source;
    return true;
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
