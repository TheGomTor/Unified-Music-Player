/**
 * TIDAL is paused: TIDAL only lets our developer app play 30-second previews (basic access tier), so it's hidden
 * until TIDAL grants full-length playback (phase 4). All of its code stays; set this to true to bring it back.
 * While false: no TIDAL in the Streaming list, Search, Settings or guides, its SDK is never set up, and saved
 * TIDAL songs are hidden everywhere (like a switched-off service), nothing deleted.
 */
export const TIDAL_ENABLED = false;
