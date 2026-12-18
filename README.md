# Tunebridge

[![CI](https://github.com/TheGomTor/Unified-Music-Player/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/TheGomTor/Unified-Music-Player/actions/workflows/ci.yml)
[![Android APK](https://github.com/TheGomTor/Unified-Music-Player/actions/workflows/android.yml/badge.svg?branch=main)](https://github.com/TheGomTor/Unified-Music-Player/actions/workflows/android.yml)
[![Support on Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20Tunebridge-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/thegomtor)

**Bridging all your music.** Tunebridge is an Android music player that puts the songs on your phone, your own music
servers, cloud folders and streaming services in **one library, one queue and one set of playlists**.

It runs entirely on the phone, with no server and no account of ours. The same code also runs as a small web app on a
computer (see [Computer version](#computer-version)).

What changed in each version: **[CHANGELOG.md](CHANGELOG.md)**. How it's built: **[tunebridge.md](tunebridge.md)**.

If Tunebridge is useful to you, you can support it on **[Ko-fi](https://ko-fi.com/thegomtor)**.

## Install and update

- **First install:** download the newest APK from the public releases repo (**TheGomTor/Tunebridge-releases** › Releases),
  or from this repo's **Actions › Android APK** (the `Tunebridge-apk` artifact, a zip with the APK). Open it on the phone
  and allow installing from your browser or file manager once.
- **Updates:** Tunebridge checks for a newer version each time it starts (Settings › Backup & help › About Tunebridge, where you can
  also **Check for updates**). Tap **Update**, allow "Install unknown apps" for Tunebridge the first time, then **Update** in
  Android's installer. Your library, playlists and settings stay. Only builds of `main` (merged changes) are offered, never
  test builds. One-time setup for the owner: [docs/release/updates.md](docs/release/updates.md).
- A first-run **setup assistant** walks through music access, background playback, the look and adding more music. Every
  step can be skipped, and Settings › About Tunebridge opens it again.

## Two editions

Every build makes both, from the same code, with the same build number, so either installs over the other and keeps your data.

| | **Tunebridge 1.x** (1.3.NN) | **Tunebridge 2** (2.1.NN, personal) |
|---|---|---|
| For | everyone | the owner's phone only |
| YouTube songs | play in YouTube's visible player; skipped in the background | keep playing with the screen off, locked or in another app |
| SoundCloud, TIDAL full songs | no | yes (see below) |
| Settings cards for unused sources | shown | hidden (Subsonic, Drive, OneDrive, Plex, Jellyfin, Emby, Funkwhale, Android Auto) |

**Tunebridge 2's extras break those services' rules** (YouTube background play, SoundCloud through its website's own client ID,
TIDAL through its embed player signed in with a Nostr key). They're for the owner's own use and never for a public release.

## Features

### Library
- Your phone's music (Android's media library) plus **folders you add** (read with their tags and covers, no music permission needed).
- **Albums, Artists, Songs, Genres, Years, Folders, Liked** and **Playlists**, with fast search. Songs with several artists
  ("feat.", ";") count under each one.
- **Hide voice notes and recordings** (WhatsApp voice notes, call and meeting recordings; on by default), and switch off any folder.
- **Find duplicates** across all sources and keep the best copy (your own file over streaming, lossless over MP3), moving likes,
  play counts and playlist places to it.
- **Edit info** (title, artist, album, also for several songs at once) is written **into the music file**, with Reset to original.
- **Remove from library** hides a song everywhere; **Library › Removed** restores it. After 7 days removed songs are deleted for
  good (Android asks before deleting phone files; a switch turns it off).
- Missing **covers** are downloaded from MusicBrainz and the Cover Art Archive (Wi-Fi only if you like). Files are never changed.

### Playback and sound
- One queue mixing every source: shuffle, repeat, drag to reorder, swipe a song right to queue it or left to play it next.
- **Endless radio** adds similar songs from your library when the queue runs out.
- Near-gapless playback, **crossfade** (0–12 s, albums kept gapless), **10-band EQ** with presets, **volume levelling**
  (ReplayGain), playback speed, mono, balance, skip silence and a **sleep timer**. The Sound sheet only shows what works for
  the current song.
- **Visualizer** (bars, ring, wave, glow) for songs Tunebridge plays itself.
- **Lyrics**: the song's own (.lrc file or tags), else from LRCLIB, synced lines highlighted. **Wrong lyrics?** lets you pick
  others, **Add lyrics** takes your own (and can share them on LRCLIB), plus five lyric colour styles.
- Background playback with lock-screen and notification controls, **home-screen widgets** (3 sizes), **Android Auto** and
  **Chromecast** (your phone's songs and server songs).

### Sources and streaming services
Each service has a card in Settings with a step-by-step guide, an on/off switch (off hides its songs; nothing is deleted)
and a light in the **Streaming** menu (green ready, yellow not set up, red off).

| Source | What you get | Needs |
|---|---|---|
| **Audius** | search, full songs in Tunebridge's own player (EQ, visualizer…) | nothing |
| **Mixcloud** | DJ mixes and radio shows, resuming where you stopped | nothing |
| **Radio & Podcasts** | ~50,000 stations (song on air, reconnects by itself), podcast search, follow and new episodes | nothing |
| **YouTube Music** | song and album search, playlists and likes imported from your account | your own free API key ([guide](docs/guides/youtube-setup.md)) |
| **Spotify** | search, likes, playlists, picked import; plays in the Spotify app or inside Tunebridge (test) | Premium and your own client ID ([guide](docs/guides/spotify-setup.md)) |
| **Subsonic / Navidrome, Jellyfin, Emby, Plex, Funkwhale** | your whole server library, streamed in original quality | your server |
| **Google Drive, OneDrive** | music in the folders you pick | sign-in ([Drive](docs/guides/drive-setup.md), [OneDrive](docs/guides/onedrive-setup.md)) |
| **SoundCloud** (Tunebridge 2) | search, full free songs, public profile import | nothing |
| **TIDAL** (Tunebridge 2, test) | full songs through TIDAL's embed player | subscription + a Nostr key added to your TIDAL profile |

Songs from any of them can be liked, put in playlists and mixed in the queue. Not supported: Apple Music (planned, needs an
Apple developer account), Deezer (only 30-second previews), Amazon Music and Pandora.

### Discovery, stats and scrobbling
- **Artist pages** with a Wikipedia bio and photo, facts and members from MusicBrainz, the full discography (marking what you
  have), and **Fans also like** similar artists and their popular songs (also after a search).
- **Play counts, skips and 1–5 star ratings**; **smart playlists** built from rules (most played, not heard lately, genre, year…).
- **Your stats** (listening time, top songs, artists, albums, genres) and a **yearly recap** told in story slides.
- **Scrobbling** to ListenBrainz (free, recommended), Libre.fm or Last.fm (needs Last.fm Pro) ([guide](docs/guides/scrobbling-setup.md)).

### Backup, privacy and help
- **Backup** to one file (playlists, likes, Removed, play counts, smart playlists, settings) and **restore** that merges without
  deleting anything; phone songs are matched by title and artist on a new phone. **M3U** playlist import and export.
- Keys, tokens and passwords stay in the Android Keystore and never go in backups, the error log or this repo.
- Six **looks** (Classic, Aurora Glass, Studio, Daylight, Vinyl, Neon Aurora) with an Automatic light/dark switch; most follow
  the album art's colour.
- Plain-language error messages with a fix button, an **error log** you can share, a crash screen, **Storage** (sizes, clear
  caches, weekly tidy-up), and links that open inside the app so the music doesn't stop.

## Planned: Windows desktop app (parked)

Tunebridge 2 as a Windows app (Electron), for the owner's own PC: music files on the PC, the streaming services, the
same library as the phone, media keys, tray and auto-update. Nothing is built yet; it waits for the go-ahead. The work
list is in [docs/plans/windows-desktop.md](docs/plans/windows-desktop.md).

## Computer version

The same UI with a small Node server that scans a music folder and streams it (plus a Subsonic server if configured).
It has no streaming services, scrobbling or Android features.

```bash
npm install && cp .env.example .env    # set MUSIC_DIR (and optionally SUBSONIC_*)
npm run dev                            # open http://localhost:5173
```

Keyboard: `Space` play/pause · `←/→` seek ±5 s · `Shift+←/→` previous/next · `S` shuffle · `R` repeat · `M` mute · `/` search.

## Development

Node ≥ 22.13 (≥ 24 for the Capacitor CLI), npm workspaces: `packages/core` (pure TypeScript shared logic),
`packages/server` (Fastify + SQLite), `packages/web` (React + Vite, also the Capacitor Android app).

| Command | What |
|---|---|
| `npm test` | all tests (core, server, web) |
| `npm run typecheck` | TypeScript for all packages |
| `npm run build` | build the UI |
| Android | `npm run build && (cd packages/web && npx cap sync android) && (cd packages/web/android && ./gradlew assembleRelease)` (JDK 21 + Android SDK) |

GitHub Actions builds both editions' APKs and App Bundles (.aab) on every push to `main` and publishes them for in-app
updates. Architecture, conventions, the API and the test list: [tunebridge.md](tunebridge.md). Play Store plans:
[docs/release/play-store.md](docs/release/play-store.md). Setup guides for non-technical people: [docs/guides](docs/guides/README.md).

## Streaming services and DRM

Tunebridge never gets around DRM or access limits. Commercial services play only through their own official players or apps:
YouTube's embedded player, the Spotify app or Spotify's Web Playback SDK (Premium), and TIDAL's own players. Their audio
can't go through Tunebridge's EQ or visualizer, so the phone's own audio effects are used where Android allows. Free services
that allow it (Audius, radio, podcasts) and your own files and servers play in Tunebridge's own player with every sound feature.
