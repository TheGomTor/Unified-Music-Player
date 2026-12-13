import { LikesStore, cleanLikedAlbums, cleanLikedTracks, type LikesState, type PlaylistEntry } from '@ump/core';
import { transaction, type DB } from './db';
import type { LibraryRepository } from './library/repository';

/** Liked songs and albums (all sources), stored in liked_tracks / liked_albums. */
export class LikesRepository {
  constructor(private db: DB, private library: LibraryRepository, private now = () => new Date().toISOString()) {}

  list(): LikesState {
    const tracks = (this.db.prepare('SELECT track_id, title, artist, album, liked_at FROM liked_tracks ORDER BY liked_at DESC, rowid DESC').all() as any[])
      .map((r) => ({ trackId: r.track_id, title: r.title, artist: r.artist, album: r.album, likedAt: r.liked_at }));
    const albums = (this.db.prepare('SELECT key, album, artist, liked_at FROM liked_albums ORDER BY liked_at DESC, rowid DESC').all() as any[])
      // The key is rebuilt from album + artist: it holds a NUL separator, and Node 22's node:sqlite
      // cuts text read back at the first NUL (writes and WHERE matches keep the whole string).
      .map((r) => ({ key: LikesStore.albumKey(r.album, r.artist), album: r.album, artist: r.artist, likedAt: r.liked_at }));
    return { tracks, albums };
  }

  /** Like/unlike songs. Only songs in the library can be liked; unliking works for any id. */
  setTracks(ids: string[], liked: boolean): LikesState {
    transaction(this.db, () => {
      if (!liked) {
        const del = this.db.prepare('DELETE FROM liked_tracks WHERE track_id = ?');
        for (const id of ids) del.run(id);
        return;
      }
      const known = this.library.getTracks(ids);
      const ins = this.db.prepare('INSERT OR IGNORE INTO liked_tracks(track_id, title, artist, album, liked_at) VALUES (?,?,?,?,?)');
      const at = this.now();
      for (const id of ids) { const t = known.get(id); if (t) ins.run(t.id, t.title, t.artist, t.album, at); }
    });
    return this.list();
  }

  /** Undo an unlike: put liked songs back with their snapshot and like time. */
  restore(entries: unknown): LikesState {
    // Oldest first, so likes from the same moment keep their order (newest-first list, ties by rowid).
    // Songs removed from the library since stay unliked.
    const ins = this.db.prepare(`INSERT OR IGNORE INTO liked_tracks(track_id, title, artist, album, liked_at)
      SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM removed_tracks WHERE id = ?)`);
    transaction(this.db, () => { for (const e of cleanLikedTracks(entries).reverse()) ins.run(e.trackId, e.title, e.artist, e.album, e.likedAt, e.trackId); });
    return this.list();
  }

  setAlbum(album: string, artist: string, liked: boolean): LikesState {
    const key = LikesStore.albumKey(album, artist);
    if (liked) this.db.prepare('INSERT OR IGNORE INTO liked_albums(key, album, artist, liked_at) VALUES (?,?,?,?)').run(key, album, artist, this.now());
    else this.db.prepare('DELETE FROM liked_albums WHERE key = ?').run(key);
    return this.list();
  }

  /** Unlike several albums by key. */
  removeAlbums(keys: string[]): LikesState {
    const del = this.db.prepare('DELETE FROM liked_albums WHERE key = ?');
    transaction(this.db, () => { for (const k of keys) del.run(k); });
    return this.list();
  }

  /** Undo an album unlike: put them back with their like time. */
  restoreAlbums(entries: unknown): LikesState {
    const ins = this.db.prepare('INSERT OR IGNORE INTO liked_albums(key, album, artist, liked_at) VALUES (?,?,?,?)');
    transaction(this.db, () => { for (const a of cleanLikedAlbums(entries).reverse()) ins.run(a.key, a.album, a.artist, a.likedAt); });
    return this.list();
  }

  /** Songs removed from the library are no longer liked. */
  forget(ids: string[]): void {
    const del = this.db.prepare('DELETE FROM liked_tracks WHERE track_id = ?');
    transaction(this.db, () => { for (const id of ids) del.run(id); });
  }

  /** Liked songs resolved like playlist entries (null track = source unavailable). */
  songs(): { entries: PlaylistEntry[] } {
    const liked = this.list().tracks;
    const tracks = this.library.getTracks(liked.map((l) => l.trackId));
    return {
      entries: liked.map((l, position) => {
        const track = tracks.get(l.trackId) ?? null;
        return track ? { position, trackId: l.trackId, track } : { position, trackId: l.trackId, track: null, missing: { title: l.title, artist: l.artist } };
      }),
    };
  }
}
