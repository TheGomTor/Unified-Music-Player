import type { Track } from './track';

/**
 * Plex for the phone. Environment-agnostic: `fetch` is injected.
 *
 * Sign-in is Plex's PIN flow: plex.tv hands out a short code, the user enters it at plex.tv/link,
 * and polling the PIN returns the account token. No password ever goes through Tunebridge.
 * Servers come from `plex.tv/api/v2/resources` with their own access token and the addresses
 * Plex knows for them (home network, remote, relay); the first one that answers is used.
 */
export const PLEX_TV = 'https://plex.tv';
export const PLEX_PRODUCT = 'Tunebridge';

export interface PlexIdentity { clientId: string; product?: string; version?: string; device?: string }

export class PlexError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message); }
}

export function plexHeaders(id: PlexIdentity, token?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: 'application/json',
    'X-Plex-Client-Identifier': id.clientId,
    'X-Plex-Product': id.product ?? PLEX_PRODUCT,
    'X-Plex-Version': id.version ?? '1.0',
    'X-Plex-Device': id.device ?? 'Android',
    'X-Plex-Platform': 'Android',
  };
  if (token) h['X-Plex-Token'] = token;
  return h;
}

type Fetch = typeof fetch;
const defaultFetch: Fetch = (...a) => globalThis.fetch(...a);
const timeout = (ms: number) => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined);

async function plexJson(fetchImpl: Fetch, url: string, init: RequestInit, what: string, ms = 20000): Promise<any> {
  let res: Response;
  try { res = await fetchImpl(url, { ...init, signal: timeout(ms) }); } catch (e) {
    throw new PlexError(`${what}: can't reach ${new URL(url).host} (${(e as Error).message})`, 503);
  }
  if (res.status === 401) throw new PlexError('Plex refused the sign-in (it was signed out or revoked) — sign in again', 401);
  if (!res.ok) throw new PlexError(`${what}: Plex answered HTTP ${res.status}`, res.status === 404 ? 404 : 502);
  try { return await res.json(); } catch { throw new PlexError(`${what}: unexpected answer from Plex`); }
}

export interface PlexPin { id: number; code: string; expiresAt: string | null }

/** A new 4-character code to enter at plex.tv/link. */
export async function plexCreatePin(id: PlexIdentity, fetchImpl: Fetch = defaultFetch, base = PLEX_TV): Promise<PlexPin> {
  const b = await plexJson(fetchImpl, `${base}/api/v2/pins?strong=false`, { method: 'POST', headers: plexHeaders(id) }, 'Plex sign-in');
  if (!b?.id || !b?.code) throw new PlexError('Plex didn\'t return a sign-in code');
  return { id: Number(b.id), code: String(b.code), expiresAt: b.expiresAt ? String(b.expiresAt) : null };
}

/** The account token once the code was entered, null while waiting; throws once the code expired. */
export async function plexCheckPin(id: PlexIdentity, pinId: number, fetchImpl: Fetch = defaultFetch, base = PLEX_TV): Promise<string | null> {
  let b: any;
  try { b = await plexJson(fetchImpl, `${base}/api/v2/pins/${pinId}`, { headers: plexHeaders(id) }, 'Plex sign-in'); } catch (e) {
    if ((e as PlexError).statusCode === 404) throw new PlexError('The code expired — start again', 404);
    throw e;
  }
  return b?.authToken ? String(b.authToken) : null;
}

export async function plexAccount(id: PlexIdentity, token: string, fetchImpl: Fetch = defaultFetch, base = PLEX_TV): Promise<{ name: string }> {
  const b = await plexJson(fetchImpl, `${base}/api/v2/user`, { headers: plexHeaders(id, token) }, 'Plex account');
  return { name: String(b?.friendlyName || b?.username || b?.title || 'Plex') };
}

export interface PlexConnection { uri: string; local: boolean; relay: boolean }
export interface PlexServer { id: string; name: string; owned: boolean; accessToken: string; connections: PlexConnection[] }

/** Media servers the account can use, with their access tokens and addresses. */
export async function plexServers(id: PlexIdentity, token: string, fetchImpl: Fetch = defaultFetch, base = PLEX_TV): Promise<PlexServer[]> {
  const b = await plexJson(fetchImpl, `${base}/api/v2/resources?includeHttps=1&includeRelay=1`, { headers: plexHeaders(id, token) }, 'Plex servers');
  return (Array.isArray(b) ? b : [])
    .filter((r: any) => String(r?.provides ?? '').split(',').includes('server') && r.clientIdentifier)
    .map((r: any) => ({
      id: String(r.clientIdentifier),
      name: String(r.name ?? 'Plex server'),
      owned: Boolean(r.owned),
      accessToken: String(r.accessToken || token),
      connections: (r.connections ?? []).filter((c: any) => c?.uri).map((c: any) => ({ uri: String(c.uri).replace(/\/+$/, ''), local: Boolean(c.local), relay: Boolean(c.relay) })),
    }));
}

/** Home network first, then remote, then Plex's (slow, capped) relay. */
export function orderConnections(cs: PlexConnection[]): PlexConnection[] {
  const rank = (c: PlexConnection) => (c.relay ? 2 : c.local ? 0 : 1);
  return [...cs].sort((a, b) => rank(a) - rank(b));
}

/** The first address of the server that answers, or null when none does (away from home without Remote Access). */
export async function plexPickConnection(server: Pick<PlexServer, 'connections' | 'accessToken'>, id: PlexIdentity, fetchImpl: Fetch = defaultFetch, ms = 4000): Promise<string | null> {
  for (const c of orderConnections(server.connections)) {
    try {
      const res = await fetchImpl(`${c.uri}/identity`, { headers: plexHeaders(id, server.accessToken), signal: timeout(ms) });
      if (res.ok) return c.uri;
    } catch { /* try the next address */ }
  }
  return null;
}

export interface PlexLibrary { key: string; title: string }

export interface PlexTrackMeta {
  ratingKey: string; title?: string; grandparentTitle?: string; parentTitle?: string; originalTitle?: string;
  index?: number; parentIndex?: number; year?: number; parentYear?: number; duration?: number;
  thumb?: string; parentThumb?: string; grandparentThumb?: string;
  Genre?: { tag: string }[];
  Media?: { container?: string; audioCodec?: string; Part?: { key?: string; file?: string }[] }[];
}

export type PlexTrackRecord = Omit<Track, 'id' | 'hasArtwork'> & { artworkRef: string | null; uri: string | null };

/** Calls to one server at one address. */
export class PlexServerClient {
  private fetchImpl: Fetch;
  constructor(readonly uri: string, readonly token: string, readonly id: PlexIdentity, fetchImpl?: Fetch) {
    this.fetchImpl = fetchImpl ?? defaultFetch;
  }

  private get<T = any>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const u = new URL(`${this.uri}${path}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    return plexJson(this.fetchImpl, u.toString(), { headers: plexHeaders(this.id, this.token) }, 'Plex server', 30000);
  }

  async musicLibraries(): Promise<PlexLibrary[]> {
    const b = await this.get('/library/sections');
    return (b?.MediaContainer?.Directory ?? []).filter((d: any) => d.type === 'artist').map((d: any) => ({ key: String(d.key), title: String(d.title ?? 'Music') }));
  }

  /** Every song of a music library, a page at a time. */
  async *tracks(libraryKey: string, pageSize = 500): AsyncGenerator<PlexTrackMeta> {
    for (let start = 0; ; start += pageSize) {
      const b = await this.get(`/library/sections/${encodeURIComponent(libraryKey)}/all`, { type: 10, 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': pageSize });
      const mc = b?.MediaContainer ?? {};
      const items: PlexTrackMeta[] = mc.Metadata ?? [];
      for (const t of items) if (t.ratingKey) yield t;
      const total = typeof mc.totalSize === 'number' ? mc.totalSize : null;
      if (items.length < pageSize || (total !== null && start + items.length >= total)) break;
    }
  }
}

export function plexToRecord(serverId: string, t: PlexTrackMeta, providerId = 'plex'): PlexTrackRecord {
  const media = t.Media?.[0];
  const albumArtist = t.grandparentTitle || null;
  return {
    providerId, sourceId: `${serverId}.${t.ratingKey}`, kind: 'streaming',
    title: t.title || 'Untitled',
    artist: t.originalTitle || albumArtist || 'Unknown Artist',
    album: t.parentTitle || 'Unknown Album',
    albumArtist,
    trackNo: t.index ?? null,
    discNo: t.parentIndex ?? null,
    year: t.year ?? t.parentYear ?? null,
    genre: t.Genre?.length ? t.Genre.map((g) => g.tag).join('; ') : null,
    durationSec: t.duration ? Math.round(t.duration / 1000) : null,
    format: (media?.container || media?.audioCodec || '').toLowerCase() || null,
    artworkRef: t.thumb || t.parentThumb || null,
    uri: media?.Part?.[0]?.key ?? null,
  };
}

/** "<server id>.<ratingKey>" → server id. */
export function plexServerOf(sourceId: string): string {
  const i = sourceId.lastIndexOf('.');
  return i > 0 ? sourceId.slice(0, i) : sourceId;
}

export function plexStreamUrl(uri: string, token: string, partKey: string): string {
  return `${uri}${partKey}${partKey.includes('?') ? '&' : '?'}X-Plex-Token=${encodeURIComponent(token)}`;
}

export function plexArtUrl(uri: string, token: string, thumb: string, size = 300): string {
  return `${uri}/photo/:/transcode?width=${size}&height=${size}&minSize=1&upscale=1&url=${encodeURIComponent(thumb)}&X-Plex-Token=${encodeURIComponent(token)}`;
}
