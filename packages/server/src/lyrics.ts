import { applyLyricsFix, cleanLyricsOffset, cleanLyricsPick, fetchLrclib, lyricsCacheFresh, parseLyrics, searchLrclib, LRCLIB_URL, type LyricsAnswer, type LyricsCacheEntry, type LyricsFix, type Track } from '@ump/core';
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

  /** The song's lyrics with your fixes on top (lyrics_fix: a pick replaces the lookup, the timing is passed along). */
  async get(track: Track, provider: MusicProvider | undefined): Promise<LyricsAnswer> {
    const fix = this.fix(track.id);
    if (fix?.pick) return applyLyricsFix(null, fix);
    return applyLyricsFix(await this.found(track, provider), fix);
  }

  search(q: { title: string; artist: string; durationSec?: number | null }) {
    return searchLrclib(q, this.opts.fetch ?? fetch, this.opts.baseUrl ?? LRCLIB_URL);
  }

  async pick(track: Track, provider: MusicProvider | undefined, pick: unknown): Promise<LyricsAnswer> {
    const fix: LyricsFix = { ...this.fix(track.id) };
    const clean = pick == null ? null : cleanLyricsPick(pick);
    if (pick != null && !clean) throw Object.assign(new Error('There are no lyrics in that'), { statusCode: 400 });
    if (clean) fix.pick = { ...clean, at: new Date(this.now()).toISOString() }; else delete fix.pick;
    this.saveFix(track.id, fix);
    return this.get(track, provider);
  }

  async setOffset(track: Track, provider: MusicProvider | undefined, offset: number): Promise<LyricsAnswer> {
    const fix: LyricsFix = { ...this.fix(track.id) };
    const o = cleanLyricsOffset(offset);
    if (o) fix.offset = o; else delete fix.offset;
    this.saveFix(track.id, fix);
    return this.get(track, provider);
  }

  private fix(id: string): LyricsFix | null {
    const r = this.db.prepare('SELECT data FROM lyrics_fix WHERE track_id = ?').get(id) as { data: string } | undefined;
    if (!r) return null;
    try { return JSON.parse(r.data) as LyricsFix; } catch { return null; }
  }

  private saveFix(id: string, fix: LyricsFix) {
    if (fix.pick || fix.offset) this.db.prepare('INSERT OR REPLACE INTO lyrics_fix(track_id, data) VALUES (?, ?)').run(id, JSON.stringify(fix));
    else this.db.prepare('DELETE FROM lyrics_fix WHERE track_id = ?').run(id);
  }

  private async found(track: Track, provider: MusicProvider | undefined): Promise<LyricsAnswer> {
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
