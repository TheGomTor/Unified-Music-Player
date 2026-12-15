/**
 * Lyrics: LRC parsing (synced lines), the LRCLIB lookup (lrclib.net, free and open; no key) and
 * cleaning streaming titles for the lookup. Pure apart from the injected fetch.
 */
export interface LyricLine {
  /** Seconds from the start of the song (synced lyrics), or null for plain lyrics. */
  time: number | null;
  text: string;
}
/** file / lrc: the song's own; lrclib: looked up (or picked by you); mine: lyrics you added yourself. */
export type LyricsSource = 'file' | 'lrc' | 'lrclib' | 'mine';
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
export interface LyricsAnswer {
  lyrics: Lyrics | null; status: LyricsStatus; message?: string;
  /** You picked these lyrics yourself (search or your own), instead of the automatic ones. */
  picked?: boolean;
  /** Seconds the synced lines are moved: positive = shown earlier (Earlier/Later in the lyrics view). */
  offset?: number;
}

/** What's remembered per song: the lyrics, or that none were found (asked again after LYRICS_RETRY_MS). */
export interface LyricsCacheEntry { at: string; lyrics: Lyrics | null }

export function lyricsCacheFresh(e: LyricsCacheEntry | null | undefined, now: number): e is LyricsCacheEntry {
  if (!e) return false;
  if (e.lyrics) return true;
  const at = Date.parse(e.at);
  return Number.isFinite(at) && now - at < LYRICS_RETRY_MS;
}

// ---------- fixing wrong lyrics: search and pick, timing, your own ----------

/** One LRCLIB search result to pick from. */
export interface LyricsCandidate {
  id: number;
  title: string;
  artist: string;
  album: string | null;
  durationSec: number | null;
  synced: boolean;
  instrumental: boolean;
  /** The lyrics text as LRCLIB has it (synced LRC when there is one, else plain); empty for instrumentals. */
  text: string;
}

/** What you picked for a song: an LRCLIB result, or lyrics of your own. Kept for good, until "Back to automatic". */
export interface LyricsPick { source: 'lrclib' | 'mine'; text: string; lrclibId?: number; instrumental?: boolean }
/** Per-song fixes: the pick and/or the timing. */
export interface LyricsFix { pick?: LyricsPick & { at: string }; offset?: number }

/** Offsets are kept to tenths of a second, within ±30 s. */
export function cleanLyricsOffset(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(-30, Math.min(30, n)) * 10) / 10;
}

export function lyricsFromPick(p: LyricsPick): Lyrics | null {
  if (p.instrumental) return { synced: false, lines: [], source: p.source, instrumental: true };
  return parseLyrics(p.text, p.source);
}

/** Checks a pick from outside (a request, an old store). Null when it has nothing to show. */
export function cleanLyricsPick(p: unknown): LyricsPick | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const source = o.source === 'mine' ? 'mine' : o.source === 'lrclib' ? 'lrclib' : null;
  if (!source) return null;
  const instrumental = o.instrumental === true;
  const text = typeof o.text === 'string' ? o.text.slice(0, 200_000) : '';
  const pick: LyricsPick = { source, text: instrumental ? '' : text };
  if (instrumental) pick.instrumental = true;
  if (typeof o.lrclibId === 'number' && Number.isFinite(o.lrclibId)) pick.lrclibId = o.lrclibId;
  return lyricsFromPick(pick) ? pick : null;
}

/** The answer with your fixes on top: a pick replaces whatever was found; the offset is passed along. */
export function applyLyricsFix(found: LyricsAnswer | null, fix: LyricsFix | null | undefined): LyricsAnswer {
  const offset = cleanLyricsOffset(fix?.offset ?? 0);
  const picked = fix?.pick ? lyricsFromPick(fix.pick) : null;
  const base: LyricsAnswer = picked ? { lyrics: picked, status: 'found', picked: true } : (found ?? { lyrics: null, status: 'none' });
  return offset ? { ...base, offset } : base;
}

/** The line to light up, with the timing fix: "Earlier" (positive offset) lights lines sooner. */
export function activeLyricLineAt(lines: LyricLine[], time: number, offset = 0): number {
  return activeLyricLine(lines, time + offset);
}

/**
 * Searches LRCLIB for lyrics to pick from (title + artist; just the words when the artist is empty).
 * Songs closest to `durationSec` come first, then synced before plain. At most 20.
 */
export async function searchLrclib(
  q: { title: string; artist: string; durationSec?: number | null },
  fetchFn: typeof fetch,
  base = LRCLIB_URL,
): Promise<LyricsCandidate[]> {
  const title = q.title.trim(), artist = q.artist.trim();
  if (!title) return [];
  const params = artist ? new URLSearchParams({ track_name: title, artist_name: artist }) : new URLSearchParams({ q: title });
  const r = await fetchFn(`${base}/api/search?${params}`);
  if (!r.ok) throw new Error(`LRCLIB answered ${r.status}`);
  const rows = await r.json() as (LrclibRecord & { id?: number })[];
  if (!Array.isArray(rows)) return [];
  const dur = q.durationSec && q.durationSec > 0 ? q.durationSec : null;
  const list: LyricsCandidate[] = [];
  for (const row of rows) {
    if (typeof row.id !== 'number') continue;
    const synced = Boolean(row.syncedLyrics && row.syncedLyrics.trim());
    const text = (synced ? row.syncedLyrics : row.plainLyrics) ?? '';
    const instrumental = row.instrumental === true;
    if (!instrumental && !text.trim()) continue;
    list.push({
      id: row.id, title: row.trackName ?? title, artist: row.artistName ?? artist, album: row.albumName || null,
      durationSec: typeof row.duration === 'number' ? row.duration : null, synced, instrumental, text: instrumental ? '' : text,
    });
  }
  const gap = (c: LyricsCandidate) => (dur && c.durationSec != null ? Math.abs(c.durationSec - dur) : 1e9);
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => Math.min(gap(a.c), 30) - Math.min(gap(b.c), 30) || Number(b.c.synced) - Number(a.c.synced) || a.i - b.i)
    .slice(0, 20)
    .map((x) => x.c);
}

/** Plain text of lyrics (no time stamps), for showing a preview or sending as plain lyrics. */
export function plainLyricsText(l: Lyrics): string {
  return l.lines.map((x) => x.text).join('\n');
}

/** LRCLIB's publish challenge: a nonce whose SHA-256 with the prefix is at or below the target (both hex). */
export function lrclibNonceValid(prefix: string, nonce: string, targetBytes: Uint8Array, hash: (b: Uint8Array) => Uint8Array): boolean {
  const h = hash(new TextEncoder().encode(prefix + nonce));
  for (let i = 0; i < targetBytes.length; i++) {
    if (h[i] > targetBytes[i]) return false;
    if (h[i] < targetBytes[i]) return true;
  }
  return true;
}

function hexBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Shares lyrics on LRCLIB for everyone (POST /api/publish): asks for a challenge, works out its answer (a
 * proof of work that takes from seconds to a couple of minutes), then sends the song and the lyrics.
 * The song needs a title, artist and length. `pause` lets the screen breathe between rounds.
 */
export async function publishLrclib(
  song: { title: string; artist: string; album?: string | null; durationSec?: number | null },
  lyrics: Lyrics,
  deps: {
    fetch: typeof fetch; hash: (b: Uint8Array) => Uint8Array; base?: string;
    pause?: () => Promise<void>; onProgress?: (tries: number) => void; signal?: AbortSignal;
  },
): Promise<void> {
  const base = deps.base ?? LRCLIB_URL;
  const dur = song.durationSec && song.durationSec > 0 ? Math.round(song.durationSec) : 0;
  if (!song.title.trim() || !song.artist.trim() || !dur) throw new Error('The song needs a title, an artist and a length to share its lyrics');
  if (!lyrics.instrumental && !lyrics.lines.some((l) => l.text.trim())) throw new Error('There are no lyrics to share');
  const ch = await deps.fetch(`${base}/api/request-challenge`, { method: 'POST' });
  if (!ch.ok) throw new Error(`LRCLIB answered ${ch.status}`);
  const { prefix, target } = await ch.json() as { prefix?: string; target?: string };
  if (!prefix || !target) throw new Error('LRCLIB sent no challenge');
  const targetBytes = hexBytes(target);
  let nonce = 0;
  for (;;) {
    if (deps.signal?.aborted) throw new Error('Cancelled');
    if (lrclibNonceValid(prefix, String(nonce), targetBytes, deps.hash)) break;
    nonce++;
    if (nonce % 20000 === 0) { deps.onProgress?.(nonce); await (deps.pause?.() ?? Promise.resolve()); }
  }
  const fmt = (t: number) => { const m = Math.floor(t / 60), s = t - m * 60; return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`; };
  const body = {
    trackName: song.title.trim(), artistName: song.artist.trim(), albumName: (song.album ?? '').trim(), duration: dur,
    plainLyrics: lyrics.instrumental ? '' : plainLyricsText(lyrics),
    syncedLyrics: lyrics.synced && !lyrics.instrumental ? lyrics.lines.map((l) => `${fmt(l.time ?? 0)} ${l.text}`).join('\n') : '',
  };
  const r = await deps.fetch(`${base}/api/publish`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Publish-Token': `${prefix}:${nonce}` }, body: JSON.stringify(body), signal: deps.signal,
  });
  if (!r.ok) {
    let why = '';
    try { why = ((await r.json()) as { message?: string }).message ?? ''; } catch { /* no reason given */ }
    throw new Error(`LRCLIB refused the lyrics (${r.status})${why ? `: ${why}` : ''}`);
  }
}
