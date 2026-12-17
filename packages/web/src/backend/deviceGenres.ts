import { cleanGenreTag, DeezerGenreClient, genreLookupKey, isAddedFolderSong, type CatalogEntry, type CatalogStore, type Track } from '@ump/core';
import type { KeyValueStore } from './kv';
import { logInfo, logWarn } from '../log/errorLog';

const FILE_KEY = 'genres.file.v1';
const ONLINE_KEY = 'genres.online.v1';
/** A song or album Deezer didn't know is asked about again after this long. */
export const GENRE_RETRY_MS = 30 * 24 * 3600 * 1000;
const FILE_BATCH = 40;

interface OnlineGenre { g: string; t: number }

/**
 * Genres for songs that have none, shown on every read without changing the songs or their files
 * (`CatalogStore.setGenreFill`):
 * - phone songs: read from the file once (`MediaLibrary.readGenres`; some phones, e.g. Xiaomi, leave MediaStore's
 *   genre empty), kept in kv `genres.file.v1` (id → genre, "" = the file has none);
 * - any song still without one (streaming songs, untagged files): looked up on Deezer per album (else per song), kv
 *   `genres.online.v1` (key → genre + time; not found is asked again after 30 days). Follows the Artist info switch.
 * Runs in the background after each scan, one lookup at a time; progress is kept, so a stopped run carries on later.
 */
export class DeviceGenres {
  private file: Record<string, string> = {};
  private online: Record<string, OnlineGenre> = {};
  private running: Promise<void> | null = null;
  private client: DeezerGenreClient;

  constructor(private deps: {
    kv: KeyValueStore;
    catalog: () => CatalogStore;
    readGenres?: (ids: string[]) => Promise<Record<string, string>>;
    blocked: () => string | null;
    changed: () => void;
    fetch?: typeof fetch;
    deezerUrl?: string;
    now?: () => number;
    /** Pause between online lookups (Deezer allows 50 requests in 5 s; each lookup is 2). */
    minIntervalMs?: number;
  }) {
    this.client = new DeezerGenreClient({ fetch: deps.fetch, baseUrl: deps.deezerUrl });
  }

  private now() { return this.deps.now?.() ?? Date.now(); }

  async load() {
    this.file = (await this.deps.kv.get<Record<string, string>>(FILE_KEY)) ?? {};
    this.online = (await this.deps.kv.get<Record<string, OnlineGenre>>(ONLINE_KEY)) ?? {};
  }

  /** The genre to show for a song without its own (null = none known). */
  fill(e: Pick<CatalogEntry, 'id' | 'providerId' | 'title' | 'artist' | 'album' | 'albumArtist'>): string | null {
    const f = cleanGenreTag(this.file[e.id]);
    if (f) return f;
    const key = genreLookupKey(e);
    return (key && this.online[key]?.g) || null;
  }

  /** Read and look up what's missing (one run at a time; a second call waits for the running one). */
  run(): Promise<void> {
    this.running ??= this.work().finally(() => { this.running = null; });
    return this.running;
  }

  private async work() {
    await this.readFiles();
    await this.lookUp();
  }

  private async readFiles() {
    const read = this.deps.readGenres;
    if (!read) return;
    const todo = this.deps.catalog().providerEntries('local')
      .filter((e) => !(e.genre && e.genre.trim()) && !isAddedFolderSong(e.sourceId) && /^\d+$/.test(e.sourceId) && !(e.id in this.file));
    if (!todo.length) return;
    let found = 0;
    for (let i = 0; i < todo.length; i += FILE_BATCH) {
      const batch = todo.slice(i, i + FILE_BATCH);
      let got: Record<string, string>;
      try { got = await read(batch.map((e) => e.sourceId)); }
      catch (e) { logWarn('library', `Couldn't read genres from phone files: ${(e as Error).message}`); return; }
      for (const e of batch) {
        if (!(e.sourceId in got)) continue; // unreadable now: tried again at the next scan
        this.file[e.id] = got[e.sourceId] ?? '';
        if (cleanGenreTag(this.file[e.id])) found++;
      }
      await this.deps.kv.set(FILE_KEY, this.file);
      this.deps.changed();
    }
    logInfo('library', `Read genres from ${todo.length} phone files: ${found} had one`);
  }

  private async lookUp() {
    const why = this.deps.blocked();
    if (why) return;
    // One lookup per key (album, else song), only for songs still without a genre.
    const todo = new Map<string, Track>();
    const now = this.now();
    for (const t of this.deps.catalog().browseTracks()) {
      if (t.genre && t.genre.trim()) continue;
      const key = genreLookupKey(t);
      if (!key || todo.has(key)) continue;
      const known = this.online[key];
      if (known && (known.g || now - known.t < GENRE_RETRY_MS)) continue;
      todo.set(key, t);
    }
    if (!todo.size) return;
    let found = 0, done = 0, failures = 0;
    const gap = this.deps.minIntervalMs ?? 300;
    for (const [key, t] of todo) {
      if (this.deps.blocked()) break; // switched off or left Wi-Fi meanwhile
      try {
        const g = await this.client.find(t);
        this.online[key] = { g: g ?? '', t: this.now() };
        failures = 0;
        done++;
        if (g) found++;
      } catch (e) {
        if (++failures >= 3) { logWarn('library', `Genre lookups stopped for now: ${(e as Error).message}`); break; }
      }
      if (done && done % 20 === 0) { await this.deps.kv.set(ONLINE_KEY, this.online); this.deps.changed(); }
      if (gap) await new Promise((r) => setTimeout(r, gap));
    }
    await this.deps.kv.set(ONLINE_KEY, this.online);
    this.deps.changed();
    if (done) logInfo('library', `Looked up genres online for ${done} albums/songs: found ${found}`);
  }
}
