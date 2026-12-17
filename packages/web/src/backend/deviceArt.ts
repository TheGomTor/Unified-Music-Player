import { CoverArtClient, fetchMissingArt, type ArtLookup, type ArtStatus, type CatalogEntry, type CatalogStore, type Track } from '@ump/core';
import type { KeyValueStore } from './kv';
import { logWarn } from '../log/errorLog';

export interface ArtOptions { enabled: boolean; wifiOnly: boolean }

const K = {
  options: 'settings.art.v1',
  lookups: 'art.lookups.v1',
  tracks: 'art.tracks.v1',
  /** Phone album ids checked for their own artwork: true = has art. */
  localArt: 'art.localAlbums.v1',
  image: (hash: string) => `art.img.${hash}`,
};

export interface DeviceArtDeps {
  kv: KeyValueStore;
  fetch: typeof fetch;
  objectUrl: (data: Uint8Array, mime: string) => string;
  localArtworkUrl: (albumId: string) => string;
  now: () => number;
  /** 'wifi' | 'cellular' | ... or undefined when unknown (then downloads are allowed). */
  connectionType?: () => string | undefined;
  musicBrainzUrl?: string;
  coverArtUrl?: string;
  minIntervalMs?: number;
  /** Songs whose own file holds a cover set in Tunebridge (they count as having one). */
  hasOwnCover?: (trackId: string) => boolean;
}

/**
 * Downloaded cover art on the phone: finds covers for songs that have none (including phone albums
 * whose files carry no artwork), keeps images in IndexedDB and serves them as blob: URLs.
 */
export class DeviceArt {
  options: ArtOptions = { enabled: true, wifiOnly: true };
  private lookups = new Map<string, ArtLookup>();
  private byTrack = new Map<string, string>();
  private localArt = new Map<string, boolean>();
  private urls = new Map<string, string>();
  private running: Promise<void> | null = null;
  private lastRunAt: string | null = null;
  private lastError: string | null = null;
  private readonly client: CoverArtClient;

  constructor(private deps: DeviceArtDeps, private catalog: () => CatalogStore, private onChange: () => void) {
    this.client = new CoverArtClient({ fetch: deps.fetch, now: deps.now, musicBrainzUrl: deps.musicBrainzUrl, coverArtUrl: deps.coverArtUrl, minIntervalMs: deps.minIntervalMs });
  }

  async load() {
    const kv = this.deps.kv;
    const [opts, lookups, tracks, local] = await Promise.all([
      kv.get<ArtOptions>(K.options), kv.get<ArtLookup[]>(K.lookups), kv.get<[string, string][]>(K.tracks), kv.get<[string, boolean][]>(K.localArt),
    ]);
    if (opts) this.options = { ...this.options, ...opts };
    this.lookups = new Map((lookups ?? []).map((l) => [l.key, l]));
    this.byTrack = new Map(tracks ?? []);
    this.localArt = new Map(local ?? []);
    for (const hash of new Set(this.byTrack.values())) await this.loadImage(hash);
  }

  /**
   * Tidy-up: forget downloaded covers of songs the app no longer knows, and delete images no song uses any more (their
   * album lookups go too, so an album that comes back is looked up again). Returns how many images were deleted.
   */
  async prune(knownIds: Set<string>): Promise<number> {
    if (this.running) await this.running;
    let changed = false;
    for (const id of [...this.byTrack.keys()]) if (!knownIds.has(id)) { this.byTrack.delete(id); changed = true; }
    const used = new Set(this.byTrack.values());
    for (const [key, l] of [...this.lookups]) if (l.hash && !used.has(l.hash)) { this.lookups.delete(key); changed = true; }
    let deleted = 0;
    const keys = (await this.deps.kv.keys?.()) ?? [];
    for (const k of keys) {
      if (!k.startsWith('art.img.')) continue;
      const hash = k.slice('art.img.'.length);
      if (used.has(hash)) continue;
      await this.deps.kv.delete(k);
      this.urls.delete(hash);
      deleted++;
    }
    if (changed) await Promise.all([this.deps.kv.set(K.lookups, [...this.lookups.values()]), this.deps.kv.set(K.tracks, [...this.byTrack])]);
    if (changed || deleted) this.onChange();
    return deleted;
  }

  /** Install the hasArtwork rule on the catalog (call after every catalog replacement). */
  attach() {
    this.catalog().setArtworkCheck((e) => !!this.deps.hasOwnCover?.(e.id) || this.ownArt(e) || this.urls.has(this.byTrack.get(e.id) ?? ''));
  }

  /**
   * Whether a song has artwork of its own (embedded/server/demo cover). For phone songs, strict = only when the phone
   * answered that it has one: a check that failed (no answer) must not keep a song from getting a downloaded cover.
   */
  private ownArt(e: CatalogEntry, strict = false): boolean {
    if (!e.hasArtwork) return false;
    if (e.providerId === 'local') {
      if (!e.artworkRef) return false;
      const known = this.localArt.get(e.artworkRef);
      return strict ? known === true : known !== false;
    }
    return true;
  }

  /** blob: URL of a downloaded cover for a song without its own, or null. */
  urlFor(trackId: string): string | null {
    const h = this.byTrack.get(trackId);
    return h ? this.urls.get(h) ?? null : null;
  }

  /** The phone album is known to have no artwork of its own. */
  localAlbumHasNoArt(albumId: string): boolean { return this.localArt.get(albumId) === false; }
  /** The phone answered that the album (or added-folder song) has artwork of its own. */
  localAlbumHasArt(albumId: string): boolean { return this.localArt.get(albumId) === true; }

  status(): ArtStatus & { wifiOnly: boolean } {
    let found = 0, missing = 0;
    for (const t of this.catalog().browseTracks()) {
      const e = this.catalog().get(t.id);
      if (!e || this.ownArt(e, true)) continue;
      if (this.urlFor(t.id)) found++; else missing++;
    }
    return { enabled: this.options.enabled, wifiOnly: this.options.wifiOnly, running: this.running !== null, found, missing, lastRunAt: this.lastRunAt, lastError: this.lastError };
  }

  async setOptions(o: Partial<ArtOptions>) {
    this.options = { ...this.options, ...o };
    await this.deps.kv.set(K.options, this.options);
    this.onChange();
    if (o.enabled || o.wifiOnly === false) void this.run();
  }

  /** Look for missing covers now. Skipped when turned off, or on mobile data with "Wi-Fi only". */
  run(force = false): Promise<void> {
    if (this.running) return this.running;
    // Checking which phone albums lack art is local, so it happens even when downloads can't.
    if (!this.options.enabled && !force) return this.probeLocalAlbums().catch(() => {});
    const type = this.deps.connectionType?.();
    if (this.options.wifiOnly && type && type !== 'wifi' && type !== 'ethernet' && !force) {
      this.lastError = 'Waiting for Wi-Fi';
      return this.probeLocalAlbums().catch(() => {});
    }
    this.running = this.doRun().finally(() => { this.running = null; this.onChange(); });
    this.onChange();
    return this.running;
  }

  private async doRun() {
    try {
      await this.probeLocalAlbums();
      const catalog = this.catalog();
      // Plan from each song's *own* artwork, so new songs of an album found before get its cover too.
      const tracks: Track[] = [];
      for (const t of catalog.browseTracks()) {
        const e = catalog.get(t.id);
        if (e) tracks.push({ ...t, hasArtwork: this.ownArt(e, true) });
      }
      const r = await fetchMissingArt(tracks, {
        getLookup: (k) => this.lookups.get(k) ?? null,
        putLookup: (l) => { this.lookups.set(l.key, l); },
        saveImage: (img) => this.saveImage(img.data, img.mime),
        assign: (ids, hash) => { for (const id of ids) this.byTrack.set(id, hash); },
      }, this.client, { now: this.deps.now });
      this.lastError = r.error;
      if (r.error) logWarn('artwork', `Cover download: ${r.error}`);
      await Promise.all([
        this.deps.kv.set(K.lookups, [...this.lookups.values()]),
        this.deps.kv.set(K.tracks, [...this.byTrack]),
      ]);
    } catch (e) {
      logWarn('artwork', `Cover download stopped: ${(e as Error).message}`);
      this.lastError = (e as Error).message;
    }
    this.lastRunAt = new Date(this.deps.now()).toISOString();
  }

  /** Ask the phone once per album whether it has artwork (the native handler answers 404 when not). */
  private async probeLocalAlbums() {
    const ids = new Set<string>();
    for (const t of this.catalog().browseTracks()) {
      if (t.providerId !== 'local') continue;
      const ref = this.catalog().get(t.id)?.artworkRef;
      if (ref && !this.localArt.has(ref)) ids.add(ref);
    }
    if (!ids.size) return;
    let failed = 0, lastError = '';
    for (const id of ids) {
      try {
        const res = await this.deps.fetch(this.deps.localArtworkUrl(id));
        this.localArt.set(id, res.ok);
      } catch (e) {
        // No answer: asked again next time, and meanwhile the song may get a downloaded cover.
        failed++;
        lastError = (e as Error).message;
      }
    }
    if (failed) logWarn('artwork', `Couldn't check ${failed} phone cover${failed === 1 ? '' : 's'}: ${lastError}`);
    await this.deps.kv.set(K.localArt, [...this.localArt]);
    this.onChange();
  }

  private async saveImage(data: Uint8Array, mime: string): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', data as BufferSource));
    const hash = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (!this.urls.has(hash)) {
      await this.deps.kv.set(K.image(hash), { mime, data });
      this.urls.set(hash, this.deps.objectUrl(data, mime));
    }
    return hash;
  }

  private async loadImage(hash: string) {
    const img = await this.deps.kv.get<{ mime: string; data: Uint8Array }>(K.image(hash));
    if (img) this.urls.set(hash, this.deps.objectUrl(img.data, img.mime));
  }
}
