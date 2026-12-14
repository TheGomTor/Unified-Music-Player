/**
 * M3U / M3U8 playlists (the common playlist file other players and PCs use): read, write, and match
 * their lines to songs in the library. Pure.
 */
import type { Track } from './track';
import { normalizeText } from './catalog';

export interface M3uEntry { location: string; title: string | null; artist: string | null; durationSec: number | null }

/** Reads an .m3u/.m3u8 file (with or without #EXTM3U). `name` comes from #PLAYLIST. */
export function parseM3U(text: string): { name: string | null; entries: M3uEntry[] } {
  let name: string | null = null;
  let info: { title: string | null; artist: string | null; durationSec: number | null } | null = null;
  const entries: M3uEntry[] = [];
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const pl = /^#PLAYLIST:(.*)$/i.exec(line);
      if (pl) { name = pl[1].trim() || null; continue; }
      const inf = /^#EXTINF:\s*(-?\d+(?:\.\d+)?)?[^,]*,(.*)$/i.exec(line);
      if (inf) {
        const d = inf[1] != null ? Number(inf[1]) : NaN;
        const label = inf[2].trim();
        const dash = label.indexOf(' - ');
        info = {
          durationSec: Number.isFinite(d) && d > 0 ? d : null,
          artist: dash > 0 ? label.slice(0, dash).trim() : null,
          title: (dash > 0 ? label.slice(dash + 3) : label).trim() || null,
        };
      }
      continue;
    }
    entries.push({ location: line, title: info?.title ?? null, artist: info?.artist ?? null, durationSec: info?.durationSec ?? null });
    info = null;
  }
  return { name, entries };
}

/** Where a song points in an exported file: its file path if known, else a web link, else `tunebridge:<id>`. */
export function m3uLocation(t: Track, path?: string | null): string {
  if (path) return path;
  switch (t.providerId) {
    case 'spotify': return `https://open.spotify.com/track/${t.sourceId}`;
    case 'youtube': return `https://music.youtube.com/watch?v=${t.sourceId}`;
    case 'tidal': return `https://tidal.com/browse/track/${t.sourceId}`;
    default: return `tunebridge:${t.id}`;
  }
}

const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

/** An extended M3U (UTF-8, so save as .m3u8). */
export function writeM3U(name: string, items: { track: Track; location: string }[]): string {
  const lines = ['#EXTM3U', `#PLAYLIST:${clean(name)}`];
  for (const { track: t, location } of items) {
    lines.push(`#EXTINF:${t.durationSec ? Math.round(t.durationSec) : -1},${clean(t.artist)} - ${clean(t.title)}`);
    lines.push(clean(location));
  }
  return lines.join('\n') + '\n';
}

/** "My Mix" → "My Mix.m3u8" (characters files can't have are replaced). */
export function m3uFileName(name: string): string {
  return `${name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 100) || 'playlist'}.m3u8`;
}

const fold = (s: string | null | undefined) => normalizeText(s ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Path segments, lower-case, decoded, without "file://", drive letters, "." and "..". */
function segments(p: string): string[] {
  let s = p.trim().replace(/^file:\/\/(localhost)?/i, '');
  try { if (/%[0-9a-f]{2}/i.test(s)) s = decodeURIComponent(s); } catch { /* keep as is */ }
  return s.replace(/\\/g, '/').replace(/^[a-z]:\//i, '/').split('/').filter((x) => x && x !== '.' && x !== '..').map((x) => x.toLowerCase());
}

const LINKS: [RegExp, string][] = [
  [/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]+)/, 'spotify'],
  [/^spotify:track:([A-Za-z0-9]+)/, 'spotify'],
  [/(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/)([\w-]{6,})/, 'youtube'],
  [/tidal\.com\/(?:browse\/)?track\/(\d+)/, 'tidal'],
];

export interface M3uCandidate { track: Track; path?: string | null }

/**
 * Matches each line to a library song: its id (`tunebridge:` and Spotify/YouTube/TIDAL links), then
 * the file path (the longest matching end of the path, so "Album/01 Song.mp3" finds ".../Artist/Album/01
 * Song.mp3"), then artist + title (from #EXTINF, or "Artist - Title" in the file name).
 */
export function matchM3U(entries: M3uEntry[], candidates: M3uCandidate[]): { trackIds: string[]; unmatched: M3uEntry[] } {
  const byId = new Map(candidates.map((c) => [c.track.id, c.track]));
  const withPath = candidates.filter((c) => c.path).map((c) => ({ id: c.track.id, segs: segments(c.path!) }));
  const byName = new Map<string, { id: string; segs: string[] }[]>();
  for (const c of withPath) {
    const file = c.segs[c.segs.length - 1];
    if (!byName.has(file)) byName.set(file, []);
    byName.get(file)!.push(c);
  }
  const byTitle = new Map<string, Track[]>();
  for (const c of candidates) {
    const k = fold(c.track.title);
    if (!byTitle.has(k)) byTitle.set(k, []);
    byTitle.get(k)!.push(c.track);
  }
  const trackIds: string[] = [];
  const unmatched: M3uEntry[] = [];

  const byTags = (title: string | null, artist: string | null): string | null => {
    const list = byTitle.get(fold(title)) ?? [];
    if (!title || !list.length) return null;
    if (artist) {
      const a = fold(artist);
      const hit = list.find((t) => fold(t.artist) === a || fold(t.albumArtist) === a) ?? list.find((t) => fold(t.artist).includes(a) || a.includes(fold(t.artist)));
      return hit?.id ?? null;
    }
    return list.length === 1 ? list[0].id : null;
  };

  for (const e of entries) {
    let id: string | null = null;
    const loc = e.location;
    const tb = /^tunebridge:(.+)$/.exec(loc);
    if (tb && byId.has(tb[1])) id = tb[1];
    for (const [re, provider] of LINKS) {
      if (id) break;
      const m = re.exec(loc);
      if (m && byId.has(`${provider}:${m[1]}`)) id = `${provider}:${m[1]}`;
    }
    if (!id && !tb && !/^https?:/i.test(loc)) {
      const segs = segments(loc);
      const same = segs.length ? byName.get(segs[segs.length - 1]) ?? [] : [];
      let best = 0;
      for (const c of same) {
        let n = 0;
        while (n < segs.length && n < c.segs.length && segs[segs.length - 1 - n] === c.segs[c.segs.length - 1 - n]) n++;
        if (n > best) { best = n; id = c.id; }
      }
    }
    if (!id) id = byTags(e.title, e.artist);
    if (!id && !e.title) {
      const file = segments(loc).pop()?.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/^\d+[\s.\-_]+/, '') ?? '';
      const dash = file.indexOf(' - ');
      id = dash > 0 ? byTags(file.slice(dash + 3), file.slice(0, dash)) : byTags(file, null);
    }
    if (id) trackIds.push(id); else unmatched.push(e);
  }
  return { trackIds, unmatched };
}
