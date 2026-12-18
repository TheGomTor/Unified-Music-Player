import type { PlaylistSource, Track } from '@ump/core';
import type { ImportChoice, ImportProgress } from './types';
import { logError, logInfo, logWarn } from '../log/errorLog';

export const LIKED_ID = 'liked';

/** What an import remembers between runs (saved by the service that owns it). */
export interface ImportState {
  at: string | null; songs: number; playlists: number;
  /** Liked songs already turned into likes, so un-liking one here sticks. */
  importedLikes: string[];
  /** Service playlist id → our playlist. */
  playlistMap: Record<string, { appId: number }>;
}
export const EMPTY_IMPORT: ImportState = { at: null, songs: 0, playlists: 0, importedLikes: [], playlistMap: {} };

/** What the import writes into the on-device library (implemented by DeviceBackend). */
export interface ImportWriter {
  saveTracks(tracks: Track[]): Promise<void>;
  like(trackIds: string[]): Promise<void>;
  playlistExists(id: number): Promise<boolean>;
  createPlaylist(name: string, entries: ImportEntry[], source: PlaylistSource): Promise<number>;
  setPlaylist(id: number, entries: ImportEntry[]): Promise<void>;
  /** Which of these songs show in the library (not removed, deleted for good or otherwise hidden). */
  available(trackIds: string[]): Promise<Set<string>>;
  /** A working copy of a song that's hidden here: the same song in the library, else (YouTube) another upload. */
  replacement(track: Track, search: boolean): Promise<Track | null>;
  markSource(id: number, source: PlaylistSource): Promise<void>;
}

/** A playlist place; a song that isn't available keeps its title/artist and shows as unavailable. */
export interface ImportEntry { trackId: string; title: string | null; artist: string | null }

/** At most this many online searches for working copies per import (YouTube: 100 quota units each). */
export const IMPORT_COPY_SEARCHES = 10;

export interface ImportTally { replaced: number; unavailable: number; searches: number }

/** The user's library on a streaming service. */
export interface RemoteLibrary {
  likedName: string;
  likedCount(): Promise<number | null>;
  liked(onProgress: (n: number, total: number | null) => void): Promise<Track[]>;
  playlists(): Promise<{ id: string; name: string; count: number | null }[]>;
  playlistTracks(id: string): Promise<Track[]>;
}

/**
 * Importing from Spotify / YouTube, only what the user picks (nothing runs on its own). Liked songs become likes
 * (only new ones, so un-liking here sticks); each picked playlist becomes an app playlist marked with its source,
 * and is only refreshed when the user asks (importing it again or "Update").
 */
export class PlaylistImport {
  private run = { running: false, error: null as string | null, progress: null as string | null };

  constructor(
    private service: PlaylistSource['service'],
    private remote: RemoteLibrary,
    private writer: () => ImportWriter | null,
    private state: { get(): ImportState; set(s: ImportState): Promise<void> },
    private emit: () => void,
    private now: () => number,
  ) {}

  progress(): ImportProgress {
    const s = this.state.get();
    return { running: this.run.running, at: s.at, songs: s.songs, playlists: s.playlists, error: this.run.error, progress: this.run.progress };
  }

  clearError() { this.run.error = null; }

  /** Our playlist for a service playlist, if it still exists. */
  private async appIdOf(remoteId: string): Promise<number | null> {
    const known = this.state.get().playlistMap[remoteId];
    const w = this.writer();
    return known && w && (await w.playlistExists(known.appId)) ? known.appId : null;
  }

  /** Marks playlists imported by older versions (which imported everything automatically). */
  async markExisting() {
    const w = this.writer();
    if (!w) return;
    for (const [remoteId, { appId }] of Object.entries(this.state.get().playlistMap)) {
      if (await w.playlistExists(appId)) await w.markSource(appId, { service: this.service, remoteId });
    }
  }

  /** Liked songs plus the user's playlists, each saying whether it's already in the app. */
  async choices(): Promise<ImportChoice[]> {
    const [likedCount, lists] = await Promise.all([this.remote.likedCount().catch(() => null), this.remote.playlists()]);
    const s = this.state.get();
    const out: ImportChoice[] = [{ id: LIKED_ID, name: this.remote.likedName, count: likedCount, appId: null, imported: s.importedLikes.length > 0 }];
    for (const pl of lists) {
      const appId = await this.appIdOf(pl.id);
      out.push({ id: pl.id, name: pl.name, count: pl.count, appId, imported: appId !== null });
    }
    return out;
  }

  private async go(label: string, work: (w: ImportWriter, st: ImportState) => Promise<void>) {
    const w = this.writer();
    if (!w) throw new Error('The library isn\'t ready yet');
    if (this.run.running) throw new Error('An import is already running');
    this.run = { running: true, error: null, progress: label };
    this.emit();
    try {
      const cur = this.state.get();
      const st: ImportState = { ...cur, importedLikes: [...cur.importedLikes], playlistMap: { ...cur.playlistMap } };
      await work(w, st);
      st.at = new Date(this.now()).toISOString();
      await this.state.set(st);
      this.run = { running: false, error: null, progress: null };
    } catch (e) {
      logError('import', `Import failed: ${(e as Error).message}`);
      this.run = { running: false, error: (e as Error).message, progress: null };
      this.emit();
      throw e;
    }
    this.emit();
  }

  private async importPlaylist(w: ImportWriter, st: ImportState, id: string, name: string, tally: ImportTally): Promise<void> {
    const tracks = await this.remote.playlistTracks(id);
    await w.saveTracks(tracks);
    const ok = await w.available(tracks.map((t) => t.id));
    const entries: ImportEntry[] = [];
    const copies: Track[] = [];
    let replaced = 0, unavailable = 0;
    for (const t of tracks) {
      if (ok.has(t.id)) { entries.push({ trackId: t.id, title: t.title, artist: t.artist }); continue; }
      // Hidden here (removed, deleted for good, or swapped after YouTube blocked it): a working copy takes its place.
      const search = tally.searches < IMPORT_COPY_SEARCHES;
      const copy = await w.replacement(t, search).catch(() => null);
      if (search && t.providerId === 'youtube') tally.searches++;
      if (copy && copy.id !== t.id) { copies.push(copy); entries.push({ trackId: copy.id, title: copy.title, artist: copy.artist }); replaced++; }
      else { entries.push({ trackId: t.id, title: t.title, artist: t.artist }); unavailable++; }
    }
    if (copies.length) await w.saveTracks(copies);
    const source: PlaylistSource = { service: this.service, remoteId: id };
    const known = st.playlistMap[id];
    if (known && (await w.playlistExists(known.appId))) {
      await w.setPlaylist(known.appId, entries);
      await w.markSource(known.appId, source);
    } else {
      st.playlistMap[id] = { appId: await w.createPlaylist(name, entries, source) };
    }
    tally.replaced += replaced;
    tally.unavailable += unavailable;
    if (replaced || unavailable) logInfo('import', `"${name}": ${replaced} replaced with a working copy, ${unavailable} unavailable`);
  }

  /** Imports the picked ones (`liked` = liked songs). Already-imported playlists are updated. */
  async importSelected(ids: string[]): Promise<{ playlists: number; likes: number; skipped: { name: string; reason: string }[]; replaced: number; unavailable: number }> {
    const want = new Set(ids);
    let playlists = 0;
    let likes = 0;
    const skipped: { name: string; reason: string }[] = [];
    const tally: ImportTally = { replaced: 0, unavailable: 0, searches: 0 };
    await this.go('Starting…', async (w, st) => {
      if (want.has(LIKED_ID)) {
        const liked = await this.remote.liked((n, total) => { this.run.progress = `${this.remote.likedName} ${n}${total ? `/${total}` : ''}`; this.emit(); });
        await w.saveTracks(liked);
        const done = new Set(st.importedLikes);
        const fresh = liked.map((t) => t.id).filter((id) => !done.has(id));
        if (fresh.length) await w.like([...fresh].reverse()); // oldest first, so the newest ends up on top
        likes = fresh.length;
        st.importedLikes = [...new Set([...st.importedLikes, ...liked.map((t) => t.id)])];
        st.songs = liked.length;
      }
      const picked = (await this.remote.playlists()).filter((p) => want.has(p.id));
      let n = 0;
      for (const pl of picked) {
        this.run.progress = `Playlists ${++n}/${picked.length}: ${pl.name}`;
        this.emit();
        // One playlist the service won't share doesn't stop the others.
        try {
          await this.importPlaylist(w, st, pl.id, pl.name, tally);
          playlists++;
        } catch (e) {
          const reason = (e as Error).message;
          skipped.push({ name: pl.name, reason });
          logWarn('import', `Skipped "${pl.name}": ${reason}`);
        }
      }
      st.playlists = Object.keys(st.playlistMap).length;
    });
    return { playlists, likes, skipped, replaced: tally.replaced, unavailable: tally.unavailable };
  }

  /** Re-fetches one imported playlist (our playlist id) from the service. */
  async updatePlaylist(appId: number, remoteId: string): Promise<void> {
    const pl = (await this.remote.playlists()).find((p) => p.id === remoteId);
    if (!pl) throw new Error(`This playlist is no longer in your ${this.service === 'spotify' ? 'Spotify' : 'YouTube'} library`);
    await this.go(`Updating ${pl.name}…`, async (w, st) => {
      st.playlistMap[remoteId] = { appId };
      await this.importPlaylist(w, st, remoteId, pl.name, { replaced: 0, unavailable: 0, searches: 0 });
    });
  }
}
