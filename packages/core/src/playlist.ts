import type { PlaylistArt } from './playlist-art';
import type { Track } from './track';

/** A playlist entry references a track by global id so it can mix providers. */
export interface PlaylistEntry {
  position: number;
  trackId: string;
  /** Resolved track; null when the source is currently unavailable (e.g. streaming server offline, file deleted). */
  track: Track | null;
  /** When `track` is null: title/artist captured when the entry was added, for display. */
  missing?: { title: string | null; artist: string | null };
}

/** Where an imported playlist came from (phone app), so it can be marked and updated on request. */
/** Where a playlist came from: imported from a service, or 'shared' (a shared playlist: remoteId = its Drive folder). */
export interface PlaylistSource { service: 'spotify' | 'youtube' | 'soundcloud' | 'shared'; remoteId: string }

export interface PlaylistSummary {
  id: number;
  name: string;
  trackCount: number;
  localCount: number;
  streamingCount: number;
  updatedAt: string;
  /** Generated cover: covers from the playlist's most common genre (see playlistArt). */
  art?: PlaylistArt;
  /** Set on playlists imported from Spotify or YouTube. */
  source?: PlaylistSource;
}

export interface Playlist extends Omit<PlaylistSummary, 'trackCount' | 'localCount' | 'streamingCount'> {
  entries: PlaylistEntry[];
}

export interface ProviderInfo {
  id: string;
  kind: 'local' | 'streaming';
  displayName: string;
  available: boolean;
  /** Human-readable reason when unavailable (e.g. missing env vars). */
  status?: string;
}

export const AUDIO_EXTENSIONS = ['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.mp4'] as const;
