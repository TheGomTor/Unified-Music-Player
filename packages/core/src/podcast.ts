/**
 * Podcasts: Apple's podcast directory for search (iTunes Search API, no key), RSS feeds for episodes, and where
 * you stopped in each episode. Pure: parsing and bookkeeping only; the app does the fetching and storing.
 */
import { md5 } from './md5';
import type { Track } from './track';

export interface PodcastShow { feedUrl: string; title: string; author: string; artworkUrl: string | null }

export interface Episode {
  /** Track id `podcast:<hash of feed + guid>`. */
  id: string;
  feedUrl: string;
  guid: string;
  title: string;
  show: string;
  author: string;
  /** ms since 1970; 0 when the feed has no date. */
  published: number;
  url: string;
  durationSec: number | null;
  artworkUrl: string | null;
}

/** A followed show. `newSince`: episodes published after this (ms) and not played count as new. */
export interface FollowedShow extends PodcastShow { followedAt: number; newSince: number }

/** Where you stopped in an episode. */
export interface EpisodeProgress { pos: number; dur: number; played: boolean; at: number }
export type ProgressMap = Record<string, EpisodeProgress>;

export const MAX_EPISODES_PER_SHOW = 50;
export const MAX_PROGRESS = 500;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isHttp = (u: string) => /^https?:\/\//i.test(u);

/** Shows from an iTunes Search API answer (`media=podcast`). */
export function parsePodcastSearch(json: unknown): PodcastShow[] {
  const results = (json as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const seen = new Set<string>();
  const out: PodcastShow[] = [];
  for (const r of results as Record<string, unknown>[]) {
    const feedUrl = str(r?.feedUrl);
    const title = str(r?.collectionName) || str(r?.trackName);
    if (!isHttp(feedUrl) || !title || seen.has(feedUrl)) continue;
    seen.add(feedUrl);
    const art = str(r.artworkUrl600) || str(r.artworkUrl100);
    out.push({ feedUrl, title, author: str(r.artistName), artworkUrl: isHttp(art) ? art : null });
  }
  return out;
}

/** "1:02:03", "62:03", "3723" or "3723.5" → seconds. */
export function parseDurationText(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) { const n = Math.round(Number(t)); return n > 0 ? n : null; }
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/.exec(t);
  if (!m) return null;
  const n = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return n > 0 ? n : null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Text content of an XML element body: CDATA kept as is, entities decoded, tags dropped. */
export function xmlText(raw: string): string {
  const parts: string[] = [];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let last = 0;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    parts.push(decode(raw.slice(last, m.index)), m[1].replace(/<[^>]*>/g, ' '));
    last = m.index + m[0].length;
  }
  parts.push(decode(raw.slice(last)));
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function decode(s: string): string {
  return s.replace(/<[^>]*>/g, ' ').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

const esc = (name: string) => name.replace(/[:.]/g, (c) => `\\${c}`);

/** The body of the first `<name>` element in `xml` (null when missing). */
function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<${esc(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc(name)}>`, 'i').exec(xml);
  return m ? m[1] : null;
}

/** An attribute of the first `<name ...>` element (self-closing or not). */
function attr(xml: string, name: string, attribute: string): string | null {
  const m = new RegExp(`<${esc(name)}\\s([^>]*?)/?>`, 'i').exec(xml);
  if (!m) return null;
  const a = new RegExp(`(?:^|\\s)${attribute}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(m[1]);
  return a ? decode(a[2] ?? a[3] ?? '').trim() : null;
}

export function episodeId(feedUrl: string, guid: string): string {
  return `podcast:${md5(`${feedUrl}\n${guid}`).slice(0, 20)}`;
}

/** A podcast's RSS feed → the show and its episodes (newest first, at most MAX_EPISODES_PER_SHOW). */
export function parseFeed(xml: string, feedUrl: string): { show: PodcastShow; episodes: Episode[] } {
  const channelEnd = xml.search(/<item[\s>]/i);
  const head = channelEnd >= 0 ? xml.slice(0, channelEnd) : xml;
  const title = xmlText(tag(head, 'title') ?? '') || 'Podcast';
  const author = xmlText(tag(head, 'itunes:author') ?? '') || xmlText(tag(head, 'managingEditor') ?? '');
  const showArt = attr(head, 'itunes:image', 'href') || xmlText(tag(tag(head, 'image') ?? '', 'url') ?? '');
  const show: PodcastShow = { feedUrl, title, author, artworkUrl: showArt && isHttp(showArt) ? showArt : null };
  const episodes: Episode[] = [];
  const seen = new Set<string>();
  const itemRe = /<item[\s>][\s\S]*?<\/item>/gi;
  for (let m = itemRe.exec(xml); m; m = itemRe.exec(xml)) {
    const item = m[0];
    const url = attr(item, 'enclosure', 'url') ?? '';
    if (!isHttp(url)) continue;
    const type = attr(item, 'enclosure', 'type') ?? '';
    if (type && !/^audio\//i.test(type) && !/mpegurl|octet-stream/i.test(type)) continue;
    const guid = xmlText(tag(item, 'guid') ?? '') || url;
    if (seen.has(guid)) continue;
    seen.add(guid);
    const date = Date.parse(xmlText(tag(item, 'pubDate') ?? ''));
    const art = attr(item, 'itunes:image', 'href');
    episodes.push({
      id: episodeId(feedUrl, guid), feedUrl, guid,
      title: xmlText(tag(item, 'title') ?? '') || 'Episode',
      show: title, author,
      published: Number.isFinite(date) ? date : 0,
      url,
      durationSec: parseDurationText(xmlText(tag(item, 'itunes:duration') ?? '')),
      artworkUrl: art && isHttp(art) ? art : show.artworkUrl,
    });
  }
  episodes.sort((a, b) => b.published - a.published);
  return { show, episodes: episodes.slice(0, MAX_EPISODES_PER_SHOW) };
}

export function isPodcastTrack(t: Pick<Track, 'providerId'>): boolean { return t.providerId === 'podcast'; }

export function episodeToTrack(e: Episode): Track {
  const i = e.id.indexOf(':');
  return {
    id: e.id, providerId: 'podcast', sourceId: e.id.slice(i + 1), kind: 'streaming',
    title: e.title, artist: e.show, album: e.show, albumArtist: e.author || null,
    durationSec: e.durationSec, hasArtwork: Boolean(e.artworkUrl), format: null, genre: 'Podcast',
    url: e.url, artworkUrl: e.artworkUrl,
  };
}

/**
 * Note where an episode was left. It counts as played once less than 30 s (or 3 %) is left; a played episode
 * starts from the beginning again.
 */
export function noteProgress(map: ProgressMap, id: string, pos: number, dur: number, now = Date.now()): ProgressMap {
  if (!Number.isFinite(pos) || pos < 0) return map;
  const length = Number.isFinite(dur) && dur > 0 ? dur : map[id]?.dur ?? 0;
  const played = (map[id]?.played ?? false) || (length > 0 && (length - pos <= 30 || pos / length >= 0.97));
  const next: ProgressMap = { ...map, [id]: { pos: played ? 0 : Math.floor(pos), dur: length, played, at: now } };
  const ids = Object.keys(next);
  if (ids.length > MAX_PROGRESS) {
    ids.sort((a, b) => next[a].at - next[b].at);
    for (const old of ids.slice(0, ids.length - MAX_PROGRESS)) delete next[old];
  }
  return next;
}

export function markPlayed(map: ProgressMap, id: string, played: boolean, now = Date.now()): ProgressMap {
  return { ...map, [id]: { pos: 0, dur: map[id]?.dur ?? 0, played, at: now } };
}

/** Where to start an episode: where you stopped (unless played, or within the first 5 s). */
export function resumePosition(map: ProgressMap, id: string): number | undefined {
  const p = map[id];
  return p && !p.played && p.pos > 5 ? p.pos : undefined;
}

/** Episodes of followed shows published since the show's `newSince` and not played, newest first. */
export function newEpisodes(shows: FollowedShow[], episodes: Record<string, Episode[]>, progress: ProgressMap): Episode[] {
  const out: Episode[] = [];
  for (const s of shows) {
    for (const e of episodes[s.feedUrl] ?? []) {
      if (e.published > s.newSince && !progress[e.id]?.played) out.push(e);
    }
  }
  return out.sort((a, b) => b.published - a.published);
}

/** Following a show: nothing already out counts as new. */
export function followShow(shows: FollowedShow[], show: PodcastShow, episodes: Episode[], now = Date.now()): FollowedShow[] {
  if (shows.some((s) => s.feedUrl === show.feedUrl)) return shows;
  const newest = episodes.reduce((m, e) => Math.max(m, e.published), 0);
  return [...shows, { ...show, followedAt: now, newSince: Math.max(newest, 0) }];
}

/** Radio stations and podcast episodes: not in the library, so no likes, playlists, stats or lyrics. */
export function isRadioOrPodcast(t: Pick<Track, 'providerId'> | null | undefined): boolean {
  return t?.providerId === 'radio' || t?.providerId === 'podcast';
}
