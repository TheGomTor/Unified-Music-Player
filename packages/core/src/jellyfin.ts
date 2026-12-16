import type { Track } from './track';

/**
 * Jellyfin client for the phone. Environment-agnostic: `fetch` is injected.
 *
 * Sign-in sends the password once (`/Users/AuthenticateByName`) and keeps only the access token
 * Jellyfin returns; the token goes in the `Authorization` header for API calls and as `api_key` in
 * stream URLs (the player and Cast devices can't send headers), like Subsonic's token in its URLs.
 *
 * Emby speaks the same API (Jellyfin began as a copy of it), so the same client serves both: `label`
 * names the server in messages, and `embyServerInfo` also tries the `/emby` path Emby is often under.
 */
export type MediaServerKind = 'jellyfin' | 'emby';
export const MEDIA_SERVER_LABEL: Record<MediaServerKind, string> = { jellyfin: 'Jellyfin', emby: 'Emby' };

export interface JellyfinClientConfig {
  url: string;
  token: string;
  userId: string;
  deviceId: string;
  clientName?: string;
  version?: string;
  pageSize?: number;
  timeoutMs?: number;
  /** "Jellyfin" (default) or "Emby", for messages. */
  label?: string;
}

export interface JellyfinItem {
  Id: string;
  Name?: string;
  Type?: string;
  Album?: string;
  AlbumId?: string;
  AlbumArtist?: string;
  Artists?: string[];
  IndexNumber?: number;
  ParentIndexNumber?: number;
  ProductionYear?: number;
  Genres?: string[];
  /** 10,000,000 ticks a second. */
  RunTimeTicks?: number;
  Container?: string;
  ImageTags?: { Primary?: string };
  AlbumPrimaryImageTag?: string;
  /** Jellyfin 10.9+: track gain in dB from its own loudness scan. */
  NormalizationGain?: number;
  Path?: string;
}

export type JellyfinTrackRecord = Omit<Track, 'id' | 'hasArtwork'> & { artworkRef: string | null };

export class JellyfinError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message); }
}

export const JELLYFIN_FIELDS = 'Genres,ProductionYear,AlbumArtist,Artists,IndexNumber,ParentIndexNumber,Container,NormalizationGain';

/** `MediaBrowser …` header value Jellyfin expects from every client (with the token once signed in). */
export function jellyfinAuthHeader(o: { clientName?: string; deviceId: string; version?: string; token?: string }): string {
  const q = (v: string) => `"${v.replace(/"/g, '')}"`;
  const parts = [`Client=${q(o.clientName ?? 'Tunebridge')}`, `Device=${q('Android')}`, `DeviceId=${q(o.deviceId)}`, `Version=${q(o.version ?? '1.0')}`];
  if (o.token) parts.push(`Token=${q(o.token)}`);
  return `MediaBrowser ${parts.join(', ')}`;
}

/** "https://jf.example.com/" or "jf.example.com:8096" → "https://jf.example.com" / "http://jf.example.com:8096". */
export function cleanJellyfinUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = (/:\d+(\/|$)/.test(s) ? 'http://' : 'https://') + s;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '').replace(/\/web(\/index\.html)?$/i, '')}`;
}

const timeout = (ms: number) => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined);

async function readJson(res: Response, what: string, label = 'Jellyfin'): Promise<any> {
  if (res.status === 401) throw new JellyfinError(`${label} refused the sign-in (wrong user name or password, or the sign-in was revoked)`, 401);
  if (!res.ok) throw new JellyfinError(`${label} answered HTTP ${res.status} for ${what}`, res.status === 404 ? 404 : 502);
  try { return await res.json(); } catch { throw new JellyfinError(`${label} ${what}: not a${/^[AEIOU]/.test(label) ? 'n' : ''} ${label} server (no JSON answer)`, 404); }
}

/** Server name + version without signing in; also checks the address really is a Jellyfin server. */
export async function jellyfinServerInfo(
  url: string, fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a), label = 'Jellyfin',
): Promise<{ name: string; version: string; product: string }> {
  let res: Response;
  try { res = await fetchImpl(`${url}/System/Info/Public`, { signal: timeout(15000) }); } catch (e) {
    throw new JellyfinError(`${label} server unreachable: ${(e as Error).message}`, 503);
  }
  const b = await readJson(res, 'server info', label);
  if (!b || typeof b !== 'object' || !('Version' in b)) throw new JellyfinError(`That address answered, but it isn't a${/^[AEIOU]/.test(label) ? 'n' : ''} ${label} server`, 404);
  return { name: String(b.ServerName ?? label), version: String(b.Version ?? ''), product: String(b.ProductName ?? '') };
}

/**
 * Emby's server info. Emby is often reached under `/emby` (its web app lives at /web, the API at both
 * `/` and `/emby` on current versions, only `/emby` behind some proxies), so a miss at the typed
 * address tries `/emby` too. Returns the address that answered. A Jellyfin server is pointed elsewhere.
 */
export async function embyServerInfo(
  url: string, fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a),
): Promise<{ url: string; name: string; version: string }> {
  const tries = /\/emby$/i.test(url) ? [url] : [url, `${url}/emby`];
  let last: unknown;
  for (const u of tries) {
    try {
      const info = await jellyfinServerInfo(u, fetchImpl, 'Emby');
      if (/jellyfin/i.test(info.product)) throw new JellyfinError('That is a Jellyfin server: sign in to it in the Jellyfin card instead', 400);
      return { url: u, name: info.name, version: info.version };
    } catch (e) {
      last = e;
      if (!(e instanceof JellyfinError) || e.statusCode !== 404) throw e;
    }
  }
  throw last;
}

/** Sign in once with the password; only the returned token is kept. */
export async function jellyfinSignIn(
  url: string, user: string, password: string, deviceId: string,
  fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a), label = 'Jellyfin',
): Promise<{ token: string; userId: string; userName: string }> {
  let res: Response;
  try {
    res = await fetchImpl(`${url}/Users/AuthenticateByName`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: jellyfinAuthHeader({ deviceId }), 'X-Emby-Authorization': jellyfinAuthHeader({ deviceId }) },
      body: JSON.stringify({ Username: user, Pw: password }),
      signal: timeout(15000),
    });
  } catch (e) {
    throw new JellyfinError(`${label} server unreachable: ${(e as Error).message}`, 503);
  }
  const b = await readJson(res, 'sign-in', label);
  if (!b?.AccessToken || !b?.User?.Id) throw new JellyfinError(`${label} didn't return a sign-in`);
  return { token: String(b.AccessToken), userId: String(b.User.Id), userName: String(b.User.Name ?? user) };
}

export class JellyfinClient {
  private fetchImpl: typeof fetch;

  constructor(readonly cfg: JellyfinClientConfig, fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((...a) => globalThis.fetch(...a));
  }

  private headers(): Record<string, string> {
    const h = jellyfinAuthHeader({ clientName: this.cfg.clientName, deviceId: this.cfg.deviceId, version: this.cfg.version, token: this.cfg.token });
    return { Authorization: h, 'X-Emby-Authorization': h, 'X-Emby-Token': this.cfg.token };
  }

  async get<T = any>(path: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
    const u = new URL(`${this.cfg.url}${path}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    let res: Response;
    try { res = await this.fetchImpl(u.toString(), { headers: this.headers(), signal: timeout(this.cfg.timeoutMs ?? 30000) }); } catch (e) {
      throw new JellyfinError(`${this.cfg.label ?? 'Jellyfin'} server unreachable: ${(e as Error).message}`, 503);
    }
    return readJson(res, path, this.cfg.label);
  }

  /** Every song the user can see, a page at a time. */
  async *songs(): AsyncGenerator<JellyfinItem> {
    const size = this.cfg.pageSize ?? 500;
    for (let start = 0; ; start += size) {
      const r = await this.get<{ Items?: JellyfinItem[]; TotalRecordCount?: number }>(`/Users/${encodeURIComponent(this.cfg.userId)}/Items`, {
        IncludeItemTypes: 'Audio', Recursive: true, Fields: JELLYFIN_FIELDS, SortBy: 'SortName', SortOrder: 'Ascending',
        StartIndex: start, Limit: size, EnableTotalRecordCount: true,
      });
      const items = r.Items ?? [];
      for (const it of items) if (it.Id && (it.Type ?? 'Audio') === 'Audio') yield it;
      if (items.length < size || (typeof r.TotalRecordCount === 'number' && start + items.length >= r.TotalRecordCount)) break;
    }
  }

  toRecord(it: JellyfinItem, providerId = 'jellyfin'): JellyfinTrackRecord {
    const artists = (it.Artists ?? []).filter(Boolean);
    const art = it.ImageTags?.Primary ? it.Id : it.AlbumId && it.AlbumPrimaryImageTag ? it.AlbumId : null;
    return {
      providerId, sourceId: it.Id, kind: 'streaming',
      title: it.Name || 'Untitled',
      artist: artists.length ? artists.join('; ') : it.AlbumArtist || 'Unknown Artist',
      album: it.Album || 'Unknown Album',
      albumArtist: it.AlbumArtist || null,
      trackNo: it.IndexNumber ?? null,
      discNo: it.ParentIndexNumber ?? null,
      year: it.ProductionYear ?? null,
      genre: it.Genres?.length ? it.Genres.join('; ') : null,
      durationSec: it.RunTimeTicks ? Math.round(it.RunTimeTicks / 1e7) : null,
      format: it.Container ? it.Container.split(',')[0].toLowerCase() : null,
      artworkRef: art,
      replayGainDb: typeof it.NormalizationGain === 'number' ? it.NormalizationGain : null,
    };
  }

  /** The original file with Range support (`static=true`); the token rides along as `api_key`. */
  streamUrl(itemId: string): string {
    return `${this.cfg.url}/Audio/${encodeURIComponent(itemId)}/stream?static=true&api_key=${encodeURIComponent(this.cfg.token)}`;
  }

  coverArtUrl(itemId: string, size = 300): string {
    return `${this.cfg.url}/Items/${encodeURIComponent(itemId)}/Images/Primary?fillWidth=${size}&fillHeight=${size}&quality=90&api_key=${encodeURIComponent(this.cfg.token)}`;
  }

  /** Ends this sign-in on the server (best effort). */
  async signOut(): Promise<void> {
    try { await this.fetchImpl(`${this.cfg.url}/Sessions/Logout`, { method: 'POST', headers: this.headers(), signal: timeout(10000) }); } catch { /* offline: the token just stays until it's removed on the server */ }
  }
}
