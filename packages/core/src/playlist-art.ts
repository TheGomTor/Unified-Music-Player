import type { Track } from './track';
import { albumArtistOf, albumKey } from './browse';
import { normalizeText } from './catalog';

export const PLAYLIST_ART_TILES = 4;

/** Generated playlist cover: up to 4 cover songs (from different albums) of the playlist's most common genre. */
export interface PlaylistArt {
  /** Most common genre among the playlist's songs (null when none are tagged). */
  genre: string | null;
  /** Songs whose covers make the art, in playlist order: 4 → a 2×2 mosaic, 1–3 → the first one, 0 → no art. */
  covers: Track[];
}

/** First genre of a tag like "Rock; Pop" or "Rock/Pop". */
function mainGenre(g: string | null | undefined): string | null {
  const first = g?.split(/[;,/|]/)[0]?.trim();
  return first ? first : null;
}

/**
 * Pick the songs whose covers make a playlist's art. The playlist's most prominent genre (most songs;
 * a tie goes to the genre that appears first) decides which songs count; if none of those have a
 * cover, or no song has a genre, every song counts. Then the first songs with a cover from different
 * albums, in playlist order.
 */
export function playlistArt(tracks: readonly (Track | null | undefined)[], hasArt: (t: Track) => boolean = (t) => t.hasArtwork): PlaylistArt {
  const songs = tracks.filter((t): t is Track => Boolean(t));
  const counts = new Map<string, { name: string; n: number; first: number }>();
  songs.forEach((t, i) => {
    const g = mainGenre(t.genre);
    if (!g) return;
    const k = normalizeText(g);
    const c = counts.get(k);
    if (c) c.n++; else counts.set(k, { name: g, n: 1, first: i });
  });
  let top: { key: string; name: string } | null = null;
  let best = { n: 0, first: Infinity };
  for (const [key, c] of counts) {
    if (c.n > best.n || (c.n === best.n && c.first < best.first)) { top = { key, name: c.name }; best = c; }
  }
  const pick = (pool: Track[]) => {
    const seen = new Set<string>();
    const out: Track[] = [];
    for (const t of pool) {
      if (!hasArt(t)) continue;
      const k = albumKey(albumArtistOf(t), t.album);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
      if (out.length === PLAYLIST_ART_TILES) break;
    }
    return out;
  };
  const inGenre = top ? songs.filter((t) => { const g = mainGenre(t.genre); return g !== null && normalizeText(g) === top!.key; }) : [];
  const covers = inGenre.length ? pick(inGenre) : [];
  return { genre: top?.name ?? null, covers: covers.length ? covers : pick(songs) };
}
