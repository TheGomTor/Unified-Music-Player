import { applyLyricsFix, cleanLyricsOffset, cleanLyricsPick, fetchLrclib, lyricsCacheFresh, parseLyrics, publishLrclib, searchLrclib, sha256, LRCLIB_URL, type Lyrics, type LyricsAnswer, type LyricsCacheEntry, type LyricsCandidate, type LyricsFix, type LyricsPick, type Track } from '@ump/core';
import type { KeyValueStore } from './kv';

export interface LyricsOptions { online: boolean; wifiOnly: boolean }
const OPTIONS_KEY = 'settings.lyrics.v1';
const cacheKey = (id: string) => `lyrics.${id}`;
/** Your fixes per song (picked lyrics, timing), kept for good. */
const fixKey = (id: string) => `lyrics.fix.${id}`;

/**
 * Lyrics on the phone: the song's own (phone songs, read from the file's tags) else LRCLIB, remembered per song
 * in IndexedDB (`lyrics.<id>`; "not found" is asked again after 30 days). One lookup per song at a time.
 */
export class DeviceLyrics {
  options: LyricsOptions = { online: true, wifiOnly: false };
  private pending = new Map<string, Promise<LyricsAnswer>>();

  constructor(private deps: {
    kv: KeyValueStore;
    fetch?: typeof fetch;
    now?: () => number;
    connectionType?: () => string | undefined;
    /** Lyrics in a phone song's tags (by MediaStore id). */
    readLocal?: (sourceId: string) => Promise<string | null>;
    baseUrl?: string;
  }) {}

  async load() {
    const o = await this.deps.kv.get<Partial<LyricsOptions>>(OPTIONS_KEY);
    this.options = { online: o?.online !== false, wifiOnly: o?.wifiOnly === true };
  }

  async setOptions(o: Partial<LyricsOptions>) {
    this.options = { ...this.options, ...o };
    await this.deps.kv.set(OPTIONS_KEY, this.options);
  }

  /** The song's lyrics with your fixes on top: a pick replaces the lookup, the timing is passed along. */
  async get(track: Track): Promise<LyricsAnswer> {
    const fix = await this.fix(track.id);
    if (fix?.pick) return applyLyricsFix(null, fix);
    return applyLyricsFix(await this.found(track), fix);
  }

  /** LRCLIB results to pick from (an explicit search, so it runs even with Wi-Fi only on). */
  search(q: { title: string; artist: string; durationSec?: number | null }): Promise<LyricsCandidate[]> {
    return searchLrclib(q, this.deps.fetch ?? fetch.bind(globalThis), this.deps.baseUrl ?? LRCLIB_URL);
  }

  /** Keep these lyrics for the song (null: back to the automatic ones). */
  async pick(track: Track, pick: LyricsPick | null): Promise<LyricsAnswer> {
    const fix = { ...(await this.fix(track.id)) };
    const clean = pick && cleanLyricsPick(pick);
    if (pick && !clean) throw new Error('There are no lyrics in that');
    if (clean) fix.pick = { ...clean, at: new Date(this.now()).toISOString() }; else delete fix.pick;
    await this.saveFix(track.id, fix);
    return this.get(track);
  }

  async setOffset(track: Track, offset: number): Promise<LyricsAnswer> {
    const fix = { ...(await this.fix(track.id)) };
    const o = cleanLyricsOffset(offset);
    if (o) fix.offset = o; else delete fix.offset;
    await this.saveFix(track.id, fix);
    return this.get(track);
  }

  /** Shares lyrics on LRCLIB for everyone (the publish challenge takes from seconds to a couple of minutes). */
  publish(track: Track, lyrics: Lyrics, opts: { onProgress?: (tries: number) => void; signal?: AbortSignal } = {}): Promise<void> {
    return publishLrclib(track, lyrics, {
      fetch: this.deps.fetch ?? fetch.bind(globalThis), hash: sha256, base: this.deps.baseUrl ?? LRCLIB_URL,
      pause: () => new Promise((r) => setTimeout(r, 0)), ...opts,
    });
  }

  private fix(id: string) { return this.deps.kv.get<LyricsFix>(fixKey(id)); }
  private async saveFix(id: string, fix: LyricsFix) {
    if (fix.pick || fix.offset) await this.deps.kv.set(fixKey(id), fix); else await this.deps.kv.delete(fixKey(id));
  }

  private found(track: Track): Promise<LyricsAnswer> {
    const running = this.pending.get(track.id);
    if (running) return running;
    const p = this.lookup(track).finally(() => this.pending.delete(track.id));
    this.pending.set(track.id, p);
    return p;
  }

  private now() { return (this.deps.now ?? Date.now)(); }
  private async remember(id: string, entry: LyricsCacheEntry) { await this.deps.kv.set(cacheKey(id), entry); }

  private async lookup(track: Track): Promise<LyricsAnswer> {
    const hit = await this.deps.kv.get<LyricsCacheEntry>(cacheKey(track.id));
    if (lyricsCacheFresh(hit, this.now())) return { lyrics: hit.lyrics, status: hit.lyrics ? 'found' : 'none' };
    if (track.providerId === 'local' && this.deps.readLocal) {
      // Reading the tags copies the whole file, so lyrics found there are remembered too.
      const own = parseLyrics(await this.deps.readLocal(track.sourceId).catch(() => null), 'file');
      if (own) { await this.remember(track.id, { at: new Date(this.now()).toISOString(), lyrics: own }); return { lyrics: own, status: 'found' }; }
    }
    if (!this.options.online) return { lyrics: null, status: 'off', message: 'Looking up lyrics online is off (Settings › Lyrics)' };
    const type = this.deps.connectionType?.();
    if (this.options.wifiOnly && type && type !== 'wifi' && type !== 'ethernet') {
      return { lyrics: null, status: 'off', message: 'Lyrics are looked up on Wi-Fi only (Settings › Lyrics)' };
    }
    try {
      const lyrics = await fetchLrclib(track, this.deps.fetch ?? fetch.bind(globalThis), this.deps.baseUrl ?? LRCLIB_URL);
      await this.remember(track.id, { at: new Date(this.now()).toISOString(), lyrics });
      return { lyrics, status: lyrics ? 'found' : 'none' };
    } catch (e) {
      return { lyrics: null, status: 'error', message: e instanceof Error ? e.message : String(e) };
    }
  }
}
