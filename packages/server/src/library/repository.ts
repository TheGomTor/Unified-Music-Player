import type { Track, SourceKind, RemovedTrack, ArtLookup, TrackSort } from '@ump/core';
import { transaction, type DB } from '../db';

/** Shape written by the scanner / streaming catalog syncs. */
export interface CatalogRecord extends Omit<Track, 'id' | 'hasArtwork'> {
  artworkHash?: string | null;
  artworkRef?: string | null;
  path?: string | null;
  mtimeMs?: number | null;
  size?: number | null;
}

export type SourceFilter = 'all' | 'local' | 'streaming';

export interface TrackQuery {
  q?: string;
  source?: SourceFilter;
  providerId?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  /** Stats sorts (most played, highest rated, recently played) replace the search ranking too. */
  sort?: TrackSort;
  limit?: number;
  offset?: number;
}

export interface TrackPage {
  tracks: Track[];
  total: number;
  limit: number;
  offset: number;
}

interface Row {
  id: string; provider_id: string; source_id: string; kind: SourceKind;
  title: string; artist: string; album: string; album_artist: string | null;
  track_no: number | null; disc_no: number | null; year: number | null; genre: string | null;
  duration_sec: number | null; format: string | null; replay_gain_db?: number | null;
  artwork_hash: string | null; artwork_ref: string | null;
  path: string | null; mtime_ms: number | null; size: number | null;
  /** Downloaded cover (track_art), used when the song has no artwork of its own. */
  fetched_hash?: string | null;
}

export function rowToTrack(r: Row): Track {
  return {
    id: r.id, providerId: r.provider_id, sourceId: r.source_id, kind: r.kind,
    title: r.title, artist: r.artist, album: r.album, albumArtist: r.album_artist,
    trackNo: r.track_no, discNo: r.disc_no, year: r.year, genre: r.genre,
    durationSec: r.duration_sec, format: r.format, replayGainDb: r.replay_gain_db ?? null,
    hasArtwork: Boolean(r.artwork_hash || r.artwork_ref || r.fetched_hash),
  };
}

/**
 * Turn free text into a safe FTS5 MATCH expression: every word becomes a quoted
 * prefix term, ANDed together. Returns null when there is nothing searchable.
 */
export function toFtsQuery(input: string): string | null {
  const terms = input
    .normalize('NFKC')
    .split(/[\s\p{P}\p{S}]+/u)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (terms.length === 0) return null;
  return terms.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' AND ');
}

/** Songs the user removed, and songs in folders they switched off, are invisible to every read below. */
const NOT_REMOVED = 'NOT EXISTS (SELECT 1 FROM removed_tracks r WHERE r.id = t.id)';
const NOT_EXCLUDED = 'NOT EXISTS (SELECT 1 FROM excluded_folders x WHERE t.path IS NOT NULL AND substr(t.path, 1, length(x.prefix)) = x.prefix)';
const VISIBLE = `${NOT_REMOVED} AND ${NOT_EXCLUDED}`;

const SORT = `ORDER BY t.artist COLLATE NOCASE, t.album COLLATE NOCASE, IFNULL(t.disc_no,1), IFNULL(t.track_no,0), t.title COLLATE NOCASE`;

export class LibraryRepository {
  constructor(private db: DB) {}

  // ---------- reads ----------

  query(qy: TrackQuery = {}): TrackPage {
    const limit = Math.min(Math.max(qy.limit ?? 100, 1), 1000);
    const offset = Math.max(qy.offset ?? 0, 0);
    const where: string[] = [VISIBLE];
    const params: (string | number)[] = [];
    let from = 'tracks t';
    let order = SORT;

    const fts = qy.q ? toFtsQuery(qy.q) : null;
    if (fts) {
      from = 'tracks_fts f JOIN tracks t ON t.rowid = f.rowid';
      where.push('tracks_fts MATCH ?');
      params.push(fts);
      // bm25 weights: title, artist, album, album_artist, genre
      order = 'ORDER BY bm25(tracks_fts, 10.0, 6.0, 4.0, 2.0, 1.0), t.title COLLATE NOCASE';
    } else if (qy.q && qy.q.trim()) {
      // Query had only punctuation: match nothing rather than everything.
      return { tracks: [], total: 0, limit, offset };
    }
    // Same order as core compareStats, then the default order (as the phone's stable sort).
    const STATS_ORDER: Record<string, string> = {
      plays: "IFNULL(s.plays,0) DESC, IFNULL(s.last_played,'') DESC",
      rating: 'IFNULL(s.rating,0) DESC, IFNULL(s.plays,0) DESC',
      recent: "IFNULL(s.last_played,'') DESC",
    };
    if (qy.sort && STATS_ORDER[qy.sort]) {
      from += ' LEFT JOIN track_stats s ON s.track_id = t.id';
      order = `ORDER BY ${STATS_ORDER[qy.sort]}, ${SORT.slice('ORDER BY '.length)}`;
    }
    if (qy.source && qy.source !== 'all') { where.push('t.kind = ?'); params.push(qy.source); }
    if (qy.providerId) { where.push('t.provider_id = ?'); params.push(qy.providerId); }
    if (qy.artist) { where.push('t.artist = ? COLLATE NOCASE'); params.push(qy.artist); }
    if (qy.album) { where.push('t.album = ? COLLATE NOCASE'); params.push(qy.album); }
    if (qy.albumArtist) { where.push("trim(coalesce(nullif(trim(t.album_artist), ''), t.artist)) = ? COLLATE NOCASE"); params.push(qy.albumArtist.trim()); }
    const w = `WHERE ${where.join(' AND ')}`;

    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM ${from} ${w}`).get(...params) as { n: number }).n;
    const rows = this.db.prepare(`SELECT t.*, (SELECT a.artwork_hash FROM track_art a WHERE a.track_id = t.id) AS fetched_hash FROM ${from} ${w} ${order} LIMIT ? OFFSET ?`).all(...params, limit, offset) as unknown as Row[];
    return { tracks: rows.map(rowToTrack), total, limit, offset };
  }

  /** Local songs with their absolute path (also those in switched-off folders with `includeExcluded`), for folder browsing. */
  localFiles(includeExcluded = false): { track: Track; path: string }[] {
    const rows = this.db.prepare(`SELECT t.*, (SELECT a.artwork_hash FROM track_art a WHERE a.track_id = t.id) AS fetched_hash FROM tracks t
      WHERE t.provider_id = 'local' AND t.path IS NOT NULL AND ${includeExcluded ? NOT_REMOVED : VISIBLE}`).all() as unknown as Row[];
    return rows.map((r) => ({ track: rowToTrack(r), path: r.path as string }));
  }

  excludedFolders(): string[] {
    return (this.db.prepare('SELECT folder FROM excluded_folders ORDER BY folder').all() as { folder: string }[]).map((r) => r.folder);
  }

  setExcludedFolders(list: { folder: string; prefix: string }[]) {
    transaction(this.db, () => {
      this.db.exec('DELETE FROM excluded_folders');
      const ins = this.db.prepare('INSERT OR REPLACE INTO excluded_folders(folder, prefix) VALUES (?, ?)');
      for (const x of list) ins.run(x.folder, x.prefix);
    });
  }

  /** Every visible song with its addedAt, for album/artist summaries (see core/browse.ts). */
  browseTracks(): (Track & { addedAt: string })[] {
    const rows = this.db.prepare(`SELECT t.*, (SELECT a.artwork_hash FROM track_art a WHERE a.track_id = t.id) AS fetched_hash FROM tracks t WHERE ${VISIBLE}`).all() as unknown as (Row & { added_at: string })[];
    return rows.map((r) => ({ ...rowToTrack(r), addedAt: r.added_at }));
  }

  getTrack(id: string): Track | null {
    const r = this.db.prepare(`SELECT t.*, (SELECT a.artwork_hash FROM track_art a WHERE a.track_id = t.id) AS fetched_hash FROM tracks t WHERE t.id = ? AND ${VISIBLE}`).get(id) as Row | undefined;
    return r ? rowToTrack(r) : null;
  }

  getTracks(ids: string[]): Map<string, Track> {
    const out = new Map<string, Track>();
    const stmt = this.db.prepare(`SELECT t.*, (SELECT a.artwork_hash FROM track_art a WHERE a.track_id = t.id) AS fetched_hash FROM tracks t WHERE t.id = ? AND ${VISIBLE}`);
    for (const id of new Set(ids)) {
      const r = stmt.get(id) as Row | undefined;
      if (r) out.set(id, rowToTrack(r));
    }
    return out;
  }

  /** Internal record incl. path/artwork pointers (never sent to clients as-is). */
  getRecord(id: string): (Row & { rowid?: number }) | null {
    return (this.db.prepare(`SELECT t.*, (SELECT a.artwork_hash FROM track_art a WHERE a.track_id = t.id) AS fetched_hash FROM tracks t WHERE t.id = ? AND ${VISIBLE}`).get(id) as Row | undefined) ?? null;
  }

  getArtwork(hash: string): { mime: string; data: Uint8Array } | null {
    return (this.db.prepare('SELECT mime, data FROM artwork WHERE hash = ?').get(hash) as { mime: string; data: Uint8Array } | undefined) ?? null;
  }

  stats(): { total: number; local: number; streaming: number; byProvider: Record<string, number> } {
    const rows = this.db.prepare(`SELECT provider_id, kind, COUNT(*) AS n FROM tracks t WHERE ${VISIBLE} GROUP BY provider_id, kind`).all() as { provider_id: string; kind: SourceKind; n: number }[];
    const s = { total: 0, local: 0, streaming: 0, byProvider: {} as Record<string, number> };
    for (const r of rows) { s.total += r.n; s[r.kind] += r.n; s.byProvider[r.provider_id] = r.n; }
    return s;
  }

  // ---------- removed songs ----------

  /** Hide songs from the library until restored. Unknown or already-removed ids are ignored. */
  removeTracks(ids: string[]): string[] {
    const done: string[] = [];
    const get = this.db.prepare(`SELECT id, provider_id, kind, title, artist, album FROM tracks t WHERE t.id = ? AND ${VISIBLE}`);
    const ins = this.db.prepare('INSERT INTO removed_tracks(id, provider_id, kind, title, artist, album) VALUES (?,?,?,?,?,?)');
    transaction(this.db, () => {
      for (const id of new Set(ids)) {
        const r = get.get(id) as { id: string; provider_id: string; kind: string; title: string; artist: string; album: string } | undefined;
        if (r) { ins.run(r.id, r.provider_id, r.kind, r.title, r.artist, r.album); done.push(id); }
      }
    });
    return done;
  }

  /** Removed songs from a backup that aren't in this library: kept so they stay hidden if they turn up. */
  addRemovedSnapshots(rows: { id: string; providerId: string; kind: string; title: string; artist: string; album: string; removedAt: string }[]): number {
    const ins = this.db.prepare('INSERT OR IGNORE INTO removed_tracks(id, provider_id, kind, title, artist, album, removed_at) VALUES (?,?,?,?,?,?,?)');
    let n = 0;
    transaction(this.db, () => { for (const r of rows) n += Number(ins.run(r.id, r.providerId, r.kind, r.title, r.artist, r.album, r.removedAt).changes); });
    return n;
  }

  listRemoved(): RemovedTrack[] {
    const rows = this.db.prepare(`
      SELECT r.*, EXISTS (SELECT 1 FROM tracks t WHERE t.id = r.id) AS available
      FROM removed_tracks r WHERE r.deleted = 0 ORDER BY r.removed_at DESC, r.artist COLLATE NOCASE, r.title COLLATE NOCASE`).all() as any[];
    return rows.map((r) => ({ id: r.id, providerId: r.provider_id, kind: r.kind, title: r.title, artist: r.artist, album: r.album, removedAt: r.removed_at, available: Boolean(r.available) }));
  }

  /** Put removed songs back (null = all). Returns how many were restored. */
  restoreTracks(ids: string[] | null): number {
    if (ids === null) return Number(this.db.prepare('DELETE FROM removed_tracks WHERE deleted = 0').run().changes);
    const del = this.db.prepare('DELETE FROM removed_tracks WHERE id = ? AND deleted = 0');
    let n = 0;
    transaction(this.db, () => { for (const id of new Set(ids)) n += Number(del.run(id).changes); });
    return n;
  }

  /**
   * Delete removed songs for good (null = all): they stay hidden forever but leave the Removed list and can't be
   * restored. Files on the computer are not touched. Returns the ids deleted.
   */
  deleteRemoved(ids: string[] | null): string[] {
    const pick = ids === null
      ? (this.db.prepare('SELECT id FROM removed_tracks WHERE deleted = 0').all() as { id: string }[]).map((r) => r.id)
      : [...new Set(ids)];
    const upd = this.db.prepare('UPDATE removed_tracks SET deleted = 1 WHERE id = ? AND deleted = 0');
    const done: string[] = [];
    transaction(this.db, () => { for (const id of pick) if (upd.run(id).changes) done.push(id); });
    return done;
  }

  // ---------- edited tags ----------

  /** The file's tags before its first edit, or null if the song was never edited. */
  getTagOriginal(id: string): { title: string; artist: string; album: string } | null {
    const r = this.db.prepare('SELECT title, artist, album FROM tag_originals WHERE id = ?').get(id) as any;
    return r ? { title: r.title, artist: r.artist, album: r.album } : null;
  }

  /** Remember the pre-edit tags; later edits keep the first snapshot. */
  saveTagOriginal(id: string, t: { title: string; artist: string; album: string }): void {
    this.db.prepare('INSERT OR IGNORE INTO tag_originals(id, title, artist, album) VALUES (?,?,?,?)').run(id, t.title, t.artist, t.album);
  }

  clearTagOriginal(id: string): void {
    this.db.prepare('DELETE FROM tag_originals WHERE id = ?').run(id);
  }

  /** Replace one song's row after its file changed, keeping its scan generation and added date. */
  replaceRecord(record: CatalogRecord): void {
    const row = this.db.prepare('SELECT scan_gen FROM tracks WHERE id = ?').get(`${record.providerId}:${record.sourceId}`) as { scan_gen: number } | undefined;
    this.upsertMany([record], row?.scan_gen ?? 0);
  }

  // ---------- downloaded cover art ----------

  getArtLookup(key: string): ArtLookup | null {
    const r = this.db.prepare('SELECT key, status, artwork_hash, checked_at FROM art_lookups WHERE key = ?').get(key) as any;
    return r ? { key, status: r.status, hash: r.artwork_hash, checkedAt: r.checked_at } : null;
  }

  putArtLookup(l: ArtLookup): void {
    this.db.prepare(`INSERT INTO art_lookups(key, status, artwork_hash, checked_at) VALUES (?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET status = excluded.status, artwork_hash = excluded.artwork_hash, checked_at = excluded.checked_at`)
      .run(l.key, l.status, l.hash, l.checkedAt);
  }

  assignArt(trackIds: string[], hash: string): void {
    const stmt = this.db.prepare('INSERT INTO track_art(track_id, artwork_hash) VALUES (?, ?) ON CONFLICT(track_id) DO UPDATE SET artwork_hash = excluded.artwork_hash');
    transaction(this.db, () => { for (const id of trackIds) stmt.run(id, hash); });
  }

  /** Songs with a downloaded cover, and songs with no cover at all. */
  artCounts(): { found: number; missing: number } {
    const r = this.db.prepare(`SELECT
        SUM(CASE WHEN t.artwork_hash IS NULL AND t.artwork_ref IS NULL AND a.track_id IS NOT NULL THEN 1 ELSE 0 END) AS found,
        SUM(CASE WHEN t.artwork_hash IS NULL AND t.artwork_ref IS NULL AND a.track_id IS NULL THEN 1 ELSE 0 END) AS missing
      FROM tracks t LEFT JOIN track_art a ON a.track_id = t.id WHERE ${VISIBLE}`).get() as { found: number | null; missing: number | null };
    return { found: r.found ?? 0, missing: r.missing ?? 0 };
  }

  /** Local-file fingerprint lookup used by the incremental scanner. */
  localFingerprints(providerId: string): Map<string, { id: string; mtimeMs: number; size: number }> {
    const rows = this.db.prepare('SELECT id, path, mtime_ms, size FROM tracks WHERE provider_id = ? AND path IS NOT NULL').all(providerId) as { id: string; path: string; mtime_ms: number; size: number }[];
    return new Map(rows.map((r) => [r.path, { id: r.id, mtimeMs: r.mtime_ms, size: r.size }]));
  }

  // ---------- writes ----------

  nextGeneration(providerId: string): number {
    const key = `gen:${providerId}`;
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    const gen = Number(row?.value ?? 0) + 1;
    this.db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(gen));
    return gen;
  }

  upsertMany(records: CatalogRecord[], gen: number): void {
    if (records.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO tracks (id, provider_id, source_id, kind, title, artist, album, album_artist, track_no, disc_no,
        year, genre, duration_sec, format, artwork_hash, artwork_ref, path, mtime_ms, size, scan_gen, replay_gain_db)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        title=excluded.title, artist=excluded.artist, album=excluded.album, album_artist=excluded.album_artist,
        track_no=excluded.track_no, disc_no=excluded.disc_no, year=excluded.year, genre=excluded.genre,
        duration_sec=excluded.duration_sec, format=excluded.format, artwork_hash=excluded.artwork_hash,
        artwork_ref=excluded.artwork_ref, path=excluded.path, mtime_ms=excluded.mtime_ms, size=excluded.size,
        scan_gen=excluded.scan_gen, replay_gain_db=excluded.replay_gain_db`);
    transaction(this.db, () => {
      for (const r of records) {
        stmt.run(
          `${r.providerId}:${r.sourceId}`, r.providerId, r.sourceId, r.kind, r.title, r.artist, r.album,
          r.albumArtist ?? null, r.trackNo ?? null, r.discNo ?? null, r.year ?? null, r.genre ?? null,
          r.durationSec ?? null, r.format ?? null, r.artworkHash ?? null, r.artworkRef ?? null,
          r.path ?? null, r.mtimeMs ?? null, r.size ?? null, gen, r.replayGainDb ?? null,
        );
      }
    });
  }

  /** Mark unchanged rows as seen in this generation (so they survive pruning). */
  touch(ids: string[], gen: number): void {
    if (ids.length === 0) return;
    const stmt = this.db.prepare('UPDATE tracks SET scan_gen = ? WHERE id = ?');
    transaction(this.db, () => { for (const id of ids) stmt.run(gen, id); });
  }

  /** Delete rows of a provider not seen in generation `gen`. Returns number removed. */
  prune(providerId: string, gen: number): number {
    const res = this.db.prepare('DELETE FROM tracks WHERE provider_id = ? AND scan_gen < ?').run(providerId, gen);
    this.db.exec(`DELETE FROM artwork WHERE hash NOT IN (SELECT artwork_hash FROM tracks WHERE artwork_hash IS NOT NULL)
      AND hash NOT IN (SELECT artwork_hash FROM art_lookups WHERE artwork_hash IS NOT NULL)`);
    return Number(res.changes);
  }

  putArtwork(hash: string, mime: string, data: Uint8Array): void {
    this.db.prepare('INSERT OR IGNORE INTO artwork(hash, mime, data) VALUES (?,?,?)').run(hash, mime, data);
  }
}
