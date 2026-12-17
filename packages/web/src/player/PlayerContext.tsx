import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { findYouTubeReplacement } from '../youtube/replacement';
import { hlsAttacher, preloadHls } from './hlsStream';
import { PlaybackEngine } from './engine';
import { createVisibility, YouTubeExternalPlayer } from '../youtube/externalPlayer';
import { PlayerController, type PlayerSnapshot } from './controller';
import { createMediaSession } from './mediaSession';
import { backend } from '../backend';
import { nativeAudioEffects, nativeCast, nativePlayback, nativeSpotify, nativeTidal, nativeTidalEmbed, nativeSecrets, nativeRadio } from '../backend/native';
import { NativeExternalEffects } from './externalEffects';
import { SpotifyExternalPlayer } from '../spotify/externalPlayer';
import { SpotifyInAppPlayer, sharedSpotifyDriver } from '../spotify/webPlayer';
import { TidalExternalPlayer } from '../tidal/externalPlayer';
import { TidalEmbedPlayer, EMBED_FRAME_SCRIPT } from '../tidal/embedPlayer';
import { MixcloudWidgetPlayer } from '../mixcloud/widgetPlayer';
import { NostrKey } from '../tidal/nostr';
import { isPodcastTrack, isMixcloudTrack, isRadioOrPodcast, isYouTubeTrack, nowShowing } from '@ump/core';
import { connectOnAir } from '../radio/onAir';
import { episodeResume, refreshFollowed, saveEpisodePosition } from '../radio/store';
import { KeepScreenOn, ShowOverLockScreen } from './keepScreen';
import { WebAudioSound } from './soundGraph';
import { getSound, subscribeSound } from './soundSettings';
import { streamingOff, subscribeStreamingOn } from '../backend/streamingSwitch';
import { logWarn } from '../log/errorLog';
import { notifyStats } from '../components/useStats';
import { loadLyrics } from '../components/lyricsCache';
import { SOUNDCLOUD_ENABLED, YT_BACKGROUND } from '../backend/features';
import { CastPlayer, connectCast } from './cast';

const Ctx = createContext<PlayerController | null>(null);
const YtCtx = createContext<YouTubeExternalPlayer | null>(null);
const TidalEmbedCtx = createContext<TidalEmbedPlayer | null>(null);
const MixcloudCtx = createContext<MixcloudWidgetPlayer | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { controller, youtube, tidalEmbed, mixcloud } = useMemo(() => {
    // Every source resolves to a plain URL via the backend (server stream route, Android
    // content URI, Subsonic stream URL or a synthesized demo blob), so the engine stays source-agnostic.
    // YouTube songs are the exception: YouTube's own visible player plays them.
    // EQ, levelling, mono/balance and skip silence go through Web Audio, built only once a setting needs it.
    // Spotify and YouTube songs get the phone's own equalizer (Android audio effects) instead.
    const engine = new PlaybackEngine(() => new Audio(), (t) => backend.streamUrl(t), {
      processor: () => new WebAudioSound(),
      externalEffects: nativeAudioEffects ? new NativeExternalEffects(nativeAudioEffects) : undefined,
      attachStream: SOUNDCLOUD_ENABLED ? hlsAttacher() : undefined,
    });
    if (SOUNDCLOUD_ENABLED && backend.soundcloud) void preloadHls().catch(() => {});
    engine.setSound(getSound());
    subscribeSound(() => engine.setSound(getSound()));
    let vis: ReturnType<typeof createVisibility> | null = null;
    const youtube = new YouTubeExternalPlayer(() => vis?.hidden() ?? document.visibilityState === 'hidden');
    engine.addExternalPlayer(youtube);
    // Spotify songs play inside Tunebridge with Spotify's Web Playback SDK when that's switched on (no Spotify app
    // needed), else in the Spotify app (App Remote, Android app only). The first player that handles a song plays it.
    if (backend.spotify) {
      const sp = backend.spotify;
      const inApp = new SpotifyInAppPlayer(sharedSpotifyDriver(() => sp.playbackToken()));
      if (YT_BACKGROUND) { inApp.resumeOwnPauses = true; if (nativePlayback) inApp.inCall = () => nativePlayback!.callState().then((r) => r.inCall); }
      engine.addExternalPlayer(inApp);
    }
    if (nativeSpotify && backend.spotify) {
      const sp = backend.spotify;
      engine.addExternalPlayer(new SpotifyExternalPlayer(nativeSpotify, () => sp.getClientId()));
    }
    // Tunebridge 2: TIDAL songs can play in TIDAL's embed player, signed in with a Nostr key for full songs (when switched on).
    let tidalEmbed: TidalEmbedPlayer | null = null;
    if (YT_BACKGROUND && nativeTidalEmbed && backend.tidal) {
      tidalEmbed = new TidalEmbedPlayer(new NostrKey(nativeSecrets));
      tidalEmbed.onNotice = (msg) => controller.showNotice(msg);
      void nativeTidalEmbed.install({ script: EMBED_FRAME_SCRIPT }).then(
        (r) => { if (!r.supported) logWarn('tidal', `TIDAL's embed player can't be used: ${r.reason ?? 'not supported'}`); },
        (e) => logWarn('tidal', `Couldn't set up TIDAL's embed player: ${e instanceof Error ? e.message : e}`),
      );
      engine.addExternalPlayer(tidalEmbed);
    }
    // Mixcloud mixes play in Mixcloud's own widget player, out of sight (both editions).
    const mixcloud = backend.mixcloud ? new MixcloudWidgetPlayer() : null;
    if (mixcloud) engine.addExternalPlayer(mixcloud);
    // TIDAL songs play through TIDAL's player SDK inside the app (Android app only).
    if (nativeTidal && backend.tidal) engine.addExternalPlayer(new TidalExternalPlayer(nativeTidal, (msg) => controller.showNotice(msg)));
    // Casting: checked before every other player, but only takes songs while a device is connected.
    const cast = nativeCast ? new CastPlayer(nativeCast, { url: (t) => backend.streamUrl(t), art: (t) => backend.artworkUrl(t, 512) }) : null;
    if (cast) engine.addExternalPlayer(cast, { first: true });
    // Created after the external players, so a saved YouTube/Spotify song is restored into the right player.
    const controller = new PlayerController(engine, window.localStorage, undefined, backend.ready);
    controller.explainError = (id) => {
      const sc = id.startsWith('soundcloud:') ? backend.soundcloud?.playbackError : undefined;
      return sc ? sc.call(backend.soundcloud, id).then((reason) => (reason ? { area: 'soundcloud', reason } : null)) : null;
    };
    controller.findReplacement = backend.youtube ? (t) => findYouTubeReplacement(backend, t) : undefined;
    controller.onListen = (id, outcome, info) => { backend.recordListen(id, outcome, info).then(() => notifyStats(id), (e) => logWarn('playback', `Couldn't save a play count: ${e instanceof Error ? e.message : e}`)); };
    vis = createVisibility((hidden, screenOff) => { if (hidden) youtube.appHidden(); controller.setHidden(hidden, { screenOff }); });
    controller.setHidden(vis.hidden());
    if (YT_BACKGROUND) { controller.setBackgroundVideo(true); youtube.backgroundPlay = true; }
    controller.setHiddenProviders(streamingOff());
    // Voice notes and recordings left in a saved queue go when they're hidden (Settings › Music folders).
    backend.recordings?.().then((r) => { if (r.hidden && r.ids.length) controller.removeTracks(r.ids); }, () => {});
    if (cast && nativeCast) { cast.onNotice = (msg) => controller.showNotice(msg); connectCast(nativeCast, cast, controller); }
    controller.setRadioSource((seeds, exclude, count) => backend.radio(seeds, exclude, count));
    // Podcast episodes and Mixcloud mixes start again where they were left.
    controller.resumeAt = (t) => (isPodcastTrack(t) || isMixcloudTrack(t) ? episodeResume(t.id) : undefined);
    connectOnAir(controller, nativeRadio);
    subscribeStreamingOn(() => controller.setHiddenProviders(streamingOff()));
    return { controller, youtube, tidalEmbed, mixcloud };
  }, []);
  useMediaSession(controller);
  useBackgroundPlayback(controller);
  usePrefetchLyrics(controller);
  usePrefetchCovers(controller);
  usePodcastProgress(controller);
  useEffect(() => { void refreshFollowed(); }, []);
  usePictureInPicture(controller);
  return <Ctx.Provider value={controller}><YtCtx.Provider value={youtube}><TidalEmbedCtx.Provider value={tidalEmbed}><MixcloudCtx.Provider value={mixcloud}>{children}<KeepScreenOn controller={controller} /><ShowOverLockScreen controller={controller} /></MixcloudCtx.Provider></TidalEmbedCtx.Provider></YtCtx.Provider></Ctx.Provider>;
}

/** The YouTube player: Now Playing gives it a place to show the video (attach). */
export function useYouTubePlayer(): YouTubeExternalPlayer {
  const y = useContext(YtCtx);
  if (!y) throw new Error('useYouTubePlayer outside PlayerProvider');
  return y;
}

/** TIDAL's embed player (Tunebridge 2), or null. */
export function useTidalEmbed(): TidalEmbedPlayer | null { return useContext(TidalEmbedCtx); }

/** Mixcloud's widget player, or null. */
export function useMixcloudPlayer(): MixcloudWidgetPlayer | null { return useContext(MixcloudCtx); }

export function usePlayer(): PlayerController {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePlayer outside PlayerProvider');
  return c;
}

export function usePlayerState(): PlayerSnapshot {
  const c = usePlayer();
  return useSyncExternalStore(c.subscribe, c.getSnapshot);
}

export const BATTERY_ASKED_KEY = 'ump.batteryAsked.v1';

/**
 * Keep playing with the screen off or the app minimised (Android): hold CPU + Wi-Fi locks while a song
 * our engine plays is playing (YouTube songs can't play in the background), and the first time
 * something plays, ask once to be exempt from battery optimisation (Xiaomi & co. stop apps otherwise).
 */
function useBackgroundPlayback(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const status = s.engine.status;
  const awake = (status === 'playing' || status === 'loading') && s.current !== null && (YT_BACKGROUND || !isYouTubeTrack(s.current));
  useEffect(() => {
    if (!nativePlayback) return;
    nativePlayback.setKeepAwake({ on: awake }).catch(() => {});
  }, [awake]);
  useEffect(() => {
    if (!nativePlayback || status !== 'playing' || localStorage.getItem(BATTERY_ASKED_KEY)) return;
    localStorage.setItem(BATTERY_ASKED_KEY, '1');
    nativePlayback.batteryStatus()
      .then((b) => (b.unrestricted ? undefined : nativePlayback!.requestUnrestrictedBattery()))
      .catch(() => {});
  }, [status]);
}

/** Remember where a podcast episode or Mixcloud mix was left: every 5 s while it plays, and when it pauses or changes. */
function usePodcastProgress(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const t = s.current;
  const id = t && (isPodcastTrack(t) || isMixcloudTrack(t)) ? t.id : null;
  const playing = s.engine.status === 'playing';
  useEffect(() => {
    if (!id) return;
    const note = () => {
      const e = c.getSnapshot().engine;
      if (e.trackId === id && e.currentTime > 0) saveEpisodePosition(id, e.currentTime, e.duration ?? 0);
    };
    const timer = playing ? setInterval(note, 5000) : null;
    return () => { if (timer) clearInterval(timer); note(); };
  }, [id, playing]);
}

/** Look up the lyrics of a song once it has been playing for a moment, so they're ready when Lyrics is opened. */
function usePrefetchLyrics(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const t = s.current;
  const playing = s.engine.status === 'playing';
  useEffect(() => {
    if (!t || !playing || isRadioOrPodcast(t) || isMixcloudTrack(t)) return;
    const timer = setTimeout(() => { void loadLyrics(t); }, 2000);
    return () => clearTimeout(timer);
  }, [t?.id, playing]);
}

/** Fetch the current and next song's big cover early, so Now Playing shows it at once (streaming covers come from the web). */
function usePrefetchCovers(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const cur = s.current;
  useEffect(() => {
    for (const t of [cur, c.upNext()]) {
      if (!t || t.hasArtwork === false) continue;
      const url = backend.artworkUrl(t, 512);
      if (url) { const img = new Image(); img.decoding = 'async'; img.src = url; }
    }
  }, [cur?.id, s.queue.order.length]);
}

/** Lock-screen / notification / headset controls. */
function useMediaSession(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const ms = useMemo(() => createMediaSession(), []);
  useEffect(() => {
    if (!ms) return;
    ms.setActionHandler('play', () => c.play());
    ms.setActionHandler('pause', () => c.pause());
    ms.setActionHandler('stop', () => c.pause());
    ms.setActionHandler('nexttrack', () => c.next());
    ms.setActionHandler('previoustrack', () => c.previous());
    ms.setActionHandler('seekto', (d) => { if (d.seekTime != null) c.seek(d.seekTime); });
  }, [c, ms]);
  const t = s.current;
  const shown = t ? nowShowing(t, s.onAir) : null;
  useEffect(() => {
    if (!ms) return;
    ms.setMetadata(t && shown ? { title: shown.title, artist: shown.artist, album: t.album, artwork: backend.artworkUrl(t, 512) } : null);
  }, [ms, t, shown?.title, shown?.artist]);
  const status = s.engine.status;
  useEffect(() => {
    // "loading" says nothing yet (restoring the queue at launch loads a song without playing it).
    // A song that errored or stopped still counts as "paused" while it's loaded; "none" only when nothing is.
    if (!ms || status === 'loading') return;
    ms.setPlaybackState(status === 'playing' ? 'playing' : t ? 'paused' : 'none');
  }, [ms, status, t]);
  // Keep the notification's progress bar in sync on state changes and every ~5 s.
  const duration = s.engine.duration ?? 0;
  const coarse = Math.floor(s.engine.currentTime / 5);
  useEffect(() => {
    if (ms && duration > 0) ms.setPositionState({ duration, position: c.getSnapshot().engine.currentTime });
  }, [ms, c, duration, coarse, status, t?.id]);
}

/**
 * Android picture-in-picture for YouTube songs: while one plays, minimising the app shrinks it into a
 * small floating window (the video stays visible, so YouTube allows it) instead of skipping it.
 * The window's previous / play-pause / next buttons come back here as "pipAction" events.
 */
function usePictureInPicture(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const playing = s.engine.status === 'playing' || s.engine.status === 'loading';
  // Tunebridge 2 plays YouTube songs in the background, so minimising needs no window.
  const auto = !YT_BACKGROUND && playing && s.current !== null && isYouTubeTrack(s.current);
  useEffect(() => {
    if (!nativePlayback) return;
    nativePlayback.setPip({ auto, playing }).catch(() => {});
  }, [auto, playing]);
  useEffect(() => {
    if (!nativePlayback) return;
    const h = nativePlayback.addListener('pipAction', ({ action }) => {
      if (action === 'previous') c.previous();
      else if (action === 'next') c.next();
      else if (action === 'pause') c.pause();
      else c.play();
    });
    return () => { void h.then((x) => x.remove()); };
  }, [c]);
}
