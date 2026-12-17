/**
 * Internet radio from radio-browser.info (a free, open list of stations; no key). Pure: parsing and track
 * conversion only; the app does the fetching.
 */
import type { Track } from './track';

export interface Station {
  uuid: string;
  name: string;
  /** The stream address (radio-browser's resolved URL when it has one). */
  url: string;
  favicon: string | null;
  country: string;
  countryCode: string;
  tags: string[];
  codec: string;
  bitrate: number;
  homepage: string | null;
}

export interface RadioCountry { name: string; code: string; count: number }

/** A few common genres to browse by (radio-browser tags). */
export const RADIO_GENRES = ['pop', 'rock', 'news', 'talk', 'jazz', 'classical', 'dance', 'hip hop', 'country', 'electronic', 'oldies', 'chillout'];

/** radio-browser's API mirrors; the app tries them in order. */
export const RADIO_BROWSER_HOSTS = [
  'de1.api.radio-browser.info', 'de2.api.radio-browser.info', 'fi1.api.radio-browser.info',
  'nl1.api.radio-browser.info', 'at1.api.radio-browser.info',
];
/** Last resort: radio-browser's own name for "any working server" (it points at one of them). */
export const RADIO_BROWSER_ANY = 'all.api.radio-browser.info';

const isRadioBrowserHost = (h: unknown): h is string =>
  typeof h === 'string' && /^[a-z0-9-]{1,30}\.api\.radio-browser\.info$/.test(h) && h !== RADIO_BROWSER_ANY;

/** radio-browser's current servers from its `/json/servers` answer (only its own *.api.radio-browser.info names, each once). */
export function parseRadioServers(json: unknown): string[] {
  if (!Array.isArray(json)) return [];
  const out: string[] = [];
  for (const s of json) {
    const name = typeof s?.name === 'string' ? s.name.trim().toLowerCase() : null;
    if (isRadioBrowserHost(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * The order to try servers in: the one that worked last, then the current list radio-browser gave (else the built-in
 * one), then the built-in ones it didn't list, then "any server". Unknown names are dropped.
 */
export function radioHostOrder(lastGood: string | null | undefined, listed: readonly string[] | null | undefined): string[] {
  const out: string[] = [];
  const add = (h: unknown) => { if (isRadioBrowserHost(h) && !out.includes(h)) out.push(h); };
  add(lastGood);
  for (const h of listed ?? []) add(h);
  for (const h of RADIO_BROWSER_HOSTS) add(h);
  out.push(RADIO_BROWSER_ANY);
  return out;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Stations from a radio-browser `/json/stations/...` answer. Broken, duplicate and HLS-only stations are left out. */
export function parseStations(json: unknown): Station[] {
  if (!Array.isArray(json)) return [];
  const out: Station[] = [];
  const seen = new Set<string>();
  for (const r of json as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const uuid = str(r.stationuuid);
    const url = str(r.url_resolved) || str(r.url);
    const name = str(r.name).replace(/\s+/g, ' ');
    if (!uuid || !name || !/^https?:\/\//i.test(url) || seen.has(uuid)) continue;
    if (r.lastcheckok === 0 || r.hls === 1) continue;
    seen.add(uuid);
    const favicon = str(r.favicon);
    const homepage = str(r.homepage);
    out.push({
      uuid, name, url,
      favicon: /^https?:\/\//i.test(favicon) ? favicon : null,
      country: str(r.country),
      countryCode: str(r.countrycode).toUpperCase(),
      tags: str(r.tags).split(',').map((t) => t.trim()).filter(Boolean).slice(0, 6),
      codec: str(r.codec),
      bitrate: typeof r.bitrate === 'number' ? r.bitrate : 0,
      homepage: /^https?:\/\//i.test(homepage) ? homepage : null,
    });
  }
  return out;
}

/** Countries from `/json/countries`, most stations first. */
export function parseCountries(json: unknown): RadioCountry[] {
  if (!Array.isArray(json)) return [];
  return (json as Record<string, unknown>[])
    .map((r) => ({ name: str(r?.name), code: str(r?.iso_3166_1).toUpperCase(), count: typeof r?.stationcount === 'number' ? r.stationcount : 0 }))
    .filter((c) => c.name && /^[A-Z]{2}$/.test(c.code) && c.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function isRadioTrack(t: Pick<Track, 'providerId'>): boolean { return t.providerId === 'radio'; }

/** A station as a track: a live stream with no length (so it never counts as a play or skip). */
export function stationToTrack(s: Station): Track {
  return {
    id: `radio:${s.uuid}`, providerId: 'radio', sourceId: s.uuid, kind: 'streaming',
    title: s.name, artist: [s.country, s.tags.slice(0, 2).join(', ')].filter(Boolean).join(' · ') || 'Internet radio',
    album: 'Internet radio', genre: s.tags[0] ?? null, durationSec: null,
    hasArtwork: Boolean(s.favicon), format: s.codec ? s.codec.toLowerCase() : null,
    url: s.url, artworkUrl: s.favicon,
  };
}

/** Add a station to the front of a list (no duplicates, at most `max`). */
export function pushStation(list: Station[], s: Station, max = 10): Station[] {
  return [s, ...list.filter((x) => x.uuid !== s.uuid)].slice(0, max);
}

/** What a station says is on air ("Artist - Song" from its stream); artist is empty when it sent only one part. */
export interface OnAir { title: string; artist: string; at: number }

/**
 * Reads a station's StreamTitle. Most send "Artist - Song"; some send only a name, ads or their own name, and some
 * send nothing useful at all (empty, "-", the station's name, a web address): those give null.
 */
export function parseOnAir(text: string, stationName = '', at = 0): OnAir | null {
  const s = text.replace(/\s+/g, ' ').trim();
  if (!s || /^[-–—\s.]*$/.test(s) || /^(https?:\/\/|www\.)/i.test(s)) return null;
  const plain = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (stationName && plain(s) === plain(stationName)) return null;
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(s);
  if (m) {
    const artist = m[1].trim(), title = m[2].trim();
    if (!title.replace(/[-–—\s]/g, '')) return null;
    return { artist, title, at };
  }
  return { artist: '', title: s, at };
}

/** The title and artist to show for the current song: a station shows its song on air, with the station after it. */
export function nowShowing(t: Pick<Track, 'title' | 'artist' | 'providerId'>, onAir: OnAir | null): { title: string; artist: string } {
  if (!onAir || !isRadioTrack(t)) return { title: t.title, artist: t.artist ?? '' };
  return { title: onAir.title, artist: onAir.artist ? `${onAir.artist} · ${t.title}` : t.title };
}

/** A station's recently heard songs, newest first, without repeating the one just added (max 20). */
export function pushOnAir(list: OnAir[], item: OnAir, max = 20): OnAir[] {
  const same = (a: OnAir) => a.title.toLowerCase() === item.title.toLowerCase() && a.artist.toLowerCase() === item.artist.toLowerCase();
  if (list[0] && same(list[0])) return list;
  return [item, ...list.filter((a) => !same(a))].slice(0, max);
}
