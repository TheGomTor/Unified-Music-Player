import { cleanEntrySnapshots, mergePlaylistIds, playlistArt, type Playlist, type PlaylistSummary } from '@ump/core';
import { transaction, type DB } from './db';
import type { LibraryRepository } from './library/repository';

export class PlaylistRepository {
  constructor(private db: DB, private library: LibraryRepository) {}

  list(): PlaylistSummary[] {
    // Generated cover art needs each playlist's songs: one query for all entries, one lookup.
    const entries = this.db.prepare('SELECT playlist_id, track_id FROM playlist_entries ORDER BY playlist_id, position').all() as { playlist_id: number; track_id: string }[];
    const tracks = this.library.getTracks([...new Set(entries.map((e) => e.track_id))]);
    const byPlaylist = new Map<number, string[]>();
    for (const e of entries) { const l = byPlaylist.get(e.playlist_id); if (l) l.push(e.track_id); else byPlaylist.set(e.playlist_id, [e.track_id]); }
    return (this.db.prepare(`
      SELECT p.id, p.name, p.updated_at AS updatedAt,
        COUNT(e.track_id) AS trackCount,
        SUM(CASE WHEN e.track_id LIKE 'local:%' THEN 1 ELSE 0 END) AS localCount
      FROM playlists p LEFT JOIN playlist_entries e ON e.playlist_id = p.id
      GROUP BY p.id ORDER BY p.name COLLATE NOCASE`).all() as any[]).map((r) => ({
      id: r.id, name: r.name, updatedAt: r.updatedAt, trackCount: r.trackCount,
      localCount: r.localCount ?? 0, streamingCount: r.trackCount - (r.localCount ?? 0),
      art: playlistArt((byPlaylist.get(r.id) ?? []).map((id) => tracks.get(id))),
    }));
  }

  get(id: number): Playlist | null {
    const p = this.db.prepare('SELECT id, name, updated_at AS updatedAt FROM playlists WHERE id = ?').get(id) as { id: number; name: string; updatedAt: string } | undefined;
    if (!p) return null;
    const rows = this.db.prepare('SELECT position, track_id, title_snapshot, artist_snapshot FROM playlist_entries WHERE playlist_id = ? ORDER BY position').all(id) as { position: number; track_id: string; title_snapshot: string | null; artist_snapshot: string | null }[];
    const tracks = this.library.getTracks(rows.map((r) => r.track_id));
    return {
      ...p,
      entries: rows.map((r) => ({
        position: r.position, trackId: r.track_id, track: tracks.get(r.track_id) ?? null,
        ...(tracks.has(r.track_id) ? {} : { missing: { title: r.title_snapshot, artist: r.artist_snapshot } }),
      })),
    };
  }

  /** Every playlist with its entries (title/artist kept for songs that may be missing elsewhere), for backups. */
  exportAll(): { name: string; createdAt: string; entries: { trackId: string; title: string | null; artist: string | null }[] }[] {
    const lists = this.db.prepare('SELECT id, name, created_at AS createdAt FROM playlists ORDER BY id').all() as { id: number; name: string; createdAt: string }[];
    const rows = this.db.prepare('SELECT playlist_id, track_id, title_snapshot, artist_snapshot FROM playlist_entries ORDER BY playlist_id, position').all() as { playlist_id: number; track_id: string; title_snapshot: string | null; artist_snapshot: string | null }[];
    const tracks = this.library.getTracks([...new Set(rows.map((r) => r.track_id))]);
    return lists.map((p) => ({
      name: p.name, createdAt: p.createdAt,
      entries: rows.filter((r) => r.playlist_id === p.id).map((r) => ({ trackId: r.track_id, title: tracks.get(r.track_id)?.title ?? r.title_snapshot, artist: tracks.get(r.track_id)?.artist ?? r.artist_snapshot })),
    }));
  }

  create(name: string, trackIds: string[] = []): Playlist {
    const id = transaction(this.db, () => {
      const r = this.db.prepare('INSERT INTO playlists(name) VALUES (?)').run(name.trim());
      const pid = Number(r.lastInsertRowid);
      this.writeEntries(pid, trackIds, 0);
      return pid;
    });
    return this.get(id)!;
  }

  rename(id: number, name: string): Playlist | null {
    const r = this.db.prepare(`UPDATE playlists SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(name.trim(), id);
    return r.changes ? this.get(id) : null;
  }

  /** Replace all entries (used for reorder/remove from the UI). */
  setEntries(id: number, trackIds: string[]): Playlist | null {
    if (!this.exists(id)) return null;
    transaction(this.db, () => {
      // Entries that are unavailable now (source offline) but kept by the caller keep their snapshot.
      const old = new Map((this.db.prepare('SELECT track_id, title_snapshot, artist_snapshot FROM playlist_entries WHERE playlist_id = ?').all(id) as { track_id: string; title_snapshot: string | null; artist_snapshot: string | null }[])
        .map((r) => [r.track_id, { trackId: r.track_id, title: r.title_snapshot, artist: r.artist_snapshot }]));
      const known = this.library.getTracks(trackIds);
      const unknown = trackIds.filter((t) => !known.has(t) && !old.has(t));
      if (unknown.length) throw Object.assign(new Error(`unknown track ids: ${unknown.slice(0, 5).join(', ')}`), { statusCode: 400 });
      this.db.prepare('DELETE FROM playlist_entries WHERE playlist_id = ?').run(id);
      this.writeSnapshots(id, trackIds.map((t) => old.get(t) ?? { trackId: t, title: null, artist: null }));
      this.touch(id);
    });
    return this.get(id);
  }

  /** Undo: put back an earlier list of entries; songs no longer in the library keep their saved title/artist. */
  restoreEntries(id: number, entries: unknown): Playlist | null {
    if (!this.exists(id)) return null;
    transaction(this.db, () => {
      // Songs removed from the library since stay out.
      const removed = this.db.prepare('SELECT 1 FROM removed_tracks WHERE id = ?');
      const keep = cleanEntrySnapshots(entries).filter((e) => !removed.get(e.trackId));
      this.db.prepare('DELETE FROM playlist_entries WHERE playlist_id = ?').run(id);
      this.writeSnapshots(id, keep);
      this.touch(id);
    });
    return this.get(id);
  }

  /** Write entries from position 0: library songs get fresh title/artist, others keep the given snapshot. */
  private writeSnapshots(id: number, entries: { trackId: string; title: string | null; artist: string | null }[]) {
    const known = this.library.getTracks(entries.map((e) => e.trackId));
    const stmt = this.db.prepare('INSERT INTO playlist_entries(playlist_id, position, track_id, title_snapshot, artist_snapshot) VALUES (?,?,?,?,?)');
    entries.forEach((e, i) => { const t = known.get(e.trackId); stmt.run(id, i, e.trackId, t?.title ?? e.title, t?.artist ?? e.artist); });
  }

  append(id: number, trackIds: string[]): Playlist | null {
    if (!this.exists(id)) return null;
    transaction(this.db, () => {
      const max = (this.db.prepare('SELECT IFNULL(MAX(position), -1) AS m FROM playlist_entries WHERE playlist_id = ?').get(id) as { m: number }).m;
      this.writeEntries(id, trackIds, max + 1);
      this.touch(id);
    });
    return this.get(id);
  }

  removeAt(id: number, position: number): Playlist | null {
    const pl = this.get(id);
    if (!pl) return null;
    return this.setEntries(id, pl.entries.filter((e) => e.position !== position).map((e) => e.trackId));
  }

  /** Take these tracks out of every playlist (songs removed from the library), closing the gaps. */
  removeTracks(trackIds: string[]): number {
    if (!trackIds.length) return 0;
    const ids = new Set(trackIds);
    let removed = 0;
    transaction(this.db, () => {
      const rows = this.db.prepare('SELECT playlist_id, position, track_id FROM playlist_entries ORDER BY playlist_id, position').all() as { playlist_id: number; position: number; track_id: string }[];
      const byPlaylist = new Map<number, typeof rows>();
      for (const r of rows) { const l = byPlaylist.get(r.playlist_id) ?? []; l.push(r); byPlaylist.set(r.playlist_id, l); }
      const del = this.db.prepare('DELETE FROM playlist_entries WHERE playlist_id = ? AND position = ?');
      const move = this.db.prepare('UPDATE playlist_entries SET position = ? WHERE playlist_id = ? AND position = ?');
      for (const [pid, list] of byPlaylist) {
        if (!list.some((r) => ids.has(r.track_id))) continue;
        let next = 0;
        for (const r of list) { // ascending, so a moved entry never lands on a position still in use
          if (ids.has(r.track_id)) { del.run(pid, r.position); removed++; }
          else { if (r.position !== next) move.run(next, pid, r.position); next++; }
        }
        this.touch(pid);
      }
    });
    return removed;
  }

  /** Duplicates tidied up: a removed copy becomes the kept song in its place (or goes, if it's already there). */
  replaceTracks(replace: Map<string, string>): number {
    if (!replace.size) return 0;
    let changed = 0;
    transaction(this.db, () => {
      const rows = this.db.prepare('SELECT playlist_id, track_id, title_snapshot, artist_snapshot FROM playlist_entries ORDER BY playlist_id, position').all() as { playlist_id: number; track_id: string; title_snapshot: string | null; artist_snapshot: string | null }[];
      const byPlaylist = new Map<number, typeof rows>();
      for (const r of rows) { const l = byPlaylist.get(r.playlist_id) ?? []; l.push(r); byPlaylist.set(r.playlist_id, l); }
      for (const [pid, list] of byPlaylist) {
        const ids = mergePlaylistIds(list.map((r) => r.track_id), replace);
        if (!ids) continue;
        const old = new Map(list.map((r) => [r.track_id, { trackId: r.track_id, title: r.title_snapshot, artist: r.artist_snapshot }]));
        this.db.prepare('DELETE FROM playlist_entries WHERE playlist_id = ?').run(pid);
        this.writeSnapshots(pid, ids.map((id) => old.get(id) ?? { trackId: id, title: null, artist: null }));
        this.touch(pid);
        changed++;
      }
    });
    return changed;
  }

  delete(id: number): boolean {
    return Boolean(this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id).changes);
  }

  private exists(id: number) { return Boolean(this.db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(id)); }
  private touch(id: number) { this.db.prepare(`UPDATE playlists SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(id); }

  private writeEntries(id: number, trackIds: string[], start: number) {
    const known = this.library.getTracks(trackIds);
    const unknown = trackIds.filter((t) => !known.has(t));
    if (unknown.length) throw Object.assign(new Error(`unknown track ids: ${unknown.slice(0, 5).join(', ')}`), { statusCode: 400 });
    const stmt = this.db.prepare('INSERT INTO playlist_entries(playlist_id, position, track_id, title_snapshot, artist_snapshot) VALUES (?,?,?,?,?)');
    trackIds.forEach((tid, i) => { const t = known.get(tid)!; stmt.run(id, start + i, tid, t.title, t.artist); });
  }
}
