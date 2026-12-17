import path from 'node:path';
import os from 'node:os';

/**
 * All configuration comes from environment variables (see .env.example).
 * Streaming credentials live ONLY here (server side) and are never sent to the browser.
 */
export interface Config {
  port: number;
  host: string;
  /** Extra names the server may be reached by (besides localhost, IP addresses and HOST); see requestGuard.ts. */
  allowedHosts: string[];
  /** Local music root to scan recursively. */
  musicDir: string;
  /** SQLite database file (":memory:" allowed in tests). */
  dbPath: string;
  scanOnStart: boolean;
  mockStreaming: boolean;
  /** Download covers for songs without artwork (MusicBrainz + Cover Art Archive). */
  fetchArtwork: boolean;
  /** Look up missing lyrics on LRCLIB (lrclib.net). */
  fetchLyrics: boolean;
  fetchArtistInfo: boolean;
  musicBrainzUrl?: string;
  coverArtUrl?: string;
  subsonic: { url: string; user: string; password: string; clientName: string } | null;
  /** Directory of the built web UI to serve in production. */
  webDist: string | null;
}

function bool(v: string | undefined, dflt: boolean): boolean {
  if (v == null || v === '') return dflt;
  return /^(1|true|yes|on)$/i.test(v);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const root = path.resolve(import.meta.dirname, '../../..');
  const resolveFromRoot = (p: string) => (path.isAbsolute(p) || p === ':memory:' ? p : path.resolve(root, p));
  const subsonicUrl = env.SUBSONIC_URL?.trim();
  const subsonicUser = env.SUBSONIC_USER?.trim();
  const subsonicPass = env.SUBSONIC_PASSWORD;
  const musicDir = env.MUSIC_DIR?.trim() ? env.MUSIC_DIR.trim().replace(/^~(?=$|\/)/, os.homedir()) : path.join(os.homedir(), 'Music');
  return {
    port: Number(env.PORT ?? 4000),
    host: env.HOST ?? '127.0.0.1',
    allowedHosts: (env.ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
    musicDir: resolveFromRoot(musicDir),
    dbPath: resolveFromRoot(env.DB_PATH ?? 'data/library.db'),
    scanOnStart: bool(env.SCAN_ON_START, true),
    mockStreaming: bool(env.MOCK_STREAMING, false),
    fetchArtwork: bool(env.FETCH_ARTWORK, true),
    fetchLyrics: bool(env.FETCH_LYRICS, true),
    fetchArtistInfo: bool(env.FETCH_ARTIST_INFO, true),
    musicBrainzUrl: env.MUSICBRAINZ_URL?.trim() || undefined,
    coverArtUrl: env.COVERART_URL?.trim() || undefined,
    subsonic:
      subsonicUrl && subsonicUser && subsonicPass
        ? { url: subsonicUrl.replace(/\/+$/, ''), user: subsonicUser, password: subsonicPass, clientName: env.SUBSONIC_CLIENT ?? 'unified-music-player' }
        : null,
    webDist: env.WEB_DIST === '' ? null : resolveFromRoot(env.WEB_DIST ?? 'packages/web/dist'),
  };
}
