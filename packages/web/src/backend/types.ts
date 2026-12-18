import type { TidalAlbum, SpotifyAlbum, ArtStatus, SongTags, YouTubeSearchPage, YouTubeAlbumPage, YouTubeAlbum, LikesState, LikedTrack, LikedAlbum, PlaylistEntry, RemovedTrack, AlbumPage, ArtistPage, AlbumQuery, ArtistQuery, BrowseSelection, AlbumSummary, ArtistSummary, GenreSummary, GenreQuery, DecadeSummary, SongSelection, FolderView, MusicFolder } from '@ump/core';
import type { DuplicateGroup, DuplicateMerge, TrackStats, TrackSort, ListenOutcome, LyricsAnswer, LyricsCandidate, LyricsPick, Lyrics, ArtistInfoAnswer, SimilarAnswer, SmartSummary, SmartDetail, SmartPlaylist, SmartPlaylistInput, BackupData, BackupResult, M3uEntry, ListenInfo, ListeningStats, StatsPeriod, YearRecap } from '@ump/core';
import type { SoundCloudPage, SoundCloudPlaylist, SoundCloudUser, AudiusPage, AudiusPlaylist, AudiusUser, MixcloudPage, MixcloudUser } from '@ump/core';
import type { Track, Playlist, PlaylistSummary, ProviderInfo, TrackPage, LibraryStats, SourceFilter } from '@ump/core';

export type { LyricsAnswer, LyricsCandidate, LyricsPick, Lyrics, TrackStats, TrackSort, ListenOutcome, TidalAlbum, SpotifyAlbum, SongTags, LikesState, YouTubeAlbum, YouTubeAlbumPage, TrackPage, LibraryStats, SourceFilter, YouTubeSearchPage, RemovedTrack, AlbumPage, ArtistPage, AlbumQuery, ArtistQuery, AlbumSummary, ArtistSummary, BrowseSelection, GenreSummary, GenreQuery, DecadeSummary, SongSelection, FolderView, MusicFolder, ListenInfo, ListeningStats, StatsPeriod, YearRecap };

/** YouTube Music search (Android app). Playback uses YouTube's embedded player, never our audio engine. */
export interface YouTubeSource {
  hasKey(): Promise<boolean>;
  /** Test the key with a 1-unit API call and save it to secure storage only if it works. */
  saveKey(apiKey: string): Promise<{ ok: boolean; message: string }>;
  removeKey(): Promise<void>;
  /** Results are cached per query/page for the session to save quota. */
  search(query: string, pageToken?: string | null): Promise<YouTubeSearchPage>;
  /** Album search (YouTube Music albums are playlists). Same quota cost as a song search. */
  searchAlbums(query: string, pageToken?: string | null): Promise<YouTubeAlbumPage>;
  /** An album's songs as playable tracks (cached per album for the session). */
  albumTracks(album: YouTubeAlbum): Promise<Track[]>;
  /** Called when the key is saved or removed. */
  subscribe(cb: () => void): () => void;
}

/** Something that can be imported from Spotify or YouTube: liked songs (`id` "liked") or one of the user's playlists. */
export interface ImportChoice {
  id: string;
  name: string;
  /** Number of songs, if the service says. */
  count: number | null;
  /** The app playlist it was imported into, while that still exists. */
  appId: number | null;
  /** Already imported (liked songs: imported at least once). */
  imported: boolean;
}
export interface ImportProgress { running: boolean; at: string | null; songs: number; playlists: number; error: string | null; progress: string | null }
/** Importing only what the user picks; nothing is imported automatically. */
export interface PlaylistImporter {
  /** Liked songs and the user's playlists on the service. */
  importChoices(): Promise<ImportChoice[]>;
  /** Liked songs become likes (new ones only); playlists go to Playlists, marked with the service (re-imported ones are updated). */
  importSelected(ids: string[]): Promise<{ playlists: number; likes: number; skipped?: { name: string; reason: string }[]; replaced?: number; unavailable?: number }>;
  /** Fetches an imported playlist again (app playlist id + the service's playlist id from its `source`). */
  updatePlaylist(appId: number, remoteId: string): Promise<void>;
}

/** Mixcloud (both editions): mix and DJ search and DJ uploads through its public API; mixes play in Mixcloud's widget. */
export interface MixcloudSource {
  searchMixes(q: string, offset?: number): Promise<MixcloudPage<Track>>;
  searchUsers(q: string, offset?: number): Promise<MixcloudPage<MixcloudUser>>;
  user(username: string): Promise<MixcloudUser>;
  userMixes(username: string, offset?: number): Promise<MixcloudPage<Track>>;
}

/** Audius (both editions): search, playlists/albums and artists through its free public API; no sign-in. */
export interface AudiusSource {
  searchTracks(q: string, offset?: number): Promise<AudiusPage<Track>>;
  searchPlaylists(q: string, offset?: number): Promise<AudiusPage<AudiusPlaylist>>;
  searchUsers(q: string, offset?: number): Promise<AudiusPage<AudiusUser>>;
  playlist(id: string): Promise<{ playlist: AudiusPlaylist; tracks: Track[]; leftOut: number }>;
  user(id: string): Promise<AudiusUser>;
  userTracks(id: string, offset?: number): Promise<AudiusPage<Track>>;
  userPlaylists(id: string): Promise<AudiusPlaylist[]>;
}

/** SoundCloud (Tunebridge 2 only): search, playlists, artists and a picked import of a public profile; no sign-in. */
export interface SoundCloudStatus { profile: { id: number; name: string; url: string } | null; import: ImportProgress }
export interface SoundCloudSource extends PlaylistImporter {
  status(): Promise<SoundCloudStatus>;
  /** Why the phone's player couldn't play this song (`soundcloud:<id>`), if it knows; asked once after a failure. */
  playbackError?(trackId: string): Promise<string | null>;
  /** A public profile link (soundcloud.com/name): its likes and playlists can then be picked for import. */
  setProfile(link: string): Promise<{ ok: boolean; message: string }>;
  removeProfile(): Promise<void>;
  searchTracks(q: string, offset?: number): Promise<SoundCloudPage<Track>>;
  searchPlaylists(q: string, offset?: number): Promise<SoundCloudPage<SoundCloudPlaylist>>;
  searchUsers(q: string, offset?: number): Promise<SoundCloudPage<SoundCloudUser>>;
  playlist(id: number): Promise<{ playlist: SoundCloudPlaylist; tracks: Track[] }>;
  user(id: number): Promise<SoundCloudUser>;
  userTracks(id: number, offset?: number): Promise<SoundCloudPage<Track>>;
  userPlaylists(id: number): Promise<SoundCloudPlaylist[]>;
  subscribe(cb: () => void): () => void;
}

/** Sign in with Google for YouTube: picked import of the user's YouTube playlists and liked music (Android app only). */
export interface YouTubeAccountStatus {
  /** Google Play services is on the phone (needed to sign in). */
  available: boolean;
  signedIn: boolean;
  /** The user's YouTube channel name, if they have one. */
  name: string | null;
  sync: ImportProgress;
}
export interface YouTubeAccountSource extends PlaylistImporter {
  status(): Promise<YouTubeAccountStatus>;
  subscribe(cb: () => void): () => void;
  /** Shows Google's account and permission screens. */
  signIn(): Promise<{ ok: boolean; message: string }>;
  /** Forgets the sign-in on this phone; imported songs and playlists stay. */
  signOut(): Promise<void>;
}

/** Spotify (Android app): search + the user's library via the Web API; playback in the Spotify app. */
export interface SpotifyStatus {
  clientId: string | null;
  signedIn: boolean;
  user: string | null;
  /** Spotify Premium is needed to play chosen songs. */
  premium: boolean | null;
  appInstalled: boolean | null;
  sync: ImportProgress;
}
export interface SpotifyResults<T> { items: T[]; next: number | null }
export interface SpotifySource extends PlaylistImporter {
  status(): Promise<SpotifyStatus>;
  getClientId(): Promise<string | null>;
  setClientId(id: string): Promise<{ ok: boolean; message: string }>;
  /** A current access token for Spotify's Web Playback SDK, and whether the sign-in allows playback ("streaming"). */
  playbackToken(): Promise<{ token: string | null; playbackScopes: boolean }>;
  /** Opens Spotify's sign-in page; the app comes back by itself when it's done. */
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Connect to the Spotify app once (it asks to allow this app the first time). */
  connectApp(): Promise<{ ok: boolean; message: string }>;
  openStore(): Promise<void>;
  searchSongs(query: string, offset?: number): Promise<SpotifyResults<Track>>;
  searchAlbums(query: string, offset?: number): Promise<SpotifyResults<SpotifyAlbum>>;
  albumTracks(album: SpotifyAlbum): Promise<Track[]>;
  subscribe(cb: () => void): () => void;
}

/** TIDAL (Android app): search, albums and favourites via the TIDAL API; playback through TIDAL's player SDK. */
export interface TidalStatus {
  clientId: string | null;
  signedIn: boolean;
  /** A new client ID was saved; it's used after the app is restarted. */
  restartNeeded: boolean;
  sync: { running: boolean; at: string | null; songs: number; error: string | null; progress: string | null };
}
/** `next`: cursor of the following page (TIDAL pages by cursor), null at the end. */
export interface TidalResults<T> { items: T[]; next: string | null }
export interface TidalSource {
  status(): Promise<TidalStatus>;
  setClientId(id: string): Promise<{ ok: boolean; message: string }>;
  /** Opens TIDAL's sign-in page; the app comes back by itself when it's done. */
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  searchSongs(query: string, cursor?: string | null): Promise<TidalResults<Track>>;
  searchAlbums(query: string, cursor?: string | null): Promise<TidalResults<TidalAlbum>>;
  albumTracks(album: TidalAlbum): Promise<Track[]>;
  /** Import the user's TIDAL favourite tracks as likes. */
  syncLibrary(): Promise<void>;
  subscribe(cb: () => void): () => void;
}

export interface RefreshResult { providerId: string; added: number; updated: number; removed: number; total: number; errors: string[]; durationMs: number }
export interface RefreshStatus { running: boolean; providerId: string | null; progress: { phase: string; processed: number; total: number } | null; lastResults: Record<string, RefreshResult> }

export interface TracksQuery { q?: string; source?: SourceFilter; provider?: string; artist?: string; album?: string; albumArtist?: string; sort?: TrackSort; limit?: number; offset?: number }

/** Subsonic connection as shown in Settings (the password itself is never read back). */
export interface SubsonicSettings { url: string; user: string; hasPassword: boolean; transcodeFormat: string }
export interface SubsonicSettingsInput { url: string; user: string; password?: string; transcodeFormat?: string }
/** Jellyfin sign-in as shown in Settings (only a token is kept, never the password). */
export interface JellyfinSettings { url: string; user: string; serverName: string; signedIn: boolean }
export interface JellyfinSettingsInput { url: string; user: string; password: string }
/** Google Drive as shown in Settings. */
export interface DriveStatus { available: boolean; signedIn: boolean; account?: string; folders: { id: string; name: string }[]; songs: number; error: string | null }
export interface DriveSource {
  status(): Promise<DriveStatus>;
  subscribe(cb: () => void): () => void;
  /** Google's account and permission screens (read-only Drive). */
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Folders inside a folder: "root" = My Drive, "shared" = Shared with me. */
  browse(parent: string): Promise<{ id: string; name: string }[]>;
  addFolder(f: { id: string; name: string }): Promise<void>;
  removeFolder(id: string): Promise<void>;
}
/** Plex as shown in Settings (tokens are never read back). */
export interface PlexSettings {
  account: string;
  signedIn: boolean;
  servers: { id: string; name: string; reachable: boolean | null; libraries: { key: string; title: string; on: boolean }[] }[];
}

/**
 * Everything the UI needs from "where the music comes from". Two implementations:
 * - HttpBackend:   the Node server (desktop/browser use)
 * - DeviceBackend: on-device (Android app): phone music, Subsonic called directly, demo stream
 */
/** A music folder added by hand (Settings › Sources), read in addition to Android's own music index. */
export interface AddedFolder {
  uri: string;
  /** Folder name, e.g. "Music". */
  name: string;
  /** Path on its storage, e.g. "Music/Rock" ("" for the top of a storage). */
  path: string;
  /** "Internal storage" or "SD card / USB". */
  storage: string;
}

export interface AddedFoldersSource {
  list(): Promise<AddedFolder[]>;
  /** Opens Android's folder picker; null if the user backed out. Rescan afterwards. */
  add(): Promise<AddedFolder | null>;
  remove(uri: string): Promise<void>;
}

export interface Backend {
  /** Resolves once the library is loaded (the phone reads it from storage at start-up); absent when there is nothing to wait for. */
  readonly ready?: Promise<void>;
  readonly kind: 'server' | 'device';
  tracks(q: TracksQuery, signal?: AbortSignal): Promise<TrackPage>;
  albums(q?: AlbumQuery, signal?: AbortSignal): Promise<AlbumPage>;
  artists(q?: ArtistQuery, signal?: AbortSignal): Promise<ArtistPage>;
  /** Every genre (each part of each genre tag), with song/album counts and up to four covers. */
  genres(q?: GenreQuery, signal?: AbortSignal): Promise<{ genres: GenreSummary[] }>;
  /** Songs with a year, by decade and year, newest first. */
  years(q?: { source?: SourceFilter }, signal?: AbortSignal): Promise<{ decades: DecadeSummary[] }>;
  /** The songs of an artist (incl. songs they're featured on), a genre or a range of years. */
  browseSongs(sel: SongSelection, signal?: AbortSignal): Promise<Track[]>;
  /** One folder of local songs ("" = the top): its sub-folders and the songs directly in it. */
  folder(path: string, signal?: AbortSignal): Promise<FolderView>;
  /** Every song in a folder and the folders inside it (Play / Shuffle a folder). */
  folderTracks(path: string): Promise<Track[]>;
  /** Folders that hold songs, incl. switched-off ones (Settings › Music folders). */
  musicFolders(): Promise<{ folders: MusicFolder[]; excluded: string[] }>;
  /** Switch a folder off (its songs disappear from the library, search, browsing and radio; nothing is deleted) or on again. */
  setFolderExcluded(path: string, excluded: boolean): Promise<{ excluded: string[] }>;
  /**
   * Voice notes and recordings (files in folders like WhatsApp Voice Notes, Recordings, MIUI/sound_recorder, Zoom):
   * whether they're hidden (on by default) and how many there are. Phone only.
   */
  recordings?(): Promise<{ hidden: boolean; count: number; ids: string[] }>;
  setRecordingsHidden?(hidden: boolean): Promise<{ hidden: boolean; count: number; ids: string[] }>;
  /** The songs that make up selected albums/artists, or everything the list shows for a search + source filter. */
  browseTrackIds(sel: BrowseSelection): Promise<string[]>;
  providers(): Promise<{ providers: ProviderInfo[]; stats: LibraryStats; refresh: RefreshStatus }>;
  /** Start refreshing all sources; progress is reported through providers().refresh. */
  refreshAll(): Promise<void>;
  playlists(): Promise<{ playlists: PlaylistSummary[] }>;
  playlist(id: number): Promise<Playlist>;
  createPlaylist(name: string, trackIds?: string[]): Promise<Playlist>;
  /** Endless radio: up to `count` library songs like `seeds` (the last songs played), none of `exclude`. */
  radio(seeds: Track[], exclude: string[], count: number): Promise<Track[]>;
  renamePlaylist(id: number, name: string): Promise<Playlist>;
  setPlaylistEntries(id: number, trackIds: string[]): Promise<Playlist>;
  /** Undo: put back an earlier list of entries (unavailable songs keep their saved title/artist). */
  restorePlaylistEntries(id: number, entries: EntrySnapshot[]): Promise<Playlist>;
  appendToPlaylist(id: number, trackIds: string[]): Promise<Playlist>;
  deletePlaylist(id: number): Promise<void>;
  /** Remove songs from the library and from every playlist. Syncs won't bring them back until restored. */
  removeTracks(trackIds: string[]): Promise<{ removed: number; playlistEntries: number }>;
  /** The same song more than once in the library, best copy to keep first. */
  duplicates(): Promise<DuplicateGroup[]>;
  /** Keep one copy of each group and remove the rest; playlists, likes and play counts move to the kept copy. */
  mergeDuplicates(merges: DuplicateMerge[]): Promise<{ removed: number; playlists: number }>;
  removedTracks(): Promise<{ tracks: RemovedTrack[] }>;
  /** Put removed songs back in the library ('all' restores everything). Playlists are not refilled. */
  restoreTracks(trackIds: string[] | 'all'): Promise<{ restored: number }>;
  /**
   * Delete removed songs for good ('all' = all of Removed): phone files are deleted from the phone (Android asks once;
   * refused ones are kept, counted in kept), saved streaming songs leave the library, server songs stay hidden forever.
   * Play counts go and the songs leave the Removed list (no restore).
   */
  deleteRemoved(trackIds: string[] | 'all'): Promise<{ deleted: number; kept: number }>;
  /** Phone only: what the app keeps on the phone (Settings › Storage), clearing caches and the weekly tidy-up. */
  storage?: StorageSource;
  /**
   * Whether a song's title/artist/album can be edited (local songs whose file type supports it) and,
   * if it was edited before, the tags its file had originally.
   */
  tagInfo(trackId: string): Promise<{ editable: boolean; original: SongTags | null; cover?: { editable: boolean; changed: boolean } }>;
  /**
   * Put a new front cover into a phone song's file (Android asks to allow it). `image` is base64 without the
   * data: prefix. Phone only; the first cover change keeps the file's old cover for resetSongCover.
   */
  setSongCover?(trackId: string, image: { data: string; mime: string; width: number; height: number }): Promise<Track>;
  /** Put back the cover the file had before its first cover change. */
  resetSongCover?(trackId: string): Promise<Track>;
  /** Write title/artist/album into the song's own file. Returns the updated song. */
  editTags(trackId: string, tags: SongTags): Promise<Track>;
  /**
   * Set the artist and/or album of several songs at once (written into the files; songs that can't be
   * edited, e.g. streaming ones, are listed in `failed`). On the phone Android asks once for all of them.
   */
  editTagsMany(tracks: Track[], change: BatchTagChange): Promise<BatchTagResult>;
  /** Write the original tags back into the file. Returns the updated song. */
  resetTags(trackId: string): Promise<Track>;
  /** Everything a backup file holds that this backend keeps (no keys, tokens or passwords). */
  exportBackup(): Promise<BackupData>;
  /** Merge a backup in: adds what's missing, never deletes what's here (see core/backup.ts). */
  importBackup(data: BackupData): Promise<BackupResult>;
  /** An .m3u8 playlist of these songs (file paths where known, else links). */
  playlistM3U(trackIds: string[], name: string): Promise<string>;
  /** Make a playlist from an .m3u/.m3u8 file; lines that match no song are returned. */
  importM3U(text: string, name: string): Promise<{ playlistId: number; name: string; matched: number; unmatched: M3uEntry[] }>;
  /** Smart playlists (rules only; songs worked out on every read). The ready-made ones are added the first time. */
  smartPlaylists(): Promise<{ playlists: SmartSummary[] }>;
  smartPlaylist(id: string): Promise<SmartDetail>;
  createSmartPlaylist(input: SmartPlaylistInput): Promise<SmartPlaylist>;
  updateSmartPlaylist(id: string, input: SmartPlaylistInput): Promise<SmartPlaylist>;
  deleteSmartPlaylist(id: string): Promise<void>;
  /** Play counts, skips and ratings of the given songs (songs without any are left out). */
  trackStats(trackIds: string[]): Promise<Record<string, TrackStats>>;
  /**
   * Count one listen (core listenOutcome: Last.fm's rule). A play also goes into the listening history
   * (stats page, yearly recap) and, on the phone, to Last.fm/ListenBrainz. info: start time + the song.
   */
  recordListen(trackId: string, outcome: ListenOutcome, info?: ListenInfo): Promise<void>;
  /** Top songs/artists/albums/genres and listening time, from the app's own listening history. */
  listeningStats(period: StatsPeriod): Promise<ListeningStats>;
  /** "Your <year> in music"; null if nothing was played that year. */
  yearRecap(year: number): Promise<YearRecap | null>;
  /** Only on-device: Last.fm and ListenBrainz scrobbling. */
  scrobble?: ScrobbleSource;
  /** Only in the Android app: music folders added by hand, read through Android's folder picker. */
  addedFolders?: AddedFoldersSource;
  /** 1–5 stars, 0 clears the rating. */
  setRating(trackId: string, rating: number): Promise<TrackStats>;
  /** A song's lyrics: its own (file / .lrc), else LRCLIB if online lookup is on. Any source (YouTube/Spotify too on the phone). */
  lyrics(track: Track): Promise<LyricsAnswer>;
  /** LRCLIB results to pick from when a song's lyrics are wrong (closest length first). */
  searchLyrics(q: { title: string; artist: string; durationSec?: number | null }): Promise<LyricsCandidate[]>;
  /** Keep these lyrics for the song for good (a search result or your own); null goes back to the automatic ones. */
  pickLyrics(track: Track, pick: LyricsPick | null): Promise<LyricsAnswer>;
  /** Move a song's synced lyrics: positive seconds show each line earlier, negative later. 0 clears it. */
  setLyricsOffset(track: Track, offset: number): Promise<LyricsAnswer>;
  /** Only on the phone: share lyrics on LRCLIB for everyone (takes up to a couple of minutes). */
  publishLyrics?(track: Track, lyrics: Lyrics, opts?: { onProgress?: (tries: number) => void; signal?: AbortSignal }): Promise<void>;
  /** Only on-device: online lyrics lookup on/off and Wi-Fi only (the server uses FETCH_LYRICS). */
  lyricsSettings?: {
    get(): Promise<{ online: boolean; wifiOnly: boolean }>;
    set(o: Partial<{ online: boolean; wifiOnly: boolean }>): Promise<{ online: boolean; wifiOnly: boolean }>;
  };
  /** Artist page extras: bio + photo (English Wikipedia), facts and discography (MusicBrainz), kept for 30 days. */
  artistInfo(name: string): Promise<ArtistInfoAnswer>;
  /** "Fans also like": related artists and some of their popular songs (Deezer), kept for 30 days; follows artistInfoSettings. */
  similarMusic(name: string): Promise<SimilarAnswer>;
  /** Only on-device: artist info lookups on/off and Wi-Fi only (the server uses FETCH_ARTIST_INFO). */
  artistInfoSettings?: {
    get(): Promise<{ online: boolean; wifiOnly: boolean }>;
    set(o: Partial<{ online: boolean; wifiOnly: boolean }>): Promise<{ online: boolean; wifiOnly: boolean }>;
  };
  /** Liked songs and albums from every source. */
  likes(): Promise<LikesState>;
  /** Like/unlike songs. Songs must be in the library (see saveTracks for YouTube songs). */
  setTracksLiked(trackIds: string[], liked: boolean): Promise<LikesState>;
  /** Undo an unlike: put liked songs back with their snapshot and like time. */
  restoreLikedTracks(tracks: LikedTrack[]): Promise<LikesState>;
  /** Unlike several albums by key (LikedAlbum.key). */
  unlikeAlbums(keys: string[]): Promise<LikesState>;
  /** Undo an album unlike: put them back with their like time. */
  restoreLikedAlbums(albums: LikedAlbum[]): Promise<LikesState>;
  setAlbumLiked(album: string, artist: string, liked: boolean): Promise<LikesState>;
  /** Liked songs resolved like playlist entries (null track = source unavailable). */
  likedSongs(): Promise<{ entries: PlaylistEntry[] }>;
  /**
   * Add songs that aren't from a synced source (YouTube) to the library, so they can be liked,
   * put in playlists, browsed and searched. Re-adds them if they were removed. On-device only.
   */
  saveTracks?(tracks: Track[]): Promise<void>;
  /** Only on-device: a saved song replaced by another copy (likes, playlist places and counts move to it); false if it wasn't saved. */
  replaceSavedTrack?(oldId: string, track: Track): Promise<boolean>;
  /**
   * A liked YouTube album opened again: make its saved copy match `tracks` (the album as YouTube has it now). Missing
   * songs are saved; saved songs of the album YouTube dropped leave the library, unless also liked or in a playlist.
   * On-device only.
   */
  syncSavedAlbum?(album: string, artist: string, tracks: Track[]): Promise<{ added: number; removed: number }>;
  /** URL the <audio> element plays. Synchronous so gapless preload never waits. */
  streamUrl(track: Track): string;
  artworkUrl(track: Track, size?: number): string | null;
  /** Notified when the library or refresh state changes (on-device backend). Returns unsubscribe. */
  subscribe?(cb: () => void): () => void;
  /** Downloaded covers for songs without artwork (MusicBrainz + Cover Art Archive). */
  artwork: {
    status(): Promise<ArtStatus & { wifiOnly?: boolean }>;
    /** Only on-device (the server is configured with FETCH_ARTWORK). */
    setOptions?(o: { enabled?: boolean; wifiOnly?: boolean }): Promise<void>;
    /** Look for missing covers now (also retries after an error). */
    fetchNow(): Promise<void>;
  };
  /** Only on-device: sources are configured in the app (on the server they come from .env). */
  settings?: {
    getSubsonic(): Promise<SubsonicSettings | null>;
    saveSubsonic(input: SubsonicSettingsInput): Promise<{ ok: boolean; message: string }>;
    removeSubsonic(): Promise<void>;
    getJellyfin?(): Promise<JellyfinSettings | null>;
    /** Signs in with the password (sent once) and keeps only Jellyfin's token. */
    saveJellyfin?(input: JellyfinSettingsInput): Promise<{ ok: boolean; message: string }>;
    removeJellyfin?(): Promise<void>;
    /** Emby: the same sign-in as Jellyfin (its API is the same); only Emby's token is kept. */
    getEmby?(): Promise<JellyfinSettings | null>;
    saveEmby?(input: JellyfinSettingsInput): Promise<{ ok: boolean; message: string }>;
    removeEmby?(): Promise<void>;
    getPlex?(): Promise<PlexSettings | null>;
    /** Step 1: a code to enter at plex.tv/link. */
    startPlexSignIn?(): Promise<{ code: string; expiresAt: string | null }>;
    /** Step 2, polled: 'waiting' until the code is entered, then the result. */
    checkPlexSignIn?(): Promise<'waiting' | { ok: boolean; message: string }>;
    setPlexLibrary?(serverId: string, key: string, on: boolean): Promise<void>;
    removePlex?(): Promise<void>;
  };
  /** Only on-device: music in picked Google Drive folders. */
  drive?: DriveSource;
  /** Only on-device: playlists several people edit, kept in a Google Drive folder shared by link (sharedPlaylists.ts). */
  shared?: SharedSource;
  /** Only on-device: OneDrive folders (OneDrivePlugin; the app's Microsoft registration is built in). */
  onedrive?: DriveSource;
  /** Only on-device: YouTube Music search (needs the user's YouTube Data API key). */
  youtube?: YouTubeSource;
  /** Only on-device: Spotify (needs the user's Spotify app client ID, the Spotify app and Premium). */
  spotify?: SpotifySource;
  /** Only on-device: TIDAL (needs the user's TIDAL app client ID and a TIDAL subscription for full songs). */
  tidal?: TidalSource;
  /** Sign in with Google for YouTube (Android app only). */
  youtubeAccount?: YouTubeAccountSource;
  /** Only on-device, Tunebridge 2: SoundCloud. */
  soundcloud?: SoundCloudSource;
  /** Only on-device: Audius. */
  audius?: AudiusSource;
  /** Only on-device: Mixcloud. */
  mixcloud?: MixcloudSource;
  /** Funkwhale (phone only): sign-in through the server's page; its songs join the library. */
  funkwhale?: FunkwhaleSource;
}

/** A playlist entry as saved: id plus the title/artist shown if the song becomes unavailable. */
export interface EntrySnapshot { trackId: string; title: string | null; artist: string | null }

/** A batch edit: only the fields given change; each song keeps its own title. */
export interface BatchTagChange { artist?: string; album?: string }
export interface BatchTagResult { updated: Track[]; failed: { track: Track; error: string }[] }

export interface ScrobbleStatus {
  lastfm: { user: string | null; configured: boolean; waiting: boolean };
  listenbrainz: { user: string | null };
  /** Libre.fm: Last.fm's API on a free, open site; no key of the user's own. */
  librefm: { user: string | null; waiting: boolean };
  includeSpotify: boolean;
  /** Plays waiting to be sent. */
  queued: number;
  lastError: string | null;
  lastSent: string | null;
}

export interface ScrobbleSource {
  status(): Promise<ScrobbleStatus>;
  subscribe(cb: () => void): () => void;
  /** Checks the key + secret and returns the Last.fm page where the user allows Tunebridge. */
  startLastfm(apiKey: string, secret: string): Promise<{ ok: boolean; message: string; url?: string }>;
  /** After allowing it: gets the session. quiet: no message if not allowed yet. */
  finishLastfm(quiet?: boolean): Promise<{ ok: boolean; message: string }>;
  cancelLastfm(): Promise<void>;
  signOutLastfm(): Promise<void>;
  saveListenBrainz(token: string): Promise<{ ok: boolean; message: string }>;
  signOutListenBrainz(): Promise<void>;
  /** Returns the Libre.fm page where the user allows Tunebridge. */
  startLibrefm(): Promise<{ ok: boolean; message: string; url?: string }>;
  finishLibrefm(quiet?: boolean): Promise<{ ok: boolean; message: string }>;
  cancelLibrefm(): Promise<void>;
  signOutLibrefm(): Promise<void>;
  setIncludeSpotify(on: boolean): Promise<void>;
  flush(): Promise<void>;
}

/** Funkwhale sign-in for Settings (backend/funkwhale.ts). */
export interface FunkwhaleSource {
  status(): Promise<import('./funkwhale').FunkwhaleStatus>;
  signIn(address: string): Promise<{ ok: boolean; message: string }>;
  signOut(): Promise<void>;
  subscribe(fn: () => void): () => void;
}

export interface StorageUse {
  /** Everything the app's web side keeps (the WebView's own estimate), or null if unknown. */
  total: number | null;
  groups: { group: import('@ump/core').StorageGroup; label: string; bytes: number }[];
  /** Bytes Clear caches would free (lyrics and artist lookups). */
  caches: number;
  tidiedAt: string | null;
}
export interface TidyResult { lyrics: number; artists: number; covers: number; ran: boolean }
export interface StorageSource {
  usage(): Promise<StorageUse>;
  clearCaches(): Promise<{ cleared: number }>;
  /** Drop stored copies nothing uses (at most weekly unless forced). */
  tidy(force?: boolean): Promise<TidyResult>;
}

export interface SharedSource {
  readonly available: boolean;
  info(playlistId: number): Promise<import('./sharedPlaylists').SharedPlaylistInfo | null>;
  /** Makes the playlist shared (asks for Google sign-in); returns the link to send. */
  share(playlistId: number, name: string): Promise<string>;
  /** Joins a shared playlist from a pasted link; returns its playlist id here. */
  join(link: string): Promise<number>;
  signIn(): Promise<void>;
  syncAll(): Promise<void>;
  syncOne(folderId: string): Promise<void>;
  subscribe(cb: () => void): () => void;
}
