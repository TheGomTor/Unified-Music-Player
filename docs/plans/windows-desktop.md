# Plan: Tunebridge 2 as a Windows desktop app

**Status: parked.** Nothing is built yet; work starts only when the owner gives the go-ahead.
Scope agreed: Tunebridge 2 (personal edition) on Windows, for the owner only, with music files on the PC,
the streaming services, the same library as the phone, and Windows extras. Unsigned installer.

## Approach
Electron (Chromium + Node). The phone app's web code (screens, queue, playlists, likes, stats, smart playlists,
lyrics, artist pages, radio and podcasts, sound) runs unchanged. The work is replacing the 18 Android-only
Capacitor plugins and the phone's local streaming addresses (`/_ump_media_`, `/_ump_art_`, `/_ump_sc_`, `/_ump_scseg_`,
`/_ump_audius_`, `/_ump_drive_`, `/_ump_drive_art_`, `/_ump_onedrive_`, `/_ump_onedrive_art_`) with desktop versions, reusing
the computer version's Node code (scanner, tag editor) where it fits.

## Work, in order (one chunk each, own branch and test build)

### 1. Desktop shell (medium, first)
- Electron app loading the web build with `VITE_EDITION=personal`.
- `DesktopBackend` on top of `DeviceBackend`: each Android plugin gets a desktop stand-in over Electron IPC.
- Served from a local origin (custom protocol or loopback), not `file://`, since YouTube's player and sign-ins refuse file pages.
- Secrets in Windows' own encryption (Electron `safeStorage` / DPAPI) instead of the Android Keystore.
- Error log, crash report and diagnostics (app version, Windows version).

### 2. Music files on the PC (medium)
- Settings card to pick music folders; scanned with the computer version's scanner (tags, covers, incremental rescans,
  switched-off folders). Replaces `MediaLibraryPlugin` and added folders.
- Desktop `/_ump_media_/` and `/_ump_art_/` with HTTP Range (seeking, EQ, crossfade, visualizer).
- Edit info, batch edit and covers via node-taglib-sharp, originals kept for Reset to original.
- `.lrc` and embedded lyrics; Delete for good sends files to the Recycle Bin.

### 3. Streaming services (large; one service per chunk)
| Service | Work on Windows |
|---|---|
| YouTube | Mostly as is (web player). Sign in with Google needs a new **Desktop OAuth client** in the Google project. Background play is free on desktop. |
| Spotify | In-app Web Playback SDK needs **Widevine**: castLabs' Electron build + their (free) signing service. Biggest risk. App Remote mode goes. Sign-in redirect `http://127.0.0.1:<port>/callback` added in the Spotify dashboard. |
| SoundCloud | Port `SoundCloudAccess.java` (client ID, HLS list rewrite, segments) to Node; hls.js already in the page. |
| TIDAL embed | Port the frame script (Nostr sign-in) to an Electron preload injected into embed.tidal.com frames. TIDAL SDK (previews) goes. |
| Audius, Mixcloud | Small Node redirect proxy for Audius; Mixcloud's widget already works. |
| Google Drive | Desktop OAuth (loopback) + Node versions of the Drive stream proxy and tag reading. |
| Radio & podcasts | Work as is; "song on air" needs `RadioStream.java` ported to Node. |
| Jellyfin, Plex, Emby, Funkwhale, OneDrive | Hidden in Tunebridge 2; later if wanted (redirects move from `unifiedplayer://` to loopback). |

### 4. Same library as the phone (medium–large; decide first)
- **Simple:** automatic backup + merge through a file in a Google Drive folder (both apps already merge without deleting).
  Limits: removals and un-likes don't carry across; phone songs (`local:<n>`) match PC files only by title + artist.
- **Proper sync:** a change log merged both ways with deletes and conflict rules; needs its own design.

### 5. Windows extras (small–medium)
- Media keys and the Windows media overlay (media session, mostly free in Electron).
- Taskbar thumbnail buttons (previous / play-pause / next), tray icon with close-to-tray, optional start with Windows.
- Mini-player window (stands in for the home-screen widget).
- Auto-update with `electron-updater` from the public Tunebridge-releases repo.

### 6. Build and release (small–medium)
- Windows job in CI (`electron-builder`, NSIS installer), versioned like Tunebridge 2, published with each main merge.
- Unsigned (owner only): SmartScreen warns once at install.

### 7. Not on Windows
Android Auto, home-screen widgets, picture-in-picture, keep-screen-on / battery exemption / lock-screen takeover, launcher
icon colours, the phone EQ for Spotify/YouTube (EQ still works for own files, SoundCloud, Audius), casting (later with a
Node Cast library), the in-app browser.

## Size and risks
About 8–10 chunks. Shell + music files first (a working player on its own, with radio, podcasts, YouTube and Audius),
then one streaming service per chunk, then sync, then extras and the installer.
Risks: Spotify Widevine in Electron; new desktop sign-in clients for Google and Spotify; which kind of sync.
Testing: installers can be built and smoke-tested on GitHub's Windows runners; playback and sign-ins are tested on the owner's PC.
