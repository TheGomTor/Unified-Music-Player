import { md5, randomSalt } from './md5';
import type { Track } from './track';

/**
 * Subsonic REST client (Navidrome, Gonic, Airsonic-Advanced, ...), shared by the
 * Node server and the on-device mobile backend. Environment-agnostic: `fetch` is
 * injected and MD5 is pure TS.
 *
 * Auth uses the salted-token scheme (t = md5(password + salt)); the password itself is never sent.
 */
export interface SubsonicClientConfig {
  url: string;
  user: string;
  password: string;
  clientName?: string;
  /** Ask the server to transcode (e.g. "mp3") for codecs the player can't decode. */
  transcodeFormat?: string;
  maxBitRate?: number;
  pageSize?: number;
  timeoutMs?: number;
}

export interface SubsonicSong {
  id: string; title: string; artist?: string; album?: string; albumArtist?: string; track?: number; discNumber?: number;
  year?: number; genre?: string; duration?: number;
  /** OpenSubsonic: ReplayGain values in dB. */
  replayGain?: { trackGain?: number; albumGain?: number }; suffix?: string; contentType?: string; coverArt?: string; isDir?: boolean; isVideo?: boolean;
}

/** Catalog entry produced from a Subsonic song (global id is `<providerId>:<song id>`). */
export type SubsonicTrackRecord = Omit<Track, 'id' | 'hasArtwork'> & { artworkRef: string | null };

export class SubsonicError extends Error {
  constructor(message: string, readonly statusCode = 502, readonly code?: number) { super(message); }
}

export const SUBSONIC_API_VERSION = '1.16.1';

type Params = Record<string, string | number | undefined>;

export class SubsonicClient {
  private fetchImpl: typeof fetch;

  constructor(readonly cfg: SubsonicClientConfig, fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((...a) => globalThis.fetch(...a));
  }

  /** Authenticated REST URL. Contains a one-time token, never the password. */
  buildUrl(method: string, params: Params = {}, salt = randomSalt()): string {
    const u = new URL(`${this.cfg.url.replace(/\/+$/, '')}/rest/${method}.view`);
    const all: Params = { u: this.cfg.user, t: md5(this.cfg.password + salt), s: salt, v: SUBSONIC_API_VERSION, c: this.cfg.clientName ?? 'unified-music-player', f: 'json', ...params };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    return u.toString();
  }

  private signal(): AbortSignal | undefined {
    return typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(this.cfg.timeoutMs ?? 15000) : undefined;
  }

  async call<T = any>(method: string, params: Params = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.buildUrl(method, params), { signal: this.signal() });
    } catch (e) {
      throw new SubsonicError(`Subsonic server unreachable: ${(e as Error).message}`, 503);
    }
    if (!res.ok) throw new SubsonicError(`Subsonic HTTP ${res.status} for ${method}`, res.status === 404 ? 404 : 502);
    let body: any;
    try { body = await res.json(); } catch { throw new SubsonicError(`Subsonic ${method}: invalid JSON response`); }
    const r = body?.['subsonic-response'];
    if (!r) throw new SubsonicError(`Subsonic ${method}: missing subsonic-response`);
    if (r.status !== 'ok') {
      const code = r.error?.code;
      const status = code === 40 || code === 41 ? 401 : code === 70 ? 404 : 502;
      throw new SubsonicError(`Subsonic error ${code ?? '?'}: ${r.error?.message ?? 'unknown'}`, status, code);
    }
    return r as T;
  }

  /** Ping the server; resolves to a human-readable description or rejects with SubsonicError. */
  async ping(): Promise<string> {
    const r = await this.call<{ version?: string; type?: string; serverVersion?: string }>('ping');
    return `${r.type ?? 'subsonic'} ${r.serverVersion ?? ''} (API ${r.version ?? '?'}) at ${new URL(this.cfg.url).host}`.replace(/\s+/g, ' ');
  }

  toRecord(s: SubsonicSong, providerId = 'subsonic'): SubsonicTrackRecord {
    const fmt = (this.cfg.transcodeFormat || s.suffix || '').toLowerCase() || null;
    return {
      providerId, sourceId: s.id, kind: 'streaming',
      title: s.title || 'Untitled', artist: s.artist || 'Unknown Artist', album: s.album || 'Unknown Album',
      albumArtist: s.albumArtist ?? null, trackNo: s.track ?? null, discNo: s.discNumber ?? null, year: s.year ?? null,
      genre: s.genre ?? null, durationSec: s.duration ?? null, format: fmt, artworkRef: s.coverArt ?? null,
      replayGainDb: typeof s.replayGain?.trackGain === 'number' ? s.replayGain.trackGain : null,
    };
  }

  /**
   * All songs on the server: `search3` with an empty query (Navidrome and most servers),
   * falling back to walking `getAlbumList2` + `getAlbum` for servers that reject empty searches.
   */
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
        if (offset === 0) break; // empty search3 rejected -> album walk below
        throw e;
      }
      if (page.length === 0) break;
      gotAny = true;
      for (const s of page) if (!s.isDir && !s.isVideo) yield s;
      if (page.length < size) break;
      offset += size;
    }
    if (gotAny) return;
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

  streamUrl(songId: string): string {
    const tf = this.cfg.transcodeFormat;
    return this.buildUrl('stream', { id: songId, format: tf || undefined, maxBitRate: this.cfg.maxBitRate || undefined, estimateContentLength: tf ? 'true' : undefined });
  }

  coverArtUrl(coverArtId: string, size = 300): string {
    return this.buildUrl('getCoverArt', { id: coverArtId, size });
  }

  /** Fetch cover art bytes; null on any failure (Subsonic reports errors as JSON with HTTP 200). */
  async fetchCoverArt(coverArtId: string, size = 300): Promise<{ mime: string; data: Uint8Array } | null> {
    let res: Response;
    try { res = await this.fetchImpl(this.coverArtUrl(coverArtId, size), { signal: this.signal() }); } catch { return null; }
    const mime = res.headers.get('content-type') ?? '';
    if (!res.ok || !mime.startsWith('image/')) return null;
    return { mime, data: new Uint8Array(await res.arrayBuffer()) };
  }
}
