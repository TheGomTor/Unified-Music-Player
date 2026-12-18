import {
  CatalogStore, PlaylistStore, funkwhaleToRecord, funkwhaleStreamUrl, albumKey, findDuplicates, cleanMerges, combineStats, type DuplicateMerge, SubsonicClient, JellyfinClient, jellyfinServerInfo, embyServerInfo, jellyfinSignIn, cleanJellyfinUrl, MEDIA_SERVER_LABEL, type MediaServerKind, randomSalt, plexCreatePin, plexCheckPin, plexAccount, plexServers, plexPickConnection, PlexServerClient, plexToRecord, plexServerOf, plexStreamUrl, plexArtUrl, PLEX_TV, type PlexIdentity, type PlexConnection, type PlexServer, summarizeAlbums, summarizeArtists, summarizeGenres, summarizeYears, browseSongs, browseFolder, folderTracks, withSourceRoots, listMusicFolders, cleanExcluded, cleanFolder, inFolders, type GenreQuery, type SongSelection, type SourceFilter, browseTrackIds, type BrowseSelection, type AlbumQuery, type ArtistQuery, DEMO_CATALOG, demoCoverSvg, synthesizeWav,
  type CatalogInput, type PlaylistStoreData, type RemovedTrack, type ProviderInfo, type Track, type CatalogEntry,
  type Lyrics, type LyricsPick, cleanSongTags, canEditTagsOf, isAddedFolderSong, toPublicTrack, makeListenRecord, listeningStats, yearRecap, type ListenInfo, type StatsPeriod, type SongTags, LikesStore, StatsStore, SmartStore, smartSummary, radioFromLibrary, EMPTY_RESULT, mergeStats, smartToAdd, playlistsToAdd, parseM3U, matchM3U, writeM3U, m3uLocation, type BackupData, type BackupResult, type SmartPlaylist, type SmartPlaylistInput, type SmartDetail, type TrackStats, type ListenOutcome, type LikesState, type LikedTrack, type LikedAlbum, type PlaylistEntry, isYouTubeTrack, youtubeThumbnail, isSpotifyTrack, isTidalTrack, isSoundCloudTrack, isAudiusTrack, isMixcloudTrack,
} from '@ump/core';
import { phoneIdMapper, MISSING_PHONE_PREFIX, sameSongKey, duplicateKey, type Playlist } from '@ump/core';
import { STORAGE_GROUP_LABEL, TIDY_EVERY_MS, isClearableCache, planTidy, storageGroupOf, storedSize, type StorageGroup } from '@ump/core';
import type { StorageSource, StorageUse, TidyResult } from './types';
import type { AddedFolder, AddedFoldersSource, Backend, PlexSettings, JellyfinSettings, JellyfinSettingsInput, BatchTagChange, BatchTagResult, EntrySnapshot, RefreshResult, RefreshStatus, SubsonicSettings, SubsonicSettingsInput, TrackPage, TracksQuery } from './types';
import type { KeyValueStore } from './kv';
import { DeviceLyrics, type LyricsOptions } from './deviceLyrics';
import { DeviceArtistInfo } from './deviceArtistInfo';
import { DeviceGenres } from './deviceGenres';
import { YouTubeService } from './youtube';
import { ScrobbleManager } from './scrobble';
import { ListenHistory } from './listenHistory';
import { SpotifyService } from './spotify';
import { TidalService } from './tidal';
import { SoundCloudService } from './soundcloud';
import { AudiusService } from './audius';
import { MixcloudService } from './mixcloud';
import type { DriveNative, GoogleNative, OneDriveNative, FunkwhaleNative, SpotifyNative, TidalNative } from './native';
import { YouTubeAccountService } from './youtubeAccount';
import { GoogleDriveService, type CloudFolderService } from './drive';
import { OneDriveService } from './onedrive';
import { FunkwhaleService } from './funkwhale';
import type { ImportWriter } from './playlistImport';
import { youTubeCopy } from '../youtube/replacement';
import { DeviceArt, type ArtOptions } from './deviceArt';
import { SharedPlaylists } from './sharedPlaylists';
import { logError, logInfo, logWarn } from '../log/errorLog';

/** One row from Android's MediaStore, as returned by the native MediaLibrary plugin. */
export interface NativeAudioTrack {
  id: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  albumArtist?: string | null;
  albumId: string | null;
  /** MediaStore TRACK: disc * 1000 + track number (0 = unknown). */
  track?: number | null;
  year?: number | null;
  genre?: string | null;
  durationMs: number | null;
  mimeType?: string | null;
  /** content:// URI of the audio file. */
  uri: string;
  displayName?: string | null;
  /** Folder of the file on its storage volume, e.g. "Music/Queen/" (Android 10+). */
  relativePath?: string | null;
}

export type PermissionResult = 'granted' | 'denied' | 'prompt';

export interface MediaLibrary {
  permission(request: boolean): Promise<PermissionResult>;
  list(): Promise<NativeAudioTrack[]>;
  /**
   * Write title/artist/album into a phone song's file (Android asks the user to allow it).
   * Returns the tags the file had before and the song's refreshed MediaStore row.
   */
  writeTags?(id: string, tags: SongTags): Promise<{ original: SongTags; track?: NativeAudioTrack | null }>;
  /** Put a new front cover into a phone song's file, or (reset) the one it had before its first cover change. */
  writeArt?(id: string, art: { image: string; mime: string; width: number; height: number } | { reset: true }): Promise<{ track?: NativeAudioTrack | null }>;
  /** Lyrics in a phone song's tags (null when there are none or the file type can't be read). */
  readLyrics?(id: string): Promise<string | null>;
  /** Genres read from phone files whose MediaStore row has none: id → genre, "" = the file has none; unreadable ids left out. */
  readGenres?(ids: string[]): Promise<Record<string, string>>;
  /** Ask once for write access to several files (Android 11+); false if the user said no. */
  requestWriteAccess?(ids: string[]): Promise<boolean>;
  /** Delete songs' files for good (Android asks once for the batch); returns the ids whose files are gone. */
  deleteFiles?(ids: string[]): Promise<string[]>;
  /** Folders added by hand (FolderLibrary.java). */
  listFolders?(): Promise<AddedFolder[]>;
  pickFolder?(): Promise<AddedFolder | null>;
  removeFolder?(uri: string): Promise<void>;
  /** The added folders' songs (tags read on the phone, unchanged files from the last scan). */
  listFolderTracks?(onProgress?: (p: { processed: number; total: number }) => void): Promise<NativeAudioTrack[]>;
}

/**
 * Android's own music index plus the songs of folders added by hand. A file found both ways (same folder and file
 * name, case-insensitive) is kept once, as Android's row, so its id, likes and play counts stay the same.
 */
export function mergeFolderRows(media: NativeAudioTrack[], folder: NativeAudioTrack[]): NativeAudioTrack[] {
  const key = (n: NativeAudioTrack) => (n.displayName ? `${n.relativePath ?? ''}${n.displayName}`.toLowerCase() : null);
  const have = new Set(media.map(key).filter((k): k is string => !!k));
  return [...media, ...folder.filter((n) => { const k = key(n); return !k || !have.has(k); })];
}

export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface DeviceDeps {
  kv: KeyValueStore;
  /** The WebView's own estimate of what the app stores (navigator.storage.estimate). */
  storageEstimate?: () => Promise<{ usage?: number }>;
  /** null when not running inside the Android app (e.g. web preview). */
  mediaLibrary: MediaLibrary | null;
  secrets: SecretStore;
  /** URL for a phone song by MediaStore id (served with Range support by MediaWebViewClient.java). */
  localMediaUrl: (sourceId: string) => string;
  /** URL for phone album art by MediaStore album id. */
  localArtworkUrl: (albumId: string) => string;
  /** Create a playable URL for in-memory audio (URL.createObjectURL). */
  objectUrl: (data: Uint8Array, mime: string) => string;
  revokeObjectUrl?: (url: string) => void;
  fetch?: typeof fetch;
  /** Tests: a fake plex.tv. */
  plexTvUrl?: string;
  /** How long a Plex server address gets to answer before the next is tried (default 4 s). */
  plexProbeMs?: number;
  now?: () => number;
  /** Headers identifying the Android app to Google, for API keys restricted to it. */
  youtubeHeaders?: Record<string, string>;
  /** The Spotify plugin (Android app only). */
  spotifyNative?: SpotifyNative | null;
  /** Sign in with Google for YouTube (GooglePlugin); null outside the app. */
  googleNative?: GoogleNative | null;
  /** Google Drive songs (DrivePlugin); without it there's no Drive source. */
  driveNative?: DriveNative | null;
  /** Tests: a fake Drive API (also turns the Drive source on without the native side). */
  driveBaseUrl?: string;
  driveMediaUrl?: (fileId: string) => string;
  /** OneDrive songs (OneDrivePlugin); without it there's no OneDrive source. */
  oneDriveNative?: OneDriveNative | null;
  funkwhaleNative?: FunkwhaleNative | null;
  /** Tests: a fake Drive API for shared playlists (also turns them on without the native side). */
  sharedBaseUrl?: string;
  /** Tests: open Funkwhale's sign-in page here instead of the browser. */
  funkwhaleOpenUrl?: (url: string) => void;
  /** Tests: a fake Graph API and token (also turn the OneDrive source on without the native side). */
  oneDriveBaseUrl?: string;
  oneDriveToken?: () => Promise<string>;
  oneDriveMediaUrl?: (id: string) => string;
  /** The TIDAL plugin (Android app only). */
  tidalNative?: TidalNative | null;
  /** False while TIDAL is paused (features.ts): no TIDAL service at all. Default true. */
  tidal?: boolean;
  /** Tunebridge 2 only: SoundCloud (features.ts SOUNDCLOUD_ENABLED). Default off. */
  soundcloud?: boolean;
  /** The SoundCloud plugin (hands the client ID to the stream proxy). */
  soundCloudNative?: { setClientId(o: { id: string }): Promise<unknown>; lastError?(o: { id: string }): Promise<{ reason?: string | null }> } | null;
  /** Tests: fake SoundCloud API / site, and the address songs play from. */
  soundCloudBaseUrl?: string;
  soundCloudSiteUrl?: string;
  soundCloudMediaUrl?: (id: string) => string;
  /** Audius (both editions; on unless false). Tests: fake API and the address songs play from. */
  audius?: boolean;
  audiusBaseUrl?: string;
  audiusMediaUrl?: (id: string) => string;
  /** Mixcloud (both editions; on unless false). Tests: fake API. */
  mixcloud?: boolean;
  mixcloudBaseUrl?: string;
  /** The synthesized demo stream (tests and `?device&demo` previews only). Off: no demo provider, and demo songs left
   *  from older versions are deleted from the library, Liked, playlists and Removed. Default false. */
  demo?: boolean;
  /** Test hooks: point the scrobblers at fake servers. */
  lastfmBase?: string;
  listenbrainzBase?: string;
  librefmBase?: string;
  /** Test hook: point the YouTube client at a fake server. */
  youtubeBaseUrl?: string;
  /** Network type ('wifi', 'cellular', ...) for "download covers on Wi-Fi only"; undefined = unknown. */
  connectionType?: () => string | undefined;
  /** Test hook: a fake LRCLIB. */
  lrclibUrl?: string;
  /** Test hooks: fake MusicBrainz / Cover Art Archive. */
  musicBrainzUrl?: string;
  wikipediaUrl?: string;
  wikidataUrl?: string;
  deezerUrl?: string;
  coverArtUrl?: string;
  artMinIntervalMs?: number;
  /** Pause between online genre lookups (tests: 0). */
  genreMinIntervalMs?: number;
}

const CATALOG_PREFIX = 'catalog.v2.';
const TIDY_KEY = 'storage.tidiedAt.v1';
const K = { catalog: 'catalog.v1', catalogProviders: 'catalog.v2.providers', playlists: 'playlists.v1', subsonic: 'settings.subsonic.v1', removed: 'removed.v1', tagOriginals: 'tagOriginals.v1', coverEdits: 'library.coverEdits.v1', likes: 'likes.v1', stats: 'stats.v1', smart: 'smart.v1', excludedFolders: 'folders.excluded.v1', hideRecordings: 'library.hideRecordings.v1', suspiciousScan: 'library.suspiciousScan.v1', jellyfin: 'settings.jellyfin.v1', jellyfinDevice: 'jellyfin.deviceId.v1', emby: 'settings.emby.v1', embyDevice: 'emby.deviceId.v1', plex: 'settings.plex.v1', plexClient: 'plex.clientId.v1' };
/** deleted: deleted for good (Library › Removed › Delete), so hidden forever and no longer listed or restorable. */
type RemovedSnapshot = Omit<RemovedTrack, 'available'> & { deleted?: boolean };
const SERVER_PROVIDERS = new Set(['subsonic', 'jellyfin', 'emby', 'plex', 'gdrive', 'onedrive', 'funkwhale']);
const PASSWORD_KEY = 'subsonic.password';
/** Jellyfin's access token (Keystore only; the password is never kept). */
const JELLYFIN_TOKEN_KEY = 'jellyfin.token';
type JellyfinCfg = { url: string; user: string; userId: string; serverName: string };
/** Jellyfin and Emby share one API: where each keeps its settings, device id and token (Keystore). */
const MEDIA_SERVER = {
  jellyfin: { kv: K.jellyfin, device: K.jellyfinDevice, token: JELLYFIN_TOKEN_KEY, example: 'https://jellyfin.example.com or 192.168.1.20:8096' },
  emby: { kv: K.emby, device: K.embyDevice, token: 'emby.token', example: 'https://emby.example.com or 192.168.1.20:8096' },
} as const;
const MEDIA_SERVERS: MediaServerKind[] = ['jellyfin', 'emby'];
/** Plex account token and each server's access token (Keystore only). */
const PLEX_TOKEN_KEY = 'plex.token';
const PLEX_SERVER_TOKENS_KEY = 'plex.serverTokens';
type PlexServerCfg = { id: string; name: string; connections: PlexConnection[]; libraries: { key: string; title: string; on: boolean }[] };
type PlexCfg = { account: string; servers: PlexServerCfg[] };
/** Streaming songs that are in the library only because they were saved (see saveTracks). */
const SAVED_PROVIDERS = new Set(['youtube', 'spotify', 'tidal', 'soundcloud', 'audius', 'mixcloud']);
const UNKNOWN_ARTIST = /^<unknown>$/i;

const MIME_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/ogg': 'ogg', 'audio/opus': 'opus',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
};

/** Convert a MediaStore row to a catalog record (pure; unit-tested). */
export function nativeToRecord(n: NativeAudioTrack): CatalogInput {
  const clean = (s: string | null | undefined) => (s && !UNKNOWN_ARTIST.test(s.trim()) ? s.trim() : null);
  const fallbackTitle = n.displayName ? n.displayName.replace(/\.[^.]+$/, '') : 'Untitled';
  const raw = n.track ?? 0;
  const trackNo = raw > 0 ? raw % 1000 || null : null;
  const discNo = raw >= 1000 ? Math.floor(raw / 1000) : null;
  return {
    providerId: 'local', sourceId: n.id, kind: 'local',
    title: clean(n.title) ?? fallbackTitle,
    artist: clean(n.artist) ?? clean(n.albumArtist) ?? 'Unknown Artist',
    album: clean(n.album) ?? 'Unknown Album',
    albumArtist: clean(n.albumArtist),
    trackNo, discNo,
    year: n.year && n.year > 0 ? n.year : null,
    genre: clean(n.genre),
    durationSec: n.durationMs && n.durationMs > 0 ? Math.round(n.durationMs) / 1000 : null,
    format: (n.mimeType && MIME_EXT[n.mimeType.toLowerCase()]) ?? (n.displayName?.split('.').pop()?.toLowerCase() || null),
    artworkRef: n.albumId ?? null,
    uri: n.uri,
    path: n.displayName ? `${n.relativePath ?? ''}${n.displayName}` : null,
  };
}

export function demoRecords(): CatalogInput[] {
  return DEMO_CATALOG.map((d) => ({
    providerId: 'mock', sourceId: d.sourceId, kind: 'streaming', title: d.title, artist: d.artist, album: d.album,
    trackNo: d.trackNo, durationSec: d.durationSec, genre: d.genre, year: d.year, format: 'wav', artworkRef: d.sourceId,
  }));
}

function httpError(message: string, statusCode: number) { return Object.assign(new Error(message), { statusCode }); }

/**
 * On-device backend for the Android app. Same contract as the Node server API, built on the
 * shared @ump/core CatalogStore/PlaylistStore/SubsonicClient and persisted in IndexedDB.
 */
export class DeviceBackend implements Backend {
  readonly kind = 'device' as const;
  private catalog = new CatalogStore();
  private genreStore: DeviceGenres;
  private playlistStore!: PlaylistStore;
  private subsonicCfg: { url: string; user: string; transcodeFormat: string } | null = null;
  private subsonic: SubsonicClient | null = null;
  /** Jellyfin and Emby sign-ins (settings + client while the token is there). */
  private mb: Record<MediaServerKind, { cfg: JellyfinCfg | null; client: JellyfinClient | null }> = {
    jellyfin: { cfg: null, client: null }, emby: { cfg: null, client: null },
  };
  private plexCfg: PlexCfg | null = null;
  private plexToken: string | null = null;
  private plexServerTokens: Record<string, string> = {};
  /** Address of each Plex server that answered last (home network, remote or relay). */
  private plexUris = new Map<string, string | null>();
  private plexPin: { id: number } | null = null;
  private status: Record<string, { available: boolean; message?: string }> = {};
  private refreshState: RefreshStatus = { running: false, providerId: null, progress: null, lastResults: {} };
  private inflight: Promise<void> | null = null;
  private demoUrls = new Map<string, string>();
  /** Songs the user removed (newest last), with a snapshot so they're listed even if their source drops them. */
  private removed = new Map<string, RemovedSnapshot>();
  /** Tags each edited phone song's file had before its first edit, for "Reset to original". */
  private tagOriginals = new Map<string, SongTags>();
  /** Phone songs whose cover was changed in Tunebridge: id → version, shown from their own file (not in backups). */
  private coverEdits = new Map<string, number>();
  private likesStore = new LikesStore();
  private statsStore = new StatsStore();
  private smartStore = new SmartStore();
  private lyricsStore: DeviceLyrics;
  private artistInfoStore: DeviceArtistInfo;
  private hiddenProviders = new Set<string>();
  private excludedFolders: string[] = [];
  private hideRecordings = true;
  readonly ready: Promise<void>;
  private listeners = new Set<() => void>();

  subscribe(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private emit() { for (const l of this.listeners) { try { l(); } catch { /* listener error */ } } }

  readonly youtube: YouTubeService;
  readonly scrobble: ScrobbleManager;
  readonly addedFolders?: AddedFoldersSource;
  private listens: ListenHistory;
  readonly spotify: SpotifyService;
  readonly youtubeAccount: YouTubeAccountService;
  readonly drive: GoogleDriveService | undefined;
  /** Shared playlists through a Google Drive folder (Android app; Google Play services). */
  readonly shared: SharedPlaylists | undefined;
  readonly onedrive: OneDriveService | undefined;
  readonly funkwhale: FunkwhaleService;
  readonly tidal: TidalService | undefined;
  readonly soundcloud: SoundCloudService | undefined;
  readonly audius: AudiusService | undefined;
  readonly mixcloud: MixcloudService | undefined;
  private readonly art: DeviceArt;

  constructor(private deps: DeviceDeps) {
    this.art = new DeviceArt({
      kv: deps.kv, fetch: deps.fetch ?? ((...a) => globalThis.fetch(...a)), objectUrl: deps.objectUrl, localArtworkUrl: deps.localArtworkUrl,
      now: () => this.now(), connectionType: deps.connectionType,
      musicBrainzUrl: deps.musicBrainzUrl, coverArtUrl: deps.coverArtUrl, minIntervalMs: deps.artMinIntervalMs,
      hasOwnCover: (id) => this.coverEdits.has(id),
    }, () => this.catalog, () => this.emit());
    this.lyricsStore = new DeviceLyrics({
      kv: deps.kv, fetch: deps.fetch ?? ((...a) => globalThis.fetch(...a)), now: () => this.now(), connectionType: deps.connectionType,
      readLocal: deps.mediaLibrary?.readLyrics ? (id) => deps.mediaLibrary!.readLyrics!(id) : undefined, baseUrl: deps.lrclibUrl,
    });
    this.artistInfoStore = new DeviceArtistInfo({
      kv: deps.kv, fetch: deps.fetch ?? ((...a) => globalThis.fetch(...a)), now: () => this.now(), connectionType: deps.connectionType,
      client: { musicBrainzUrl: deps.musicBrainzUrl, wikipediaUrl: deps.wikipediaUrl, wikidataUrl: deps.wikidataUrl, minIntervalMs: deps.artMinIntervalMs },
      deezerUrl: deps.deezerUrl,
    });
    this.genreStore = new DeviceGenres({
      kv: deps.kv, catalog: () => this.catalog, fetch: deps.fetch, deezerUrl: deps.deezerUrl, now: () => this.now(),
      readGenres: deps.mediaLibrary?.readGenres ? (ids) => deps.mediaLibrary!.readGenres!(ids) : undefined,
      blocked: () => this.artistInfoStore.blocked(), changed: () => this.emit(), minIntervalMs: deps.genreMinIntervalMs,
    });
    this.ready = this.load();
    this.scrobble = new ScrobbleManager({ kv: deps.kv, secrets: deps.secrets, fetch: deps.fetch, now: deps.now, lastfmBase: deps.lastfmBase, listenbrainzBase: deps.listenbrainzBase, librefmBase: deps.librefmBase, log: (m) => logError('scrobble', m) });
    const lib = deps.mediaLibrary;
    if (lib?.listFolders && lib.pickFolder && lib.removeFolder && lib.listFolderTracks) {
      this.addedFolders = { list: () => lib.listFolders!(), add: () => lib.pickFolder!(), remove: (uri) => lib.removeFolder!(uri) };
    }
    this.listens = new ListenHistory(deps.kv);
    this.youtube = new YouTubeService({ secrets: deps.secrets, fetch: deps.fetch, headers: deps.youtubeHeaders, baseUrl: deps.youtubeBaseUrl });
    this.spotify = new SpotifyService({ kv: deps.kv, secrets: deps.secrets, native: deps.spotifyNative ?? null, fetch: deps.fetch, now: deps.now });
    const importWriter: ImportWriter = {
      saveTracks: (tracks) => this.saveTracks(tracks, false),
      like: async (ids) => { await this.setTracksLiked(ids, true); },
      playlistExists: async (id) => { await this.ready; return this.playlistStore.has(id); },
      createPlaylist: async (name, entries, source) => {
        const p = await this.createPlaylist(name);
        this.playlistStore.setSource(p.id, source);
        await this.importEntries(p.id, entries);
        await this.persistPlaylists();
        this.emit();
        return p.id;
      },
      setPlaylist: async (id, entries) => { await this.importEntries(id, entries); this.emit(); },
      available: async (ids) => { await this.ready; return new Set(this.catalog.getMany(ids).keys()); },
      replacement: async (track, search) => {
        await this.ready;
        const same = this.findSame(track);
        const here = same && same !== track.id ? this.catalog.getMany([same]).get(same) : undefined;
        if (here) return here;
        return isYouTubeTrack(track) ? youTubeCopy(this.youtube, track, Date.now(), search) : null;
      },
      markSource: async (id, source) => {
        await this.ready;
        const cur = this.playlistStore.toJSON().playlists.find((p) => p.id === id)?.source;
        if (cur?.service === source.service && cur.remoteId === source.remoteId) return;
        this.playlistStore.setSource(id, source);
        await this.persistPlaylists();
        this.emit();
      },
    };
    this.spotify.attach(importWriter);
    this.youtubeAccount = new YouTubeAccountService({ kv: deps.kv, native: deps.googleNative ?? null, fetch: deps.fetch, headers: deps.youtubeHeaders, baseUrl: deps.youtubeBaseUrl, now: deps.now });
    this.youtubeAccount.attach(importWriter);
    this.drive = deps.driveNative || deps.driveBaseUrl ? new GoogleDriveService({
      kv: deps.kv, google: deps.googleNative ?? null, native: deps.driveNative ?? null, fetch: deps.fetch, baseUrl: deps.driveBaseUrl,
      onSignOut: async () => { await this.ready; this.dropCloud('gdrive'); await this.persistCatalog(); this.emit(); },
    }) : undefined;
    this.shared = deps.googleNative || deps.sharedBaseUrl ? new SharedPlaylists({
      kv: deps.kv, google: deps.googleNative ?? null, fetch: deps.fetch, baseUrl: deps.sharedBaseUrl, now: deps.now,
      log: (m) => logInfo('shared', m),
      host: {
        ready: () => this.ready,
        rawEntries: (id) => this.playlistStore.rawEntries(id),
        replaceAll: (id, entries, name) => this.playlistStore.replaceAll(id, entries, name),
        createPlaylist: (name) => this.playlistStore.create(name).id,
        markShared: (id, folderId) => { this.playlistStore.setSource(id, { service: 'shared', remoteId: folderId }); },
        sharedPlaylists: () => this.playlistStore.withSource('shared'),
        lookup: (id) => this.lookupTrack(id),
        isRemoved: (id) => this.removed.has(id),
        findSame: (song) => this.findSame(song),
        saveSongs: (tracks) => this.saveTracks(tracks, false),
        changed: async () => { await this.persistPlaylists(); this.emit(); },
      },
    }) : undefined;
    this.onedrive = deps.oneDriveNative || deps.oneDriveBaseUrl ? new OneDriveService({
      kv: deps.kv, native: deps.oneDriveNative ?? null, fetch: deps.fetch, baseUrl: deps.oneDriveBaseUrl, testToken: deps.oneDriveToken,
      onSignOut: async () => { await this.ready; this.dropCloud('onedrive'); await this.persistCatalog(); this.emit(); },
    }) : undefined;
    this.funkwhale = new FunkwhaleService({
      kv: deps.kv, secrets: deps.secrets, native: deps.funkwhaleNative ?? null, fetch: deps.fetch, openUrl: deps.funkwhaleOpenUrl,
      onSignedIn: () => { void this.refreshAll(); },
      onSignOut: async () => { await this.ready; delete this.status.funkwhale; this.catalog.replaceProvider('funkwhale', []); await this.persistCatalog(); this.emit(); },
    });
    this.soundcloud = deps.soundcloud ? new SoundCloudService({ kv: deps.kv, fetch: deps.fetch, baseUrl: deps.soundCloudBaseUrl, siteUrl: deps.soundCloudSiteUrl, native: deps.soundCloudNative ?? null, now: deps.now }) : undefined;
    this.soundcloud?.attach(importWriter);
    this.audius = deps.audius !== false ? new AudiusService({ fetch: deps.fetch, baseUrl: deps.audiusBaseUrl }) : undefined;
    this.mixcloud = deps.mixcloud !== false ? new MixcloudService({ fetch: deps.fetch, baseUrl: deps.mixcloudBaseUrl }) : undefined;
    this.tidal = deps.tidal === false ? undefined : new TidalService({ kv: deps.kv, native: deps.tidalNative ?? null, fetch: deps.fetch, now: deps.now });
    this.tidal?.attach({
      saveSongs: (songs) => this.saveTracks(songs.map((s) => s.track), false),
      like: async (ids) => { await this.setTracksLiked(ids, true); },
    });
  }

  private now() { return (this.deps.now ?? Date.now)(); }
  private isoNow() { return new Date(this.now()).toISOString(); }

  /** The library as saved: one entry list per source (older versions kept one list for everything, `catalog.v1`). */
  private async loadCatalogEntries(): Promise<{ entries: CatalogEntry[]; legacy: boolean }> {
    const kv = this.deps.kv;
    const providers = await kv.get<string[]>(K.catalogProviders);
    if (providers) {
      this.savedProviders = [...providers].sort();
      const lists = await Promise.all(providers.map((p) => kv.get<CatalogEntry[]>(CATALOG_PREFIX + p)));
      return { entries: lists.flatMap((l) => l ?? []), legacy: false };
    }
    return { entries: (await kv.get<CatalogEntry[]>(K.catalog)) ?? [], legacy: true };
  }

  private async load() {
    const t0 = Date.now();
    const [{ entries, legacy }, pls, sub, removed, tagOriginals, coverEdits, likes, stats, smart, excluded, hideRec, jf, plex, emby] = await Promise.all([
      this.loadCatalogEntries(),
      this.deps.kv.get<PlaylistStoreData>(K.playlists),
      this.deps.kv.get<{ url: string; user: string; transcodeFormat: string }>(K.subsonic),
      this.deps.kv.get<RemovedSnapshot[]>(K.removed),
      this.deps.kv.get<[string, SongTags][]>(K.tagOriginals),
      this.deps.kv.get<[string, number][]>(K.coverEdits),
      this.deps.kv.get<LikesState>(K.likes),
      this.deps.kv.get<[string, TrackStats][]>(K.stats),
      this.deps.kv.get<ReturnType<SmartStore['toJSON']>>(K.smart),
      this.deps.kv.get<string[]>(K.excludedFolders),
      this.deps.kv.get<boolean>(K.hideRecordings),
      this.deps.kv.get<JellyfinCfg>(K.jellyfin),
      this.deps.kv.get<PlexCfg>(K.plex),
      this.deps.kv.get<JellyfinCfg>(K.emby),
    ]);
    this.excludedFolders = cleanExcluded(excluded ?? []);
    this.hideRecordings = hideRec !== false;
    this.likesStore = new LikesStore(likes);
    this.statsStore = new StatsStore(stats);
    this.smartStore = new SmartStore(smart);
    if (this.smartStore.seed(this.isoNow())) await this.deps.kv.set(K.smart, this.smartStore.toJSON());
    this.tagOriginals = new Map(tagOriginals ?? []);
    this.coverEdits = new Map(coverEdits ?? []);
    this.catalog = new CatalogStore(entries);
    if (legacy) {
      // First start after the update: save it the new way (every source), then drop the old single list.
      if (entries.length) await this.persistCatalog();
      else this.catalog.takeChanged();
      await this.deps.kv.delete(K.catalog);
    } else this.catalog.takeChanged();
    const loadMs = Date.now() - t0;
    await this.art.load();
    await this.lyricsStore.load();
    await this.artistInfoStore.load();
    await this.genreStore.load();
    this.catalog.setGenreFill((e) => this.genreStore.fill(e));
    this.art.attach();
    this.removed = new Map((removed ?? []).map((r) => [r.id, r]));
    this.catalog.setHidden(this.removed.keys());
    this.catalog.setHiddenFolders(this.excludedFolders);
    this.catalog.setHideRecordings(this.hideRecordings);
    this.playlistStore = new PlaylistStore((ids) => this.catalog.getMany(ids), pls);
    this.catalog.setHiddenProviders(this.hiddenProviders);
    this.playlistStore.setHiddenProviders(this.hiddenProviders);
    logInfo('library', loadNote(entries.length, loadMs, this.catalog.hiddenCounts(), legacy));
    if (sub) await this.connectSubsonic(sub);
    if (jf) await this.connectMediaServer('jellyfin', jf);
    if (emby) await this.connectMediaServer('emby', emby);
    if (plex) await this.connectPlex(plex);
    this.status.local = this.deps.mediaLibrary
      ? { available: false, message: 'Not scanned yet' }
      : { available: false, message: 'Phone music is only available in the Android app' };
    if (this.deps.demo) this.status.mock = { available: true, message: `${DEMO_CATALOG.length} demo tracks (synthesized on the phone)` };
  }

  private async connectSubsonic(cfg: { url: string; user: string; transcodeFormat: string }) {
    const password = await this.deps.secrets.get(PASSWORD_KEY);
    this.subsonicCfg = cfg;
    this.subsonic = password
      ? new SubsonicClient({ url: cfg.url, user: cfg.user, password, transcodeFormat: cfg.transcodeFormat || undefined }, this.deps.fetch)
      : null;
    this.status.subsonic = password ? { available: false, message: 'Not synced yet' } : { available: false, message: 'Password missing — open Settings' };
  }

  private async mediaDeviceId(kind: MediaServerKind): Promise<string> {
    const key = MEDIA_SERVER[kind].device;
    let id = await this.deps.kv.get<string>(key);
    if (!id) { id = `tunebridge-${randomSalt(12)}`; await this.deps.kv.set(key, id); }
    return id;
  }

  private mediaClient(kind: MediaServerKind, cfg: JellyfinCfg, token: string, deviceId: string) {
    return new JellyfinClient({ url: cfg.url, token, userId: cfg.userId, deviceId, label: MEDIA_SERVER_LABEL[kind] }, this.deps.fetch);
  }

  private async connectMediaServer(kind: MediaServerKind, cfg: JellyfinCfg) {
    const token = await this.deps.secrets.get(MEDIA_SERVER[kind].token);
    this.mb[kind] = { cfg, client: token ? this.mediaClient(kind, cfg, token, await this.mediaDeviceId(kind)) : null };
    this.status[kind] = token ? { available: false, message: 'Not synced yet' } : { available: false, message: 'Signed out — sign in again in Settings' };
  }

  private async plexId(): Promise<PlexIdentity> {
    let clientId = await this.deps.kv.get<string>(K.plexClient);
    if (!clientId) { clientId = `tunebridge-${randomSalt(12)}`; await this.deps.kv.set(K.plexClient, clientId); }
    return { clientId };
  }
  private get plexTv() { return this.deps.plexTvUrl ?? PLEX_TV; }

  private async connectPlex(cfg: PlexCfg) {
    this.plexCfg = cfg;
    this.plexToken = await this.deps.secrets.get(PLEX_TOKEN_KEY);
    try { this.plexServerTokens = JSON.parse((await this.deps.secrets.get(PLEX_SERVER_TOKENS_KEY)) ?? '{}'); } catch { this.plexServerTokens = {}; }
    this.status.plex = this.plexToken ? { available: false, message: 'Not synced yet' } : { available: false, message: 'Signed out — sign in again in Settings' };
  }

  /** Until a server answered, its songs use its first known address (home network first). */
  private plexUriFor(serverId: string): string | null {
    const picked = this.plexUris.get(serverId);
    if (picked) return picked;
    const sv = this.plexCfg?.servers.find((x) => x.id === serverId);
    if (!sv) return null;
    const first = [...sv.connections].sort((a, b) => Number(a.relay) - Number(b.relay) || Number(b.local) - Number(a.local))[0];
    return first?.uri ?? null;
  }

  /** Fresh server list from plex.tv (addresses and tokens change); keeps the library switches. */
  private async refreshPlexServers(id: PlexIdentity): Promise<void> {
    if (!this.plexCfg || !this.plexToken) return;
    let servers: PlexServer[];
    try { servers = await plexServers(id, this.plexToken, this.deps.fetch, this.plexTv); } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 401) throw e;
      return; // plex.tv unreachable: use what's saved
    }
    const old = new Map(this.plexCfg.servers.map((x) => [x.id, x]));
    this.plexCfg = { ...this.plexCfg, servers: servers.map((sv) => ({ id: sv.id, name: sv.name, connections: sv.connections, libraries: old.get(sv.id)?.libraries ?? [] })) };
    this.plexServerTokens = Object.fromEntries(servers.map((sv) => [sv.id, sv.accessToken]));
    await this.deps.secrets.set(PLEX_SERVER_TOKENS_KEY, JSON.stringify(this.plexServerTokens));
    await this.deps.kv.set(K.plex, this.plexCfg);
  }

  /** Finds a working address per server and its music libraries (new ones on). */
  private async probePlexServers(id: PlexIdentity): Promise<void> {
    if (!this.plexCfg) return;
    for (const sv of this.plexCfg.servers) {
      const token = this.plexServerTokens[sv.id] ?? this.plexToken ?? '';
      const uri = await plexPickConnection({ connections: sv.connections, accessToken: token }, id, this.deps.fetch, this.deps.plexProbeMs);
      this.plexUris.set(sv.id, uri);
      if (!uri) continue;
      try {
        const libs = await new PlexServerClient(uri, token, id, this.deps.fetch).musicLibraries();
        const was = new Map(sv.libraries.map((l) => [l.key, l.on]));
        sv.libraries = libs.map((l) => ({ ...l, on: was.get(l.key) ?? true }));
      } catch { /* keep the saved list */ }
    }
    await this.deps.kv.set(K.plex, this.plexCfg);
  }

  /**
   * Saves the library one source at a time (kv `catalog.v2.<provider>` + the list `catalog.v2.providers`), and only the
   * sources whose songs changed since the last save, instead of the whole library every time.
   */
  private persistCatalog() {
    const next = this.catalogSave.then(() => this.saveChangedProviders());
    this.catalogSave = next.catch(() => {});
    return next;
  }
  private catalogSave: Promise<void> = Promise.resolve();
  private savedProviders: string[] = [];
  private async saveChangedProviders() {
    const changed = this.catalog.takeChanged();
    if (!changed.length) return;
    const t0 = Date.now();
    const kv = this.deps.kv;
    const providers = this.catalog.providerIds().sort();
    let songs = 0;
    try {
      for (const p of changed) {
        const entries = this.catalog.providerEntries(p);
        songs += entries.length;
        if (entries.length) await kv.set(CATALOG_PREFIX + p, entries);
        else await kv.delete(CATALOG_PREFIX + p);
      }
      if (providers.join('|') !== this.savedProviders.join('|')) {
        await kv.set(K.catalogProviders, providers);
        this.savedProviders = providers;
      }
    } catch (e) {
      // Not saved: mark them changed again so the next save tries them.
      this.catalog.markChanged(changed);
      throw e;
    }
    logInfo('library', `Saved ${changed.length} of ${providers.length} sources (${songs} songs) in ${Date.now() - t0} ms`);
  }
  private persistPlaylists() { return this.deps.kv.set(K.playlists, this.playlistStore.toJSON()); }

  // ---------- library ----------

  async tracks(q: TracksQuery): Promise<TrackPage> {
    await this.ready;
    return this.catalog.query({ q: q.q, source: q.source, providerId: q.provider, artist: q.artist, album: q.album, albumArtist: q.albumArtist, sort: q.sort, limit: q.limit, offset: q.offset }, (id) => this.statsStore.get(id));
  }

  async albums(q: AlbumQuery = {}) { await this.ready; return summarizeAlbums(this.catalog.browseTracks(), q); }
  async artists(q: ArtistQuery = {}) { await this.ready; return summarizeArtists(this.catalog.browseTracks(), q); }
  async genres(q: GenreQuery = {}) { await this.ready; return summarizeGenres(this.catalog.browseTracks(), q); }
  async years(q: { source?: SourceFilter } = {}) { await this.ready; return summarizeYears(this.catalog.browseTracks(), q); }
  async browseSongs(sel: SongSelection) { await this.ready; return browseSongs(this.catalog.browseTracks(), sel); }
  /** Library › Folders: phone folders, plus Google Drive / OneDrive folders as their own top-level entries. */
  private allFolderFiles() {
    return withSourceRoots(this.catalog.folderFiles(), [
      { name: 'Google Drive', files: this.catalog.cloudFolderFiles('gdrive') },
      { name: 'OneDrive', files: this.catalog.cloudFolderFiles('onedrive') },
    ]);
  }
  async folder(path: string) { await this.ready; return browseFolder(this.allFolderFiles(), path); }
  async folderTracks(path: string) { await this.ready; return folderTracks(this.allFolderFiles(), path); }
  async musicFolders() { await this.ready; return { folders: listMusicFolders(this.catalog.folderFiles(true), this.excludedFolders), excluded: this.excludedFolders }; }
  async setFolderExcluded(path: string, excluded: boolean) {
    await this.ready;
    const p = cleanFolder(path);
    if (!p) throw new Error("The top music folder can't be switched off");
    const next = excluded
      ? cleanExcluded([...this.excludedFolders, p])
      // Switching a folder back on also switches on the folders inside it and any switched-off folder around it.
      : this.excludedFolders.filter((x) => !inFolders(x, [p]) && !inFolders(p, [x]));
    this.excludedFolders = next;
    this.catalog.setHiddenFolders(next);
    await this.deps.kv.set(K.excludedFolders, next);
    this.emit();
    return { excluded: next };
  }
  async recordings() {
    await this.ready;
    const ids = this.catalog.recordingIds();
    return { hidden: this.hideRecordings, count: ids.length, ids };
  }
  async setRecordingsHidden(hidden: boolean) {
    await this.ready;
    this.hideRecordings = hidden;
    this.catalog.setHideRecordings(hidden);
    await this.deps.kv.set(K.hideRecordings, hidden);
    this.emit();
    return this.recordings();
  }
  async browseTrackIds(sel: BrowseSelection) { await this.ready; return browseTrackIds(this.catalog.browseTracks(), sel); }

  async providers() {
    await this.ready;
    const list: ProviderInfo[] = [
      { id: 'local', kind: 'local', displayName: 'Phone music', ...this.info('local') },
    ];
    if (this.deps.demo) list.push({ id: 'mock', kind: 'streaming', displayName: 'Demo stream', ...this.info('mock') });
    if (this.subsonicCfg) list.push({ id: 'subsonic', kind: 'streaming', displayName: 'Subsonic / Navidrome', ...this.info('subsonic') });
    for (const kind of MEDIA_SERVERS) if (this.mb[kind].cfg) list.push({ id: kind, kind: 'streaming', displayName: MEDIA_SERVER_LABEL[kind], ...this.info(kind) });
    if (this.plexCfg) list.push({ id: 'plex', kind: 'streaming', displayName: 'Plex', ...this.info('plex') });
    if (this.drive && await this.drive.active()) list.push({ id: 'gdrive', kind: 'streaming', displayName: 'Google Drive', ...this.info('gdrive') });
    if (this.onedrive && await this.onedrive.active()) list.push({ id: 'onedrive', kind: 'streaming', displayName: 'OneDrive', ...this.info('onedrive') });
    if (await this.funkwhale.configured()) {
      if (!(await this.funkwhale.active())) this.status.funkwhale = { available: false, message: 'Signed out — sign in again in Settings' };
      list.push({ id: 'funkwhale', kind: 'streaming', displayName: 'Funkwhale', ...this.info('funkwhale') });
    }
    return { providers: list, stats: this.catalog.stats(), refresh: structuredClone(this.refreshState) };
  }

  private info(id: string) {
    const s = this.status[id] ?? { available: false };
    return { available: s.available, status: s.message };
  }

  refreshAll(): Promise<void> {
    if (!this.inflight) {
      this.inflight = this.ready.then(() => this.runRefresh()).finally(() => { this.inflight = null; });
    }
    return this.inflight;
  }

  /** Wait for a running refresh (tests / first launch). */
  whenIdle(): Promise<void> { return this.inflight ?? Promise.resolve(); }

  private async runRefresh() {
    this.refreshState.running = true;
    this.emit();
    try {
      await this.sync('local', () => this.syncLocal());
      if (this.deps.demo) await this.sync('mock', async () => this.catalog.replaceProvider('mock', demoRecords(), this.isoNow()));
      else await this.purgeDemo();
      if (this.subsonicCfg) await this.sync('subsonic', () => this.syncSubsonic());
      for (const kind of MEDIA_SERVERS) if (this.mb[kind].cfg) await this.sync(kind, () => this.syncMediaServer(kind));
      if (this.plexCfg) await this.sync('plex', () => this.syncPlex());
      if (await this.funkwhale.active()) await this.sync('funkwhale', () => this.syncFunkwhale());
      for (const [id, src] of [['gdrive', this.drive], ['onedrive', this.onedrive]] as const) {
        if (!src) continue;
        if (await src.active()) await this.sync(id, () => this.syncCloud(id, src));
        else if (!(await src.status()).folders.length) this.dropCloud(id);
      }
      await this.persistCatalog();
    } finally {
      this.refreshState.running = false;
      this.refreshState.providerId = null;
      this.refreshState.progress = null;
      this.emit();
    }
    // Look for covers and genres of songs that still have none (in the background).
    void this.art.run();
    void this.genreStore.run();
  }

  private async sync(providerId: string, fn: () => Promise<{ added: number; updated: number; removed: number; total: number } | null>) {
    const t0 = this.now();
    this.refreshState.providerId = providerId;
    this.refreshState.progress = { phase: 'syncing', processed: 0, total: 0 };
    let r: RefreshResult;
    try {
      const res = await fn();
      r = { providerId, ...(res ?? { added: 0, updated: 0, removed: 0, total: this.catalog.stats().byProvider[providerId] ?? 0 }), errors: [], durationMs: this.now() - t0 };
    } catch (e) {
      // Keep the previous catalog for this source on failure.
      logError('sync', `${providerId}: ${(e as Error).message}`);
      r = { providerId, added: 0, updated: 0, removed: 0, total: this.catalog.stats().byProvider[providerId] ?? 0, errors: [(e as Error).message], durationMs: this.now() - t0 };
    }
    this.refreshState.lastResults[providerId] = r;
    this.emit();
  }

  private async syncLocal() {
    const lib = this.deps.mediaLibrary;
    if (!lib) return null;
    const perm = await lib.permission(true);
    // Folders added by hand don't need the music permission: the folder picker granted access to them.
    const folderRows = lib.listFolderTracks
      ? await lib.listFolderTracks((p) => { this.refreshState.progress = { phase: 'syncing', processed: p.processed, total: p.total }; this.emit(); })
      : [];
    if (perm !== 'granted' && !folderRows.length) {
      this.status.local = { available: false, message: 'Music access not allowed — allow it in Android Settings › Apps › Tunebridge › Permissions, or add a folder below' };
      throw new Error('permission to read music was denied');
    }
    const rows = mergeFolderRows(perm === 'granted' ? await lib.list() : [], folderRows);
    await this.checkPhoneScan(rows.length);
    const res = this.catalog.replaceProvider('local', rows.map(nativeToRecord), this.isoNow());
    if (this.dropStaleRemoved([...this.removed.keys()]).length) await this.persistRemoved();
    const fromFolders = rows.filter((r) => isAddedFolderSong(r.id)).length;
    this.status.local = {
      available: true,
      message: `${res.total} songs on this phone`
        + (fromFolders ? ` (${fromFolders} from added folders)` : '')
        + (perm !== 'granted' ? ' · music access off: only added folders are read' : ''),
    };
    return res;
  }

  /**
   * A scan that suddenly finds no phone songs, or under half of a library over 50, is kept back (Android not ready yet,
   * storage not mounted, music access taken away): the previous list stays, so songs and their "added" dates don't
   * vanish. If the next scan finds the same number again, it's real and is taken.
   */
  private async checkPhoneScan(found: number) {
    const before = this.catalog.providerEntries('local').length;
    const suspicious = before > 0 && (found === 0 || (before > 50 && found < before / 2));
    const last = await this.deps.kv.get<number>(K.suspiciousScan);
    if (!suspicious || last === found) {
      if (last != null) await this.deps.kv.delete(K.suspiciousScan);
      if (suspicious) logInfo('library', `Phone scan found ${found} of ${before} songs again: taking it`);
      return;
    }
    await this.deps.kv.set(K.suspiciousScan, found);
    logWarn('library', `Phone scan found only ${found} of ${before} songs: kept the previous list (taken if the next scan finds the same)`);
    this.status.local = { available: true, message: `${before} songs on this phone · the last scan found only ${found}, so the list was kept; Rescan to check again` };
    throw new Error(`scan found only ${found} of ${before} phone songs; kept the previous list`);
  }

  private async syncSubsonic() {
    if (!this.subsonic) throw new Error('Subsonic password missing — open Settings');
    const records: CatalogInput[] = [];
    try {
      for await (const s of this.subsonic.songs()) {
        records.push(this.subsonic.toRecord(s, 'subsonic'));
        if (records.length % 500 === 0) this.refreshState.progress = { phase: 'syncing', processed: records.length, total: 0 };
      }
    } catch (e) {
      this.status.subsonic = { available: false, message: (e as Error).message };
      throw e;
    }
    this.status.subsonic = { available: true, message: `${records.length} songs on ${new URL(this.subsonic.cfg.url).host}` };
    return this.catalog.replaceProvider('subsonic', records, this.isoNow());
  }

  private async syncMediaServer(kind: MediaServerKind) {
    const { cfg, client } = this.mb[kind];
    if (!client) throw new Error(`${MEDIA_SERVER_LABEL[kind]} signed out — sign in again in Settings`);
    const records: CatalogInput[] = [];
    try {
      for await (const it of client.songs()) {
        records.push(client.toRecord(it, kind));
        if (records.length % 500 === 0) { this.refreshState.progress = { phase: 'syncing', processed: records.length, total: 0 }; this.emit(); }
      }
    } catch (e) {
      this.status[kind] = { available: false, message: (e as Error).message };
      throw e;
    }
    this.status[kind] = { available: true, message: `${records.length} songs on ${cfg?.serverName || new URL(client.cfg.url).host}` };
    return this.catalog.replaceProvider(kind, records, this.isoNow());
  }

  /** No cloud folders any more (signed out or all removed): their songs leave; playlists keep them as unavailable. */
  private async syncFunkwhale() {
    const fw = this.funkwhale;
    const records: CatalogInput[] = [];
    try {
      await fw.refreshListenToken();
      const base = fw.serverUrl!;
      for await (const t of fw.client().tracks()) {
        const r = funkwhaleToRecord(base, t);
        if (r) records.push(r);
        if (records.length && records.length % 500 === 0) { this.refreshState.progress = { phase: 'syncing', processed: records.length, total: 0 }; this.emit(); }
      }
    } catch (e) {
      this.status.funkwhale = { available: false, message: (e as Error).message };
      throw e;
    }
    this.status.funkwhale = { available: true, message: `${records.length} songs on ${fw.serverName ?? 'Funkwhale'}` };
    return this.catalog.replaceProvider('funkwhale', records, this.isoNow());
  }

  private dropCloud(id: 'gdrive' | 'onedrive') {
    delete this.status[id];
    if (this.catalog.providerEntries(id).length) this.catalog.replaceProvider(id, []);
  }

  private async syncCloud(id: 'gdrive' | 'onedrive', src: CloudFolderService) {
    let records: CatalogInput[];
    try {
      records = await src.scan((done, total) => { this.refreshState.progress = { phase: 'reading tags', processed: done, total }; this.emit(); });
    } catch (e) {
      this.status[id] = { available: false, message: (e as Error).message };
      throw e;
    }
    const st = await src.status();
    const noun = id === 'gdrive' ? 'Drive' : 'OneDrive';
    this.status[id] = { available: true, message: `${records.length} songs in ${st.folders.length} ${noun} folder${st.folders.length === 1 ? '' : 's'}` + (st.error ? ` · ${st.error}` : '') };
    return this.catalog.replaceProvider(id, records, this.isoNow());
  }

  private async syncPlex() {
    if (!this.plexCfg || !this.plexToken) throw new Error('Plex signed out — sign in again in Settings');
    const id = await this.plexId();
    try {
      await this.refreshPlexServers(id);
      await this.probePlexServers(id);
    } catch (e) {
      this.status.plex = { available: false, message: (e as Error).message };
      throw e;
    }
    const records: CatalogInput[] = [];
    const missed: string[] = [];
    const previous = this.catalog.providerEntries('plex');
    for (const sv of this.plexCfg.servers) {
      const on = sv.libraries.filter((l) => l.on);
      if (!on.length) continue;
      const uri = this.plexUris.get(sv.id);
      const keepOld = () => { for (const e of previous) if (plexServerOf(e.sourceId) === sv.id) { const { id: _i, hasArtwork: _h, ...rest } = e; records.push(rest); } };
      if (!uri) { missed.push(sv.name); keepOld(); continue; }
      const client = new PlexServerClient(uri, this.plexServerTokens[sv.id] ?? this.plexToken, id, this.deps.fetch);
      const start = records.length;
      try {
        for (const lib of on) {
          for await (const t of client.tracks(lib.key)) {
            records.push(plexToRecord(sv.id, t));
            if (records.length % 500 === 0) { this.refreshState.progress = { phase: 'syncing', processed: records.length, total: 0 }; this.emit(); }
          }
        }
      } catch (e) {
        logError('sync', `plex ${sv.name}: ${(e as Error).message}`);
        records.length = start;
        missed.push(sv.name);
        keepOld();
      }
    }
    const reached = this.plexCfg.servers.filter((sv) => sv.libraries.some((l) => l.on)).length - missed.length;
    if (missed.length && reached <= 0 && previous.length) {
      this.status.plex = { available: false, message: `Can't reach ${missed.join(', ')} — at home, check the server is on; away, turn on Remote Access in Plex` };
      throw new Error(`can't reach ${missed.join(', ')}`);
    }
    this.status.plex = {
      available: !missed.length,
      message: `${records.length} songs` + (missed.length ? ` · can't reach ${missed.join(', ')} right now (its songs are kept)` : ''),
    };
    return this.catalog.replaceProvider('plex', records, this.isoNow());
  }

  // ---------- playlists ----------

  private async mutate<T>(fn: () => T | null, persist = true): Promise<T> {
    await this.ready;
    const out = fn();
    if (out === null || out === false) throw httpError('playlist not found', 404);
    if (persist) await this.persistPlaylists();
    return out as T;
  }

  async playlists() { await this.ready; return { playlists: this.playlistStore.list() }; }
  playlist(id: number) { return this.mutate(() => this.playlistStore.get(id), false); }
  async radio(seeds: Track[], exclude: string[], count: number) {
    await this.ready;
    const liked = new Set(this.likesStore.toJSON().tracks.map((t) => t.trackId));
    return radioFromLibrary(this.catalog.browseTracks(), seeds, exclude, count, (id) => this.statsStore.get(id), liked);
  }
  createPlaylist(name: string, trackIds: string[] = []) { return this.mutate(() => this.playlistStore.create(name, trackIds)); }
  renamePlaylist(id: number, name: string) { return this.edited(id, this.mutate(() => this.playlistStore.rename(id, name)), name); }
  setPlaylistEntries(id: number, trackIds: string[]) { return this.edited(id, this.mutate(() => this.playlistStore.setEntries(id, trackIds))); }
  restorePlaylistEntries(id: number, entries: EntrySnapshot[]) {
    // Songs removed from the library since stay out.
    return this.edited(id, this.mutate(() => this.playlistStore.restoreEntries(id, entries.filter((e) => !this.removed.has(e.trackId)))));
  }
  /** An imported playlist's places as the service has them: songs hidden here stay, shown as unavailable. */
  private importEntries(id: number, entries: EntrySnapshot[]) { return this.edited(id, this.mutate(() => this.playlistStore.restoreEntries(id, entries))); }
  appendToPlaylist(id: number, trackIds: string[]) { return this.edited(id, this.mutate(() => this.playlistStore.append(id, trackIds))); }
  async deletePlaylist(id: number) { await this.mutate(() => this.playlistStore.delete(id)); await this.shared?.leave(id); }

  /** A playlist edited by the user: a shared one turns the edit into this phone's changes (the list may come back merged). */
  private async edited(id: number, done: Promise<Playlist>, rename?: string): Promise<Playlist> {
    const out = await done;
    if (!this.shared?.isShared(id)) return out;
    await this.shared.localEdit(id, rename);
    return this.playlistStore.get(id) ?? out;
  }

  private sameCache: { at: number; map: Map<string, string> } | null = null;
  /** The same song in this library by title and artist (own files first), for songs from someone else's shared playlist. */
  private findSame(song: { title: string; artist: string }): string | null {
    const key = duplicateKey(song);
    if (!key) return null;
    const now = Date.now();
    if (!this.sameCache || now - this.sameCache.at > 5000) {
      const map = new Map<string, string>();
      const tracks = this.catalog.browseTracks().sort((a, b) => Number(b.kind === 'local') - Number(a.kind === 'local'));
      for (const t of tracks) { const k = duplicateKey(t); if (k && !map.has(k)) map.set(k, t.id); }
      this.sameCache = { at: now, map };
    }
    return this.sameCache.map.get(key) ?? null;
  }

  // ---------- liked songs/albums and saved YouTube songs ----------

  // ---------- lyrics ----------

  async lyrics(track: Track) { await this.ready; return this.lyricsStore.get(track); }
  async searchLyrics(q: { title: string; artist: string; durationSec?: number | null }) { await this.ready; return this.lyricsStore.search(q); }
  async pickLyrics(track: Track, pick: LyricsPick | null) { await this.ready; return this.lyricsStore.pick(track, pick); }
  async setLyricsOffset(track: Track, offset: number) { await this.ready; return this.lyricsStore.setOffset(track, offset); }
  async publishLyrics(track: Track, lyrics: Lyrics, opts?: { onProgress?: (tries: number) => void; signal?: AbortSignal }) { await this.ready; return this.lyricsStore.publish(track, lyrics, opts); }
  async artistInfo(name: string) { await this.ready; return this.artistInfoStore.get(name); }
  async similarMusic(name: string) { await this.ready; return this.artistInfoStore.similar(name); }
  artistInfoSettings = {
    get: async () => { await this.ready; return { ...this.artistInfoStore.options }; },
    set: async (o: Partial<LyricsOptions>) => { await this.ready; await this.artistInfoStore.setOptions(o); return { ...this.artistInfoStore.options }; },
  };
  lyricsSettings = {
    get: async () => { await this.ready; return { ...this.lyricsStore.options }; },
    set: async (o: Partial<LyricsOptions>) => { await this.ready; await this.lyricsStore.setOptions(o); return { ...this.lyricsStore.options }; },
  };

  // ---------- play counts and ratings ----------

  // ---------- backup / M3U ----------

  /** Settings kept here (kv) that go in a backup: no keys, tokens or passwords (those stay in the Keystore). */
  private static BACKUP_KV = ['settings.lyrics.v1', 'settings.artistInfo.v1', 'settings.art.v1', 'settings.spotify.v1', 'settings.subsonic.v1', K.jellyfin, K.emby, K.plex, 'settings.funkwhale.v1', 'settings.tidal.v1', K.excludedFolders, K.hideRecordings];

  async exportBackup(): Promise<BackupData> {
    await this.ready;
    const backendSettings: Record<string, unknown> = {};
    for (const k of DeviceBackend.BACKUP_KV) { const v = await this.deps.kv.get(k); if (v != null) backendSettings[k] = v; }
    return {
      playlists: this.playlistStore.toJSON().playlists.map((p) => ({ name: p.name, createdAt: p.createdAt, ...(p.source ? { source: { ...p.source } } : {}), entries: p.entries.map((e) => ({ ...e })) })),
      likes: this.likesStore.toJSON(),
      removed: [...this.removed.values()].filter((r) => !r.deleted).map(({ deleted: _d, ...r }) => r),
      stats: this.statsStore.toJSON(),
      smart: this.smartStore.list(),
      savedTracks: this.catalog.toJSON().filter((e) => SAVED_PROVIDERS.has(e.providerId)).map(toPublicTrack),
      backendSettings,
    };
  }

  async importBackup(d: BackupData): Promise<BackupResult> {
    await this.ready;
    const r: BackupResult = { ...EMPTY_RESULT };
    // Saved streaming songs first, so playlists and likes find them. A song removed here stays removed.
    const saved = d.savedTracks.filter((t) => SAVED_PROVIDERS.has(t.providerId) && !this.catalog.getIncludingHidden(t.id));
    if (saved.length) { await this.saveTracks(saved, false); r.savedTracks = saved.length; }
    // Phone songs are numbered by Android, differently on each phone: only take them when the title and artist match.
    const here = (id: string) => { const e = this.catalog.getIncludingHidden(id); return e && e.providerId === 'local' ? e : null; };
    const mapId = phoneIdMapper(d, { get: here, phoneSongs: () => this.catalog.providerEntries('local') });
    const mapped = <T extends { trackId: string }>(x: T, snap: { title?: string | null; artist?: string | null }): T | null => {
      const id = mapId(x.trackId, snap);
      return id ? { ...x, trackId: id } : null;
    };
    // Removed: hidden here too (and taken out of playlists/likes, as removing does). A removed phone song that isn't on
    // this phone is left out, and the date starts again from now, so Auto delete never acts on a restore at once.
    const restoredRemoved = d.removed.flatMap((x) => { const id = mapId(x.id, x); return id ? [{ ...x, id, removedAt: this.isoNow() }] : []; });
    const newlyRemoved = restoredRemoved.filter((x) => !this.removed.has(x.id));
    if (newlyRemoved.length) {
      const inLib = newlyRemoved.filter((x) => this.catalog.get(x.id)).map((x) => x.id);
      if (inLib.length) await this.removeTracks(inLib);
      for (const x of newlyRemoved) if (!this.removed.has(x.id)) this.removed.set(x.id, { id: x.id, providerId: x.providerId, kind: x.kind, title: x.title, artist: x.artist, album: x.album, removedAt: x.removedAt });
      this.catalog.setHidden(this.removed.keys());
      await this.persistRemoved();
      r.removed = newlyRemoved.length;
    }
    const isRemoved = (id: string) => this.removed.has(id);
    r.likedSongs = this.likesStore.restoreTracks(d.likes.tracks.flatMap((t) => { const m = mapped(t, t); return m && !isRemoved(m.trackId) ? [m] : []; }));
    r.likedAlbums = this.likesStore.restoreAlbums(d.likes.albums);
    if (r.likedSongs || r.likedAlbums) await this.persistLikes();
    const stats = mergeStats((id) => this.statsStore.many([id])[id], d.stats.flatMap(([id, st]) => { const m = mapId(id); return m ? [[m, st] as [string, typeof st]] : []; }));
    for (const [id, s] of stats) this.statsStore.put(id, s);
    if (stats.length) { await this.persistStats(); r.stats = stats.length; }
    const smart = smartToAdd(this.smartStore.list(), d.smart);
    for (const s of smart) { try { this.smartStore.create(s, s.id, s.createdAt || this.isoNow()); r.smart++; } catch { /* skip a broken one */ } }
    if (r.smart) await this.persistSmart();
    const current = this.playlistStore.toJSON().playlists.map((p) => ({ name: p.name, source: p.source, trackIds: p.entries.map((e) => e.trackId) }));
    // A phone song that isn't on this phone keeps its place, shown as unavailable.
    const playlists = d.playlists.map((p) => ({ ...p, entries: p.entries.map((e) => mapped(e, e) ?? { ...e, trackId: MISSING_PHONE_PREFIX + e.trackId.slice('local:'.length) }) }));
    for (const p of playlistsToAdd(current, playlists)) {
      const pl = this.playlistStore.create(p.name);
      this.playlistStore.restoreEntries(pl.id, p.entries.filter((e) => !isRemoved(e.trackId)));
      if (p.source) this.playlistStore.setSource(pl.id, p.source);
      r.playlists++;
    }
    if (r.playlists) await this.persistPlaylists();
    for (const k of DeviceBackend.BACKUP_KV) {
      if (!(k in d.backendSettings) || (await this.deps.kv.get(k)) != null) continue;
      await this.deps.kv.set(k, d.backendSettings[k]);
      r.settings++;
      if (k === K.excludedFolders && Array.isArray(d.backendSettings[k])) {
        this.excludedFolders = cleanExcluded((d.backendSettings[k] as unknown[]).filter((x): x is string => typeof x === 'string'));
        this.catalog.setHiddenFolders(this.excludedFolders);
      }
      if (k === K.hideRecordings) { this.hideRecordings = d.backendSettings[k] !== false; this.catalog.setHideRecordings(this.hideRecordings); }
    }
    this.emit();
    return r;
  }

  /** Where other Android players find a phone song (primary storage). */
  private filePath(id: string): string | null {
    const p = this.catalog.get(id)?.path;
    return p ? `/storage/emulated/0/${p}` : null;
  }

  async playlistM3U(trackIds: string[], name: string) {
    await this.ready;
    const items = trackIds.map((id) => this.catalog.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e))
      .map((e) => { const t = toPublicTrack(e); return { track: t, location: m3uLocation(t, t.providerId === 'local' ? this.filePath(t.id) : null) }; });
    return writeM3U(name, items);
  }

  async importM3U(text: string, name: string) {
    await this.ready;
    const parsed = parseM3U(text);
    const candidates = this.catalog.browseTracks().map((t) => ({ track: t, path: t.providerId === 'local' ? this.filePath(t.id) : null }));
    const { trackIds, unmatched } = matchM3U(parsed.entries, candidates);
    const pl = this.playlistStore.create(parsed.name?.trim() || name.trim() || 'Imported playlist', trackIds);
    await this.persistPlaylists();
    this.emit();
    return { playlistId: pl.id, name: pl.name, matched: trackIds.length, unmatched };
  }

  private persistSmart() { return this.deps.kv.set(K.smart, this.smartStore.toJSON()); }
  private smartOf(defs: SmartPlaylist[]) {
    const tracks = this.catalog.browseTracks();
    return defs.map((d) => smartSummary(d, tracks, (id) => this.statsStore.get(id), this.now()));
  }
  async smartPlaylists() { await this.ready; return { playlists: this.smartOf(this.smartStore.list()).map((x) => x.summary) }; }
  async smartPlaylist(id: string): Promise<SmartDetail> {
    await this.ready;
    const def = this.smartStore.get(id);
    if (!def) throw new Error('Smart playlist not found');
    const [r] = this.smartOf([def]);
    return { playlist: def, summary: r.summary, tracks: r.tracks.map(({ addedAt: _a, ...t }) => t) };
  }
  async createSmartPlaylist(input: SmartPlaylistInput) {
    await this.ready;
    const id = globalThis.crypto?.randomUUID?.() ?? `${this.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const p = this.smartStore.create(input, id, this.isoNow());
    await this.persistSmart();
    return p;
  }
  async updateSmartPlaylist(id: string, input: SmartPlaylistInput) {
    await this.ready;
    const p = this.smartStore.update(id, input);
    await this.persistSmart();
    return p;
  }
  async deleteSmartPlaylist(id: string) {
    await this.ready;
    if (this.smartStore.delete(id)) await this.persistSmart();
  }
  private persistStats() { return this.deps.kv.set(K.stats, this.statsStore.toJSON()); }
  async trackStats(trackIds: string[]) { await this.ready; return this.statsStore.many(trackIds); }
  async recordListen(trackId: string, outcome: ListenOutcome, info?: ListenInfo) {
    await this.ready;
    this.statsStore.record(trackId, outcome, this.isoNow());
    await this.persistStats();
    if (outcome !== 'play') return;
    const known = this.catalog.get(trackId);
    const rec = makeListenRecord(trackId, info ?? { startedAt: this.now() }, known);
    if (!rec) return;
    await this.listens.add(rec);
    const providerId = trackId.slice(0, trackId.indexOf(':'));
    await this.scrobble.add({ title: rec.title, artist: rec.artist, album: rec.album, albumArtist: info?.albumArtist ?? known?.albumArtist ?? null, durationSec: info?.durationSec ?? known?.durationSec ?? null, providerId }, rec.at);
  }
  private lookupTrack = (id: string) => { const e = this.catalog.get(id); return e ? toPublicTrack(e) : null; };
  async listeningStats(period: StatsPeriod) {
    await this.ready;
    return listeningStats(await this.listens.all(), period, this.lookupTrack, this.now());
  }
  async yearRecap(year: number) {
    await this.ready;
    return yearRecap(await this.listens.all(), year, this.lookupTrack);
  }
  async setRating(trackId: string, rating: number) {
    await this.ready;
    const s = this.statsStore.setRating(trackId, rating);
    await this.persistStats();
    return s;
  }

  private persistLikes() { return this.deps.kv.set(K.likes, this.likesStore.toJSON()); }

  /** Likes without songs of switched-off providers (they're kept, and come back when switched on). */
  private likesView(): LikesState {
    const st = this.likesStore.toJSON();
    if (!this.hiddenProviders.size) return st;
    return { ...st, tracks: st.tracks.filter((t) => !this.hiddenProviders.has(t.trackId.slice(0, t.trackId.indexOf(':')))) };
  }

  /**
   * Streaming services switched off in Settings ("youtube", "spotify", "tidal"): their songs disappear from the
   * library, search, Liked lists and playlists (playlists of only their songs too) until switched back on.
   */
  setHiddenProviders(ids: Iterable<string>) {
    const next = new Set(ids);
    if (next.size === this.hiddenProviders.size && [...next].every((i) => this.hiddenProviders.has(i))) return;
    this.hiddenProviders = next;
    void this.ready.then(() => {
      this.catalog.setHiddenProviders(next);
      this.playlistStore.setHiddenProviders(next);
      this.emit();
    });
  }

  async likes() { await this.ready; return this.likesView(); }

  async unlikeAlbums(keys: string[]) {
    await this.ready;
    if (this.likesStore.removeAlbums(keys)) { await this.persistLikes(); this.emit(); }
    return this.likesView();
  }

  async restoreLikedAlbums(albums: LikedAlbum[]) {
    await this.ready;
    if (this.likesStore.restoreAlbums(albums)) { await this.persistLikes(); this.emit(); }
    return this.likesView();
  }

  async restoreLikedTracks(tracks: LikedTrack[]) {
    await this.ready;
    // Songs removed from the library since stay unliked.
    if (this.likesStore.restoreTracks(tracks.filter((t) => !this.removed.has(t.trackId)))) { await this.persistLikes(); this.emit(); }
    return this.likesView();
  }

  async setTracksLiked(trackIds: string[], liked: boolean) {
    await this.ready;
    const tracks = liked ? trackIds.map((id) => this.catalog.get(id)).filter((t): t is CatalogEntry => t !== null)
      : trackIds.map((id) => ({ id, title: '', artist: '', album: '' }));
    if (this.likesStore.setTracks(tracks, liked, this.isoNow())) { await this.persistLikes(); this.emit(); }
    return this.likesView();
  }

  async setAlbumLiked(album: string, artist: string, liked: boolean) {
    await this.ready;
    this.likesStore.setAlbum(album, artist, liked, this.isoNow());
    await this.persistLikes();
    this.emit();
    return this.likesView();
  }

  async likedSongs() {
    await this.ready;
    const liked = this.likesView().tracks;
    const found = this.catalog.getMany(liked.map((l) => l.trackId));
    return {
      entries: liked.map((l, position): PlaylistEntry => {
        const track = found.get(l.trackId) ?? null;
        return track ? { position, trackId: l.trackId, track } : { position, trackId: l.trackId, track: null, missing: { title: l.title, artist: l.artist } };
      }),
    };
  }

  /**
   * YouTube, Spotify and TIDAL songs join the library when saved (liked, put in a playlist, album liked) or,
   * for Spotify and TIDAL, imported from the user's library there. reAdd: saving by hand brings back a removed song.
   */
  async saveTracks(tracks: Track[], reAdd = true) {
    await this.ready;
    const saved = tracks.filter((t) => isYouTubeTrack(t) || isSpotifyTrack(t) || isTidalTrack(t) || isSoundCloudTrack(t) || isAudiusTrack(t) || isMixcloudTrack(t));
    if (!saved.length) return;
    const now = this.isoNow();
    let unhidden = false;
    for (const t of saved) {
      const { id: _id, ...rest } = t;
      if (isYouTubeTrack(t)) this.catalog.upsert({ ...rest, artworkRef: t.sourceId, hasArtwork: true }, now);
      else if (isSoundCloudTrack(t) || isAudiusTrack(t) || isMixcloudTrack(t)) {
        const art = t.artworkUrl ?? this.catalog.get(t.id)?.artworkRef ?? null;
        const { artworkUrl: _a, url: _u, ...plain } = rest;
        this.catalog.upsert({ ...plain, artworkRef: art, hasArtwork: Boolean(art) }, now);
      } else {
        const art = (isTidalTrack(t) ? this.tidal?.artworkFor(t.id) : this.spotify.artworkFor(t.id)) ?? t.artworkUrl ?? this.catalog.get(t.id)?.artworkRef ?? null;
        this.catalog.upsert({ ...rest, artworkRef: art, hasArtwork: Boolean(art) }, now);
      }
      if (reAdd && this.removed.delete(t.id)) unhidden = true; // saving it again is a manual re-add
    }
    if (unhidden) { this.catalog.setHidden(this.removed.keys()); await this.persistRemoved(); }
    await this.persistCatalog();
    this.emit();
  }

  async syncSavedAlbum(album: string, artist: string, tracks: Track[]) {
    await this.ready;
    const key = albumKey(artist, album);
    const want = new Set(tracks.map((t) => t.id));
    const saved = this.catalog.providerEntries('youtube').filter((e) => albumKey(e.albumArtist || e.artist, e.album) === key);
    const had = new Set(saved.map((e) => e.id));
    const added = tracks.filter((t) => !had.has(t.id)).length;
    const dropped = saved.filter((e) => !want.has(e.id) && !this.removed.has(e.id)
      && !this.likesStore.hasTrack(e.id) && !this.playlistStore.containsTrack(e.id)).map((e) => e.id);
    if (dropped.length) this.catalog.remove(dropped);
    if (tracks.length) await this.saveTracks(tracks, false); // updates track numbers too; removed songs stay removed
    else if (dropped.length) { await this.persistCatalog(); this.emit(); }
    return { added, removed: dropped.length };
  }

  // ---------- removed songs ----------

  async removeTracks(trackIds: string[]) {
    await this.ready;
    const at = new Date(this.now()).toISOString();
    const done: string[] = [];
    for (const id of new Set(trackIds)) {
      const e = this.catalog.get(id); // only songs currently in the library
      if (!e) continue;
      this.removed.set(id, { id, providerId: e.providerId, kind: e.kind, title: e.title, artist: e.artist, album: e.album, removedAt: at });
      done.push(id);
    }
    if (!done.length) return { removed: 0, playlistEntries: 0 };
    this.catalog.setHidden(this.removed.keys());
    const playlistEntries = this.playlistStore.removeTracks(done);
    const likes = this.likesStore.forget(done);
    await Promise.all([this.persistRemoved(), playlistEntries ? this.persistPlaylists() : null, likes ? this.persistLikes() : null]);
    this.emit();
    return { removed: done.length, playlistEntries };
  }

  async duplicates() {
    await this.ready;
    return findDuplicates(this.catalog.browseTracks(), (id) => this.statsStore.get(id));
  }

  /** Keep one copy of each song, remove the rest: playlists, likes and play counts move to the kept copy. */
  /**
   * A saved song that can't play any more (a YouTube video its owner blocked outside YouTube) replaced by another copy:
   * the copy is saved, and the old song's likes, playlist places and play counts move to it (like Find duplicates), the
   * old one going to Removed. Nothing happens when the old song isn't saved.
   */
  async replaceSavedTrack(oldId: string, track: Track): Promise<boolean> {
    await this.ready;
    if (!this.catalog.get(oldId) || oldId === track.id) return false;
    await this.saveTracks([track]);
    await this.mergeDuplicates([{ keep: track.id, remove: [oldId] }]);
    return true;
  }

  async mergeDuplicates(input: DuplicateMerge[]) {
    await this.ready;
    const merges = cleanMerges(input)
      .filter((m) => this.catalog.get(m.keep))
      .map((m) => ({ keep: m.keep, remove: m.remove.filter((id) => this.catalog.get(id)) }))
      .filter((m) => m.remove.length);
    if (!merges.length) return { removed: 0, playlists: 0 };
    const replace = new Map<string, string>();
    const liked = new Map(this.likesStore.toJSON().tracks.map((t) => [t.trackId, t]));
    for (const m of merges) {
      for (const id of m.remove) replace.set(id, m.keep);
      const likes = m.remove.map((id) => liked.get(id)).filter((t) => t);
      const keep = this.catalog.get(m.keep)!;
      if (likes.length && !this.likesStore.hasTrack(m.keep)) {
        const likedAt = likes.map((t) => t!.likedAt).sort()[0];
        this.likesStore.restoreTracks([{ trackId: keep.id, title: keep.title, artist: keep.artist, album: keep.album, likedAt }]);
      }
      this.statsStore.put(m.keep, combineStats(this.statsStore.get(m.keep), m.remove.map((id) => this.statsStore.get(id))));
      this.statsStore.forget(m.remove);
    }
    const playlists = this.playlistStore.replaceTracks(replace);
    await Promise.all([this.persistStats(), this.persistLikes(), playlists ? this.persistPlaylists() : null]);
    const { removed } = await this.removeTracks([...replace.keys()]);
    return { removed, playlists };
  }

  /** Delete demo songs left from older versions everywhere: library, Liked, playlists and Removed. */
  private async purgeDemo() {
    const isDemo = (id: string) => id.startsWith('mock:');
    const ids = new Set<string>();
    for (const e of this.catalog.toJSON()) if (e.providerId === 'mock') ids.add(e.id);
    for (const t of this.likesStore.toJSON().tracks) if (isDemo(t.trackId)) ids.add(t.trackId);
    for (const p of this.playlistStore.toJSON().playlists) for (const e of p.entries) if (isDemo(e.trackId)) ids.add(e.trackId);
    for (const id of this.removed.keys()) if (isDemo(id)) ids.add(id);
    if (!ids.size) return;
    this.catalog.replaceProvider('mock', [], this.isoNow());
    const playlists = this.playlistStore.removeTracks(ids);
    const likes = this.likesStore.forget(ids);
    if (this.statsStore.forget(ids)) await this.persistStats();
    let removed = false;
    for (const id of ids) removed = this.removed.delete(id) || removed;
    if (removed) this.catalog.setHidden(this.removed.keys());
    await Promise.all([playlists ? this.persistPlaylists() : null, likes ? this.persistLikes() : null, removed ? this.persistRemoved() : null]);
  }

  async removedTracks() {
    await this.ready;
    const tracks = [...this.removed.values()].reverse().filter((r) => !r.deleted)
      .map(({ deleted: _d, ...r }): RemovedTrack => ({ ...r, available: this.catalog.getIncludingHidden(r.id) !== null }));
    return { tracks };
  }

  async restoreTracks(trackIds: string[] | 'all') {
    await this.ready;
    let restored = 0;
    const ids = trackIds === 'all' ? [...this.removed.keys()] : [...new Set(trackIds)];
    for (const id of ids) if (this.removed.get(id) && !this.removed.get(id)!.deleted && this.removed.delete(id)) restored++;
    if (restored) {
      this.catalog.setHidden(this.removed.keys());
      await this.persistRemoved();
      this.emit();
    }
    return { restored };
  }

  /**
   * Delete removed songs for good ('all' = every song in Removed). Phone songs' files are deleted from the phone (Android
   * asks once for the batch; refused ones stay in Removed and count as kept). Saved streaming songs leave the library;
   * Subsonic songs stay hidden forever (the server isn't touched). Play counts go; the song leaves the Removed list.
   */
  async deleteRemoved(trackIds: string[] | 'all') {
    await this.ready;
    const ids = (trackIds === 'all' ? [...this.removed.keys()] : [...new Set(trackIds)])
      .filter((id) => { const r = this.removed.get(id); return r && !r.deleted; });
    const gone = new Set(ids.filter((id) => this.removed.get(id)!.providerId !== 'local'));
    // Only delete a phone file that is still the song that was removed (Android's numbers can point at another song,
    // e.g. after a reset or a backup from another phone). A mismatch means the entry is stale: it leaves Removed, so
    // the song it now points at shows again, and its file is left alone.
    const stale = this.dropStaleRemoved(ids);
    const phone = ids.filter((id) => this.removed.get(id)?.providerId === 'local');
    const lib = this.deps.mediaLibrary;
    if (phone.length && lib?.deleteFiles) {
      const prefix = 'local:';
      const done = await lib.deleteFiles(phone.map((id) => id.slice(prefix.length)));
      for (const src of done) gone.add(prefix + src);
    }
    const kept = ids.length - stale.length - gone.size;
    if (!gone.size) {
      if (stale.length) { await this.persistRemoved(); this.emit(); }
      return { deleted: 0, kept };
    }
    for (const id of gone) this.removed.set(id, { ...this.removed.get(id)!, deleted: true });
    // Server songs (Subsonic, Jellyfin) stay hidden: the sync would only bring them back.
    const fromCatalog = this.catalog.remove([...gone].filter((id) => !SERVER_PROVIDERS.has(this.removed.get(id)!.providerId)));
    const stats = this.statsStore.forget(gone);
    await Promise.all([this.persistRemoved(), fromCatalog ? this.persistCatalog() : null, stats ? this.persistStats() : null]);
    this.emit();
    return { deleted: gone.size, kept };
  }

  /**
   * Removed phone songs whose number now belongs to a song with another title/artist (a reset, or Android's own backup
   * restored onto another phone): the entries are stale, so they leave Removed and the song they point at shows again.
   * Returns the ids dropped (not saved: the caller saves).
   */
  private dropStaleRemoved(ids: Iterable<string> = this.removed.keys()): string[] {
    const stale: string[] = [];
    for (const id of ids) {
      const r = this.removed.get(id);
      if (!r || r.deleted || r.providerId !== 'local' || !r.title) continue;
      const now = this.catalog.getIncludingHidden(id);
      if (now && sameSongKey(now.title, now.artist) !== sameSongKey(r.title, r.artist)) stale.push(id);
    }
    if (stale.length) {
      for (const id of stale) this.removed.delete(id);
      this.catalog.setHidden(this.removed.keys());
      logWarn('library', `${stale.length} removed phone song(s) now point at a different song: taken out of Removed, nothing deleted`);
    }
    return stale;
  }

  private persistRemoved() { return this.deps.kv.set(K.removed, [...this.removed.values()]); }

  // ---------- editing phone songs' tags ----------

  private editableEntry(trackId: string): CatalogEntry {
    const e = this.catalog.get(trackId);
    if (!e) throw new Error('Song not found');
    if (e.providerId !== 'local' || !this.deps.mediaLibrary?.writeTags) throw new Error('Only songs stored on this phone can be edited');
    if (!canEditTagsOf(e.format)) throw new Error(`Editing isn't supported for ${e.format?.toUpperCase() ?? 'this'} files`);
    return e;
  }

  async tagInfo(trackId: string) {
    await this.ready;
    let editable = true;
    try { this.editableEntry(trackId); } catch { editable = false; }
    const coverEditable = editable && !!this.deps.mediaLibrary?.writeArt;
    return { editable, original: this.tagOriginals.get(trackId) ?? null, cover: { editable: coverEditable, changed: this.coverEdits.has(trackId) } };
  }

  async editTags(trackId: string, tags: SongTags) {
    await this.ready;
    const clean = cleanSongTags(tags);
    return this.writeTags(this.editableEntry(trackId), clean, false);
  }

  async editTagsMany(tracks: Track[], change: BatchTagChange): Promise<BatchTagResult> {
    await this.ready;
    const out: BatchTagResult = { updated: [], failed: [] };
    const editable: { track: Track; entry: CatalogEntry }[] = [];
    for (const t of tracks) {
      try { editable.push({ track: t, entry: this.editableEntry(t.id) }); }
      catch (e) { out.failed.push({ track: t, error: (e as Error).message }); }
    }
    if (editable.length > 1 && this.deps.mediaLibrary?.requestWriteAccess) {
      const ok = await this.deps.mediaLibrary.requestWriteAccess(editable.map((x) => x.entry.sourceId));
      if (!ok) throw new Error("You didn't allow the app to change these files");
    }
    for (const { track, entry } of editable) {
      try {
        const tags = cleanSongTags({ title: entry.title, artist: change.artist ?? entry.artist, album: change.album ?? entry.album });
        out.updated.push(await this.writeTags(entry, tags, false));
      } catch (e) { out.failed.push({ track, error: (e as Error).message }); }
    }
    return out;
  }

  async resetTags(trackId: string) {
    await this.ready;
    const e = this.editableEntry(trackId);
    const original = this.tagOriginals.get(trackId);
    if (!original) return toPublicTrack(e);
    return this.writeTags(e, original, true);
  }

  private async writeTags(e: CatalogEntry, tags: SongTags, reset: boolean): Promise<Track> {
    const res = await this.deps.mediaLibrary!.writeTags!(e.sourceId, tags);
    if (reset) this.tagOriginals.delete(e.id);
    else if (!this.tagOriginals.has(e.id)) this.tagOriginals.set(e.id, res.original);
    // MediaStore may not have re-read the file yet, so the values just written win over its row.
    const row: NativeAudioTrack = res.track ?? {
      id: e.sourceId, title: e.title, artist: e.artist, album: e.album, albumArtist: e.albumArtist ?? null,
      albumId: e.artworkRef ?? null, track: (e.discNo ?? 0) * 1000 + (e.trackNo ?? 0), year: e.year ?? null,
      genre: e.genre ?? null, durationMs: e.durationSec != null ? e.durationSec * 1000 : null, uri: e.uri ?? '',
    };
    const updated = this.catalog.upsert(nativeToRecord({
      ...row, title: tags.title || row.title, artist: tags.artist || null, album: tags.album || null,
    }), this.isoNow());
    await Promise.all([this.persistCatalog(), this.deps.kv.set(K.tagOriginals, [...this.tagOriginals])]);
    this.emit();
    return toPublicTrack(updated);
  }

  async setSongCover(trackId: string, image: { data: string; mime: string; width: number; height: number }) {
    await this.ready;
    const e = this.editableEntry(trackId);
    if (!this.deps.mediaLibrary?.writeArt) throw new Error("Covers can't be changed here");
    const res = await this.deps.mediaLibrary.writeArt(e.sourceId, { image: image.data, mime: image.mime, width: image.width, height: image.height });
    return this.coverWritten(e, res.track ?? null, true);
  }

  async resetSongCover(trackId: string) {
    await this.ready;
    const e = this.editableEntry(trackId);
    if (!this.deps.mediaLibrary?.writeArt) throw new Error("Covers can't be changed here");
    const res = await this.deps.mediaLibrary.writeArt(e.sourceId, { reset: true });
    return this.coverWritten(e, res.track ?? null, false);
  }

  /** After a cover change: the song shows its own file's picture under a new address, so nothing old is cached. */
  private async coverWritten(e: CatalogEntry, row: NativeAudioTrack | null, changed: boolean): Promise<Track> {
    if (changed) this.coverEdits.set(e.id, this.now());
    else this.coverEdits.delete(e.id);
    const updated = row ? this.catalog.upsert(nativeToRecord({ ...row, title: e.title, artist: e.artist ?? row.artist, album: e.album ?? row.album }), this.isoNow()) : e;
    await Promise.all([this.persistCatalog(), this.deps.kv.set(K.coverEdits, [...this.coverEdits])]);
    this.emit();
    // Read back through the catalog so "has a cover" follows the change.
    return this.catalog.getMany([updated.id]).get(updated.id) ?? toPublicTrack(updated);
  }

  // ---------- playback URLs ----------

  streamUrl(t: Track): string {
    // Internet radio and podcast episodes carry their own address.
    if (t.providerId === 'radio' || t.providerId === 'podcast') return t.url || 'about:invalid#no-stream-address';
    if (this.removed.has(t.id)) return 'about:invalid#removed-from-library';
    const e = this.catalog.get(t.id);
    switch (t.providerId) {
      case 'spotify':
        return 'about:invalid#plays-in-the-spotify-app';
      case 'tidal':
        return 'about:invalid#plays-in-the-tidal-player';
      case 'soundcloud':
        return this.soundcloud ? (this.deps.soundCloudMediaUrl ?? ((id: string) => `/_ump_sc_/${encodeURIComponent(id)}.m3u8`))(t.sourceId) : 'about:invalid#soundcloud-not-in-this-edition';
      case 'audius':
        return this.audius ? (this.deps.audiusMediaUrl ?? ((id: string) => `/_ump_audius_/${encodeURIComponent(id)}`))(t.sourceId) : 'about:invalid#audius-off';
      case 'mixcloud':
        return 'about:invalid#plays-in-the-mixcloud-player';
      case 'local':
        if (!e) return 'about:invalid#missing-local-track';
        return this.deps.localMediaUrl(t.sourceId);
      case 'subsonic':
        return this.subsonic ? this.subsonic.streamUrl(t.sourceId) : 'about:invalid#subsonic-not-configured';
      case 'jellyfin': case 'emby': {
        const c = this.mb[t.providerId].client;
        return c ? c.streamUrl(t.sourceId) : `about:invalid#${t.providerId}-signed-out`;
      }
      case 'gdrive':
        return (this.deps.driveMediaUrl ?? ((id: string) => `/_ump_drive_/${encodeURIComponent(id)}`))(t.sourceId);
      case 'funkwhale': {
        const base = this.funkwhale.serverUrl, token = this.funkwhale.listenToken;
        return e?.uri && base && token ? funkwhaleStreamUrl(base, e.uri, token) : 'about:invalid#funkwhale-signed-out';
      }
      case 'onedrive':
        return (this.deps.oneDriveMediaUrl ?? ((id: string) => `/_ump_onedrive_/${encodeURIComponent(id)}`))(t.sourceId);
      case 'plex': {
        const sid = plexServerOf(t.sourceId);
        const uri = this.plexUriFor(sid);
        const token = this.plexServerTokens[sid] ?? this.plexToken;
        if (!e?.uri || !uri || !token) return 'about:invalid#plex-not-reachable';
        return plexStreamUrl(uri, token, e.uri);
      }
      case 'mock': {
        let url = this.demoUrls.get(t.sourceId);
        if (!url) {
          const def = DEMO_CATALOG.find((d) => d.sourceId === t.sourceId);
          if (!def) return 'about:invalid#unknown-demo-track';
          url = this.deps.objectUrl(synthesizeWav(def.sourceId, def.durationSec), 'audio/wav');
          // Keep a few: the engine only ever holds the current + preloaded track.
          if (this.demoUrls.size >= 6) {
            const [oldKey, oldUrl] = this.demoUrls.entries().next().value!;
            this.demoUrls.delete(oldKey);
            this.deps.revokeObjectUrl?.(oldUrl);
          }
          this.demoUrls.set(t.sourceId, url);
        }
        return url;
      }
      default:
        return 'about:invalid#unknown-provider';
    }
  }

  artworkUrl(t: Track, size = 300): string | null {
    if (t.providerId === 'radio' || t.providerId === 'podcast') return t.artworkUrl ?? null;
    if (isYouTubeTrack(t)) return youtubeThumbnail(t.sourceId);
    if (isSpotifyTrack(t)) return this.catalog.get(t.id)?.artworkRef ?? this.spotify.artworkFor(t.id) ?? t.artworkUrl ?? null;
    if (isTidalTrack(t)) return this.catalog.get(t.id)?.artworkRef ?? this.tidal?.artworkFor(t.id) ?? t.artworkUrl ?? null;
    if (isSoundCloudTrack(t) || isAudiusTrack(t) || isMixcloudTrack(t)) return this.catalog.get(t.id)?.artworkRef ?? t.artworkUrl ?? null;
    // A cover changed in Tunebridge: the song's own file, under an address that changes with each change.
    const coverVersion = t.providerId === 'local' ? this.coverEdits.get(t.id) : undefined;
    if (coverVersion != null) return this.deps.localArtworkUrl(`s${t.sourceId}-${coverVersion}`);
    if (!t.hasArtwork) return null;
    const e = this.catalog.get(t.id);
    const ref = e?.artworkRef;
    const fetched = this.art.urlFor(t.id);
    if (!ref || !e?.hasArtwork || (t.providerId === 'local' && this.art.localAlbumHasNoArt(ref))) return fetched;
    // A phone cover that couldn't be checked: a downloaded one, if there is one, is the safer choice.
    if (t.providerId === 'local' && fetched && !this.art.localAlbumHasArt(ref)) return fetched;
    switch (t.providerId) {
      case 'local': return this.deps.localArtworkUrl(ref);
      case 'subsonic': return this.subsonic ? this.subsonic.coverArtUrl(ref, size) : null;
      case 'jellyfin': case 'emby': return this.mb[t.providerId].client?.coverArtUrl(ref, size) ?? null;
      case 'gdrive': return `/_ump_drive_art_/${encodeURIComponent(ref)}`;
      case 'onedrive': return `/_ump_onedrive_art_/${encodeURIComponent(ref)}`;
      case 'funkwhale': return /^https?:\/\//.test(ref) ? ref : null;
      case 'plex': {
        const sid = plexServerOf(t.sourceId);
        const uri = this.plexUriFor(sid);
        const token = this.plexServerTokens[sid] ?? this.plexToken;
        return uri && token ? plexArtUrl(uri, token, ref, size) : null;
      }
      case 'mock': {
        const d = DEMO_CATALOG.find((x) => x.sourceId === ref);
        return d ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(demoCoverSvg(d.album, d.artist, d.album))}` : null;
      }
      default: return null;
    }
  }

  // ---------- storage ----------

  /** Every song id the app still refers to: library (also hidden), Removed, Liked and playlists. */
  private knownIds(): Set<string> {
    const ids = new Set<string>(this.catalog.toJSON().map((e) => e.id));
    for (const id of this.removed.keys()) ids.add(id);
    for (const t of this.likesStore.toJSON().tracks) ids.add(t.trackId);
    for (const p of this.playlistStore.toJSON().playlists) for (const e of p.entries) ids.add(e.trackId);
    return ids;
  }

  private storageApi: StorageSource | undefined | null = null;
  get storage(): StorageSource | undefined {
    if (this.storageApi === null) this.storageApi = this.makeStorage();
    return this.storageApi;
  }
  private makeStorage(): StorageSource | undefined { return this.deps.kv.keys ? {
    usage: async (): Promise<StorageUse> => {
      await this.ready;
      const kv = this.deps.kv;
      const sizes = new Map<StorageGroup, number>();
      let caches = 0;
      for (const k of await kv.keys!()) {
        const bytes = storedSize(await kv.get(k)) + k.length;
        const g = storageGroupOf(k);
        sizes.set(g, (sizes.get(g) ?? 0) + bytes);
        if (isClearableCache(k)) caches += bytes;
      }
      const estimate = this.deps.storageEstimate ?? (typeof navigator !== 'undefined' && navigator.storage?.estimate ? () => navigator.storage.estimate() : null);
      let total: number | null = null;
      try { total = estimate ? (await estimate()).usage ?? null : null; } catch { total = null; }
      const tidied = await kv.get<number>(TIDY_KEY);
      return {
        total,
        groups: (Object.keys(STORAGE_GROUP_LABEL) as StorageGroup[]).map((group) => ({ group, label: STORAGE_GROUP_LABEL[group], bytes: sizes.get(group) ?? 0 })),
        caches,
        tidiedAt: tidied ? new Date(tidied).toISOString() : null,
      };
    },
    clearCaches: async () => {
      await this.ready;
      let cleared = 0;
      for (const k of await this.deps.kv.keys!()) if (isClearableCache(k)) { await this.deps.kv.delete(k); cleared++; }
      logInfo('storage', `Cleared ${cleared} stored lookups (lyrics, artist info)`);
      return { cleared };
    },
    tidy: async (force = false): Promise<TidyResult> => {
      await this.ready;
      const kv = this.deps.kv;
      const last = await kv.get<number>(TIDY_KEY);
      if (!force && last && this.now() - last < TIDY_EVERY_MS) return { lyrics: 0, artists: 0, covers: 0, ran: false };
      const keys = await kv.keys!();
      const artistAt = new Map<string, number | null>();
      for (const k of keys) {
        if (!k.startsWith('artistInfo.') && !k.startsWith('similar.')) continue;
        const r = await kv.get<{ at?: number }>(k);
        artistAt.set(k, typeof r?.at === 'number' ? r.at : null);
      }
      const known = this.knownIds();
      const plan = planTidy(keys, known, (k) => artistAt.get(k) ?? null, this.now());
      for (const k of [...plan.lyrics, ...plan.artists]) await kv.delete(k);
      const covers = await this.art.prune(known);
      await kv.set(TIDY_KEY, this.now());
      const out = { lyrics: plan.lyrics.length, artists: plan.artists.length, covers, ran: true };
      if (out.lyrics || out.artists || out.covers) logInfo('storage', `Tidy-up: dropped lyrics of ${out.lyrics} songs no longer here, ${out.artists} old artist lookups and ${out.covers} unused covers`);
      return out;
    },
  } : undefined; }

  // ---------- downloaded cover art ----------

  readonly artwork = {
    status: async () => { await this.ready; return this.art.status(); },
    setOptions: async (o: Partial<ArtOptions>) => { await this.ready; await this.art.setOptions(o); },
    fetchNow: async () => { await this.ready; void this.art.run(true); },
  };

  // ---------- settings ----------

  readonly settings = {
    getSubsonic: async (): Promise<SubsonicSettings | null> => {
      await this.ready;
      if (!this.subsonicCfg) return null;
      return { ...this.subsonicCfg, hasPassword: Boolean(await this.deps.secrets.get(PASSWORD_KEY)) };
    },

    /** Test the connection first; only save when it works. */
    saveSubsonic: async (input: SubsonicSettingsInput): Promise<{ ok: boolean; message: string }> => {
      await this.ready;
      let url: URL;
      try { url = new URL(input.url.trim()); } catch { return { ok: false, message: 'Enter a full server address, e.g. https://music.example.com' }; }
      if (!/^https?:$/.test(url.protocol)) return { ok: false, message: 'Server address must start with http:// or https://' };
      if (!input.user.trim()) return { ok: false, message: 'Username is required' };
      const password = input.password || (await this.deps.secrets.get(PASSWORD_KEY));
      if (!password) return { ok: false, message: 'Password is required' };
      const cfg = { url: url.toString().replace(/\/+$/, ''), user: input.user.trim(), transcodeFormat: (input.transcodeFormat ?? '').trim() };
      const client = new SubsonicClient({ url: cfg.url, user: cfg.user, password, transcodeFormat: cfg.transcodeFormat || undefined }, this.deps.fetch);
      let message: string;
      try { message = await client.ping(); } catch (e) { return { ok: false, message: (e as Error).message }; }
      await this.deps.secrets.set(PASSWORD_KEY, password);
      await this.deps.kv.set(K.subsonic, cfg);
      this.subsonicCfg = cfg;
      this.subsonic = client;
      this.status.subsonic = { available: true, message };
      this.emit();
      return { ok: true, message: `Connected: ${message}` };
    },

    removeSubsonic: async (): Promise<void> => {
      await this.ready;
      await this.deps.secrets.remove(PASSWORD_KEY);
      await this.deps.kv.delete(K.subsonic);
      this.subsonicCfg = null;
      this.subsonic = null;
      delete this.status.subsonic;
      this.catalog.replaceProvider('subsonic', []);
      await this.persistCatalog();
      this.emit();
    },

    getJellyfin: () => this.getMediaServer('jellyfin'),
    /** Checks the address, signs in (the password is sent once), then keeps only the token. */
    saveJellyfin: (input: JellyfinSettingsInput) => this.saveMediaServer('jellyfin', input),
    getEmby: () => this.getMediaServer('emby'),
    saveEmby: (input: JellyfinSettingsInput) => this.saveMediaServer('emby', input),
    removeEmby: () => this.removeMediaServer('emby'),

    getPlex: async (): Promise<PlexSettings | null> => {
      await this.ready;
      if (!this.plexCfg) return null;
      return {
        account: this.plexCfg.account,
        signedIn: Boolean(this.plexToken),
        servers: this.plexCfg.servers.map((sv) => ({
          id: sv.id, name: sv.name,
          reachable: this.plexUris.has(sv.id) ? this.plexUris.get(sv.id) !== null : null,
          libraries: sv.libraries.map((l) => ({ ...l })),
        })),
      };
    },

    startPlexSignIn: async (): Promise<{ code: string; expiresAt: string | null }> => {
      await this.ready;
      const pin = await plexCreatePin(await this.plexId(), this.deps.fetch, this.plexTv);
      this.plexPin = { id: pin.id };
      return { code: pin.code, expiresAt: pin.expiresAt };
    },

    checkPlexSignIn: async (): Promise<'waiting' | { ok: boolean; message: string }> => {
      await this.ready;
      if (!this.plexPin) return { ok: false, message: 'Start the sign-in again' };
      const id = await this.plexId();
      let token: string | null;
      try { token = await plexCheckPin(id, this.plexPin.id, this.deps.fetch, this.plexTv); } catch (e) {
        this.plexPin = null;
        return { ok: false, message: (e as Error).message };
      }
      if (!token) return 'waiting';
      this.plexPin = null;
      try {
        const account = await plexAccount(id, token, this.deps.fetch, this.plexTv);
        const old = this.plexCfg;
        await this.deps.secrets.set(PLEX_TOKEN_KEY, token);
        this.plexToken = token;
        this.plexCfg = { account: account.name, servers: old?.servers ?? [] };
        await this.deps.kv.set(K.plex, this.plexCfg);
        await this.refreshPlexServers(id);
        await this.probePlexServers(id);
        const n = this.plexCfg.servers.length;
        const libs = this.plexCfg.servers.reduce((a, sv) => a + sv.libraries.length, 0);
        this.status.plex = { available: true, message: `Signed in as ${account.name}` };
        this.emit();
        if (!n) return { ok: true, message: `Signed in as ${account.name}, but this account has no Plex servers` };
        return { ok: true, message: `Signed in as ${account.name}: ${n} server${n === 1 ? '' : 's'}, ${libs} music librar${libs === 1 ? 'y' : 'ies'}` };
      } catch (e) {
        return { ok: false, message: (e as Error).message };
      }
    },

    setPlexLibrary: async (serverId: string, key: string, on: boolean): Promise<void> => {
      await this.ready;
      const lib = this.plexCfg?.servers.find((x) => x.id === serverId)?.libraries.find((l) => l.key === key);
      if (!lib || !this.plexCfg) return;
      lib.on = on;
      await this.deps.kv.set(K.plex, this.plexCfg);
      this.emit();
    },

    removePlex: async (): Promise<void> => {
      await this.ready;
      await this.deps.secrets.remove(PLEX_TOKEN_KEY);
      await this.deps.secrets.remove(PLEX_SERVER_TOKENS_KEY);
      await this.deps.kv.delete(K.plex);
      this.plexCfg = null;
      this.plexToken = null;
      this.plexServerTokens = {};
      this.plexUris.clear();
      this.plexPin = null;
      delete this.status.plex;
      this.catalog.replaceProvider('plex', []);
      await this.persistCatalog();
      this.emit();
    },

    removeJellyfin: () => this.removeMediaServer('jellyfin'),
  };

  private async getMediaServer(kind: MediaServerKind): Promise<JellyfinSettings | null> {
    await this.ready;
    const { cfg, client } = this.mb[kind];
    if (!cfg) return null;
    return { url: cfg.url, user: cfg.user, serverName: cfg.serverName, signedIn: Boolean(client) };
  }

  /** Jellyfin or Emby: checks the address, signs in (the password is sent once), then keeps only the token. */
  private async saveMediaServer(kind: MediaServerKind, input: JellyfinSettingsInput): Promise<{ ok: boolean; message: string }> {
    await this.ready;
    const label = MEDIA_SERVER_LABEL[kind];
    let url = cleanJellyfinUrl(input.url);
    if (!url) return { ok: false, message: `Enter the server address, e.g. ${MEDIA_SERVER[kind].example}` };
    if (!input.user.trim()) return { ok: false, message: 'User name is required' };
    const deviceId = await this.mediaDeviceId(kind);
    let info: { name: string; version: string };
    let auth: { token: string; userId: string; userName: string };
    try {
      if (kind === 'emby') { const e = await embyServerInfo(url, this.deps.fetch); url = e.url; info = e; }
      else info = await jellyfinServerInfo(url, this.deps.fetch);
      auth = await jellyfinSignIn(url, input.user.trim(), input.password, deviceId, this.deps.fetch, label);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    const old = this.mb[kind];
    // A sign-in replaced by a new one: end the old one on the server.
    if (old.client) void old.client.signOut();
    const cfg: JellyfinCfg = { url, user: auth.userName, userId: auth.userId, serverName: info.name };
    await this.deps.secrets.set(MEDIA_SERVER[kind].token, auth.token);
    await this.deps.kv.set(MEDIA_SERVER[kind].kv, cfg);
    if (old.cfg && old.cfg.url !== url) this.catalog.replaceProvider(kind, []);
    this.mb[kind] = { cfg, client: this.mediaClient(kind, cfg, auth.token, deviceId) };
    this.status[kind] = { available: true, message: `Signed in to ${info.name}` };
    this.emit();
    return { ok: true, message: `Signed in to ${info.name}${info.version ? ` (${label} ${info.version})` : ''} as ${auth.userName}` };
  }

  private async removeMediaServer(kind: MediaServerKind): Promise<void> {
    await this.ready;
    const { client } = this.mb[kind];
    if (client) await client.signOut();
    await this.deps.secrets.remove(MEDIA_SERVER[kind].token);
    await this.deps.kv.delete(MEDIA_SERVER[kind].kv);
    this.mb[kind] = { cfg: null, client: null };
    delete this.status[kind];
    this.catalog.replaceProvider(kind, []);
    await this.persistCatalog();
    this.emit();
  }
}

/** The error log's library note: every stored song, then how many show and why the rest are hidden (matches Home's count). */
export function loadNote(stored: number, ms: number, c: { shown: number; removed: number; services: number; recordings: number; folders: number }, legacy = false): string {
  const n = (x: number) => x.toLocaleString('en');
  const hidden = stored - c.shown;
  const why = ([[c.removed, 'removed'], [c.folders, 'in switched-off folders'], [c.recordings, 'voice notes and recordings'], [c.services, 'from switched-off services']] as const)
    .filter(([k]) => k > 0).map(([k, w]) => `${n(k)} ${w}`).join(', ');
  const tail = hidden > 0 ? `: ${n(c.shown)} in your library, ${n(hidden)} hidden (${why})` : '';
  return `Loaded ${n(stored)} songs in ${ms} ms${tail}${legacy ? ' (moved to per-source saving)' : ''}`;
}
