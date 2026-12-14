/**
 * Fetching for Radio & Podcasts: radio-browser.info (stations), Apple's podcast directory (search) and podcast
 * RSS feeds. On the phone, fetch goes through Capacitor's native HTTP, so sites without CORS work too.
 */
import {
  parseCountries, parseFeed, parsePodcastSearch, parseStations, RADIO_BROWSER_HOSTS,
  type Episode, type PodcastShow, type RadioCountry, type Station,
} from '@ump/core';

// Called unbound: window.fetch throws "Illegal invocation" when called as a method of another object.
const doFetch = (url: string) => fetch(url, { headers: { Accept: 'application/json, application/rss+xml, application/xml, text/xml, */*' } });

let goodHost = 0;

/** A radio-browser request, trying the next mirror if one fails. */
async function radioBrowser(path: string): Promise<unknown> {
  let last: unknown = null;
  for (let i = 0; i < RADIO_BROWSER_HOSTS.length; i++) {
    const h = (goodHost + i) % RADIO_BROWSER_HOSTS.length;
    try {
      const r = await doFetch(`https://${RADIO_BROWSER_HOSTS[h]}${path}`);
      if (!r.ok) throw new Error(`radio-browser answered ${r.status}`);
      const json = await r.json();
      goodHost = h;
      return json;
    } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error('Radio stations are unavailable right now');
}

const STATION_PARAMS = 'hidebroken=true&order=clickcount&reverse=true&limit=40';

export type StationQuery = { name?: string; countryCode?: string; tag?: string };

export async function searchStations(q: StationQuery): Promise<Station[]> {
  const p = new URLSearchParams();
  if (q.name) p.set('name', q.name);
  if (q.countryCode) p.set('countrycode', q.countryCode);
  if (q.tag) { p.set('tag', q.tag); p.set('tagExact', 'false'); }
  return parseStations(await radioBrowser(`/json/stations/search?${p.toString()}&${STATION_PARAMS}`));
}

let countries: Promise<RadioCountry[]> | null = null;
export function radioCountries(): Promise<RadioCountry[]> {
  countries ??= radioBrowser('/json/countries?order=stationcount&reverse=true&hidebroken=true').then(parseCountries);
  countries.catch(() => { countries = null; });
  return countries;
}

/** Tell radio-browser a station was played (their popularity count); failures don't matter. */
export function countStationClick(uuid: string): void {
  radioBrowser(`/json/url/${encodeURIComponent(uuid)}`).catch(() => {});
}

/** The phone's country (from its language setting), e.g. "AU"; empty when unknown. */
export function homeCountry(): string {
  const langs = typeof navigator !== 'undefined' ? [navigator.language, ...(navigator.languages ?? [])] : [];
  for (const l of langs) { const m = /[-_]([A-Za-z]{2})\b/.exec(l ?? ''); if (m) return m[1].toUpperCase(); }
  return '';
}

export async function searchPodcasts(term: string): Promise<PodcastShow[]> {
  const r = await doFetch(`https://itunes.apple.com/search?media=podcast&entity=podcast&limit=25&term=${encodeURIComponent(term)}`);
  if (!r.ok) throw new Error(`Podcast search answered ${r.status}`);
  return parsePodcastSearch(await r.json());
}

export async function fetchFeed(feedUrl: string): Promise<{ show: PodcastShow; episodes: Episode[] }> {
  const r = await doFetch(feedUrl);
  if (!r.ok) throw new Error(`The podcast's feed answered ${r.status}`);
  return parseFeed(await r.text(), feedUrl);
}
