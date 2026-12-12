import type { ArtStatus, SongTags, YouTubeSearchPage, RemovedTrack, AlbumPage, ArtistPage, AlbumQuery, ArtistQuery, AlbumSummary, ArtistSummary } from '@ump/core';
import type { Track, Playlist, PlaylistSummary, ProviderInfo, TrackPage, LibraryStats, SourceFilter } from '@ump/core';

export type { SongTags, TrackPage, LibraryStats, SourceFilter, YouTubeSearchPage, RemovedTrack, AlbumPage, ArtistPage, AlbumQuery, ArtistQuery, AlbumSummary, ArtistSummary };

/** YouTube Music search (Android app). Playback uses YouTube's embedded player, never our audio engine. */
export interface YouTubeSource {
  hasKey(): Promise<boolean>;
  /** Test the key with a 1-unit API call and save it to secure storage only if it works. */
  saveKey(apiKey: string): Promise<{ ok: boolean; message: string }>;
  removeKey(): Promise<void>;
  /** Results are cached per query/page for the session to save quota. */
  search(query: string, pageToken?: string | null): Promise<YouTubeSearchPage>;
}

export interface RefreshResult { providerId: string; added: number; updated: number; removed: number; total: number; errors: string[]; durationMs: number }
export interface RefreshStatus { running: boolean; providerId: string | null; progress: { phase: string; processed: number; total: number } | null; lastResults: Record<string, RefreshResult> }

export interface TracksQuery { q?: string; source?: SourceFilter; provider?: string; artist?: string; album?: string; albumArtist?: string; limit?: number; offset?: number }

/** Subsonic connection as shown in Settings (the password itself is never read back). */
export interface SubsonicSettings { url: string; user: string; hasPassword: boolean; transcodeFormat: string }
export interface SubsonicSettingsInput { url: string; user: string; password?: string; transcodeFormat?: string }

/**
 * Everything the UI needs from "where the music comes from". Two implementations:
 * - HttpBackend:   the Node server (desktop/browser use)
 * - DeviceBackend: on-device (Android app): phone music, Subsonic called directly, demo stream
 */
export interface Backend {
  readonly kind: 'server' | 'device';
  tracks(q: TracksQuery, signal?: AbortSignal): Promise<TrackPage>;
  albums(q?: AlbumQuery, signal?: AbortSignal): Promise<AlbumPage>;
  artists(q?: ArtistQuery, signal?: AbortSignal): Promise<ArtistPage>;
  providers(): Promise<{ providers: ProviderInfo[]; stats: LibraryStats; refresh: RefreshStatus }>;
  /** Start refreshing all sources; progress is reported through providers().refresh. */
  refreshAll(): Promise<void>;
  playlists(): Promise<{ playlists: PlaylistSummary[] }>;
  playlist(id: number): Promise<Playlist>;
  createPlaylist(name: string, trackIds?: string[]): Promise<Playlist>;
  renamePlaylist(id: number, name: string): Promise<Playlist>;
  setPlaylistEntries(id: number, trackIds: string[]): Promise<Playlist>;
  appendToPlaylist(id: number, trackIds: string[]): Promise<Playlist>;
  deletePlaylist(id: number): Promise<void>;
  /** Remove songs from the library and from every playlist. Syncs won't bring them back until restored. */
  removeTracks(trackIds: string[]): Promise<{ removed: number; playlistEntries: number }>;
  removedTracks(): Promise<{ tracks: RemovedTrack[] }>;
  /** Put removed songs back in the library ('all' restores everything). Playlists are not refilled. */
  restoreTracks(trackIds: string[] | 'all'): Promise<{ restored: number }>;
  /**
   * Whether a song's title/artist/album can be edited (local songs whose file type supports it) and,
   * if it was edited before, the tags its file had originally.
   */
  tagInfo(trackId: string): Promise<{ editable: boolean; original: SongTags | null }>;
  /** Write title/artist/album into the song's own file. Returns the updated song. */
  editTags(trackId: string, tags: SongTags): Promise<Track>;
  /** Write the original tags back into the file. Returns the updated song. */
  resetTags(trackId: string): Promise<Track>;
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
  };
  /** Only on-device: YouTube Music search (needs the user's YouTube Data API key). */
  youtube?: YouTubeSource;
}
