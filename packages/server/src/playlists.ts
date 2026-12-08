import type { Playlist, PlaylistSummary } from '@ump/core';
import { transaction, type DB } from './db';
import type { LibraryRepository } from './library/repository';

export class PlaylistRepository {
  constructor(private db: DB, private library: LibraryRepository) {}

  list(): PlaylistSummary[] {
    return (this.db.prepare(`
      SELECT p.id, p.name, p.updated_at AS updatedAt,
        COUNT(e.track_id) AS trackCount,
        SUM(CASE WHEN e.track_id LIKE 'local:%' THEN 1 ELSE 0 END) AS localCount
      FROM playlists p LEFT JOIN playlist_entries e ON e.playlist_id = p.id
      GROUP BY p.id ORDER BY p.name COLLATE NOCASE`).all() as any[]).map((r) => ({
      id: r.id, name: r.name, updatedAt: r.updatedAt, trackCount: r.trackCount,
      localCount: r.localCount ?? 0, streamingCount: r.trackCount - (r.localCount ?? 0),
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
      this.db.prepare('DELETE FROM playlist_entries WHERE playlist_id = ?').run(id);
      this.writeEntries(id, trackIds, 0);
      this.touch(id);
    });
    return this.get(id);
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
