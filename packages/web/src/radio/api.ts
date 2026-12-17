/**
 * Fetching for Radio & Podcasts: radio-browser.info (stations), Apple's podcast directory (search) and podcast
 * RSS feeds. On the phone, fetch goes through Capacitor's native HTTP, so sites without CORS work too.
 */
import {
  parseCountries, parseFeed, parsePodcastSearch, parseRadioServers, parseStations, radioHostOrder,
  type Episode, type PodcastShow, type RadioCountry, type Station,
} from '@ump/core';
import { logInfo } from '../log/errorLog';

// Called unbound: window.fetch throws "Illegal invocation" when called as a method of another object.
const doFetch = (url: string) => fetch(url, { headers: { Accept: 'application/json, application/rss+xml, application/xml, text/xml, */*' } });

const GOOD_KEY = 'ump.radioServer.v1';
const LIST_KEY = 'ump.radioServers.v1';
const read = <T>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : null; } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or off */ } };

let listChecked = false;

/** Once per run, after a server answered: ask it for radio-browser's current server list, so retired ones drop out. */
function refreshServerList(host: string) {
  if (listChecked) return;
  listChecked = true;
  void doFetch(`https://${host}/json/servers`).then((r) => r.ok ? r.json() : null).then((json) => {
    const list = parseRadioServers(json);
    if (list.length) write(LIST_KEY, list);
  }).catch(() => { listChecked = false; });
}

/** A radio-browser request: the server that worked last first, then the others (see core `radioHostOrder`). */
async function radioBrowser(path: string): Promise<unknown> {
  const hosts = radioHostOrder(read<string>(GOOD_KEY), read<string[]>(LIST_KEY));
  const failed: string[] = [];
  let last: unknown = null;
  for (const host of hosts) {
    try {
      const r = await doFetch(`https://${host}${path}`);
      if (!r.ok) throw new Error(`radio-browser answered ${r.status}`);
      const json = await r.json();
      if (read<string>(GOOD_KEY) !== host) write(GOOD_KEY, host);
      if (failed.length) logInfo('radio', `Station list from ${host} (${failed.join(', ')} didn't answer)`);
      refreshServerList(host);
      return json;
    } catch (e) { last = e; failed.push(host.split('.')[0]); }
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
