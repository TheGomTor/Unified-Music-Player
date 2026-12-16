import type { Track } from './track';

/**
 * Funkwhale (a federated music server, funkwhale.audio). Environment-agnostic: `fetch` is injected.
 *
 * Sign-in is Funkwhale's own OAuth for apps: the app registers itself on the user's server once
 * (`POST /api/v1/oauth/apps/`, which answers with a client id + secret for this phone), the user signs in on
 * the server's own page in the browser (`/authorize`, with PKCE), and the code that comes back is swapped for
 * an access + refresh token. No password goes through the app.
 *
 * Songs play from `/api/v1/listen/<track>/?upload=<upload>` with the user's *listen token* as `token=`
 * (Funkwhale hands every user one for audio players, which can't send headers; `/api/v1/users/me/`).
 * Artists come as `artist` (≤ 1.3) or `artist_credit` (1.4+); both are read.
 */

export const FUNKWHALE_PROVIDER = 'funkwhale';
export const FUNKWHALE_REDIRECT_URI = 'unifiedplayer://funkwhale-callback';
export const FUNKWHALE_SCOPES = 'read';
/** Safety cap on how many songs one sync reads. */
export const FUNKWHALE_MAX_TRACKS = 50_000;

export class FunkwhaleError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message); }
}

type Fetch = typeof fetch;
const defaultFetch: Fetch = (...a) => globalThis.fetch(...a);
const timeout = (ms: number) => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined);

/** "open.audio" / "https://music.example.org/library" → "https://open.audio" / "https://music.example.org". */
export function cleanFunkwhaleUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = (/:\d+(\/|$)/.test(s) ? 'http://' : 'https://') + s;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
  return `${u.protocol}//${u.host}`;
}

async function readJson(res: Response, what: string): Promise<any> {
  if (res.status === 401 || res.status === 403) throw new FunkwhaleError('Funkwhale refused the sign-in (it may have ended): sign in again', 401);
  if (!res.ok) throw new FunkwhaleError(`Funkwhale answered HTTP ${res.status} for ${what}`, res.status === 404 ? 404 : 502);
  try { return await res.json(); } catch { throw new FunkwhaleError(`Funkwhale ${what}: no JSON answer (is this a Funkwhale server?)`, 404); }
}

async function call(fetchImpl: Fetch, url: string, init: RequestInit, what: string): Promise<any> {
  let res: Response;
  try { res = await fetchImpl(url, { ...init, signal: init.signal ?? timeout(30000) }); } catch (e) {
    throw new FunkwhaleError(`Funkwhale server unreachable: ${(e as Error).message}`, 503);
  }
  return readJson(res, what);
}

/** Checks the address is a Funkwhale server; its name and version. */
export async function funkwhaleServerInfo(url: string, fetchImpl: Fetch = defaultFetch): Promise<{ name: string; version: string }> {
  const b = await call(fetchImpl, `${url}/api/v1/instance/nodeinfo/2.0/`, {}, 'server info');
  if (String(b?.software?.name ?? '').toLowerCase() !== 'funkwhale') throw new FunkwhaleError('That address answered, but it isn\'t a Funkwhale server', 404);
  return { name: String(b?.metadata?.nodeName || new URL(url).host), version: String(b?.software?.version ?? '') };
}

/** Registers Tunebridge on the server (once per phone and server). */
export async function funkwhaleRegisterApp(url: string, fetchImpl: Fetch = defaultFetch): Promise<{ clientId: string; clientSecret: string }> {
  const b = await call(fetchImpl, `${url}/api/v1/oauth/apps/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Tunebridge', redirect_uris: FUNKWHALE_REDIRECT_URI, scopes: FUNKWHALE_SCOPES }),
  }, 'app registration');
  if (!b?.client_id) throw new FunkwhaleError('Funkwhale didn\'t register the app');
  return { clientId: String(b.client_id), clientSecret: String(b.client_secret ?? '') };
}

export function funkwhaleAuthorizeUrl(o: { url: string; clientId: string; state: string; challenge: string }): string {
  const q = new URLSearchParams({
    response_type: 'code', client_id: o.clientId, redirect_uri: FUNKWHALE_REDIRECT_URI, scope: FUNKWHALE_SCOPES,
    state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256',
  });
  return `${o.url}/authorize?${q}`;
}

export interface FunkwhaleTokens { accessToken: string; refreshToken: string | null; expiresAt: number }

/** Swaps a sign-in code (or a refresh token) for tokens. */
export async function funkwhaleToken(
  url: string, body: Record<string, string>, now = Date.now(), fetchImpl: Fetch = defaultFetch,
): Promise<FunkwhaleTokens> {
  let res: Response;
  try {
    res = await fetchImpl(`${url}/api/v1/oauth/token/`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString(), signal: timeout(30000),
    });
  } catch (e) {
    throw new FunkwhaleError(`Funkwhale server unreachable: ${(e as Error).message}`, 503);
  }
  if (res.status === 400 || res.status === 401) throw new FunkwhaleError('Funkwhale refused the sign-in (it may have ended): sign in again', 401);
  const b = await readJson(res, 'sign-in');
  if (!b?.access_token) throw new FunkwhaleError('Funkwhale didn\'t return a sign-in');
  return { accessToken: String(b.access_token), refreshToken: b.refresh_token ? String(b.refresh_token) : null, expiresAt: now + (Number(b.expires_in) || 3600) * 1000 };
}

interface FwArtist { name?: string }
interface FwCredit { credit?: string; joinphrase?: string; artist?: FwArtist }
interface FwUpload { uuid?: string; listen_url?: string; duration?: number | null; extension?: string | null; mimetype?: string | null }
export interface FunkwhaleTrack {
  id: number | string;
  title?: string;
  position?: number | null;
  disc_number?: number | null;
  artist?: FwArtist | null;
  artist_credit?: FwCredit[] | null;
  album?: { title?: string; release_date?: string | null; artist?: FwArtist | null; artist_credit?: FwCredit[] | null; cover?: { urls?: Record<string, string | null> } | null } | null;
  cover?: { urls?: Record<string, string | null> } | null;
  uploads?: FwUpload[] | null;
  tags?: string[] | null;
}

export type FunkwhaleRecord = Omit<Track, 'id' | 'hasArtwork'> & { artworkRef: string | null; uri: string };

function credited(credits: FwCredit[] | null | undefined, artist: FwArtist | null | undefined): string | null {
  if (credits?.length) {
    const s = credits.map((c) => `${c.credit ?? c.artist?.name ?? ''}${c.joinphrase ?? ''}`).join('').trim();
    if (s) return s;
  }
  return artist?.name?.trim() || null;
}

const absolute = (base: string, u: string | null | undefined) => (!u ? null : /^https?:\/\//i.test(u) ? u : `${base}${u.startsWith('/') ? '' : '/'}${u}`);

/** A song the user can play (it has an upload with a listen address), as a catalog record. */
export function funkwhaleToRecord(base: string, t: FunkwhaleTrack): FunkwhaleRecord | null {
  const up = (t.uploads ?? []).find((u) => u?.listen_url);
  if (!up?.listen_url || t.id === undefined || t.id === null) return null;
  const urls = t.album?.cover?.urls ?? t.cover?.urls ?? null;
  const year = Number(String(t.album?.release_date ?? '').slice(0, 4));
  const albumArtist = credited(t.album?.artist_credit, t.album?.artist);
  return {
    providerId: FUNKWHALE_PROVIDER, sourceId: String(t.id), kind: 'streaming',
    title: t.title?.trim() || 'Untitled',
    artist: credited(t.artist_credit, t.artist) ?? albumArtist ?? 'Unknown Artist',
    album: t.album?.title?.trim() || 'Unknown Album',
    albumArtist,
    trackNo: t.position ?? null,
    discNo: t.disc_number ?? null,
    year: year > 0 ? year : null,
    genre: t.tags?.length ? t.tags.join('; ') : null,
    durationSec: typeof up.duration === 'number' ? Math.round(up.duration) : null,
    format: up.extension ? up.extension.toLowerCase() : null,
    artworkRef: absolute(base, urls?.medium_square_crop ?? urls?.large_square_crop ?? urls?.original ?? null),
    uri: up.listen_url,
    replayGainDb: null,
  };
}

/** The listen address with the listen token, for the player and Cast devices. */
export function funkwhaleStreamUrl(base: string, listenUrl: string, listenToken: string): string {
  const u = new URL(absolute(base, listenUrl)!);
  u.searchParams.set('token', listenToken);
  return u.toString();
}

export class FunkwhaleClient {
  private fetchImpl: Fetch;
  constructor(readonly url: string, private accessToken: () => Promise<string>, fetchImpl?: Fetch, private pageSize = 100) {
    this.fetchImpl = fetchImpl ?? defaultFetch;
  }

  async get<T = any>(pathOrUrl: string): Promise<T> {
    const u = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${this.url}${pathOrUrl}`;
    // A `next` link pointing at another host is not followed (it would carry our token there).
    if (new URL(u).host !== new URL(this.url).host) throw new FunkwhaleError('Funkwhale sent a link to another server');
    return call(this.fetchImpl, u, { headers: { Authorization: `Bearer ${await this.accessToken()}` } }, new URL(u).pathname);
  }

  /** The signed-in user: name and the listen token for audio addresses. */
  async me(): Promise<{ username: string; listenToken: string | null }> {
    const b = await this.get('/api/v1/users/me/');
    return { username: String(b?.full_username ?? b?.username ?? ''), listenToken: b?.tokens?.listen ? String(b.tokens.listen) : null };
  }

  private async *pages(first: string): AsyncGenerator<any> {
    let next: string | null = first;
    let read = 0;
    while (next && read < FUNKWHALE_MAX_TRACKS) {
      const b: any = await this.get(next);
      const results: any[] = Array.isArray(b?.results) ? b.results : [];
      for (const r of results) yield r;
      read += results.length;
      next = results.length ? (b?.next ?? null) : null;
    }
  }

  /**
   * The user's music: songs in their own libraries and in libraries they follow, plus favourites they can play.
   * Each song once. A server without the "subscribed" scope (older versions) just skips that part.
   */
  async *tracks(): AsyncGenerator<FunkwhaleTrack> {
    const seen = new Set<string>();
    const sources = [
      `/api/v1/tracks/?scope=me&playable=true&page_size=${this.pageSize}`,
      `/api/v1/tracks/?scope=subscribed&playable=true&page_size=${this.pageSize}`,
      `/api/v1/favorites/tracks/?page_size=${this.pageSize}`,
    ];
    for (const [i, first] of sources.entries()) {
      try {
        for await (const r of this.pages(first)) {
          const t: FunkwhaleTrack | undefined = i === 2 ? r?.track : r;
          if (!t || t.id === undefined || seen.has(String(t.id))) continue;
          seen.add(String(t.id));
          yield t;
          if (seen.size >= FUNKWHALE_MAX_TRACKS) return;
        }
      } catch (e) {
        // Optional parts: an older server refuses "subscribed", favourites may be off.
        if (i === 0 || !(e instanceof FunkwhaleError) || e.statusCode === 401 || e.statusCode === 503) throw e;
      }
    }
  }
}
