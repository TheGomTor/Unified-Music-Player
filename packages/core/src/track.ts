/**
 * Source-agnostic track model shared by server and web.
 *
 * Every track is addressed by a global id of the form `<providerId>:<sourceId>`
 * so a single queue/playlist can mix tracks from any provider.
 */
export type SourceKind = 'local' | 'streaming';

export interface Track {
  /** Global id: `${providerId}:${sourceId}` */
  id: string;
  providerId: string;
  /** Provider-specific id (local: hash of path; subsonic: song id; ...) */
  sourceId: string;
  kind: SourceKind;
  title: string;
  artist: string;
  album: string;
  albumArtist?: string | null;
  trackNo?: number | null;
  discNo?: number | null;
  year?: number | null;
  genre?: string | null;
  /** Seconds; null when unknown (e.g. live streams). */
  durationSec: number | null;
  hasArtwork: boolean;
  /** Container/codec hint, e.g. "mp3", "flac". */
  format?: string | null;
  /** ReplayGain track gain in dB (from the file's tags or the server), used by volume levelling. */
  replayGainDb?: number | null;
  /** Internet radio and podcast episodes: the address the audio plays from (nothing else uses it). */
  url?: string | null;
  /** Internet radio and podcast episodes: the cover's address. */
  artworkUrl?: string | null;
}

export function makeTrackId(providerId: string, sourceId: string): string {
  if (!providerId || providerId.includes(':')) throw new Error(`invalid providerId "${providerId}"`);
  return `${providerId}:${sourceId}`;
}

export function parseTrackId(id: string): { providerId: string; sourceId: string } {
  const i = id.indexOf(':');
  if (i <= 0 || i === id.length - 1) throw new Error(`invalid track id "${id}"`);
  return { providerId: id.slice(0, i), sourceId: id.slice(i + 1) };
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}
