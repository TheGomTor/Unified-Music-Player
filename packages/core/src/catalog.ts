import type { Track, SourceKind } from './track';
import { compareStats, type TrackSort, type TrackStats } from './stats';
import { folderOfFile, inFolders, isRecordingFolder, type FolderFile } from './folders';

/**
 * In-memory catalog with the same query semantics as the server's SQLite/FTS5 index:
 * source filter, provider/artist/album filters, artist→album→disc→track sort, and
 * diacritic-insensitive prefix search (every word must match; title > artist > album).
 *
 * Used on-device by the mobile app, where libraries are thousands (not millions) of
 * tracks, so a linear scan over pre-normalized fields is a few milliseconds.
 */
export type SourceFilter = 'all' | 'local' | 'streaming';

export interface TrackQuery {
  q?: string;
  source?: SourceFilter;
  providerId?: string;
  artist?: string;
  album?: string;
  /** Album artist when tagged, otherwise track artist (matches AlbumSummary.artist). */
  albumArtist?: string;
  /** Stats sorts (most played, highest rated, recently played); they replace the search ranking too. */
  sort?: TrackSort;
  limit?: number;
  offset?: number;
}

export interface TrackPage { tracks: Track[]; total: number; limit: number; offset: number }

export interface LibraryStats { total: number; local: number; streaming: number; byProvider: Record<string, number> }

/** A catalog entry: a Track plus provider-private fields (never shown in the UI). */
export interface CatalogEntry extends Track {
  /** Provider-specific artwork id (Subsonic coverArt, Android album id, ...). */
  artworkRef?: string | null;
  /** Provider-specific playable location (e.g. an Android content:// URI). */
  uri?: string | null;
  /** When the song first entered the library (ISO). Kept across syncs. */
  addedAt?: string | null;
  /** Phone songs: the file's place on the phone ("Music/Artist/01 Song.mp3"), for M3U playlists. Not sent to the UI. */
  path?: string | null;
}

export type CatalogInput = Omit<CatalogEntry, 'id' | 'hasArtwork'> & { hasArtwork?: boolean };

export interface SyncResult { added: number; updated: number; removed: number; total: number }

const FIELDS: [keyof Track, number][] = [['title', 10], ['artist', 6], ['album', 4], ['albumArtist', 2], ['genre', 1]];

export function normalizeText(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
}

export function searchTerms(input: string): string[] {
  return normalizeText(input.normalize('NFKC')).split(/[\s\p{P}\p{S}]+/u).filter(Boolean).slice(0, 12);
}

interface Indexed { entry: CatalogEntry; words: string[][] }

/** Whether two entries hold the same values (so storing the new one changes nothing). */
function sameEntry(a: CatalogEntry, b: CatalogEntry): boolean {
  const ka = Object.keys(a) as (keyof CatalogEntry)[];
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    const x = a[k], y = b[k];
    if (x === y) continue;
    if (x && y && typeof x === 'object' && typeof y === 'object' && JSON.stringify(x) === JSON.stringify(y)) continue;
    return false;
  }
  return true;
}

const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

export function compareTracks(a: Track, b: Track): number {
  return cmp(a.artist, b.artist) || cmp(a.album, b.album) || (a.discNo ?? 1) - (b.discNo ?? 1) || (a.trackNo ?? 0) - (b.trackNo ?? 0) || cmp(a.title, b.title);
}

export function toPublicTrack(e: CatalogEntry): Track {
  const { artworkRef: _a, uri: _u, addedAt: _d, path: _p, ...t } = e;
  return t;
}

/** A song the user removed from the library. Syncs don't bring it back until it's restored. */
export interface RemovedTrack {
  id: string;
  providerId: string;
  kind: SourceKind;
  title: string;
  artist: string;
  album: string;
  removedAt: string;
  /** Still offered by its source, so restoring puts it back in the library. */
  available: boolean;
}

export class CatalogStore {
  private byId = new Map<string, Indexed>();
  private sorted: Indexed[] | null = null;
  /** Optional override of `hasArtwork` in what reads return (the phone app adds downloaded covers). */
  private artFn: ((e: CatalogEntry) => boolean) | null = null;
  /** Ids the user removed: kept in the store (syncs keep updating them) but invisible to every read. */
  private hidden = new Set<string>();
  /** Providers switched off by the user (phone app): all their songs are invisible until switched back on. */
  private hiddenProviders = new Set<string>();
  /** Folders the user switched off (Settings › Music folders): the local songs in them are invisible. */
  private hiddenFolders: string[] = [];

  constructor(entries: CatalogEntry[] = []) {
    for (const e of entries) this.put(e);
  }

  static entryFrom(r: CatalogInput): CatalogEntry {
    return { ...r, id: `${r.providerId}:${r.sourceId}`, hasArtwork: r.hasArtwork ?? Boolean(r.artworkRef) };
  }

  /** Providers whose songs changed since the last `takeChanged()`, so a save can write only those. */
  private changed = new Set<string>();

  /** Providers changed since the last call (and forgets them). */
  takeChanged(): string[] { const out = [...this.changed]; this.changed.clear(); return out; }
  /** Mark providers changed again (a save of them failed). */
  markChanged(ids: Iterable<string>) { for (const id of ids) this.changed.add(id); }
  /** Every provider with songs in the store. */
  providerIds(): string[] { const out = new Set<string>(); for (const { entry } of this.byId.values()) out.add(entry.providerId); return [...out]; }

  private put(e: CatalogEntry) {
    const old = this.byId.get(e.id)?.entry;
    if (old && sameEntry(old, e)) return;
    this.changed.add(e.providerId);
    const words = FIELDS.map(([f]) => {
      const v = e[f];
      return typeof v === 'string' ? searchTerms(v) : [];
    });
    this.byId.set(e.id, { entry: e, words });
    this.sorted = null;
  }

  /** Replace everything a provider contributes (a catalog sync). */
  replaceProvider(providerId: string, records: CatalogInput[], now = new Date().toISOString()): SyncResult {
    const incoming = new Map(records.map((r) => {
      const e = CatalogStore.entryFrom(r);
      e.addedAt = this.byId.get(e.id)?.entry.addedAt ?? r.addedAt ?? now;
      return [e.id, e] as const;
    }));
    let added = 0, updated = 0, removed = 0;
    for (const [id, ix] of [...this.byId]) {
      if (ix.entry.providerId === providerId && !incoming.has(id)) { this.byId.delete(id); removed++; this.changed.add(providerId); }
    }
    for (const [id, e] of incoming) {
      if (e.providerId !== providerId) throw new Error(`record ${id} does not belong to provider ${providerId}`);
      if (this.byId.has(id)) updated++; else added++;
      this.put(e);
    }
    this.sorted = null;
    return { added, updated, removed, total: incoming.size };
  }

  /** Forget songs entirely (deleted for good). Returns how many were in the store. */
  remove(ids: Iterable<string>): number {
    let n = 0;
    for (const id of ids) {
      const ix = this.byId.get(id);
      if (ix && this.byId.delete(id)) { n++; this.changed.add(ix.entry.providerId); }
    }
    if (n) this.sorted = null;
    return n;
  }

  /** Add or replace one song (e.g. after its tags were edited), keeping its added date. */
  upsert(r: CatalogInput, now = new Date().toISOString()): CatalogEntry {
    const e = CatalogStore.entryFrom(r);
    e.addedAt = this.byId.get(e.id)?.entry.addedAt ?? r.addedAt ?? now;
    this.put(e);
    return e;
  }

  /** Decide `hasArtwork` for returned songs (null = use each entry's own flag). */
  setArtworkCheck(fn: ((e: CatalogEntry) => boolean) | null) { this.artFn = fn; }

  /** Optional genre for songs whose own entry has none (the phone app: read from the file, or looked up online). */
  private genreFn: ((e: CatalogEntry) => string | null) | null = null;
  setGenreFill(fn: ((e: CatalogEntry) => string | null) | null) { this.genreFn = fn; }

  private pub(e: CatalogEntry): Track {
    const t = toPublicTrack(e);
    if (this.artFn) t.hasArtwork = this.artFn(e);
    if (this.genreFn && !(t.genre && t.genre.trim())) {
      const g = this.genreFn(e);
      if (g) t.genre = g;
    }
    return t;
  }

  /** Replace the set of removed (hidden) ids. */
  setHidden(ids: Iterable<string>) { this.hidden = new Set(ids); this.sorted = null; }

  /** Replace the set of switched-off providers (e.g. "spotify"). */
  setHiddenProviders(ids: Iterable<string>) { this.hiddenProviders = new Set(ids); this.sorted = null; }

  /** Replace the switched-off folders (folders relative to the storage root, e.g. "WhatsApp/Media"). */
  setHiddenFolders(folders: Iterable<string>) { this.hiddenFolders = [...folders]; this.sorted = null; }

  private hideRecordings = false;
  /** Hide phone/local files in voice-note and recording folders (core `isRecordingFolder`). */
  setHideRecordings(on: boolean) { this.hideRecordings = on; this.sorted = null; }

  /** Whether a song is a voice note or recording by its folder (whatever the switch says). */
  static isRecording(e: CatalogEntry) { return e.kind === 'local' && !!e.path && isRecordingFolder(folderOfFile(e.path)); }

  /** Ids of the stored recordings (also removed ones). */
  recordingIds(): string[] {
    const out: string[] = [];
    for (const { entry } of this.byId.values()) if (CatalogStore.isRecording(entry)) out.push(entry.id);
    return out;
  }

  private inHiddenFolder(e: CatalogEntry) {
    if (this.hideRecordings && CatalogStore.isRecording(e)) return true;
    return this.hiddenFolders.length > 0 && e.kind === 'local' && !!e.path && inFolders(folderOfFile(e.path), this.hiddenFolders);
  }

  private isHidden(e: CatalogEntry) { return this.hidden.has(e.id) || this.hiddenProviders.has(e.providerId) || this.inHiddenFolder(e); }

  /** Local songs with their folder: visible ones, or with `includeHiddenFolders` also those in switched-off folders. */
  folderFiles(includeHiddenFolders = false): FolderFile[] {
    const out: FolderFile[] = [];
    for (const { entry: e } of this.byId.values()) {
      if (e.kind !== 'local' || !e.path || this.hidden.has(e.id) || this.hiddenProviders.has(e.providerId)) continue;
      if (this.hideRecordings && CatalogStore.isRecording(e)) continue; // not offered as a music folder either
      if (!includeHiddenFolders && this.inHiddenFolder(e)) continue;
      out.push({ track: this.pub(e), folder: folderOfFile(e.path) });
    }
    return out;
  }

  /** Songs of a cloud provider (Google Drive, OneDrive) by the folder they're in there; only songs that show. */
  cloudFolderFiles(providerId: string): FolderFile[] {
    const out: FolderFile[] = [];
    if (this.hiddenProviders.has(providerId)) return out;
    for (const { entry: e } of this.byId.values()) {
      if (e.providerId !== providerId || !e.path || this.hidden.has(e.id)) continue;
      out.push({ track: this.pub(e), folder: folderOfFile(e.path) });
    }
    return out;
  }

  /** Every stored song of one provider, also removed or switched-off ones. */
  providerEntries(providerId: string): CatalogEntry[] {
    const out: CatalogEntry[] = [];
    for (const { entry } of this.byId.values()) if (entry.providerId === providerId) out.push(entry);
    return out;
  }

  /** Entry regardless of whether it was removed (for the removed-songs list). */
  getIncludingHidden(id: string): CatalogEntry | null { return this.byId.get(id)?.entry ?? null; }

  get(id: string): CatalogEntry | null {
    const e = this.byId.get(id)?.entry;
    return e && !this.isHidden(e) ? e : null;
  }

  getMany(ids: string[]): Map<string, Track> {
    const out = new Map<string, Track>();
    for (const id of ids) { const e = this.get(id); if (e) out.set(id, this.pub(e)); }
    return out;
  }

  /** How many stored songs show and why the others are hidden (each counted once, under the first reason that applies). */
  hiddenCounts(): { shown: number; removed: number; services: number; recordings: number; folders: number } {
    const c = { shown: 0, removed: 0, services: 0, recordings: 0, folders: 0 };
    for (const { entry: e } of this.byId.values()) {
      if (this.hidden.has(e.id)) c.removed++;
      else if (this.hiddenProviders.has(e.providerId)) c.services++;
      else if (this.hideRecordings && CatalogStore.isRecording(e)) c.recordings++;
      else if (this.inHiddenFolder(e)) c.folders++;
      else c.shown++;
    }
    return c;
  }

  stats(): LibraryStats {
    const s: LibraryStats = { total: 0, local: 0, streaming: 0, byProvider: {} };
    for (const { entry } of this.byId.values()) {
      if (this.isHidden(entry)) continue;
      s.total++;
      s[entry.kind as SourceKind]++;
      s.byProvider[entry.providerId] = (s.byProvider[entry.providerId] ?? 0) + 1;
    }
    return s;
  }

  /** `statsOf` gives each song's play stats, for the stats sorts. */
  query(qy: TrackQuery = {}, statsOf?: (id: string) => TrackStats): TrackPage {
    const limit = Math.min(Math.max(qy.limit ?? 100, 1), 1000);
    const offset = Math.max(qy.offset ?? 0, 0);
    const terms = qy.q ? searchTerms(qy.q) : [];
    if (qy.q && qy.q.trim() && terms.length === 0) return { tracks: [], total: 0, limit, offset };

    if (!this.sorted) this.sorted = [...this.byId.values()].filter((ix) => !this.isHidden(ix.entry)).sort((a, b) => compareTracks(a.entry, b.entry));
    const artist = qy.artist ? normalizeText(qy.artist) : null;
    const album = qy.album ? normalizeText(qy.album) : null;
    const albumArtist = qy.albumArtist ? normalizeText(qy.albumArtist.trim()) : null;
    const filtered = this.sorted.filter(({ entry: e }) =>
      (!qy.source || qy.source === 'all' || e.kind === qy.source) &&
      (!qy.providerId || e.providerId === qy.providerId) &&
      (!artist || normalizeText(e.artist) === artist) &&
      (!album || normalizeText(e.album) === album) &&
      (!albumArtist || normalizeText(((e.albumArtist && e.albumArtist.trim()) || e.artist).trim()) === albumArtist));

    let result: Indexed[] = filtered;
    if (terms.length) {
      const scored: { ix: Indexed; score: number }[] = [];
      for (const ix of filtered) {
        let score = 0;
        let all = true;
        for (const term of terms) {
          let best = 0;
          ix.words.forEach((ws, fi) => { if (ws.some((w) => w.startsWith(term))) best = Math.max(best, FIELDS[fi][1]); });
          if (!best) { all = false; break; }
          score += best;
        }
        if (all) scored.push({ ix, score });
      }
      scored.sort((a, b) => b.score - a.score || cmp(a.ix.entry.title, b.ix.entry.title));
      result = scored.map((s) => s.ix);
    }
    if (qy.sort && qy.sort !== 'default' && statsOf) {
      const sort = qy.sort;
      // Stable: songs that tie keep the default order (artist, album, disc, track), as on the server.
      result = (terms.length ? [...result].sort((a, b) => compareTracks(a.entry, b.entry)) : [...result])
        .map((ix) => ({ ix, st: statsOf(ix.entry.id) }))
        .sort((a, b) => compareStats(sort, a.st, b.st))
        .map((x) => x.ix);
    }
    return { tracks: result.slice(offset, offset + limit).map((ix) => this.pub(ix.entry)), total: result.length, limit, offset };
  }

  /** Every visible song with its addedAt, for album/artist summaries. */
  browseTracks(): (Track & { addedAt?: string | null })[] {
    const out: (Track & { addedAt?: string | null })[] = [];
    for (const { entry } of this.byId.values()) if (!this.isHidden(entry)) out.push({ ...this.pub(entry), addedAt: entry.addedAt ?? null });
    return out;
  }

  toJSON(): CatalogEntry[] { return [...this.byId.values()].map((ix) => ix.entry); }
}
