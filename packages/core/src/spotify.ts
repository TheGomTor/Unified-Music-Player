import type { Track } from './track';

/**
 * Spotify Web API client (search, albums, the user's Liked Songs and playlists) and conversion to
 * our Track model. Pure: the access token comes from a callback and fetch is injected. Playback
 * isn't here: Spotify songs play in the Spotify app, remote-controlled from the Android app.
 */

export const SPOTIFY_PROVIDER = 'spotify';
export const isSpotifyTrack = (t: { providerId: string }) => t.providerId === SPOTIFY_PROVIDER;
/** "spotify:track:<id>", what the Spotify app plays. */
export const spotifyTrackUri = (t: Pick<Track, 'sourceId'>) => `spotify:track:${t.sourceId}`;

/** user-read-private lets searches use the account's country (market=from_token) and shows whether it's Premium. */
export const SPOTIFY_SCOPES = ['user-read-private', 'user-library-read', 'playlist-read-private', 'playlist-read-collaborative'];
/**
 * Extra permissions for playing inside Tunebridge with Spotify's Web Playback SDK (no Spotify app). Asked for at sign-in,
 * but optional: a sign-in without them still works for search, likes and App Remote playback.
 */
export const SPOTIFY_PLAYBACK_SCOPES = ['streaming', 'user-read-email', 'user-modify-playback-state', 'user-read-playback-state'];
export function hasSpotifyPlaybackScopes(granted: string | null | undefined): boolean {
  if (granted == null) return false;
  const have = new Set(granted.split(/\s+/).filter(Boolean));
  return SPOTIFY_PLAYBACK_SCOPES.every((s) => have.has(s));
}
/** Results per search page: the most Spotify allows apps in development mode. */
export const SPOTIFY_SEARCH_LIMIT = 10;
/** Message for a sign-in that is missing permissions this version needs. */
export const SPOTIFY_REAUTH_MESSAGE = 'Spotify needs a new sign-in to allow searching. Tap "Sign in to Spotify" in Settings.';
/** Scopes from SPOTIFY_SCOPES that a token's granted `scope` string lacks ([] when it has them all or Spotify didn't say). */
export function missingSpotifyScopes(granted: string | null | undefined): string[] {
  if (granted == null) return [];
  const have = new Set(granted.split(/\s+/).filter(Boolean));
  return SPOTIFY_SCOPES.filter((s) => !have.has(s));
}

export class SpotifyError extends Error {
  /** needsSignIn: the sign-in lacks a permission this version asks for, so the user must sign in again. */
  constructor(message: string, readonly status: number, readonly needsSignIn = false) { super(message); }
}

interface SpImage { url: string; width?: number | null; height?: number | null }
interface SpArtist { id?: string; name: string }
interface SpAlbum { id: string; name: string; artists: SpArtist[]; images?: SpImage[]; release_date?: string; total_tracks?: number; album_type?: string }
export interface SpTrack {
  id: string | null; name: string; artists: SpArtist[]; album?: SpAlbum; duration_ms: number;
  track_number?: number; disc_number?: number; is_local?: boolean; type?: string; is_playable?: boolean;
}

/** A Spotify song with the cover we show for it (search results aren't in the library). */
export interface SpotifySong { track: Track; artworkUrl: string | null }
export interface SpotifyAlbum { id: string; title: string; artist: string; year: number | null; trackCount: number | null; artworkUrl: string | null }
export interface SpotifyPlaylist { id: string; name: string; snapshotId: string; trackCount: number; artworkUrl: string | null }
export interface SpotifyPage<T> { items: T[]; next: number | null; total: number }

/** Mid-sized cover (~300 px) if there is one. */
export function pickImage(images: SpImage[] | undefined | null, want = 300): string | null {
  if (!images?.length) return null;
  const sized = images.filter((i) => i.width);
  if (!sized.length) return images[0].url;
  return [...sized].sort((a, b) => Math.abs((a.width ?? 0) - want) - Math.abs((b.width ?? 0) - want))[0].url;
}

const yearOf = (d: string | undefined) => (d ? Number(d.slice(0, 4)) || null : null);

export function spotifyToTrack(t: SpTrack, album?: SpAlbum): Track | null {
  const al = t.album ?? album;
  if (!t.id || t.is_local || (t.type && t.type !== 'track')) return null; // local files and podcast episodes can't be played by id
  const artist = t.artists.map((a) => a.name).filter(Boolean).join(', ') || 'Unknown artist';
  return {
    id: `${SPOTIFY_PROVIDER}:${t.id}`,
    providerId: SPOTIFY_PROVIDER,
    sourceId: t.id,
    kind: 'streaming',
    title: t.name || 'Untitled',
    artist,
    album: al?.name || t.name || 'Unknown album',
    albumArtist: al?.artists?.[0]?.name || t.artists[0]?.name || null,
    trackNo: t.track_number ?? null,
    discNo: t.disc_number ?? null,
    year: yearOf(al?.release_date),
    genre: null,
    durationSec: t.duration_ms ? Math.round(t.duration_ms / 1000) : null,
    hasArtwork: Boolean(al?.images?.length),
    format: 'spotify',
  };
}

function toSong(t: SpTrack, album?: SpAlbum): SpotifySong | null {
  const track = spotifyToTrack(t, album);
  return track ? { track, artworkUrl: pickImage((t.album ?? album)?.images) } : null;
}

function toAlbum(a: SpAlbum): SpotifyAlbum {
  return { id: a.id, title: a.name, artist: a.artists.map((x) => x.name).join(', '), year: yearOf(a.release_date), trackCount: a.total_tracks ?? null, artworkUrl: pickImage(a.images) };
}

export interface SpotifyConfig {
  /** Current access token (refreshing it is the caller's job); null = not signed in. */
  token: () => Promise<string | null>;
  baseUrl?: string;
  market?: string;
  /** Called with every request error before it is thrown. */
  onError?: (e: SpotifyError) => void | Promise<void>;
}

export class SpotifyClient {
  private base: string;
  constructor(private cfg: SpotifyConfig, private fetchFn: typeof fetch = (...a) => fetch(...a)) {
    this.base = (cfg.baseUrl ?? 'https://api.spotify.com/v1').replace(/\/$/, '');
  }

  /**
   * Largest page size Spotify accepts from this app. Apps in development mode get smaller limits (search: 10), so a
   * refused size drops this to 10 and the request is sent again.
   */
  private maxLimit = 50;

  private async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const send = () => this.request<T>(path, typeof params.limit === 'number' ? { ...params, limit: Math.min(params.limit, this.maxLimit) } : params);
    try {
      try { return await send(); } catch (e) {
        if (!(e instanceof SpotifyError && e.status === 400 && /limit/i.test(e.message) && typeof params.limit === 'number' && this.maxLimit > 10)) throw e;
        this.maxLimit = 10;
        return await send();
      }
    } catch (e) {
      if (e instanceof SpotifyError) await this.cfg.onError?.(e);
      throw e;
    }
  }

  private async request<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
    const token = await this.cfg.token();
    if (!token) throw new SpotifyError('Connect your Spotify account in Settings first', 401);
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    let res: Response;
    try {
      res = await this.fetchFn(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      throw new SpotifyError("Couldn't reach Spotify. Check your connection.", 0);
    }
    if (!res.ok) {
      let msg = '';
      try { msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? ''; } catch { /* not JSON */ }
      if (res.status === 401) throw new SpotifyError('Your Spotify sign-in expired. Connect again in Settings.', 401);
      if (res.status === 403 && /scope/i.test(msg)) throw new SpotifyError(SPOTIFY_REAUTH_MESSAGE, 403, true);
      if (res.status === 403 && isSpotifyNotAdded(msg)) throw new SpotifyError(SPOTIFY_NOT_ADDED_MESSAGE, 403);
      if (res.status === 403) throw new SpotifyError(msg ? `Spotify refused: ${msg}` : 'Spotify refused the request (is your account added to the app in the Spotify dashboard?)', 403);
      if (res.status === 429) throw new SpotifyError('Spotify says too many requests. Try again in a minute.', 429);
      throw new SpotifyError(msg || `Spotify error ${res.status}`, res.status);
    }
    return res.json() as Promise<T>;
  }

  private market() { return this.cfg.market ?? 'from_token'; }

  async searchSongs(query: string, offset = 0, limit = SPOTIFY_SEARCH_LIMIT): Promise<SpotifyPage<SpotifySong>> {
    const r = await this.get<{ tracks: { items: SpTrack[]; total: number; next: string | null } }>('/search', { q: query, type: 'track', limit, offset, market: this.market() });
    const items = r.tracks.items.map((t) => toSong(t)).filter((s): s is SpotifySong => s !== null);
    return { items, total: r.tracks.total, next: r.tracks.next ? offset + limit : null };
  }

  async searchAlbums(query: string, offset = 0, limit = SPOTIFY_SEARCH_LIMIT): Promise<SpotifyPage<SpotifyAlbum>> {
    const r = await this.get<{ albums: { items: SpAlbum[]; total: number; next: string | null } }>('/search', { q: query, type: 'album', limit, offset, market: this.market() });
    return { items: r.albums.items.filter(Boolean).map(toAlbum), total: r.albums.total, next: r.albums.next ? offset + limit : null };
  }

  /** Every song of an album, in order. */
  async albumSongs(albumId: string): Promise<SpotifySong[]> {
    const album = await this.get<SpAlbum & { tracks: { items: SpTrack[]; next: string | null } }>(`/albums/${encodeURIComponent(albumId)}`, { market: this.market() });
    const items = [...album.tracks.items];
    for (let next = album.tracks.next; next;) {
      const p = await this.get<{ items: SpTrack[]; next: string | null }>(`/albums/${encodeURIComponent(albumId)}/tracks`, { limit: 50, offset: items.length, market: this.market() });
      items.push(...p.items);
      next = p.items.length ? p.next : null;
    }
    return items.map((t) => toSong(t, album)).filter((s): s is SpotifySong => s !== null);
  }

  /** The user's Liked Songs, newest first. */
  async likedSongs(onProgress?: (n: number, total: number) => void): Promise<SpotifySong[]> {
    const out: SpotifySong[] = [];
    for (let offset = 0; ;) {
      const p = await this.get<{ items: { track: SpTrack | null }[]; next: string | null; total: number }>('/me/tracks', { limit: 50, offset, market: this.market() });
      for (const it of p.items) { const s = it.track && toSong(it.track); if (s) out.push(s); }
      offset += p.items.length;
      onProgress?.(Math.min(offset, p.total), p.total);
      if (!p.next || !p.items.length) return out;
    }
  }

  /** Playlists the user owns or follows. */
  /** How many Liked Songs the user has (one small request). */
  async likedCount(): Promise<number> {
    const p = await this.get<{ total: number }>('/me/tracks', { limit: 1 });
    return p.total ?? 0;
  }

  async playlists(): Promise<SpotifyPlaylist[]> {
    const out: SpotifyPlaylist[] = [];
    for (let offset = 0; ;) {
      type P = { id: string; name: string; snapshot_id: string; images?: SpImage[] | null; tracks?: { total: number }; items?: { total: number } } | null;
      const p = await this.get<{ items: P[]; next: string | null }>('/me/playlists', { limit: 50, offset });
      for (const pl of p.items) if (pl) out.push({ id: pl.id, name: pl.name, snapshotId: pl.snapshot_id, trackCount: pl.tracks?.total ?? pl.items?.total ?? 0, artworkUrl: pickImage(pl.images) });
      offset += p.items.length;
      if (!p.next || !p.items.length) return out;
    }
  }

  /**
   * A playlist's songs in order (episodes and local files are left out). Asks Spotify's newer `/items` address first and
   * falls back to `/tracks`. Spotify refuses apps in development mode some playlists (usually ones made by Spotify, like
   * Daily Mix or Discover Weekly): that's a SpotifyError with status 403 and a plain message.
   */
  async playlistSongs(playlistId: string): Promise<SpotifySong[]> {
    let last: unknown = null;
    for (const kind of ['items', 'tracks'] as const) {
      try { return await this.playlistPages(playlistId, kind); } catch (e) {
        if (!(e instanceof SpotifyError) || (e.status !== 403 && e.status !== 404)) throw e;
        last = e;
      }
    }
    throw new SpotifyError(`Spotify doesn't let this app read this playlist (${(last as SpotifyError).message}). This usually happens with playlists made by Spotify, like Daily Mix or Discover Weekly.`, 403);
  }

  private async playlistPages(playlistId: string, kind: 'items' | 'tracks'): Promise<SpotifySong[]> {
    const out: SpotifySong[] = [];
    for (let offset = 0; ;) {
      const p = await this.get<{ items: { track?: SpTrack | null; item?: SpTrack | null }[]; next: string | null }>(`/playlists/${encodeURIComponent(playlistId)}/${kind}`, { limit: 100, offset, market: this.market() });
      for (const it of p.items) { const t = it.track ?? it.item; const s = t && toSong(t); if (s) out.push(s); }
      offset += p.items.length;
      if (!p.next || !p.items.length) return out;
    }
  }

  async me(): Promise<{ id: string; name: string; product: string | null }> {
    const r = await this.get<{ id: string; display_name?: string | null; product?: string }>('/me');
    return { id: r.id, name: r.display_name || r.id, product: r.product ?? null };
  }
}

// ---------- sign-in (Authorization Code with PKCE; no client secret) ----------

export const SPOTIFY_REDIRECT_URI = 'unifiedplayer://spotify-callback';

/** Shown when Spotify refuses an account that isn't in the app's User Management (development mode, max 25 people). */
export const SPOTIFY_NOT_ADDED_MESSAGE =
  "Spotify won't let this account use the app yet. In the Spotify dashboard, open your Tunebridge app › User Management and add your name and the email address of your Spotify account (up to 25 people), then sign in again.";

/** Spotify's wording when an account isn't added to a development-mode app. */
export function isSpotifyNotAdded(message: string): boolean {
  return /not (been )?registered|developer dashboard|user management|not.*allowlist/i.test(message);
}

export interface ClientIdCheck {
  /** The ID with spaces and invisible characters taken out (what would be saved). */
  clean: string;
  ok: boolean;
  /** A plain sentence on what's wrong, or null when it's fine (or still empty). */
  problem: string | null;
}

/**
 * Checks a pasted Spotify client ID as it's typed: removes spaces/line breaks/invisible characters, picks the ID out of
 * a longer paste ("Client ID 1234…"), and says plainly what's wrong otherwise.
 */
export function checkSpotifyClientId(raw: string): ClientIdCheck {
  const squeezed = raw.replace(/[\s\u200b-\u200d\ufeff]+/g, '');
  if (!squeezed) return { clean: '', ok: false, problem: null };
  const found = raw.match(/\b[0-9a-f]{32}\b/i);
  if (/^[0-9a-f]{32}$/i.test(squeezed)) return { clean: squeezed.toLowerCase(), ok: true, problem: null };
  if (found && !/^[0-9a-f]+$/i.test(squeezed)) return { clean: found[0].toLowerCase(), ok: true, problem: null };
  if (/:\/\//.test(squeezed)) return { clean: squeezed, ok: false, problem: "That's a web or redirect address, not the Client ID. In the dashboard, open your app's Settings and copy the code under Client ID." };
  if (/^[0-9a-f]+$/i.test(squeezed)) {
    if (squeezed.length < 32) return { clean: squeezed, ok: false, problem: `Too short: ${squeezed.length} of 32 characters. Copy the whole Client ID.` };
    return { clean: squeezed, ok: false, problem: `Too long: ${squeezed.length} characters instead of 32. Copy only the Client ID.` };
  }
  return { clean: squeezed, ok: false, problem: 'A Client ID has only the numbers 0–9 and the letters a–f. Copy it from your app\'s Settings in the Spotify dashboard.' };
}

export function spotifyAuthorizeUrl(o: { clientId: string; redirectUri: string; challenge: string; state: string; scopes?: string[] }): string {
  const u = new URL('https://accounts.spotify.com/authorize');
  u.search = new URLSearchParams({
    client_id: o.clientId, response_type: 'code', redirect_uri: o.redirectUri,
    code_challenge_method: 'S256', code_challenge: o.challenge, state: o.state, scope: (o.scopes ?? SPOTIFY_SCOPES).join(' '),
  }).toString();
  return u.toString();
}

export interface SpotifyTokens { accessToken: string; refreshToken: string | null; expiresAt: number; scope: string | null }

/** POST to the token endpoint (code exchange or refresh). */
export async function spotifyTokenRequest(body: Record<string, string>, now: number, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<SpotifyTokens> {
  let res: Response;
  try {
    res = await fetchFn('https://accounts.spotify.com/api/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString(),
    });
  } catch {
    throw new SpotifyError("Couldn't reach Spotify. Check your connection.", 0);
  }
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) {
    const why = j.error_description || j.error || `error ${res.status}`;
    throw new SpotifyError(j.error === 'invalid_grant' ? 'Spotify sign-in expired. Connect again in Settings.' : `Spotify sign-in failed: ${why}`, res.status || 400);
  }
  return { accessToken: j.access_token, refreshToken: j.refresh_token ?? null, expiresAt: now + (j.expires_in ?? 3600) * 1000, scope: j.scope ?? null };
}
