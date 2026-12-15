import { useEffect, useRef, useState } from 'react';
import type { Track } from '@ump/core';
import { isYouTubeTrack, nowShowing } from '@ump/core';
import { backend } from '../backend';
import { nativeCar, nativeWidget, type CarAction, type CarNowPlaying } from '../backend/native';
import { useAppData } from '../AppData';
import { logError } from '../log/errorLog';
import { usePlayer, usePlayerState } from './PlayerContext';
import type { PlayerSnapshot } from './controller';
import { YT_BACKGROUND } from '../backend/features';

/** Caps so the lists stay quick for the car (Android Auto shortens long lists anyway). */
export const CAR_LIMITS = { recent: 50, liked: 200, playlists: 50, songs: 200 } as const;

export interface CarSong { id: string; title: string; artist: string }
export interface CarPlaylist { key: string; name: string; songs: CarSong[] }
/** What CarMediaService shows: Recently played, Playlists (each with its songs) and Liked songs. */
export interface CarLibrary { recent: CarSong[]; liked: CarSong[]; playlists: CarPlaylist[] }

/** The same lists with the full songs, so a tap in the car can be played. */
export interface CarLists { recent: Track[]; liked: Track[]; playlists: { key: string; name: string; tracks: Track[] }[] }

/** Songs the car can play: YouTube songs need a visible video, which Android Auto doesn't allow while driving. */
export function carPlayable(tracks: (Track | null | undefined)[], max: number): Track[] {
  const out: Track[] = [];
  for (const t of tracks) {
    if (!t || (!YT_BACKGROUND && isYouTubeTrack(t))) continue;
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

export function carLibrary(lists: CarLists): CarLibrary {
  const song = (t: Track): CarSong => ({ id: t.id, title: t.title, artist: t.artist ?? '' });
  return {
    recent: lists.recent.map(song),
    liked: lists.liked.map(song),
    playlists: lists.playlists.map((p) => ({ key: p.key, name: p.name, songs: p.tracks.map(song) })),
  };
}

/**
 * A car tap: "<list>|<index>|<track id>" plays that list from the song, "<list>|shuffle" shuffles it.
 * The index is checked against the id, so a list that changed meanwhile still starts on the right song.
 */
export function resolveCarMedia(mediaId: string, lists: CarLists): { tracks: Track[]; index: number; shuffle: boolean } | null {
  const bar = mediaId.indexOf('|');
  if (bar < 0) return null;
  const list = mediaId.slice(0, bar);
  const rest = mediaId.slice(bar + 1);
  const tracks = list === 'recent' ? lists.recent : list === 'liked' ? lists.liked : lists.playlists.find((p) => p.key === list)?.tracks;
  if (!tracks || tracks.length === 0) return null;
  if (rest === 'shuffle') return { tracks, index: Math.floor(Math.random() * tracks.length), shuffle: true };
  const bar2 = rest.indexOf('|');
  const i = Number(bar2 < 0 ? rest : rest.slice(0, bar2));
  const id = bar2 < 0 ? null : rest.slice(bar2 + 1);
  let index = Number.isInteger(i) && i >= 0 && i < tracks.length && (id === null || tracks[i]!.id === id) ? i : -1;
  if (index < 0 && id !== null) index = tracks.findIndex((t) => t.id === id);
  if (index < 0) return null;
  return { tracks, index, shuffle: false };
}

export function carNowPlaying(s: Pick<PlayerSnapshot, 'current' | 'engine' | 'canNext'> & { onAir?: PlayerSnapshot['onAir'] }): CarNowPlaying {
  const t = s.current;
  const st = s.engine.status;
  return {
    hasTrack: t !== null,
    title: t ? nowShowing(t, s.onAir ?? null).title : '',
    artist: t ? nowShowing(t, s.onAir ?? null).artist : '',
    album: t?.album ?? '',
    duration: Math.max(0, Math.round((s.engine.duration ?? t?.durationSec ?? 0) * 1000)),
    position: Math.max(0, Math.round((s.engine.currentTime || 0) * 1000)),
    playing: t !== null && (st === 'playing' || st === 'loading'),
    canNext: s.canNext,
  };
}

async function loadLists(history: Track[]): Promise<CarLists> {
  const [liked, pls, smart] = await Promise.all([
    backend.likedSongs().catch(() => ({ entries: [] })),
    backend.playlists().catch(() => ({ playlists: [] })),
    backend.smartPlaylists().catch(() => ({ playlists: [] })),
  ]);
  const playlists: CarLists['playlists'] = [];
  for (const p of pls.playlists.slice(0, CAR_LIMITS.playlists)) {
    const full = await backend.playlist(p.id).catch(() => null);
    const tracks = carPlayable(full?.entries.map((e) => e.track) ?? [], CAR_LIMITS.songs);
    if (tracks.length) playlists.push({ key: `pl:${p.id}`, name: p.name, tracks });
  }
  for (const p of smart.playlists.slice(0, Math.max(0, CAR_LIMITS.playlists - playlists.length))) {
    const full = await backend.smartPlaylist(p.id).catch(() => null);
    const tracks = carPlayable(full?.tracks ?? [], CAR_LIMITS.songs);
    if (tracks.length) playlists.push({ key: `sm:${p.id}`, name: p.name, tracks });
  }
  return {
    recent: carPlayable(history, CAR_LIMITS.recent),
    liked: carPlayable(liked.entries.map((e) => e.track), CAR_LIMITS.liked),
    playlists,
  };
}

/**
 * Android Auto: keeps the car's lists and now-playing info up to date, plays what's tapped in the car, and
 * skips YouTube songs while the car is connected. A car tap that opened the app sends it back once it plays.
 */
export function useCar() {
  const c = usePlayer();
  const s = usePlayerState();
  const { libraryVersion, playlistVersion, likes } = useAppData();
  const lists = useRef<Promise<CarLists> | null>(null);
  const afterPlay = useRef(false);
  const history = useRef(s.history);
  history.current = s.history;

  // Connection: in the car, YouTube songs are skipped.
  useEffect(() => {
    if (!nativeCar) return;
    void nativeCar.status().then(({ connected }) => c.setInCar(connected)).catch(() => {});
    const h = nativeCar.addListener('car', ({ connected }) => c.setInCar(connected));
    return () => { void h.then((x) => x.remove()); };
  }, [c]);

  // The lists, rebuilt (debounced) when the library, playlists, likes or recently played change.
  const recentKey = s.history.slice(0, CAR_LIMITS.recent).map((t) => t.id).join(',');
  useEffect(() => {
    if (!nativeCar) return;
    const timer = setTimeout(() => {
      const p = loadLists(history.current);
      lists.current = p;
      void p.then((l) => nativeCar!.setLibrary({ json: JSON.stringify(carLibrary(l)) }))
        .catch((e) => logError('car', e));
    }, lists.current ? 3000 : 500);
    return () => clearTimeout(timer);
  }, [libraryVersion, playlistVersion, likes, recentKey]);

  // The car's buttons.
  useEffect(() => {
    if (!nativeCar) return;
    const h = nativeCar.addListener('action', ({ action, arg, launched }: { action: CarAction; arg?: string; launched: boolean }) => {
      if (launched && action !== 'pause' && action !== 'seek') afterPlay.current = true;
      void run(action, arg).catch((e) => logError('car', e));
    });
    const run = async (action: CarAction, arg?: string) => {
      switch (action) {
        case 'play':
          if (c.landsOnVisibleOnly('play')) c.next(); else c.play();
          break;
        case 'pause': c.pause(); break;
        case 'next': c.next(); break;
        case 'previous': c.previous(); break;
        case 'seek': c.seek(Number(arg ?? 0) / 1000); break;
        case 'playFrom': {
          const l = await (lists.current ?? (lists.current = loadLists(history.current)));
          const r = arg ? resolveCarMedia(arg, l) : null;
          if (!r) return;
          c.setShuffle(r.shuffle);
          c.playTracks(r.tracks, r.index);
          break;
        }
        case 'search': {
          const q = (arg ?? '').trim();
          if (!q) { c.play(); return; }
          const page = await backend.tracks({ q, limit: 50 });
          const tracks = carPlayable(page.tracks, 50);
          if (tracks.length) c.playTracks(tracks, 0);
          break;
        }
      }
    };
    return () => { void h.then((x) => x.remove()); };
  }, [c]);

  // Opened by a car tap: once it plays, back to the background.
  const playing = s.engine.status === 'playing';
  useEffect(() => {
    if (!nativeCar || !afterPlay.current || !playing) return;
    afterPlay.current = false;
    void nativeWidget?.toBack().catch(() => {});
  }, [playing]);

  // Now playing on the car screen.
  const np = carNowPlaying(s);
  const coarse = Math.floor(s.engine.currentTime / 15);
  useEffect(() => {
    if (!nativeCar) return;
    void nativeCar.update(np).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [np.hasTrack, np.title, np.artist, np.album, np.duration, np.playing, np.canNext, s.current?.id, coarse]);
}

/** Whether Android Auto is connected right now (Settings › Android Auto). */
export function useCarConnected(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!nativeCar) return;
    void nativeCar.status().then(({ connected }) => setOn(connected)).catch(() => {});
    const h = nativeCar.addListener('car', ({ connected }) => setOn(connected));
    return () => { void h.then((x) => x.remove()); };
  }, []);
  return on;
}
