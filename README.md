# Unified Music Player

[![CI](https://github.com/TheGomTor/Unified-Music-Player/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/TheGomTor/Unified-Music-Player/actions/workflows/ci.yml)

Play your **local music files** and **streaming sources** from a single library, queue and playlist.

- One library with **All / Local / Streaming** filters and fast full-text search (SQLite FTS5)
- Recursive local scanning of MP3, FLAC, WAV, OGG/Opus and M4A/AAC with tags and cover art
- Streaming via **Subsonic/Navidrome** (and a built-in **demo stream** that needs no setup)
- One queue mixing both: shuffle, repeat (off/all/one), seek, volume, near-gapless preloaded transitions
- Playlists that mix local and streaming tracks, with drag-and-drop ordering
- Remove songs you don't want (⋯ › Remove from library): rescans and syncs won't bring them back until you restore
  them from Library › Removed
- A dark, phone-first design: Home (recently played/added, playlists, artists), Search, Library with Albums, Artists,
  Songs and Playlists, and a full-screen player whose colors follow the album art
- Edit a local song's title, artist and album (⋯ › Edit info…). The change is saved into the music file, and
  **Reset to original** puts the old info back
- Songs without a cover get one automatically from MusicBrainz and the Cover Art Archive (kept in the app; Settings ›
  Album art, with a Wi-Fi-only switch on the phone)
- Swipe a song right to add it to the queue, left to play it next, or long-press for its menu
- Keyboard shortcuts (space, ←/→, m, s, r, f, /) and OS media keys

```bash
npm install && cp .env.example .env    # set MUSIC_DIR
npm run dev                            # open http://localhost:5173
```

See **[CLAUDE.md](CLAUDE.md)** for architecture, configuration, API and testing.

Keyboard: `Space` play/pause · `←/→` seek ±5s · `Shift+←/→` previous/next · `S` shuffle · `R` repeat · `M` mute · `/` search.

## Android app

The same UI ships as a sideloadable Android app (Capacitor). It runs entirely on the phone, with no server:
it plays the music stored on the phone (MediaStore), your Subsonic/Navidrome server (configured in ⚙ Settings,
password kept in the Android Keystore) and the demo stream. Playback continues in the background with
lock-screen and notification controls.

It also has a **YouTube Music** page: search YouTube's songs and albums, play them, tap ♡ to keep them, and add them
to playlists next to your own music. YouTube songs play in YouTube's official player, shown on the Now Playing screen;
because YouTube's terms require that player to be visible, YouTube songs are skipped while the app is in the background
(your other songs keep playing). Search needs your own free YouTube Data API key (about 100 searches a day):

1. Go to the Google Cloud console (console.cloud.google.com), create a project, and under *APIs & Services › Library*
   enable **YouTube Data API v3**.
2. Under *APIs & Services › Credentials*, choose *Create credentials › API key*.
3. Recommended: edit the key and restrict it to *YouTube Data API v3*, and under *Application restrictions* choose
   *Android apps* with package `io.github.thegomtor.unifiedplayer` and your signing certificate's SHA-1.
4. Paste the key into the app's ⚙ Settings › YouTube Music and tap *Save & test*.

**Install:**
1. Open the repo's **Actions › Android APK** workflow on the phone, pick the latest green run and download
   the `unified-player-apk` artifact (a zip containing the APK). Unzip it.
2. Tap the APK. Android will ask you to allow installing apps from your browser/file manager: allow it once.
3. Open *Unified Player*, allow **Music and audio** access, and optionally add your Subsonic server in ⚙ Settings.

Later builds install as updates over the previous one, provided the release signing key secrets are set
(see [CLAUDE.md](CLAUDE.md#android-app)).

## DRM & commercial services

This project **does not** play full tracks from Spotify, Apple Music, Tidal, Amazon Music, YouTube Music or
Deezer, and it doesn't pretend to. Here is why:

- **The audio is DRM-protected.** These services deliver encrypted streams (Widevine/FairPlay/PlayReady via EME).
  You can't fetch the audio and play it in a plain `<audio>` element or proxy it through a server, and getting
  around the encryption would break their terms and, in many places, the law.
- **Playback has to go through their own SDKs**, each with its own rules:
  - *Spotify*: the Web Playback SDK requires a **Premium** account and OAuth. It plays inside Spotify's own player,
    which we can't feed into our audio engine, so there's no gapless handoff and no shared volume control. The Web
    API only returns 30-second previews, and many tracks no longer have one.
  - *Apple Music*: MusicKit JS requires an Apple Developer token (a paid developer account) plus a user subscription.
  - *YouTube Music*: no playback API; the only allowed way is YouTube's visible embedded player, which must not play
    in the background. The Android app does exactly that: YouTube songs can sit in the queue and playlists, but they
    play in YouTube's visible player and are skipped in the background (see above).
  - *Tidal / Amazon / Deezer*: no general-purpose public full-playback SDK for third-party web apps.
- **What integrating one would look like:** a provider whose `resolveStream` returns a "delegated playback" handle
  instead of a URL, plus a second engine on the client that drives the vendor SDK. Queue, library and playlists would
  work unchanged, because they only deal in global track ids. Its credentials would go in `.env` (placeholders in
  `.env.example`), server side only.

**Supported instead:** your own files, any Subsonic-compatible server you run (Navidrome, Gonic, Airsonic-Advanced…),
and the demo provider. Formats your browser can't decode (e.g. ALAC, WMA) can be transcoded by the Subsonic server
via `SUBSONIC_TRANSCODE=mp3`. A local file in such a format will show an error and be skipped.
