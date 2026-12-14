/**
 * Radio & Podcasts on this device (localStorage, in backups): favourite and recent stations, followed shows with
 * their latest episodes, and where each episode was left.
 */
import { useSyncExternalStore } from 'react';
import {
  episodeToTrack, followShow, markPlayed, MAX_EPISODES_PER_SHOW, newEpisodes, noteProgress, pushStation, resumePosition,
  stationToTrack, type Episode, type FollowedShow, type PodcastShow, type ProgressMap, type Station, type Track,
} from '@ump/core';
import { logWarn } from '../log/errorLog';
import { countStationClick, fetchFeed } from './api';

export const RADIO_KEY = 'ump.radio.v1';
export const PODCASTS_KEY = 'ump.podcasts.v1';
export const PODCAST_POS_KEY = 'ump.podcastPos.v1';

interface RadioState { favourites: Station[]; recent: Station[] }
interface PodcastState { follows: FollowedShow[]; episodes: Record<string, Episode[]>; checkedAt: number }

function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? { ...fallback, ...JSON.parse(raw) } : fallback; } catch { return fallback; }
}
function readMap(key: string): ProgressMap {
  try { const v = JSON.parse(localStorage.getItem(key) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

let radio: RadioState = read<RadioState>(RADIO_KEY, { favourites: [], recent: [] });
let podcasts: PodcastState = read<PodcastState>(PODCASTS_KEY, { follows: [], episodes: {}, checkedAt: 0 });
let progress: ProgressMap = readMap(PODCAST_POS_KEY);
let version = 0;
const listeners = new Set<() => void>();

function changed() { version++; for (const l of listeners) l(); }
function save(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full: keep in memory */ } }
const setRadio = (r: RadioState) => { radio = r; save(RADIO_KEY, r); changed(); };
const setPodcasts = (p: PodcastState) => { podcasts = p; save(PODCASTS_KEY, p); changed(); };
const setProgress = (p: ProgressMap) => { progress = p; save(PODCAST_POS_KEY, p); changed(); };

function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
/** Re-render when anything here changes. */
export function useRadioStore(): { radio: RadioState; podcasts: PodcastState; progress: ProgressMap; newEpisodes: Episode[] } {
  useSyncExternalStore(subscribe, () => version);
  return { radio, podcasts, progress, newEpisodes: newEpisodes(podcasts.follows, podcasts.episodes, progress) };
}

// ---------- radio ----------

export const isFavourite = (uuid: string) => radio.favourites.some((s) => s.uuid === uuid);

export function toggleFavourite(s: Station): boolean {
  const on = !isFavourite(s.uuid);
  setRadio({ ...radio, favourites: on ? [...radio.favourites, s] : radio.favourites.filter((x) => x.uuid !== s.uuid) });
  return on;
}

interface Player { playTracks(tracks: Track[], startIndex?: number): void }

/** A station plays on its own: it replaces the queue. */
export function playStation(player: Player, s: Station) {
  player.playTracks([stationToTrack(s)]);
  setRadio({ ...radio, recent: pushStation(radio.recent, s) });
  countStationClick(s.uuid);
}

// ---------- podcasts ----------

export const isFollowing = (feedUrl: string) => podcasts.follows.some((s) => s.feedUrl === feedUrl);
export const episodesOf = (feedUrl: string): Episode[] => podcasts.episodes[feedUrl] ?? [];

export function follow(show: PodcastShow, episodes: Episode[]) {
  setPodcasts({ ...podcasts, follows: followShow(podcasts.follows, show, episodes), episodes: { ...podcasts.episodes, [show.feedUrl]: episodes.slice(0, MAX_EPISODES_PER_SHOW) } });
}

export function unfollow(feedUrl: string) {
  const episodes = { ...podcasts.episodes };
  delete episodes[feedUrl];
  setPodcasts({ ...podcasts, follows: podcasts.follows.filter((s) => s.feedUrl !== feedUrl), episodes });
}

/** Keep a followed show's latest episodes (and its newer name/cover). */
export function storeEpisodes(show: PodcastShow, episodes: Episode[]) {
  if (!isFollowing(show.feedUrl)) return;
  setPodcasts({
    ...podcasts,
    follows: podcasts.follows.map((s) => (s.feedUrl === show.feedUrl ? { ...s, title: show.title, author: show.author, artworkUrl: show.artworkUrl ?? s.artworkUrl } : s)),
    episodes: { ...podcasts.episodes, [show.feedUrl]: episodes.slice(0, MAX_EPISODES_PER_SHOW) },
  });
}

/** "Mark all as seen": nothing out so far counts as new any more. */
export function clearNew(now = Date.now()) {
  setPodcasts({ ...podcasts, follows: podcasts.follows.map((s) => ({ ...s, newSince: now })) });
}

let refreshing: Promise<void> | null = null;
/** Check followed shows for new episodes (at start-up at most once an hour, or when asked). */
export function refreshFollowed(force = false): Promise<void> {
  if (refreshing) return refreshing;
  if (!podcasts.follows.length || (!force && Date.now() - podcasts.checkedAt < 60 * 60 * 1000)) return Promise.resolve();
  refreshing = (async () => {
    for (const s of podcasts.follows) {
      try { const r = await fetchFeed(s.feedUrl); storeEpisodes(r.show, r.episodes); }
      catch (e) { logWarn('podcasts', `Couldn't check "${s.title}" for new episodes: ${e instanceof Error ? e.message : String(e)}`); }
    }
    setPodcasts({ ...podcasts, checkedAt: Date.now() });
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export function playEpisode(player: Player, e: Episode) { player.playTracks([episodeToTrack(e)]); }

// ---------- where you stopped ----------

export const episodeResume = (id: string) => resumePosition(progress, id);
export const episodeProgress = (id: string) => progress[id];
export function saveEpisodePosition(id: string, pos: number, dur: number) { setProgress(noteProgress(progress, id, pos, dur)); }
export function setEpisodePlayed(id: string, played: boolean) { setProgress(markPlayed(progress, id, played)); }
