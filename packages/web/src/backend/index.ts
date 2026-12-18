import { setupPending } from '../setup/firstRun';
import type { Backend } from './types';
import { isStreamingOn, streamingOff, subscribeStreamingOn } from './streamingSwitch';
import { HttpBackend } from './http';
import { DeviceBackend } from './device';
import { IndexedDbKV } from './kv';
import { SOUNDCLOUD_ENABLED, TIDAL_ENABLED } from './features';
import { isNativeApp, nativeGoogle, nativeDrive, nativeOneDrive, nativeFunkwhale, nativeMediaLibrary, nativeSecrets, nativeSpotify, nativeTidal, nativeSoundCloud } from './native';

export * from './types';

/** Public identity of the release APK (not secrets): package name and signing certificate SHA-1. */
export const ANDROID_PACKAGE = 'io.github.thegomtor.unifiedplayer';
export const ANDROID_CERT_SHA1 = 'AB5D543B6AA4E5F784E42C2488644380642E1DD0';

function createBackend(): Backend {
  // Inside the Android app there is no Node server: everything runs on the phone.
  // `?device` lets you preview the on-device backend in a desktop browser; add `&demo` for the synthesized demo songs.
  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const forceDevice = params.has('device');
  if (!isNativeApp() && !forceDevice) return new HttpBackend();
  const native = isNativeApp();
  const backend = new DeviceBackend({
    demo: !native && params.has('demo'),
    kv: new IndexedDbKV(),
    mediaLibrary: native ? nativeMediaLibrary : null,
    secrets: native ? nativeSecrets : {
      // Browser preview only: never used in the app.
      async get(k) { return sessionStorage.getItem(k); },
      async set(k, v) { sessionStorage.setItem(k, v); },
      async remove(k) { sessionStorage.removeItem(k); },
    },
    // Routes handled natively by MediaWebViewClient.java (Range-capable, numeric ids only).
    localMediaUrl: (id) => `/_ump_media_/${encodeURIComponent(id)}`,
    localArtworkUrl: (albumId) => `/_ump_art_/${encodeURIComponent(albumId)}`,
    objectUrl: (data, mime) => URL.createObjectURL(new Blob([data as BlobPart], { type: mime })),
    revokeObjectUrl: (u) => URL.revokeObjectURL(u),
    // Android WebView reports 'wifi' / 'cellular' (Network Information API); undefined elsewhere.
    connectionType: () => (navigator as Navigator & { connection?: { type?: string } }).connection?.type,
    // Lets the user restrict their YouTube API key to this app (Google Cloud "Android apps" restriction).
    spotifyNative: native ? nativeSpotify : null,
    googleNative: native ? nativeGoogle : null,
    driveNative: native ? nativeDrive : null,
    oneDriveNative: native ? nativeOneDrive : null,
    funkwhaleNative: native ? nativeFunkwhale : null,
    tidalNative: native && TIDAL_ENABLED ? nativeTidal : null,
    tidal: TIDAL_ENABLED,
    soundcloud: SOUNDCLOUD_ENABLED,
    audius: true,
    mixcloud: true,
    soundCloudNative: native && SOUNDCLOUD_ENABLED ? nativeSoundCloud : null,
    youtubeHeaders: native ? { 'X-Android-Package': ANDROID_PACKAGE, 'X-Android-Cert': ANDROID_CERT_SHA1 } : undefined,
  });
  // Plays waiting for Last.fm/ListenBrainz are retried in the background.
  backend.scrobble.start();
  backend.shared?.start();
  // Songs of streaming services switched off in Settings are hidden until switched back on.
  backend.setHiddenProviders(streamingOff());
  subscribeStreamingOn(() => backend.setHiddenProviders(streamingOff()));
  // Pick up new/removed songs on every launch (like the server's SCAN_ON_START).
  // On a first start the setup assistant asks for music access first, so the scan waits for it.
  if (!setupPending()) backend.ready.then(() => backend.refreshAll()).catch(() => {});
  // Spotify and YouTube import only what the user picks (Settings › Import). TIDAL (paused) still keeps its favourites up to date.
  backend.tidal?.status().then((s) => {
    if (s.signedIn && isStreamingOn('tidal') && (!s.sync.at || Date.now() - Date.parse(s.sync.at) > 6 * 3600_000)) void backend.tidal?.syncLibrary();
  }).catch(() => {});
  return backend;
}

export const backend: Backend = createBackend();
