import type { Track, Playlist, PlaylistSummary, ProviderInfo, TrackPage, LibraryStats, SourceFilter } from '@ump/core';

export type { TrackPage, LibraryStats, SourceFilter };

export interface RefreshResult { providerId: string; added: number; updated: number; removed: number; total: number; errors: string[]; durationMs: number }
export interface RefreshStatus { running: boolean; providerId: string | null; progress: { phase: string; processed: number; total: number } | null; lastResults: Record<string, RefreshResult> }

export interface TracksQuery { q?: string; source?: SourceFilter; provider?: string; limit?: number; offset?: number }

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
  /** URL the <audio> element plays. Synchronous so gapless preload never waits. */
  streamUrl(track: Track): string;
  artworkUrl(track: Track, size?: number): string | null;
  /** Notified when the library or refresh state changes (on-device backend). Returns unsubscribe. */
  subscribe?(cb: () => void): () => void;
  /** Only on-device: sources are configured in the app (on the server they come from .env). */
  settings?: {
    getSubsonic(): Promise<SubsonicSettings | null>;
    saveSubsonic(input: SubsonicSettingsInput): Promise<{ ok: boolean; message: string }>;
    removeSubsonic(): Promise<void>;
  };
}
