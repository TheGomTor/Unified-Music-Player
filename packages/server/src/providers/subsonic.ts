import crypto from 'node:crypto';
import type { LibraryRepository, CatalogRecord } from '../library/repository';
import { ProviderError, MIME_BY_EXT, type Artwork, type ArtworkOptions, type MusicProvider, type ProviderStatus, type RefreshResult, type StreamSource } from './types';

/**
 * Subsonic API adapter (Navidrome, Airsonic-Advanced, Gonic, Ampache's Subsonic API, ...).
 *
 * - Auth uses the salted-token scheme (t = md5(password + salt)), so the password is never sent.
 * - Credentials come from env vars and stay server-side; the browser only ever hits our proxy.
 * - Catalog sync uses `search3` with an empty query (Navidrome/most servers) and falls back
 *   to walking `getAlbumList2` + `getAlbum` for servers that reject empty searches.
 */
export interface SubsonicConfig {
  url: string;
  user: string;
  password: string;
  clientName?: string;
  /** If set, ask the server to transcode (e.g. "mp3") for codecs browsers can't play. */
  transcodeFormat?: string;
  maxBitRate?: number;
  pageSize?: number;
  /** Safety cap on catalog size synced into the local index. */
  maxTracks?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface SubsonicSong {
  id: string; title: string; artist?: string; album?: string; albumArtist?: string; track?: number; discNumber?: number;
  year?: number; genre?: string; duration?: number; suffix?: string; contentType?: string; coverArt?: string; isDir?: boolean; isVideo?: boolean;
}

const API_VERSION = '1.16.1';

export class SubsonicProvider implements MusicProvider {
  readonly id = 'subsonic';
  readonly kind = 'streaming' as const;
  readonly displayName: string;
  private fetchImpl: typeof fetch;

  constructor(private cfg: SubsonicConfig, displayName = 'Subsonic / Navidrome') {
    this.displayName = displayName;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  /** Build an authenticated REST URL. Exposed for tests; never sent to clients. */
  buildUrl(method: string, params: Record<string, string | number | undefined> = {}, salt = crypto.randomBytes(8).toString('hex')): string {
    const u = new URL(`${this.cfg.url.replace(/\/+$/, '')}/rest/${method}.view`);
    const token = crypto.createHash('md5').update(this.cfg.password + salt).digest('hex');
    const all: Record<string, string | number | undefined> = { u: this.cfg.user, t: token, s: salt, v: API_VERSION, c: this.cfg.clientName ?? 'unified-music-player', f: 'json', ...params };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    return u.toString();
  }

  private async call<T = any>(method: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.buildUrl(method, params), { signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15000) });
    } catch (e) {
      throw new ProviderError(`Subsonic server unreachable: ${(e as Error).message}`, 503);
    }
    if (!res.ok) throw new ProviderError(`Subsonic HTTP ${res.status} for ${method}`, res.status === 404 ? 404 : 502);
    let body: any;
    try { body = await res.json(); } catch { throw new ProviderError(`Subsonic ${method}: invalid JSON response`); }
    const r = body?.['subsonic-response'];
    if (!r) throw new ProviderError(`Subsonic ${method}: missing subsonic-response`);
    if (r.status !== 'ok') {
      const code = r.error?.code;
      const status = code === 40 || code === 41 ? 401 : code === 70 ? 404 : 502;
      throw new ProviderError(`Subsonic error ${code ?? '?'}: ${r.error?.message ?? 'unknown'}`, status);
    }
    return r as T;
  }

  async status(): Promise<ProviderStatus> {
    try {
      const r = await this.call<{ version?: string; type?: string; serverVersion?: string }>('ping');
      return { available: true, message: `${r.type ?? 'subsonic'} ${r.serverVersion ?? ''} (API ${r.version ?? '?'}) at ${new URL(this.cfg.url).host}`.replace(/\s+/g, ' ') };
    } catch (e) {
      return { available: false, message: (e as Error).message };
    }
  }

  toRecord(s: SubsonicSong): CatalogRecord {
    const fmt = (this.cfg.transcodeFormat || s.suffix || '').toLowerCase() || null;
    return {
      providerId: this.id, sourceId: s.id, kind: 'streaming',
      title: s.title || 'Untitled', artist: s.artist || 'Unknown Artist', album: s.album || 'Unknown Album',
      albumArtist: s.albumArtist ?? null, trackNo: s.track ?? null, discNo: s.discNumber ?? null, year: s.year ?? null,
      genre: s.genre ?? null, durationSec: s.duration ?? null, format: fmt, artworkRef: s.coverArt ?? null,
    };
  }

  /** Async generator over all songs on the server. */
  async *songs(): AsyncGenerator<SubsonicSong> {
    const size = this.cfg.pageSize ?? 500;
    let offset = 0;
    let gotAny = false;
    while (true) {
      let page: SubsonicSong[];
      try {
        const r = await this.call('search3', { query: '', songCount: size, songOffset: offset, artistCount: 0, albumCount: 0 });
        page = r.searchResult3?.song ?? [];
      } catch (e) {
        if (offset === 0) break; // server rejects empty search3 -> album walk below
        throw e;
      }
      if (page.length === 0) break;
      gotAny = true;
      for (const s of page) if (!s.isDir && !s.isVideo) yield s;
      if (page.length < size) break;
      offset += size;
    }
    if (gotAny) return;

    // Fallback: walk albums.
    for (let off = 0; ; off += size) {
      const r = await this.call('getAlbumList2', { type: 'alphabeticalByName', size, offset: off });
      const albums: { id: string }[] = r.albumList2?.album ?? [];
      for (const a of albums) {
        const al = await this.call('getAlbum', { id: a.id });
        for (const s of (al.album?.song ?? []) as SubsonicSong[]) if (!s.isVideo) yield s;
      }
      if (albums.length < size) break;
    }
  }

  async refresh(repo: LibraryRepository): Promise<RefreshResult> {
    const t0 = Date.now();
    const existing = repo.stats().byProvider[this.id] ?? 0;
    const gen = repo.nextGeneration(this.id);
    const max = this.cfg.maxTracks ?? 50000;
    const errors: string[] = [];
    let total = 0;
    let buf: CatalogRecord[] = [];
    try {
      for await (const s of this.songs()) {
        buf.push(this.toRecord(s));
        total++;
        if (buf.length >= 500) { repo.upsertMany(buf, gen); buf = []; }
        if (total >= max) { errors.push(`stopped at SUBSONIC_MAX_TRACKS=${max}`); break; }
      }
      repo.upsertMany(buf, gen);
    } catch (e) {
      // Keep the previous catalog intact if the sync fails midway.
      return { providerId: this.id, added: 0, updated: 0, removed: 0, total: existing, errors: [(e as Error).message], durationMs: Date.now() - t0 };
    }
    const removed = errors.length ? 0 : repo.prune(this.id, gen);
    return { providerId: this.id, added: Math.max(0, total - existing + removed), updated: Math.min(existing - removed, total), removed, total, errors, durationMs: Date.now() - t0 };
  }

  async resolveStream(sourceId: string): Promise<StreamSource> {
    const url = this.buildUrl('stream', {
      id: sourceId,
      format: this.cfg.transcodeFormat || undefined,
      maxBitRate: this.cfg.maxBitRate || undefined,
      estimateContentLength: this.cfg.transcodeFormat ? 'true' : undefined,
    });
    const mimeType = this.cfg.transcodeFormat ? MIME_BY_EXT[this.cfg.transcodeFormat] : undefined;
    return { type: 'remote', url, mimeType };
  }

  async getArtwork(sourceId: string, opts: ArtworkOptions = {}): Promise<Artwork | null> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.buildUrl('getCoverArt', { id: opts.artworkRef ?? sourceId, size: opts.size ?? 300 }), { signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15000) });
    } catch { return null; }
    const mime = res.headers.get('content-type') ?? '';
    // Subsonic returns errors as JSON/XML with 200 status.
    if (!res.ok || !mime.startsWith('image/')) return null;
    return { mime, data: new Uint8Array(await res.arrayBuffer()) };
  }
}
