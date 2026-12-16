import { artistInfoKey, CachedArtistLookup, type LookupAnswer } from './artistInfo';

/** "Fans also like": artists Deezer relates to one artist, and a few popular songs of theirs. */
export interface SimilarArtist { name: string; picture: string | null; fans: number | null }
export interface SimilarSong { title: string; artist: string; album: string | null; cover: string | null; durationSec: number | null }
export interface SimilarMusic { artist: string; artists: SimilarArtist[]; songs: SimilarSong[] }
export type SimilarAnswer = LookupAnswer<SimilarMusic>;

export const DEEZER_URL = 'https://api.deezer.com';

export interface DeezerClientOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Related artists to show (Deezer gives up to 20). */
  artists?: number;
  /** Related artists whose top songs are read, and songs per artist. */
  songArtists?: number;
  songsPerArtist?: number;
}

interface DzArtist { id?: number; name?: string; picture_medium?: string; picture_big?: string; nb_fan?: number }
interface DzTrack { title?: string; duration?: number; artist?: { name?: string }; album?: { title?: string; cover_medium?: string } }
interface DzList<T> { data?: T[]; error?: { type?: string; message?: string; code?: number } }

const plain = (s: string) => artistInfoKey(s).replace(/^the /, '');

export class DeezerError extends Error {}

/**
 * Deezer's free public API (no key, no account): finds the artist by exact name (case, accents, punctuation and "The"
 * aside; else nothing), then its related artists and the top songs of the first few. Deezer answers errors with status
 * 200 and an `error` object, which this turns into a DeezerError; null = artist not found.
 */
export class DeezerClient {
  private readonly fetch: typeof fetch;
  private readonly base: string;
  constructor(private o: DeezerClientOptions = {}) {
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.base = (o.baseUrl ?? DEEZER_URL).replace(/\/$/, '');
  }

  async find(name: string): Promise<SimilarMusic | null> {
    const q = name.trim();
    if (!q) return null;
    const found = await this.get<DzArtist>(`/search/artist?q=${encodeURIComponent(q)}&limit=10`);
    const want = plain(q);
    const me = found.find((a) => a.id != null && a.name && plain(a.name) === want);
    if (!me) return null;
    const related = (await this.get<DzArtist>(`/artist/${me.id}/related?limit=${this.o.artists ?? 12}`))
      .filter((a) => a.id != null && a.name && plain(a.name) !== want)
      .slice(0, this.o.artists ?? 12);
    const songs: SimilarSong[] = [];
    const per = this.o.songsPerArtist ?? 2;
    const tops = await Promise.all(related.slice(0, this.o.songArtists ?? 5).map((a) =>
      this.get<DzTrack>(`/artist/${a.id}/top?limit=${per}`).catch(() => [] as DzTrack[])));
    // One song of each artist first, then the second ones, so the list mixes artists.
    for (let round = 0; round < per; round++) {
      for (const list of tops) {
        const t = list[round];
        if (!t?.title) continue;
        songs.push({ title: t.title, artist: t.artist?.name ?? '', album: t.album?.title ?? null, cover: t.album?.cover_medium ?? null, durationSec: t.duration ?? null });
      }
    }
    return {
      artist: me.name!,
      artists: related.map((a) => ({ name: a.name!, picture: a.picture_medium ?? a.picture_big ?? null, fans: a.nb_fan ?? null })),
      songs,
    };
  }

  private async get<T>(path: string): Promise<T[]> {
    let res: Response;
    try { res = await this.fetch(`${this.base}${path}`); }
    catch (e) { throw new DeezerError(`Couldn't reach Deezer: ${(e as Error).message}`); }
    if (!res.ok) throw new DeezerError(`Deezer error ${res.status}`);
    const body = (await res.json()) as DzList<T>;
    if (body.error) throw new DeezerError(`Deezer: ${body.error.message ?? body.error.type ?? 'error'}`);
    return body.data ?? [];
  }
}

/** Similar music with the shared 30-day cache. */
export class SimilarService extends CachedArtistLookup<SimilarMusic> {}
