import type { SourceKind } from '@ump/core';
import type { LibraryRepository } from '../library/repository';

/**
 * Where the bytes for a track come from. The HTTP layer turns each variant into a
 * Range-capable response, so the browser always plays `/api/tracks/:id/stream` and
 * never sees provider URLs or credentials.
 */
export type StreamSource =
  | { type: 'file'; path: string; mimeType: string }
  | { type: 'remote'; url: string; mimeType?: string; headers?: Record<string, string> }
  | { type: 'buffer'; data: Buffer; mimeType: string };

export interface Artwork { mime: string; data: Uint8Array }

export interface ArtworkOptions {
  size?: number;
  /** The provider's own cover id stored at sync time (tracks.artwork_ref). */
  artworkRef?: string | null;
}

export interface ProviderStatus { available: boolean; message?: string }

export interface RefreshResult {
  providerId: string;
  added: number;
  updated: number;
  removed: number;
  total: number;
  errors: string[];
  durationMs: number;
}

/**
 * Every music source implements this. Adding a source = implement it + register it.
 * The playback queue/engine never branches on provider type.
 */
export interface MusicProvider {
  readonly id: string;
  readonly kind: SourceKind;
  readonly displayName: string;
  status(): Promise<ProviderStatus>;
  /** Pull this provider's catalog into the shared library index. */
  refresh(repo: LibraryRepository): Promise<RefreshResult>;
  resolveStream(sourceId: string): Promise<StreamSource>;
  getArtwork(sourceId: string, opts?: ArtworkOptions): Promise<Artwork | null>;
  /** Write title/artist/album into the song's own file (local files only). */
  editTags?(sourceId: string, tags: { title: string; artist: string; album: string }): Promise<void>;
  /** The song's own lyrics: a .lrc file next to it, else its tags (local files only). */
  readLyrics?(sourceId: string): Promise<{ text: string; source: 'lrc' | 'file' } | null>;
  /** Write back the tags from before the first edit; false if the song was never edited. */
  resetTags?(sourceId: string): Promise<boolean>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message); }
}

export const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
};
