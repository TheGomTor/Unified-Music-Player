/**
 * Lyrics: LRC parsing (synced lines), the LRCLIB lookup (lrclib.net, free and open; no key) and
 * cleaning streaming titles for the lookup. Pure apart from the injected fetch.
 */
export interface LyricLine {
  /** Seconds from the start of the song (synced lyrics), or null for plain lyrics. */
  time: number | null;
  text: string;
}
export type LyricsSource = 'file' | 'lrc' | 'lrclib';
export interface Lyrics {
  synced: boolean;
  lines: LyricLine[];
  source: LyricsSource;
  /** LRCLIB says the song has no words. */
  instrumental?: boolean;
}

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META = /^\[(ar|ti|al|au|by|length|re|ve|offset|#)\s*:[^\]]*\]\s*$/i;

/** Parses LRC (`[mm:ss.xx] line`, several stamps per line, `[offset:±ms]`) or plain text. Null for empty text. */
export function parseLyrics(text: string | null | undefined, source: LyricsSource): Lyrics | null {
  if (!text || !text.trim()) return null;
  const raw = text.replace(/\r\n?/g, '\n').split('\n');
  const offsetTag = /\[offset\s*:\s*([+-]?\d+)\s*\]/i.exec(text);
  const offset = offsetTag ? Number(offsetTag[1]) / 1000 : 0;
  const timed: LyricLine[] = [];
  const plain: LyricLine[] = [];
  for (const line of raw) {
    if (META.test(line.trim())) continue;
    const stamps: number[] = [];
    STAMP.lastIndex = 0;
    let m: RegExpExecArray | null;
    let rest = line;
    while ((m = STAMP.exec(line))) {
      const frac = m[3] ? Number(m[3]) / 10 ** m[3].length : 0;
      stamps.push(Math.max(0, Number(m[1]) * 60 + Number(m[2]) + frac - offset));
      rest = line.slice(STAMP.lastIndex);
    }
    // Word-level stamps (<mm:ss.xx>, "enhanced LRC") are dropped from the text.
    const words = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (stamps.length) for (const t of stamps) timed.push({ time: t, text: words });
    else plain.push({ time: null, text: line.trim() });
  }
  if (timed.length) {
    timed.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    return { synced: true, lines: timed, source };
  }
  // Trim blank lines at both ends, keep single blank lines between verses.
  const lines = plain.filter((l, i, a) => l.text || (i > 0 && a[i - 1].text));
  while (lines.length && !lines[lines.length - 1].text) lines.pop();
  return lines.length ? { synced: false, lines, source } : null;
}

/** Index of the line being sung at `time` (synced lyrics), -1 before the first line. */
export function activeLyricLine(lines: LyricLine[], time: number): number {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid].time ?? 0) <= time + 0.05) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Turns a streaming title/artist into what lyrics databases know ("Song (Official Video)" → "Song"). */
export function lyricsQuery(t: { title: string; artist: string; album?: string | null; durationSec?: number | null }) {
  // A bracketed part naming the upload, not the song: "(Official Video)", "[Lyrics]", "(Remastered 2011)", "(4K)".
  const NOISE = /\s*[([][^)\]]*\b(?:official|lyrics?|audio|video|visuali[sz]er|remaster(?:ed)?|hd|hq|4k|explicit)\b[^)\]]*[)\]]/gi;
  let title = t.title.replace(NOISE, '').replace(/\s+-\s+(?:\d{4} )?remaster(?:ed)?(?: \d{4})?(?: version)?$/i, '').trim();
  let artist = t.artist.replace(/\s*-\s*topic$/i, '').replace(/\s*(?:vevo|official)$/i, '').trim();
  // YouTube uploads often have "Artist - Song" as the title with the channel as the artist.
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title);
  if (dash && (!artist || normalize(dash[1]).includes(normalize(artist)) || normalize(artist).includes(normalize(dash[1])))) {
    artist = dash[1].trim();
    title = dash[2].trim();
  }
  title = title.replace(/\s*[(\[](?:feat|ft)\.?[^)\]]*[)\]]/i, '').trim();
  return { title: title || t.title, artist: artist || t.artist, album: t.album ?? null, durationSec: t.durationSec ?? null };
}

function normalize(s: string) {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export const LRCLIB_URL = 'https://lrclib.net';
/** "Not found" is asked again after this long (new lyrics get added to LRCLIB). */
export const LYRICS_RETRY_MS = 30 * 24 * 3600 * 1000;

interface LrclibRecord { trackName?: string; artistName?: string; albumName?: string; duration?: number; instrumental?: boolean; plainLyrics?: string | null; syncedLyrics?: string | null }

function fromRecord(r: LrclibRecord): Lyrics | null {
  if (r.instrumental) return { synced: false, lines: [], source: 'lrclib', instrumental: true };
  return parseLyrics(r.syncedLyrics, 'lrclib') ?? parseLyrics(r.plainLyrics, 'lrclib');
}

/**
 * Looks a song up on LRCLIB: the exact match first (title, artist, album, length), else a search
 * on title + artist, keeping results within 3 s of the song's length (synced ones first).
 * Returns null when there are none; throws on network or server errors (try again later).
 */
export async function fetchLrclib(
  track: { title: string; artist: string; album?: string | null; durationSec?: number | null },
  fetchFn: typeof fetch,
  base = LRCLIB_URL,
): Promise<Lyrics | null> {
  const q = lyricsQuery(track);
  const dur = q.durationSec && q.durationSec > 0 ? Math.round(q.durationSec) : null;
  const get = async (path: string): Promise<unknown | null> => {
    // A plain GET without custom headers, so the browser/WebView needs no CORS preflight.
    const r = await fetchFn(`${base}${path}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`LRCLIB answered ${r.status}`);
    return r.json();
  };
  if (q.album && dur) {
    const p = new URLSearchParams({ track_name: q.title, artist_name: q.artist, album_name: q.album, duration: String(dur) });
    const exact = await get(`/api/get?${p}`) as LrclibRecord | null;
    const l = exact && fromRecord(exact);
    if (l) return l;
  }
  const results = await get(`/api/search?${new URLSearchParams({ track_name: q.title, artist_name: q.artist })}`);
  if (!Array.isArray(results)) return null;
  const close = (results as LrclibRecord[])
    .filter((r) => !dur || r.duration == null || Math.abs(r.duration - dur) <= 3)
    .sort((a, b) => Number(Boolean(b.syncedLyrics)) - Number(Boolean(a.syncedLyrics)));
  for (const r of close) { const l = fromRecord(r); if (l) return l; }
  return null;
}

/** found: lyrics (possibly an instrumental); none: nobody has them; off: online lookup is off (or not on Wi-Fi); error: lookup failed. */
export type LyricsStatus = 'found' | 'none' | 'off' | 'error';
export interface LyricsAnswer { lyrics: Lyrics | null; status: LyricsStatus; message?: string }

/** What's remembered per song: the lyrics, or that none were found (asked again after LYRICS_RETRY_MS). */
export interface LyricsCacheEntry { at: string; lyrics: Lyrics | null }

export function lyricsCacheFresh(e: LyricsCacheEntry | null | undefined, now: number): e is LyricsCacheEntry {
  if (!e) return false;
  if (e.lyrics) return true;
  const at = Date.parse(e.at);
  return Number.isFinite(at) && now - at < LYRICS_RETRY_MS;
}
