import type { PluginListenerHandle } from '@capacitor/core';
import { Capacitor, registerPlugin, type PermissionState } from '@capacitor/core';
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';
import type { SongTags } from '@ump/core';
import type { MediaLibrary, NativeAudioTrack, PermissionResult, SecretStore } from './device';
import type { AddedFolder } from './types';

/**
 * JS side of the app's own native plugin (android/app/src/main/java/.../MediaLibraryPlugin.java),
 * which reads Android's MediaStore audio index.
 */
interface MediaLibraryPlugin {
  checkPermissions(): Promise<{ audio: PermissionState }>;
  requestPermissions(): Promise<{ audio: PermissionState }>;
  listTracks(): Promise<{ tracks: NativeAudioTrack[] }>;
  writeTags(o: { id: string; title: string; artist: string; album: string }): Promise<{ original: SongTags; track?: NativeAudioTrack }>;
  writeArt(o: { id: string; image?: string; mime?: string; width?: number; height?: number; reset?: boolean }): Promise<{ track?: NativeAudioTrack }>;
  readLyrics(o: { id: string }): Promise<{ lyrics: string | null }>;
  readGenres(o: { ids: string[] }): Promise<{ genres: Record<string, string> }>;
  requestWriteAccess(o: { ids: string[] }): Promise<{ granted: boolean }>;
  deleteFiles(o: { ids: string[] }): Promise<{ deleted: string[] }>;
  listFolders(): Promise<{ folders: AddedFolder[] }>;
  pickFolder(): Promise<{ folder: AddedFolder | null }>;
  removeFolder(o: { uri: string }): Promise<void>;
  listFolderTracks(): Promise<{ tracks: NativeAudioTrack[] }>;
  addListener(event: 'folderScan', cb: (p: { processed: number; total: number }) => void): Promise<PluginListenerHandle>;
}

const MediaLibraryNative = registerPlugin<MediaLibraryPlugin>('MediaLibrary');

const toResult = (s: PermissionState): PermissionResult => (s === 'granted' ? 'granted' : s === 'denied' ? 'denied' : 'prompt');

export const nativeMediaLibrary: MediaLibrary = {
  async permission(request) {
    const cur = await MediaLibraryNative.checkPermissions();
    if (cur.audio === 'granted' || !request) return toResult(cur.audio);
    return toResult((await MediaLibraryNative.requestPermissions()).audio);
  },
  async list() {
    return (await MediaLibraryNative.listTracks()).tracks;
  },
  async writeTags(id, tags) {
    return MediaLibraryNative.writeTags({ id, ...tags });
  },
  async writeArt(id, art) {
    return MediaLibraryNative.writeArt({ id, ...art });
  },
  async requestWriteAccess(ids) {
    return (await MediaLibraryNative.requestWriteAccess({ ids })).granted;
  },
  async readGenres(ids) {
    return (await MediaLibraryNative.readGenres({ ids })).genres ?? {};
  },
  async readLyrics(id) {
    return (await MediaLibraryNative.readLyrics({ id })).lyrics;
  },
  async deleteFiles(ids) {
    return (await MediaLibraryNative.deleteFiles({ ids })).deleted;
  },
  async listFolders() { return (await MediaLibraryNative.listFolders()).folders; },
  async pickFolder() { return (await MediaLibraryNative.pickFolder()).folder; },
  async removeFolder(uri) { await MediaLibraryNative.removeFolder({ uri }); },
  async listFolderTracks(onProgress) {
    const sub = onProgress ? await MediaLibraryNative.addListener('folderScan', onProgress) : null;
    try { return (await MediaLibraryNative.listFolderTracks()).tracks; } finally { void sub?.remove(); }
  },
};

/** Android Keystore-backed secret storage (the Subsonic password lives here, not in IndexedDB). */
export const nativeSecrets: SecretStore = {
  async get(key) {
    try { return (await SecureStoragePlugin.get({ key })).value; } catch { return null; } // throws when missing
  },
  async set(key, value) { await SecureStoragePlugin.set({ key, value }); },
  async remove(key) { try { await SecureStoragePlugin.remove({ key }); } catch { /* not present */ } },
};

export const isNativeApp = () => Capacitor.isNativePlatform();

/** JS side of PlaybackPlugin.java: background-playback locks, battery exemption, YouTube hand-off. */
interface PlaybackNative {
  setKeepAwake(o: { on: boolean }): Promise<void>;
  batteryStatus(): Promise<{ unrestricted: boolean }>;
  requestUnrestrictedBattery(): Promise<void>;
  openAppSettings(): Promise<void>;
  openYouTube(o: { url: string }): Promise<{ opened: boolean }>;
  setKeepScreenOn(o: { on: boolean }): Promise<void>;
  /** Dark system-bar icons for a light theme. */
  setLightBars(o: { light: boolean }): Promise<void>;
  setDimmed(o: { on: boolean }): Promise<void>;
  /** Show the app on top of the lock screen (no unlock needed). */
  setShowWhenLocked(o: { on: boolean }): Promise<void>;
  /** auto: shrink to a floating window when minimised; playing: which button the window shows. */
  setPip(o: { auto: boolean; playing: boolean }): Promise<void>;
  /** A phone or internet call ringing or going on. */
  callState(): Promise<{ inCall: boolean }>;
  addListener(event: 'pipAction', cb: (d: { action: 'previous' | 'play' | 'pause' | 'next' }) => void): Promise<PluginListenerHandle>;
}

const PlaybackPlugin = registerPlugin<PlaybackNative>('Playback');

/** Only in the Android app (null in a browser). */
export const nativePlayback: PlaybackNative | null = Capacitor.isNativePlatform() ? PlaybackPlugin : null;

/** JS side of AppIconPlugin.java: which colour the home-screen icon has (applied when the app leaves the screen). */
export interface AppIconNative { setIcon(o: { name: string }): Promise<void> }
export const nativeAppIcon: AppIconNative | null = Capacitor.isNativePlatform() ? registerPlugin<AppIconNative>('AppIcon') : null;

/** JS side of WidgetPlugin.java: the home-screen widgets (song, cover, buttons). */
export type WidgetAction = 'play' | 'pause' | 'previous' | 'next' | 'like' | 'open';
export interface WidgetUpdate {
  hasTrack: boolean; title: string; artist: string; playing: boolean; liked: boolean;
  /** 0xAARRGGBB as a number (the cover colour). */
  color: number;
  /** Milliseconds. */
  position: number; duration: number;
  /** Play / next / previous would land on a YouTube song: those buttons open the app's floating window. */
  ytPlay: boolean; ytNext: boolean; ytPrev: boolean;
}
interface WidgetNative {
  update(o: WidgetUpdate): Promise<void>;
  /** data: base64 image; url: a cover on another site for the phone to download; neither: no cover. */
  setCover(o: { data?: string; url?: string }): Promise<void>;
  count(): Promise<{ count: number }>;
  /** After a widget tap opened the app and the song plays: back to the background. */
  toBack(): Promise<void>;
  /** After a widget tap opened the app for a YouTube song: shrink into the floating window. */
  enterPip(): Promise<void>;
  /** launched: the tap opened the app (it wasn't running, or the song is a YouTube song). */
  addListener(event: 'action', cb: (d: { action: WidgetAction; launched: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'refresh', cb: () => void): Promise<PluginListenerHandle>;
}

/** Only in the Android app (null in a browser). */
export const nativeWidget: WidgetNative | null = Capacitor.isNativePlatform() ? registerPlugin<WidgetNative>('Widget') : null;

/** JS side of CarPlugin.java: Android Auto (lists for the car screen, now playing, the car's buttons). */
export type CarAction = 'play' | 'pause' | 'next' | 'previous' | 'seek' | 'playFrom' | 'search';
export interface CarNowPlaying {
  hasTrack: boolean; title: string; artist: string; album: string;
  /** Milliseconds. */
  duration: number; position: number;
  playing: boolean; canNext: boolean;
}
interface CarNative {
  status(): Promise<{ connected: boolean }>;
  /** CarLibrary as JSON. */
  setLibrary(o: { json: string }): Promise<void>;
  update(o: CarNowPlaying): Promise<void>;
  /** arg: seek position in ms, a media id (playFrom) or the spoken query (search). launched: the tap opened the app. */
  addListener(event: 'action', cb: (d: { action: CarAction; arg?: string; launched: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'car', cb: (d: { connected: boolean }) => void): Promise<PluginListenerHandle>;
}

/** Only in the Android app (null in a browser). */
export const nativeCar: CarNative | null = Capacitor.isNativePlatform() ? registerPlugin<CarNative>('Car') : null;

/** JS side of SpotifyPlugin.java: remote-controls the Spotify app and relays the sign-in redirect. */
export interface SpotifyPlayerState { uri: string | null; paused: boolean; positionMs: number; durationMs: number }
export interface SpotifyNative {
  isInstalled(): Promise<{ installed: boolean }>;
  openAuth(o: { url: string }): Promise<void>;
  openStore(): Promise<void>;
  connect(o: { clientId: string }): Promise<void>;
  disconnect(): Promise<void>;
  play(o: { uri: string }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seekTo(o: { ms: number }): Promise<void>;
  addListener(event: 'playerState', cb: (s: SpotifyPlayerState) => void): Promise<PluginListenerHandle>;
  addListener(event: 'disconnected', cb: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'authRedirect', cb: (d: { url: string }) => void): Promise<PluginListenerHandle>;
}
const SpotifyPluginJs = registerPlugin<SpotifyNative>('Spotify');
/** Only in the Android app (null in a browser). */
export const nativeSpotify: SpotifyNative | null = Capacitor.isNativePlatform() ? SpotifyPluginJs : null;

/** JS side of FunkwhalePlugin.java: opens the server's sign-in page and relays the redirect. */
export interface FunkwhaleNative {
  openAuth(o: { url: string }): Promise<void>;
  addListener(event: 'authRedirect', cb: (d: { url: string }) => void): Promise<PluginListenerHandle>;
}
/** Only in the Android app (null in a browser). */
export const nativeFunkwhale: FunkwhaleNative | null = Capacitor.isNativePlatform() ? registerPlugin<FunkwhaleNative>('Funkwhale') : null;

/** JS side of TidalPlugin.kt: TIDAL's SDK for sign-in, the API token, API calls and playback. */
export interface TidalPlayerState {
  id: string | null;
  state: 'IDLE' | 'PLAYING' | 'NOT_PLAYING' | 'STALLED';
  positionMs: number;
  durationMs: number;
  /** Set when TIDAL plays only a 30-second preview (e.g. SUBSCRIPTION: no TIDAL subscription). */
  preview: string | null;
}
export interface TidalNative {
  /** restartNeeded: a different client ID only takes effect after the app is restarted. */
  configure(o: { clientId: string; scopes: string[] }): Promise<{ restartNeeded: boolean }>;
  status(): Promise<{ configured: boolean; signedIn: boolean }>;
  login(): Promise<void>;
  logout(): Promise<void>;
  token(): Promise<{ token: string | null; userId: string | null }>;
  request(o: { url: string }): Promise<{ status: number; body: string }>;
  play(o: { id: string; positionMs?: number }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seekTo(o: { positionMs: number }): Promise<void>;
  stop(): Promise<void>;
  addListener(event: 'playerState', cb: (s: TidalPlayerState) => void): Promise<PluginListenerHandle>;
  addListener(event: 'ended', cb: (d: { id: string | null }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'playerError', cb: (d: { id: string | null; code: string; message: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'authResult', cb: (d: { ok: boolean; error: string | null }) => void): Promise<PluginListenerHandle>;
}
const TidalPluginJs = registerPlugin<TidalNative>('Tidal');
/** Only in the Android app (null in a browser). */
export const nativeTidal: TidalNative | null = Capacitor.isNativePlatform() ? TidalPluginJs : null;

/** Sign in with Google for YouTube (GooglePlugin.java). Tokens stay with Google Play services. */
export interface GoogleNative {
  available(): Promise<{ available: boolean }>;
  /** A current access token; interactive=false never shows a screen (rejects with code NEEDS_SIGN_IN). */
  authorize(o: { interactive: boolean; scope?: 'youtube' | 'drive' | 'driveFull' }): Promise<{ token: string }>;
}

/** Google Drive songs on the phone (DrivePlugin.java); streaming is MediaWebViewClient's /_ump_drive_/. */
export interface DriveNative {
  readTags(o: { fileId: string }): Promise<import('@ump/core').DriveTags>;
  keepCovers(o: { ids: string[] }): Promise<void>;
  signOut(): Promise<void>;
}

const GooglePluginJs = registerPlugin<GoogleNative>('Google');
/** Present only inside the Android app. */
export const nativeGoogle: GoogleNative | null = Capacitor.isNativePlatform() ? GooglePluginJs : null;
const DrivePluginJs = registerPlugin<DriveNative>('Drive');
/**
 * OneDrive on the phone (OneDrivePlugin.java): the sign-in (Microsoft's page in the browser, PKCE) and its tokens live
 * on the phone (refresh token encrypted with a Keystore key); streaming is MediaWebViewClient's /_ump_onedrive_/.
 */
export interface OneDriveNative extends DriveNative {
  /** Whether this build has the app's Microsoft registration (client ID) built in. */
  info(): Promise<{ configured: boolean }>;
  /** Opens Microsoft's sign-in page; the outcome comes as a "signInResult" event. */
  signIn(): Promise<void>;
  /** A current access token; rejects with code NEEDS_SIGN_IN when the sign-in is gone. */
  token(): Promise<{ token: string }>;
  addListener(event: 'signInResult', cb: (r: { ok: boolean; error?: string }) => void): Promise<PluginListenerHandle>;
}
const OneDrivePluginJs = registerPlugin<OneDriveNative>('OneDrive');
export const nativeOneDrive: OneDriveNative | null = Capacitor.isNativePlatform() ? OneDrivePluginJs : null;
export const nativeDrive: DriveNative | null = Capacitor.isNativePlatform() ? DrivePluginJs : null;

/** The phone's equalizer for Spotify and YouTube songs (AudioEffectsPlugin.java). */
export interface AudioEffectsNative {
  /** session: effects on an app's audio (Spotify); global: on the phone's output (YouTube). */
  probe(): Promise<{ session: boolean; global: boolean }>;
  setEq(o: { enabled: boolean; preampDb: number; gains: number[] }): Promise<unknown>;
  setTarget(o: { target: string | null }): Promise<unknown>;
}
const AudioEffectsJs = registerPlugin<AudioEffectsNative>('AudioEffects');
/** Present only inside the Android app. */
export const nativeAudioEffects: AudioEffectsNative | null = Capacitor.isNativePlatform() ? AudioEffectsJs : null;

/** Settings › Error log (DiagnosticsPlugin.java). */
export interface DiagnosticsNative {
  info(): Promise<{ app: string; android: string; device: string }>;
  /** The report of a crash since the last start (then forgotten). */
  takeCrash(): Promise<{ report?: string; at?: number }>;
  shareText(o: { text: string; fileName: string; title?: string; mimeType?: string }): Promise<void>;
  /** Shares a line of text through Android's share sheet (newer builds only). */
  shareLink?(o: { text: string; title?: string }): Promise<void>;
}
const DiagnosticsJs = registerPlugin<DiagnosticsNative>('Diagnostics');
/** Present only inside the Android app. */
export const nativeDiagnostics: DiagnosticsNative | null = Capacitor.isNativePlatform() ? DiagnosticsJs : null;

/** In-app updates from the public releases repo (UpdatePlugin.java). */
export interface UpdatesNative {
  canInstall(): Promise<{ allowed: boolean }>;
  openInstallSettings(): Promise<void>;
  /** Downloads the APK and opens Android's installer; refuses anything but a newer Tunebridge signed with the same key. */
  install(o: { url: string; build: number }): Promise<void>;
  addListener(e: 'progress', cb: (p: { received: number; total: number }) => void): Promise<PluginListenerHandle>;
}
const UpdatesJs = registerPlugin<UpdatesNative>('Updates');
/** Present only inside the Android app. */
export const nativeUpdates: UpdatesNative | null = Capacitor.isNativePlatform() ? UpdatesJs : null;

export type CastSessionState = 'none' | 'connecting' | 'connected';
export interface CastNative {
  status(): Promise<{ available: boolean; state: CastSessionState; device: string | null }>;
  pick(): Promise<void>;
  disconnect(): Promise<void>;
  loadMedia(o: { url: string; contentType: string; title: string; artist: string; album: string; art: string | null; durationSec: number | null; startSec: number; play: boolean }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stopMedia(): Promise<void>;
  seek(o: { sec: number }): Promise<void>;
  setVolume(o: { volume: number; muted: boolean }): Promise<void>;
  addListener(e: 'session', cb: (s: { state: CastSessionState; device: string | null }) => void): Promise<PluginListenerHandle>;
  addListener(e: 'state', cb: (s: { status?: 'playing' | 'paused' | 'loading'; time?: number; duration?: number }) => void): Promise<PluginListenerHandle>;
  addListener(e: 'ended', cb: () => void): Promise<PluginListenerHandle>;
  addListener(e: 'error', cb: (e: { message: string }) => void): Promise<PluginListenerHandle>;
}
/** Google Cast (Chromecast and speakers/TVs with it built in): Android app only. */
export const nativeCast: CastNative | null = Capacitor.isNativePlatform() ? registerPlugin<CastNative>('Cast') : null;

/** Tunebridge 2: puts Tunebridge's helper script into TIDAL's embed frames (TidalEmbedPlugin.java). */
export interface TidalEmbedNative {
  install(o: { script: string }): Promise<{ supported: boolean; reason?: string }>;
}
export const nativeTidalEmbed: TidalEmbedNative | null = Capacitor.isNativePlatform() ? registerPlugin<TidalEmbedNative>('TidalEmbed') : null;

/** The song a radio station says is on air: the phone takes a short look at the stream every 20 s (RadioPlugin.java). */
export interface RadioNative {
  watch(o: { id: string; url: string }): Promise<void>;
  unwatch(): Promise<void>;
  addListener(event: 'title', cb: (e: { id: string; title: string }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'noTitles', cb: (e: { id: string }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'failed', cb: (e: { id: string; reason: string }) => void): Promise<{ remove(): Promise<void> }>;
}
export const nativeRadio: RadioNative | null = Capacitor.isNativePlatform() ? registerPlugin<RadioNative>('Radio') : null;

/** SoundCloud songs' stream proxy (SoundCloudPlugin.java, Tunebridge 2): takes the client ID the page found. */
export const nativeSoundCloud = registerPlugin<{
  setClientId(o: { id: string }): Promise<{ ok: boolean }>;
  /** Why the stream proxy couldn't play a song (asked once; then forgotten). */
  lastError(o: { id: string }): Promise<{ reason?: string | null }>;
}>('SoundCloud');

/** JS side of InAppBrowserPlugin.java: web pages shown over Tunebridge, so the app stays in front and music keeps playing. */
export interface InAppBrowserNative {
  open(options: { url: string }): Promise<void>;
  close(): Promise<void>;
}
/** Only in the Android app (null in a browser). */
export const nativeInAppBrowser: InAppBrowserNative | null = Capacitor.isNativePlatform() ? registerPlugin<InAppBrowserNative>('InAppBrowser') : null;
