import path from 'node:path';
import {
  EMPTY_RESULT, matchM3U, m3uLocation, mergeStats, parseM3U, playlistsToAdd, smartToAdd, writeM3U,
  type BackupData, type BackupResult,
} from '@ump/core';
import type { DB } from './db';
import type { LibraryRepository } from './library/repository';
import type { PlaylistRepository } from './playlists';
import type { LikesRepository } from './likes';
import { StatsRepository } from './stats';
import type { SmartRepository } from './smart';

/** Backups (export + merge) and M3U playlists for the computer version. Settings live in the browser, not here. */
export class BackupService {
  private stats: StatsRepository;
  constructor(db: DB, private library: LibraryRepository, private playlists: PlaylistRepository, private likes: LikesRepository,
    private smart: SmartRepository, private musicDir: string) {
    this.stats = new StatsRepository(db);
  }

  export(): BackupData {
    return {
      playlists: this.playlists.exportAll(),
      likes: this.likes.list(),
      removed: this.library.listRemoved().map(({ available: _a, ...r }) => r),
      stats: [...this.stats.all()],
      smart: this.smart.all(),
      savedTracks: [],
      backendSettings: {},
    };
  }

  merge(d: BackupData): BackupResult {
    const r: BackupResult = { ...EMPTY_RESULT };
    const already = new Set(this.library.listRemoved().map((x) => x.id));
    const newly = d.removed.filter((x) => !already.has(x.id));
    if (newly.length) {
      const done = this.library.removeTracks(newly.map((x) => x.id));
      this.playlists.removeTracks(done);
      this.likes.forget(done);
      this.library.addRemovedSnapshots(newly.filter((x) => !done.includes(x.id)));
      r.removed = newly.length;
    }
    const removed = new Set(this.library.listRemoved().map((x) => x.id));
    const before = this.likes.list();
    const after = this.likes.restoreAlbums(d.likes.albums);
    const afterSongs = this.likes.restore(d.likes.tracks);
    r.likedSongs = afterSongs.tracks.length - before.tracks.length;
    r.likedAlbums = after.albums.length - before.albums.length;
    const all = this.stats.all();
    const stats = mergeStats((id) => all.get(id), d.stats);
    for (const [id, s] of stats) this.stats.put(id, s);
    r.stats = stats.length;
    r.smart = this.smart.importMany(smartToAdd(this.smart.all(), d.smart));
    const current = this.playlists.exportAll().map((p) => ({ name: p.name, trackIds: p.entries.map((e) => e.trackId) }));
    for (const p of playlistsToAdd(current, d.playlists)) {
      const pl = this.playlists.create(p.name);
      this.playlists.restoreEntries(pl.id, p.entries.filter((e) => !removed.has(e.trackId)));
      r.playlists++;
    }
    return r;
  }

  private pathOf(id: string): string | null {
    const rec = this.library.getRecord(id);
    return rec?.path ?? null;
  }

  m3u(trackIds: string[], name: string): string {
    const tracks = this.library.getTracks(trackIds);
    // Paths relative to the music folder, so the file works when the folder is copied elsewhere.
    const items = trackIds.map((id) => tracks.get(id)).filter((t): t is NonNullable<typeof t> => Boolean(t)).map((t) => {
      const p = this.pathOf(t.id);
      const rel = p ? path.relative(this.musicDir, p) : null;
      return { track: t, location: m3uLocation(t, rel && !rel.startsWith('..') ? rel.split(path.sep).join('/') : p) };
    });
    return writeM3U(name, items);
  }

  importM3U(text: string, name: string) {
    const parsed = parseM3U(text);
    const candidates = this.library.browseTracks().map((t) => ({ track: t, path: this.pathOf(t.id) }));
    const { trackIds, unmatched } = matchM3U(parsed.entries, candidates);
    const pl = this.playlists.create(parsed.name?.trim() || name.trim() || 'Imported playlist', trackIds);
    return { playlistId: pl.id, name: pl.name, matched: trackIds.length, unmatched };
  }
}
