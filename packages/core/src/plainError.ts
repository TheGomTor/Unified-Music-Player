/**
 * Plain-language errors. Messages from services and the player ("Jellyfin answered HTTP 401 for items", "Deezer error
 * 503", "Failed to fetch") become what happened and what to do, plus an optional fix the screen can offer as a button.
 * Messages that are already plain are left as they are. The exact message still goes in the error log.
 */

export type ErrorFix =
  /** Open this Settings card (its Fold id, e.g. "jellyfin" or "service-spotify"). */
  | { kind: 'settings'; card: string; label: string }
  | { kind: 'retry'; label: string };

export interface PlainError {
  text: string;
  fix?: ErrorFix;
  /** False when the message was already plain and is shown unchanged. */
  changed: boolean;
}

interface ServiceInfo {
  /** How the message names it (matched case-insensitively at a word boundary). */
  match: RegExp;
  name: string;
  /** The Settings card where the user signs in again, when there is one. */
  card?: string;
  /** Own server: "is it on?" rather than "the service is having problems". */
  server?: boolean;
}

const SERVICES: ServiceInfo[] = [
  { match: /\bjellyfin\b/i, name: 'Jellyfin', card: 'jellyfin', server: true },
  { match: /\bemby\b/i, name: 'Emby', card: 'emby', server: true },
  { match: /\bplex\b/i, name: 'Plex', card: 'plex', server: true },
  { match: /\bfunkwhale\b/i, name: 'Funkwhale', card: 'funkwhale', server: true },
  { match: /\bsubsonic\b|\bnavidrome\b/i, name: 'your Subsonic server', card: 'subsonic', server: true },
  { match: /\bgoogle drive\b|\bdrive api\b/i, name: 'Google Drive', card: 'gdrive' },
  { match: /\bonedrive\b/i, name: 'OneDrive', card: 'onedrive' },
  { match: /\bspotify\b/i, name: 'Spotify', card: 'service-spotify' },
  { match: /\byoutube\b/i, name: 'YouTube', card: 'service-youtube' },
  { match: /\btidal\b/i, name: 'TIDAL', card: 'service-tidal' },
  { match: /\bsoundcloud\b/i, name: 'SoundCloud', card: 'service-soundcloud' },
  { match: /\baudius\b/i, name: 'Audius' },
  { match: /\bmixcloud\b/i, name: 'Mixcloud' },
  { match: /\blast\.fm\b/i, name: 'Last.fm', card: 'service-scrobble' },
  { match: /\blibre\.fm\b/i, name: 'Libre.fm', card: 'service-scrobble' },
  { match: /\blistenbrainz\b/i, name: 'ListenBrainz', card: 'service-scrobble' },
  { match: /\blrclib\b/i, name: 'the lyrics site (LRCLIB)' },
  { match: /\bmusicbrainz\b/i, name: 'MusicBrainz' },
  { match: /\bcover art archive\b/i, name: 'the Cover Art Archive' },
  { match: /\bdeezer\b/i, name: 'Deezer' },
  { match: /\bradio-browser\b/i, name: 'the radio station list' },
  { match: /\bpodcast\b/i, name: 'the podcast directory' },
];

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|couldn'?t reach|could not reach|timed? ?out|timeout|econn|enotfound|eai_again|no internet|offline/i;

function serviceOf(raw: string): ServiceInfo | null {
  for (const s of SERVICES) if (s.match.test(raw)) return s;
  return null;
}

/** The HTTP status in messages like "X answered 503", "X error 404", "HTTP 401", "refused (403)". */
export function statusOf(raw: string): number | null {
  const m = /\b(?:answered|error|http|status|refused[^0-9]{0,20}|code)\s*(?:http\s*)?\(?([1-5]\d\d)\b/i.exec(raw);
  return m ? Number(m[1]) : null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function plainError(raw: unknown): PlainError {
  const msg = (raw instanceof Error ? raw.message : String(raw ?? '')).trim();
  if (!msg) return { text: 'Something went wrong. Try again.', changed: true };
  const svc = serviceOf(msg);
  const who = svc?.name ?? 'the service';
  const signIn = svc?.card ? { kind: 'settings' as const, card: svc.card, label: 'Sign in again' } : undefined;
  const retry = { kind: 'retry' as const, label: 'Try again' };

  if (/invalid json|unexpected token|not valid json|json\.parse/i.test(msg)) {
    return { text: `${cap(who)} sent an answer Tunebridge couldn't read. Try again later.`, fix: retry, changed: true };
  }
  const status = statusOf(msg);
  if (status != null) {
    if (status === 401 || (status === 403 && svc?.server)) {
      const whose = svc ? `${svc.name.replace(/^your /, '')} ` : '';
      return { text: `Your ${whose}sign-in has ended or isn't allowed any more. Sign in again${svc?.card ? ' in Settings' : ''}.`, fix: signIn, changed: true };
    }
    if (status === 403) {
      return { text: `${cap(who)} refused this. Your account may not be allowed to do it${signIn ? ', or the sign-in has ended' : ''}.`, fix: signIn, changed: true };
    }
    if (status === 404 || status === 410) return { text: `${cap(who)} couldn't find it. It may have been removed or moved.`, changed: true };
    if (status === 429) return { text: `${cap(who)} is getting too many requests. Wait a minute and try again.`, fix: retry, changed: true };
    if (status >= 500) {
      return {
        text: svc?.server
          ? `${cap(who)} had a problem answering. Check that it's switched on and working, then try again.`
          : `${cap(who)} is having problems right now. Try again later.`,
        fix: retry, changed: true,
      };
    }
    if (status >= 400) return { text: `${cap(who)} didn't accept the request. Try again; if it keeps happening, share the error log (Settings › Error log).`, fix: retry, changed: true };
  }
  if (NETWORK.test(msg)) {
    return {
      text: svc?.server
        ? `Can't reach ${who}. Check your internet, and that the server is switched on and reachable from this phone.`
        : `Can't reach ${svc ? who : 'the internet'} right now. Check your connection and try again.`,
      fix: retry, changed: true,
    };
  }
  return { text: msg, changed: false };
}

export type SongSource = 'phone' | 'server' | 'streaming' | 'radio';

const SERVER_PROVIDERS = new Set(['jellyfin', 'emby', 'plex', 'funkwhale', 'subsonic', 'gdrive', 'onedrive']);
const PHONE_PROVIDERS = new Set(['local']);

export function songSourceOf(providerId: string): SongSource {
  if (PHONE_PROVIDERS.has(providerId)) return 'phone';
  if (SERVER_PROVIDERS.has(providerId)) return 'server';
  if (providerId === 'radio' || providerId === 'podcast') return 'radio';
  return 'streaming';
}

/** The player's generic failure reasons (media error codes, network), as opposed to a service's own explanation. */
const GENERIC_PLAY = /source unavailable|format not supported|media_err|decode|network error|aborted|connection dropped|failed to load|failed to fetch|http error 0/i;

/**
 * Why a song didn't play, by where it comes from. A service's own explanation (e.g. "TIDAL sent a 30-second preview")
 * is kept; only the player's generic reasons are replaced.
 */
const SOURCE_LABEL: Record<string, string> = {
  subsonic: 'your Subsonic server', jellyfin: 'Jellyfin', emby: 'Emby', funkwhale: 'Funkwhale', plex: 'Plex', gdrive: 'Google Drive',
  onedrive: 'OneDrive', youtube: 'YouTube', spotify: 'Spotify', tidal: 'TIDAL', soundcloud: 'SoundCloud', audius: 'Audius', mixcloud: 'Mixcloud',
};

export function plainSongError(reason: string, providerId: string, label: string = SOURCE_LABEL[providerId] ?? providerId): string {
  if (reason && !GENERIC_PLAY.test(reason)) {
    const p = plainError(reason);
    return p.text;
  }
  switch (songSourceOf(providerId)) {
    case 'phone': return "This file can't be played: it may have been moved or deleted, or it's in a format the phone can't play.";
    case 'server': return `Couldn't reach ${label} for this song. Check that the server is switched on and reachable.`;
    case 'radio': return providerId === 'podcast' ? "This episode couldn't be loaded right now." : "This station isn't broadcasting right now, or its stream can't be played.";
    default: return `${label} wouldn't play this song right now.`;
  }
}
