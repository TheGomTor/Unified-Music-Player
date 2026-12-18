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
| Spotify | In-app Web Playback SDK needs **Widevine**: castLabs' Electron build (`electron` from `castlabs/electron-releases`, `components.whenReady()`) + castLabs VMP signing (free EVS account, secrets `EVS_ACCOUNT_NAME` / `EVS_PASSWD`); Soranix shows this works on Windows (see below). App Remote mode goes. Sign-in redirect `http://127.0.0.1:<port>/callback` added in the Spotify dashboard. |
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
Risks: Spotify Widevine in Electron (lower now: Soranix shows it works with castLabs signing); new desktop sign-in clients for Google and Spotify; which kind of sync.
Testing: installers can be built and smoke-tested on GitHub's Windows runners; playback and sign-ins are tested on the owner's PC.

## Reusing Soranix code
Soranix (github.com, MIT licence, "Copyright (c) 2026 mixooo and Soranix contributors"; keep that notice with anything copied) is a
Winamp-style Electron player. Its UI is one large plain-JS page, so no screens carry over; its Electron main-process code and build
setup do.

**Directly usable (small changes)**
- castLabs Electron + Widevine (`package.json`, `components.whenReady()` in `main.js`): what in-app Spotify needs.
- castLabs VMP signing (`build.js`, `.github/workflows/build-windows.yml`): without it Spotify won't play; template for our Windows CI job.
- Windows extras in `main.js`: single-instance lock, app user model id, tray + close to tray, taskbar thumbnail buttons, global media
  hotkeys, start with Windows (`setLoginItemSettings`).
- Local server on `127.0.0.1:<port>` serving the page and files with Range (`main.js`, `local.js`); the fixed address doubles as the
  Spotify / Google sign-in redirect.
- GitHub-releases update check limited to the repo's own downloads (`main.js`); we may use `electron-updater` instead.
- Installer templates: `installer/Soranix.wxs` + `build-msi.ps1` (MSI) or `electron-builder.yml`.

**Optional extras**: MilkDrop visualizer (`vendor/butterchurn*`, MIT; could serve the phone app too), Winamp skins (`skin.js`),
TuneIn radio (`tunein-main.js`, undocumented API).

**Only if the owner decides**: Spotify EQ (`eq-frame.js`, Web Audio inside Spotify's SDK frame). Spotify's terms forbid changing its
audio, and it must first be checked not to get around Spotify's protection.

**Not usable (methods already ruled out)**: Spotify Free through the hidden open.spotify.com session and internal API (`spf.js`,
`spw-preload.js`); YouTube Music through a hidden window posing as Chrome for Google sign-in (`ytm*.js`); yt-dlp downloads
(`downloads.js`, `import-dl.js`); Pandora (`pandora-main.js`); SoundCloud via a hidden site session and song comments (`main.js`,
`chat.js`; Tunebridge keeps its own SoundCloud code).

**Already covered by Tunebridge**: radio-browser (`radio-main.js`), Plex, Navidrome/Subsonic, tag reading (`local-tags.js`).
