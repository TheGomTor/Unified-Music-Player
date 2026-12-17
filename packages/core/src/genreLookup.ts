import { artistInfoKey } from './artistInfo';
import { cleanGenreTag } from './genreTag';
import { lyricsQuery } from './lyrics';
import { DEEZER_URL, DeezerError } from './similar';

/** What a genre lookup needs of a song. */
export interface GenreSong { title: string; artist: string; album?: string | null; albumArtist?: string | null; providerId?: string }

const plain = (s: string) => artistInfoKey(s).replace(/^the /, '');
/** First named artist: "A feat. B", "A, B", "A & B", "A; B" → "A". */
const firstArtist = (s: string) => s.split(/\s+(?:feat\.?|ft\.?|featuring|with|x)\s+|\s*[;,/]\s*|\s+&\s+/i)[0].trim() || s.trim();
/** Album or song title without "(Deluxe Edition)", "[Remastered 2011]", " - Single" and the like. */
const bare = (s: string) => plain(s.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+(?:single|ep)$/i, ''));

/**
 * The key a looked-up genre is kept under: one per album when the song has a real album, else one per song. Songs
 * without a usable artist (or from DJ-mix sources) get null and aren't looked up.
 */
export function genreLookupKey(t: GenreSong): string | null {
  if (t.providerId === 'mixcloud' || t.providerId === 'radio' || t.providerId === 'podcast') return null;
  const q = lyricsQuery({ title: t.title, artist: t.artist });
  const artist = plain(firstArtist((t.albumArtist && t.albumArtist.trim()) || q.artist));
  if (!artist || /^(?:unknown|unknown artist|various artists?|<unknown>)$/.test(artist)) return null;
  const album = t.album ? bare(t.album) : '';
  if (album && !/^(?:unknown|unknown album|<unknown>)$/.test(album)) return `a:${artist}|${album}`;
  const title = bare(q.title);
  return title ? `s:${plain(firstArtist(q.artist))}|${title}` : null;
}

/** Deezer's genre names, made to suit Library › Genres (where "/" would split one genre in two). */
export function cleanDeezerGenre(name: string | null | undefined): string | null {
  const g = cleanGenreTag(name);
  if (!g) return null;
  const map: Record<string, string> = { 'rap/hip hop': 'Hip-Hop', 'films/games': 'Soundtrack', 'film scores': 'Soundtrack' };
  return map[g.toLowerCase()] ?? g.replace(/\s*\/\s*/g, ' & ');
}

interface DzAlbum { id?: number; title?: string; artist?: { name?: string }; genre_id?: number; genres?: { data?: { name?: string }[] }; error?: { message?: string; type?: string } }
interface DzTrack { title?: string; title_short?: string; artist?: { name?: string }; album?: { id?: number; title?: string } }

/**
 * Finds a song's genre with Deezer's free public API (no key): the album by artist + album title, else the song by
 * artist + title and then its album; the album's first genre. Only exact matches count (case, accents, "The" and
 * bracketed extras aside); null = not found. Errors (network, Deezer's quota) throw DeezerError.
 */
export class DeezerGenreClient {
  private readonly fetch: typeof fetch;
  private readonly base: string;
  constructor(o: { fetch?: typeof fetch; baseUrl?: string } = {}) {
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.base = (o.baseUrl ?? DEEZER_URL).replace(/\/$/, '');
  }

  async find(t: GenreSong): Promise<string | null> {
    const q = lyricsQuery({ title: t.title, artist: t.artist });
    const artist = firstArtist((t.albumArtist && t.albumArtist.trim()) || q.artist);
    const want = plain(artist);
    if (!want) return null;
    const sameArtist = (name?: string) => !!name && plain(firstArtist(name)) === want;
    if (t.album && bare(t.album)) {
      const albums = await this.list<DzAlbum>(`/search/album?q=${encodeURIComponent(`artist:"${artist}" album:"${t.album}"`)}&limit=10`);
      const hit = albums.find((a) => a.id != null && sameArtist(a.artist?.name) && a.title && bare(a.title) === bare(t.album!));
      if (hit) return this.albumGenre(hit.id!);
    }
    const songArtist = firstArtist(q.artist);
    const songs = await this.list<DzTrack>(`/search/track?q=${encodeURIComponent(`artist:"${songArtist}" track:"${q.title}"`)}&limit=10`);
    const wantSong = plain(songArtist), wantTitle = bare(q.title);
    const hit = songs.find((s) => s.album?.id != null && !!s.artist?.name && plain(firstArtist(s.artist.name)) === wantSong
      && [s.title, s.title_short].some((x) => x && bare(x) === wantTitle));
    return hit ? this.albumGenre(hit.album!.id!) : null;
  }

  private async albumGenre(id: number): Promise<string | null> {
    const a = await this.get<DzAlbum>(`/album/${id}`);
    for (const g of a.genres?.data ?? []) { const name = cleanDeezerGenre(g.name); if (name) return name; }
    return null;
  }

  private async list<T>(path: string): Promise<T[]> { return (await this.get<{ data?: T[] }>(path)).data ?? []; }

  private async get<T extends object>(path: string): Promise<T> {
    let res: Response;
    try { res = await this.fetch(`${this.base}${path}`); }
    catch (e) { throw new DeezerError(`Couldn't reach Deezer: ${(e as Error).message}`); }
    if (!res.ok) throw new DeezerError(`Deezer error ${res.status}`);
    const body = (await res.json()) as T & { error?: { message?: string; type?: string; code?: number } };
    if (body.error) {
      // "no data" (800) is Deezer's way of saying not found for an id; anything else is a real error.
      if (body.error.code === 800) return {} as T;
      throw new DeezerError(`Deezer: ${body.error.message ?? body.error.type ?? 'error'}`);
    }
    return body;
  }
}
