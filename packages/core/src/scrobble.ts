import { md5 } from './md5';
import { lyricsQuery } from './lyrics';

/**
 * Scrobbling to Last.fm, ListenBrainz and Libre.fm. Plays are counted by core stats' Last.fm rule, queued on the device
 * and sent in batches, so plays made offline go out later (Last.fm takes plays up to 14 days old).
 */
export type ScrobbleService = 'lastfm' | 'listenbrainz' | 'librefm';
export const SCROBBLE_SERVICES: ScrobbleService[] = ['lastfm', 'listenbrainz', 'librefm'];

export interface Scrobble {
  /** Unique per play. */
  id: string;
  artist: string;
  track: string;
  album: string | null;
  albumArtist: string | null;
  durationSec: number | null;
  /** When the song started, seconds since 1970 (UTC). */
  timestamp: number;
  /** Services still to send it to. */
  pending: ScrobbleService[];
}

export const LASTFM_API = 'https://ws.audioscrobbler.com/2.0/';
export const LASTFM_AUTH_URL = 'https://www.last.fm/api/auth/';
export const LISTENBRAINZ_API = 'https://api.listenbrainz.org';
/** Libre.fm (GNU FM) speaks Last.fm's API 2.0, with the same browser sign-in. */
export const LIBREFM_API = 'https://libre.fm/2.0/';
export const LIBREFM_AUTH_URL = 'https://libre.fm/api/auth/';
/**
 * Libre.fm has no API-key registration: any 32-character key and secret are taken. These identify Tunebridge; they
 * aren't secret and give no access by themselves (the user's own sign-in in the browser does).
 */
export const LIBREFM_APP_KEY = '7e2a8d1b5c9f4e3a6b0d2c8f1a5e9b37';
export const LIBREFM_APP_SECRET = '3c9e5a1f7b2d8e4c6a0f9b3d5e1c7a28';
/** Last.fm refuses older plays. */
export const LASTFM_MAX_AGE_SEC = 14 * 86_400;
export const LASTFM_BATCH = 50;
export const LISTENBRAINZ_BATCH = 100;
/** The queue keeps at most this many plays (oldest dropped). */
export const SCROBBLE_QUEUE_MAX = 3000;

/** A song made ready for scrobbling: YouTube's "Artist - Title (Official Video)" cleaned up like for lyrics. */
export function makeScrobble(
  t: { title: string; artist: string; album?: string | null; albumArtist?: string | null; durationSec?: number | null },
  startedAtMs: number, pending: ScrobbleService[], youtube = false,
): Scrobble | null {
  const q = youtube ? lyricsQuery(t) : { title: t.title, artist: t.artist, album: t.album ?? null };
  const track = q.title.trim();
  const artist = q.artist.trim();
  if (!track || !artist || /^unknown artist$/i.test(artist) || !pending.length) return null;
  const timestamp = Math.floor(startedAtMs / 1000);
  return {
    id: `${timestamp}-${Math.random().toString(36).slice(2, 10)}`,
    artist, track,
    album: youtube ? null : (t.album?.trim() || null),
    albumArtist: youtube ? null : (t.albumArtist?.trim() || null),
    durationSec: t.durationSec && t.durationSec > 0 ? Math.round(t.durationSec) : null,
    timestamp,
    pending: [...new Set(pending)],
  };
}

export function cleanScrobbleQueue(data: unknown): Scrobble[] {
  if (!Array.isArray(data)) return [];
  const out = data.filter((s): s is Scrobble => !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.track === 'string'
    && typeof s.artist === 'string' && Number.isFinite(s.timestamp) && Array.isArray(s.pending))
    .map((s) => ({ ...s, pending: s.pending.filter((p) => (SCROBBLE_SERVICES as string[]).includes(p)) }))
    .filter((s) => s.pending.length > 0);
  return out.length > SCROBBLE_QUEUE_MAX ? out.slice(out.length - SCROBBLE_QUEUE_MAX) : out;
}

/** Why a send failed: retry later (offline, service down), or the sign-in no longer works. */
export class ScrobbleError extends Error {
  constructor(message: string, readonly kind: 'retry' | 'auth' | 'rejected', readonly code?: number) { super(message); }
}

type Fetch = typeof fetch;

// ---------- Last.fm ----------

/** Last.fm's api_sig: the parameters sorted by name, name+value joined, then the shared secret, md5'd. */
export function lastfmSignature(params: Record<string, string>, secret: string): string {
  const s = Object.keys(params).filter((k) => k !== 'format' && k !== 'callback').sort()
    .map((k) => k + params[k]).join('');
  return md5(s + secret);
}

export class LastfmClient {
  constructor(private cfg: { apiKey: string; secret: string; base?: string; authBase?: string; name?: string }, private fetchFn: Fetch = fetch) {}

  private get name() { return this.cfg.name ?? 'Last.fm'; }

  private async call(method: string, params: Record<string, string>, opts: { sign?: boolean; post?: boolean } = {}): Promise<any> {
    const p: Record<string, string> = { ...params, method, api_key: this.cfg.apiKey };
    if (opts.sign) p.api_sig = lastfmSignature(p, this.cfg.secret); // md5 hashes the UTF-8 bytes, as Last.fm signs
    p.format = 'json';
    const body = new URLSearchParams(p);
    let res: Response;
    try {
      // Called unbound: window.fetch throws "Illegal invocation" when called as a method of another object.
      const f = this.fetchFn;
      res = opts.post
        ? await f(this.cfg.base ?? LASTFM_API, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() })
        : await f(`${this.cfg.base ?? LASTFM_API}?${body}`);
    } catch (e) {
      throw new ScrobbleError(`Couldn't reach ${this.name} (${(e as Error).message})`, 'retry');
    }
    let data: any = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (data?.error) {
      const code = Number(data.error);
      const msg = `${this.name}: ${data.message ?? `error ${code}`}`;
      // 9 invalid session, 4/14/15 token problems, 10/26 bad key, 13 bad signature (wrong secret).
      if ([4, 9, 10, 13, 14, 15, 26].includes(code)) throw new ScrobbleError(msg, 'auth', code);
      if ([11, 16, 29].includes(code)) throw new ScrobbleError(msg, 'retry', code);
      throw new ScrobbleError(msg, 'rejected', code);
    }
    if (!res.ok) throw new ScrobbleError(`${this.name} answered ${res.status}`, res.status >= 500 || res.status === 429 ? 'retry' : 'rejected');
    return data;
  }

  /** Step 1 of signing in: a token the user then allows in the browser. */
  async getToken(): Promise<string> {
    const d = await this.call('auth.getToken', {}, { sign: true });
    if (!d?.token) throw new ScrobbleError(`${this.name} sent no token`, 'rejected');
    return d.token;
  }

  authUrl(token: string) { return `${this.cfg.authBase ?? LASTFM_AUTH_URL}?api_key=${encodeURIComponent(this.cfg.apiKey)}&token=${encodeURIComponent(token)}`; }

  /** Step 2, after the user allowed it: the session key (never expires) and user name. Error 14 = not allowed yet. */
  async getSession(token: string): Promise<{ name: string; key: string }> {
    const d = await this.call('auth.getSession', { token }, { sign: true });
    const s = d?.session;
    if (!s?.key) throw new ScrobbleError(`${this.name} sent no session`, 'rejected');
    return { name: String(s.name ?? ''), key: String(s.key) };
  }

  /** Sends up to 50 plays. Plays Last.fm ignores (e.g. too old) count as sent. */
  async scrobble(sessionKey: string, plays: Scrobble[]): Promise<void> {
    const p: Record<string, string> = { sk: sessionKey };
    plays.slice(0, LASTFM_BATCH).forEach((s, i) => {
      p[`artist[${i}]`] = s.artist;
      p[`track[${i}]`] = s.track;
      p[`timestamp[${i}]`] = String(s.timestamp);
      if (s.album) p[`album[${i}]`] = s.album;
      if (s.albumArtist) p[`albumArtist[${i}]`] = s.albumArtist;
      if (s.durationSec) p[`duration[${i}]`] = String(s.durationSec);
    });
    await this.call('track.scrobble', p, { sign: true, post: true });
  }
}

// ---------- ListenBrainz ----------

export class ListenBrainzClient {
  constructor(private cfg: { token: string; base?: string }, private fetchFn: Fetch = fetch) {}

  private async req(path: string, body?: unknown): Promise<any> {
    let res: Response;
    try {
      const f = this.fetchFn;
      res = await f(`${this.cfg.base ?? LISTENBRAINZ_API}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Token ${this.cfg.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new ScrobbleError(`Couldn't reach ListenBrainz (${(e as Error).message})`, 'retry');
    }
    let data: any = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (res.status === 401) throw new ScrobbleError('ListenBrainz: the user token isn\'t valid', 'auth');
    if (res.status === 429 || res.status >= 500) throw new ScrobbleError(`ListenBrainz answered ${res.status}`, 'retry');
    if (!res.ok) throw new ScrobbleError(`ListenBrainz: ${data?.error ?? `answered ${res.status}`}`, 'rejected');
    return data;
  }

  /** The user name the token belongs to; throws if the token isn't valid. */
  async validate(): Promise<string> {
    const d = await this.req('/1/validate-token');
    if (!d?.valid) throw new ScrobbleError('ListenBrainz: the user token isn\'t valid', 'auth');
    return String(d.user_name ?? '');
  }

  async submit(plays: Scrobble[]): Promise<void> {
    const list = plays.slice(0, LISTENBRAINZ_BATCH);
    await this.req('/1/submit-listens', {
      listen_type: list.length === 1 ? 'single' : 'import',
      payload: list.map((s) => ({
        listened_at: s.timestamp,
        track_metadata: {
          artist_name: s.artist,
          track_name: s.track,
          ...(s.album ? { release_name: s.album } : {}),
          additional_info: {
            submission_client: 'Tunebridge',
            ...(s.durationSec ? { duration_ms: s.durationSec * 1000 } : {}),
          },
        },
      })),
    });
  }
}

// ---------- the queue ----------

export interface ScrobbleSenders {
  lastfm?: (plays: Scrobble[]) => Promise<void>;
  listenbrainz?: (plays: Scrobble[]) => Promise<void>;
  librefm?: (plays: Scrobble[]) => Promise<void>;
}

export interface FlushResult {
  queue: Scrobble[];
  sent: Partial<Record<ScrobbleService, number>>;
  /** Services whose sign-in stopped working (their pending plays are dropped). */
  signedOut: ScrobbleService[];
  /** The first error that made a service stop for now. */
  error: string | null;
}

/**
 * Sends what's pending to each service that has a sender, oldest first, in batches. A "retry" error stops that
 * service until next time; "auth" drops its pending plays (the user has to sign in again); "rejected" drops that
 * batch so one bad play can't block the rest. Plays too old for Last.fm are dropped for Last.fm.
 */
export async function flushScrobbles(queue: readonly Scrobble[], senders: ScrobbleSenders, nowSec: number): Promise<FlushResult> {
  let q = queue.map((s) => ({ ...s, pending: [...s.pending] }));
  const sent: FlushResult['sent'] = {};
  const signedOut: ScrobbleService[] = [];
  let error: string | null = null;
  const drop = (svc: ScrobbleService, ids: Set<string>) => {
    for (const s of q) if (ids.has(s.id)) s.pending = s.pending.filter((p) => p !== svc);
  };
  for (const svc of SCROBBLE_SERVICES) {
    const send = senders[svc];
    if (!send) continue;
    if (svc === 'lastfm') drop(svc, new Set(q.filter((s) => s.timestamp < nowSec - LASTFM_MAX_AGE_SEC).map((s) => s.id)));
    const batch = svc === 'listenbrainz' ? LISTENBRAINZ_BATCH : LASTFM_BATCH;
    for (;;) {
      const todo = q.filter((s) => s.pending.includes(svc)).sort((a, b) => a.timestamp - b.timestamp).slice(0, batch);
      if (!todo.length) break;
      try {
        await send(todo);
        sent[svc] = (sent[svc] ?? 0) + todo.length;
        drop(svc, new Set(todo.map((s) => s.id)));
      } catch (e) {
        const kind = e instanceof ScrobbleError ? e.kind : 'retry';
        error ??= e instanceof Error ? e.message : String(e);
        if (kind === 'retry') break;
        if (kind === 'auth') { signedOut.push(svc); drop(svc, new Set(q.map((s) => s.id))); break; }
        drop(svc, new Set(todo.map((s) => s.id)));
      }
    }
  }
  q = q.filter((s) => s.pending.length > 0);
  return { queue: q, sent, signedOut, error };
}

/** A Libre.fm client: Last.fm's client pointed at libre.fm with Tunebridge's own key. */
export function librefmClient(fetchFn: Fetch = fetch, base?: string) {
  return new LastfmClient({ apiKey: LIBREFM_APP_KEY, secret: LIBREFM_APP_SECRET, base: base ?? LIBREFM_API, authBase: base ? `${base.replace(/\/2\.0\/?$/, '')}/api/auth/` : LIBREFM_AUTH_URL, name: 'Libre.fm' }, fetchFn);
}
