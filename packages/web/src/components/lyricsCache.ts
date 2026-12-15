import type { LyricsAnswer, Track } from '@ump/core';
import { backend } from '../backend';
import { logWarn } from '../log/errorLog';

/** Lyrics asked for in this session (one lookup per song; failed lookups are asked again next time). */
const cache = new Map<string, Promise<LyricsAnswer>>();

export function loadLyrics(track: Track): Promise<LyricsAnswer> {
  const hit = cache.get(track.id);
  if (hit) return hit;
  const p = backend.lyrics(track).catch((e): LyricsAnswer => ({ lyrics: null, status: 'error', message: e instanceof Error ? e.message : String(e) }));
  cache.set(track.id, p);
  void p.then((a) => {
    if (a.status === 'error' || a.status === 'off') cache.delete(track.id);
    if (a.status === 'error') logWarn('lyrics', `Couldn't look up lyrics for ${track.title} – ${track.artist}: ${a.message ?? 'unknown error'}`, track.id);
  });
  return p;
}

/** Settings changed: ask again. */
export function forgetLyrics() { cache.clear(); }

/** A song's lyrics were picked or changed: show this answer from now on. */
export function setLyrics(id: string, answer: LyricsAnswer) { cache.set(id, Promise.resolve(answer)); }
