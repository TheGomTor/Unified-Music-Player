/**
 * TIDAL is paused in 1.x: TIDAL only lets our developer app play 30-second previews (basic access tier), so it's hidden
 * until TIDAL grants full-length playback (phase 4). All of its code stays; set this to true to bring it back.
 * While false: no TIDAL in the Streaming list, Search, Settings or guides, its SDK is never set up, and saved
 * TIDAL songs are hidden everywhere (like a switched-off service), nothing deleted.
 */
export const TIDAL_ENABLED: boolean = import.meta.env.VITE_EDITION === 'personal';
// Tunebridge 2 has TIDAL back, for the TIDAL embed test: TIDAL's embed player signed in with a Nostr key plays full
// songs for subscribers (tidal/embedPlayer.ts). Without it, TIDAL songs play as 30-second previews as before.

/**
 * Tunebridge 2 (personal edition, built with VITE_EDITION=personal, versions 2.x): YouTube songs keep playing
 * with the screen off, locked or with another app open, like YouTube Premium, with no picture-in-picture window,
 * no keep-screen-on and no lock-screen takeover. Against YouTube's API terms (the API key can be blocked): for the
 * owner's own phone only, never for a public release. The 1.2 edition (default) keeps YouTube's rules.
 */
export const YT_BACKGROUND: boolean = import.meta.env.VITE_EDITION === 'personal';

/**
 * Tunebridge 2 hides the Settings cards its owner doesn't use: Subsonic / Navidrome, Google Drive, OneDrive, Plex,
 * Jellyfin, Emby, Funkwhale and Android Auto. Only the cards are hidden; the code and any saved set-up stay, and 1.x shows them all.
 */
export const HIDE_UNUSED_SOURCES: boolean = YT_BACKGROUND;

/**
 * Tunebridge 2 only: SoundCloud through the client ID soundcloud.com's own player uses (not an approved API key; it can
 * break when SoundCloud changes its site, and SoundCloud could block it). Free full songs only, Go+ songs left out.
 */
export const SOUNDCLOUD_ENABLED: boolean = YT_BACKGROUND;
