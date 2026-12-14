import { fetchLrclib, lyricsCacheFresh, parseLyrics, LRCLIB_URL, type LyricsAnswer, type LyricsCacheEntry, type Track } from '@ump/core';
import type { DB } from './db';
import type { MusicProvider } from './providers/types';

/**
 * A song's lyrics: its own (.lrc next to it, else its tags; read every time, so edits show), else
 * LRCLIB when online lookup is on (FETCH_LYRICS), remembered in lyrics_cache ("none" is asked again after 30 days).
 */
export class LyricsService {
  constructor(private db: DB, private opts: { online: boolean; fetch?: typeof fetch; baseUrl?: string; now?: () => number }) {}

  private now() { return (this.opts.now ?? Date.now)(); }

  cached(id: string): LyricsCacheEntry | null {
    const r = this.db.prepare('SELECT data FROM lyrics_cache WHERE track_id = ?').get(id) as { data: string } | undefined;
    if (!r) return null;
    try { return JSON.parse(r.data) as LyricsCacheEntry; } catch { return null; }
  }

  async get(track: Track, provider: MusicProvider | undefined): Promise<LyricsAnswer> {
    const own = provider?.readLyrics ? await provider.readLyrics(track.sourceId).catch(() => null) : null;
    const parsed = own && parseLyrics(own.text, own.source);
    if (parsed) return { lyrics: parsed, status: 'found' };
    const hit = this.cached(track.id);
    if (lyricsCacheFresh(hit, this.now())) return { lyrics: hit.lyrics, status: hit.lyrics ? 'found' : 'none' };
    if (!this.opts.online) return { lyrics: null, status: 'off' };
    try {
      const lyrics = await fetchLrclib(track, this.opts.fetch ?? fetch, this.opts.baseUrl ?? LRCLIB_URL);
      const entry: LyricsCacheEntry = { at: new Date(this.now()).toISOString(), lyrics };
      this.db.prepare('INSERT OR REPLACE INTO lyrics_cache(track_id, data) VALUES (?, ?)').run(track.id, JSON.stringify(entry));
      return { lyrics, status: lyrics ? 'found' : 'none' };
    } catch (e) {
      return { lyrics: null, status: 'error', message: (e as Error).message };
    }
  }
}
