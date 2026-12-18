# tunebridge.md — Tunebridge (repo: Unified-Music-Player)

A local web app that plays **local files and streaming tracks from one queue and one library**.
Node/Fastify server (library index, providers, streaming proxy) + React/Vite UI (playback).

## Quick start

```bash
npm install
cp .env.example .env            # set MUSIC_DIR (and optionally SUBSONIC_*)
npm run fixtures -- demo-music  # optional: generate a small tagged demo library (needs ffmpeg)
npm run dev                     # API on :4000 + Vite UI on :5173 (proxies /api) → open http://localhost:5173
```

Production-style: `npm run build && npm start` → UI + API both on http://127.0.0.1:4000.

Requirements: **Node ≥ 22.13** (uses built-in `node:sqlite`, no native addons), ffmpeg only for generating test fixtures.
Node prints an `ExperimentalWarning` for `node:sqlite`; it is harmless.

## Commands

| Command | What |
|---|---|
| `npm run dev` | server (tsx watch) + Vite dev server together |
| `npm run dev:server` / `npm run dev:web` | either half alone |
| `npm test` | all Vitest projects (core, server, web) |
| `npx vitest run --project server` | one project; also `core`, `web` |
| `npx vitest run -t "gapless"` | tests by name |
| `npm run typecheck` | `tsc` for all three packages |
| `npm run build` | build UI to `packages/web/dist` |
| `npm run fixtures -- <dir>` | write ffmpeg-generated MP3/FLAC/OGG/WAV/M4A fixtures |

Server tests generate their audio fixtures with **ffmpeg** at runtime (libmp3lame, flac, libvorbis, aac encoders).

## Architecture

```
packages/
  core/    Pure TS, no I/O. Shared by server and web.
           track.ts    Track model; global id "<providerId>:<sourceId>"
           queue.ts    Immutable queue reducer: set/enqueue/playNext/remove/move/jump/next/previous,
                       shuffle (seeded mulberry32, current track pinned), repeat off/all/one,
                       peekNext() for gapless preload. `order` = play order of item uids.
           playlist.ts Playlist/provider DTOs, supported extensions
  server/  Fastify API
           config.ts           env → Config (the ONLY place credentials are read)
           db.ts               node:sqlite, migrations, transaction()
           library/repository  tracks table for ALL providers + FTS5 (bm25, diacritic-insensitive), artwork blobs
           library/scanner     recursive walk, music-metadata tags, incremental (mtime+size), prune via scan_gen
           library/service     serializes/coalesces refreshes, exposes progress
           providers/types     MusicProvider interface + StreamSource union (file | remote | buffer)
           providers/local     LocalFileProvider (scanner-backed; refuses paths outside MUSIC_DIR)
           providers/mock      MockStreamingProvider (tests/dev only, MOCK_STREAMING=true): fixed catalog, synthesized WAV, outage toggle
           providers/subsonic  SubsonicProvider: salted-token auth, search3 sync (+album-walk fallback), stream/cover proxy
           routes/stream       sends any StreamSource with HTTP Range (206/416/HEAD); proxies remote Range
           playlists.ts        playlists reference tracks by global id (no FK) + title/artist snapshot
           app.ts              buildApp(config, ctx) — routes; createContext wires providers from config
  web/     React 19 + Vite
           player/engine.ts     PlaybackEngine: two <audio> elements (active/standby) → gapless preload swap
           player/controller.ts PlayerController: queue reducer + engine, auto-advance, error skip, persistence
           player/PlayerContext useSyncExternalStore binding + Media Session API
           AppData.tsx          providers/stats/playlists, refresh polling, toasts
           App.tsx              shell: sidebar (desktop) / bottom tab bar (phone), mini player, full-screen player, shortcuts
           ui/                  icons, router (hash routes), theme (album-art accent → --accent CSS vars),
                                gestures (long-press, swipe), layers (Android back closes the top overlay), Sheet, TrackMenu
           pages/               Home, Search, Library (playlists/albums/artists/genres/years/folders/songs/removed), Album, Artist, Genre/Years (Browse), Folders, Duplicates, Stats, Recap, Playlist, SmartPlaylist, Queue
           components/          TrackList (swipe right = queue, left = play next, long-press = menu), Cards, Player
                                (MiniPlayer, PlayerBar, NowPlaying), QueueList, Reorder, Settings, RemovedList
```

### Key design decisions
- **One catalog table for every source.** Local files are written by the scanner, streaming catalogs by
  `provider.refresh()`. "All / Local / Streaming" filters and search are single indexed queries.
- **The browser only ever plays `/api/tracks/:id/stream`.** The server resolves the provider and streams
  a file, an in-memory buffer or a proxied upstream response, always with Range support. Provider URLs
  and tokens never reach the client, and the engine never branches on source type (except YouTube songs, which it hands
  to YouTube's visible player; see YouTube Music below).
- **Queue logic is a pure reducer in `core`.** It is exhaustively unit-tested; the controller is thin glue.
- **Smart shuffle** (core `spreadShuffle` in `random.ts`, `shuffleOrder` in `queue.ts`): every shuffle (Shuffle buttons, the shuffle
  switch, a repeat-all wrap) is a new random order spread by artist and album (the next song is the first of the next 40 random
  candidates by another artist, else from another album; an artist with half or more of the songs left comes next where it can),
  with songs in Recently played (`recent` = the player's history, 50) after the others. Shuffle buttons call
  `controller.shuffleTracks(tracks)`: the order's first song starts (`set` with `shuffleStart`), so it isn't one heard lately; a
  tapped song with shuffle on still plays first. Play/Shuffle on Library › Songs and Home's Shuffle take **every** matching song
  (`allTracks` in `pages/shared.tsx`, pages of 1,000; `PlayRow loadAll`), not just the 200 loaded on screen.
- **Gapless:** the controller preloads `peekNext()` on the standby element and swaps on `ended`. This is
  near-gapless (no network or decoder start-up gap), not sample-accurate: true sample-accurate gapless
  would need Web Audio decoding of whole files, which doesn't work for long or remote streams.
  With shuffle + repeat-all, the track after a wrap is unknown (reshuffle), so no preload happens there.
- **Playlists survive source outages:** entries keep the global id and a title/artist snapshot, and show
  as "unavailable" instead of being deleted.
- **Generated playlist art:** core `playlistArt` picks the playlist's most common genre (first genre of each tag,
  case/accent-insensitive; ties go to the one that appears first), then the first songs with a cover from different
  albums of that genre (all songs if there's no genre or none of its songs have a cover). Four covers make a 2×2 mosaic,
  1–3 show the first one, none falls back to the coloured name tile. Recomputed from the songs every time (the `art`
  field of `PlaylistSummary` on both backends; the playlist page computes it from its entries), so nothing is stored.
- **Covers early:** `usePrefetchCovers` (PlayerContext) fetches the current and next song's big cover (`controller.upNext()`), and Now Playing's cover loads eagerly.
  Spotify and TIDAL results also put their cover on the song (`Track.artworkUrl`, set in `remember()`), so a queue restored after
  the app was closed still shows it (`artworkUrl` falls back to it; the services' cover maps only live for the session).
- **Albums and artists** are grouped by `core/browse.ts` (album artist, falling back to artist; case- and
  accent-insensitive) on both backends, so the server and the phone agree. "Recently added" uses `added_at`, kept
  across syncs; its **Clear** (Home) asks: "Just clear the list" (only albums added after that moment show, localStorage
  `ump.recentClearedAt.v1`) or "Also remove the songs" (the shown albums' songs via `browseTrackIds` + `useRemoveFromLibrary`,
  restorable from Library › Removed); "Recently played" is the player's local history (`ump.history.v1`, 50 entries).
- **Genres, years and several artists** (`core/browse.ts`): `splitArtists` always splits feat./ft./featuring, ";" and
  " / ", and "&", "," and "/" only when the tag has ";" or every part is a known artist (`knownArtists`: album artists and
  feat.-split names), so "Simon & Garfunkel" and "AC/DC" stay one. `artistsOf` = tagged album artist + those names: a song
  counts under each for Library › Artists, artist pages (`browseSongs`, albums filtered by any of them), Remove artists and
  endless radio's "same artist". Albums still group by album artist. `mainArtistOf` (album artist, else the first name) is
  where Now Playing's artist link goes; the song menu shows "Go to <name>" per artist. `genresOf` splits genre tags on
  `; , / |`; `summarizeGenres` (a song under each genre, 2×2 cover mosaic), `summarizeYears` (decades, then years, newest
  first; albums by their own year). Library › **Genres** and **Years** tabs, `#/genre/<name>` and `#/years/<y>` or
  `#/years/<from>-<to>` (`pages/Browse.tsx`: albums shelf + songs). Backend `genres`, `years`, `browseSongs`; `albums`
  takes `genre`, `yearFrom`, `yearTo`.
- **Folders** (`core/folders.ts`: `cleanFolder`, `folderOfFile`, `inFolders`, `cleanExcluded`, `browseFolder`, `folderTracks`,
  `listMusicFolders`): local songs by folder, relative to the storage root (phone: MediaStore `RELATIVE_PATH`, kept as
  `CatalogEntry.path`; server: path under MUSIC_DIR), "/"-separated, case-insensitive. Library › **Folders** (`pages/Folders.tsx`)
  opens on the top level (a lone top folder is skipped into), `#/folder/<path>` shows sub-folders then "Songs here";
  Play/Shuffle take the folder and everything inside it. **Cloud folders** (phone): once Google Drive or OneDrive has songs, the top
  level lists "On this phone", "Google Drive" and "OneDrive" (core `withSourceRoots`, `PHONE_ROOT`; `CatalogStore.cloudFolderFiles`), each
  with its folders as in the cloud (the picked folder's name first); without cloud songs it's the phone's folders as before. Cloud
  folders have no switches in Music folders (which Drive folders join is picked in their Settings card). **Settings › Music folders** (`MusicFoldersCard`) lists every
  folder holding songs with a switch: off hides its songs (and those of folders inside it) from the library, search,
  albums/artists/genres/years, folders and radio; nothing is deleted. In playlists and Liked they show as unavailable,
  like songs from an offline server. Switching a folder on also clears switched-off folders around and inside it; the top
  folder can't be switched off. Phone: kv `folders.excluded.v1` (in backups), `CatalogStore.setHiddenFolders` /
  `folderFiles`. Server: table `excluded_folders` (schema v10, folder + absolute prefix), part of the repository's `VISIBLE`
  filter; `LibraryRepository.localFiles`. Backend `folder`, `folderTracks`, `musicFolders`, `setFolderExcluded`.
  **Hide voice notes and recordings** (phone only; switch at the top of Settings › Music folders, on by default, kv
  `library.hideRecordings.v1`, in backups): core `isRecordingFolder` recognises folders by any part of their path
  (WhatsApp (Business) Voice Notes, Recordings, Voice/Sound/Call Recorder, MIUI/sound_recorder, call_rec, Call recordings,
  Voice memos, Zoom, Teams, Meet, Otter); `CatalogStore.setHideRecordings` hides them like a switched-off folder (also
  left out of the Music folders list), so they're unavailable in playlists/Liked. Backend `recordings` / `setRecordingsHidden`
  (`{hidden, count, ids}`); the player drops them from the queue at start-up and when the switch goes on.
- **Duplicates and batch editing** (`core/duplicates.ts`: `duplicateKey`, `findDuplicates`, `compareKeep`, `combineStats`,
  `cleanMerges`, `mergePlaylistIds`): the same song more than once, from any source: same title and artist (case/accent-insensitive,
  "&" = "and", upload extras like "(Remastered 2011)", "(Official Video)", "feat. X" and YouTube "Artist - Title" titles cleaned via
  `lyricsQuery`) with lengths within 3 s. Best copy first: a file of your own over streaming, then format (lossless > AAC/Ogg >
  MP3), then most played, then with a cover. Library › Songs › **Find duplicates** (`pages/Duplicates.tsx`, `#/duplicates`):
  each group with the suggested copy ticked, another can be picked or "Keep all copies"; **Remove extra copies** (confirm)
  moves playlist places (a copy becomes the kept song in its place, or goes if the kept one is already there), likes (earliest
  like time) and play counts (summed, latest play, the kept song's rating else the best) to the kept copy, then removes the
  others like Remove from library (Library › Removed restores them, without the moved likes/counts). Backend `duplicates`,
  `mergeDuplicates`; `PlaylistStore.replaceTracks` / server `PlaylistRepository.replaceTracks`. **Batch Edit info**
  (`components/BatchEdit.tsx`): artist and/or album of several songs at once, written into the files (own files of a
  supported type only, `canEditInFile`; each keeps its title; a field left as it was keeps each song's own value), from an
  album page's **Edit info** (follows the album to its new name) and Library › Songs › **Select** › Edit info. Backend
  `editTagsMany` (HTTP: one PUT per song; phone: `MediaLibraryPlugin.requestWriteAccess`, one Android 11+ consent prompt for
  all files, then the usual per-file write; originals kept for Reset to original).
- **Scrobbling and listening stats** (`core/scrobble.ts`: `LastfmClient`, `ListenBrainzClient`, `makeScrobble`, `flushScrobbles`,
  `lastfmSignature`; `core/listening.ts`: `ListenRecord`, `makeListenRecord`, `listeningStats`, `yearRecap`, `formatListeningTime`):
  every counted play (the play-count rule, `controller.onListen(id, outcome, info)` with the start time and the song, so unsaved
  YouTube/Spotify songs count too) goes into a **listening history** (song snapshot, start time, seconds = the song's length;
  max 50,000; server table `listen_history`, schema v11; phone kv `listens.<year>.v1` + `listens.years.v1`, `backend/listenHistory.ts`;
  not in backups yet). **Your stats** (`#/stats`, `pages/Stats.tsx`, Library's chart button and Settings): listening time,
  plays, songs, artists and top 10 songs/artists (a song under each artist, "Unknown Artist" left out)/albums/genres for the
  last 7 / 30 days, this year or all time (`ump.statsPeriod.v1`). **Yearly recap** (`#/recap/<year>`, `pages/Recap.tsx`):
  story slides (tap right/left, 7 s each): minutes, top artist + top 5, top songs, albums, genre, biggest day + month, new
  artists (only when there's history from earlier years), summary with Play your top songs. Backend `listeningStats(period)`,
  `yearRecap(year)`. **Scrobbling (phone only)**, Settings › Scrobbling (`components/ScrobbleCard.tsx`: ListenBrainz first (free, recommended),
  then Libre.fm, then Last.fm marked "Needs Last.fm Pro": since 1 Dec 2026 Last.fm API keys only work while the owner has Pro;
  `backend/scrobble.ts` `ScrobbleManager`, `backend.scrobble`): Last.fm with the user's own API account (key + shared secret
  checked by `auth.getToken`, then the browser page `last.fm/api/auth`, then `auth.getSession` when the app is visible again or
  "I've allowed it"; error 14 = not allowed yet) and ListenBrainz with the user token (`/1/validate-token`). **Libre.fm** (`librefmClient` in
  core: `LastfmClient` pointed at `libre.fm/2.0/` with Tunebridge's own fixed key `LIBREFM_APP_KEY`/`SECRET`, since GNU FM has no
  key registration; the same browser sign-in at `libre.fm/api/auth/`, no 14-day limit; session in the Keystore as
  `librefm.session`, pending token `librefm.pendingToken`, user in `settings.scrobble.v1` `librefmUser`). Key, secret, session,
  pending token and ListenBrainz token live only in the Keystore (`lastfm.*`, `listenbrainz.token`); kv `settings.scrobble.v1`
  holds user names, "Scrobble Spotify songs" (on by default) and the last error, kv `scrobble.queue.v1` the plays waiting (max 3,000).
  Sent in batches (Last.fm 50, ListenBrainz 100) on each play, at start-up, on `online` and every 10 min; a network/5xx error
  keeps them, a broken sign-in signs that service out, plays older than 14 days are dropped for Last.fm. YouTube titles are
  cleaned like for lyrics. Guide `docs/guides/scrobbling-setup.md` (`#/guide/lastfm`; the Libre.fm card shows the same steps numbered, also while waiting for the allow). Clients call `fetch` unbound (window.fetch
  throws "Illegal invocation" as a method).
- **Removing songs:** "Remove from library" (any source) hides a song by global id and deletes it from every playlist
  and the queue. Server: `removed_tracks` table (schema v2) with a title/artist/album snapshot; every repository read
  filters it out, and since syncs/rescans only rewrite `tracks`, they can't bring it back. Device: `removed.v1` in
  IndexedDB + `CatalogStore.setHidden()`. Only Library › Removed › Restore un-hides it; playlists aren't refilled.
  Library › Albums and Artists have **Select** + Remove (with Undo: songs and their likes come back, playlists aren't refilled) and
  **Remove all** (confirm, no undo; everything the search box + All/Local/Streaming filter shows). Songs are found with core
  `browseTrackIds` (same grouping and matching as `summarizeAlbums/Artists`; server `POST /api/library/browse-ids`, body limit 16 MiB)
  and removed via `components/RemoveSongs.ts` `useRemoveFromLibrary()`.
  A song whose id changes (e.g. a local file that moves) comes back as a new song.
  **Deleting for good** (Library › Removed: **Select** (Restore / Delete the ticked ones), **Delete all**, both confirm,
  no undo; `Backend.deleteRemoved(ids | 'all')` → `{deleted, kept}`): phone songs' files are deleted from the phone
  (`MediaLibraryPlugin.deleteFiles`: Android 11+ one `createDeleteRequest` consent for the batch via `WriteConsentActivity`,
  older versions delete directly; refused ones stay in Removed and count as `kept`; a phone file is only deleted while it's still the
  removed song: if its number now points at a song with another title/artist, the stale entry leaves Removed and the file is left alone), saved Spotify/YouTube songs leave the
  catalog (`CatalogStore.remove`), Subsonic songs stay hidden. Play counts go. The Removed entry becomes a tombstone
  (phone `deleted: true` in `removed.v1`; server `removed_tracks.deleted`, schema v12): hidden forever, not listed, not
  restorable, not in backups; saving a streaming song again by hand brings it back. Server: `POST /api/library/removed/delete`
  (files on the computer aren't touched). **Auto delete** (`components/removedAutoDelete.ts`, Settings › Removed songs,
  `ump.removedAutoDelete.v1`, on by default, in backups): 6 s after start-up, songs removed more than 7 days ago are
  deleted the same way (Android asks once about phone files; refused ones are asked about again next start). Files from added
  folders, which Android deletes without asking, are asked about in Tunebridge first (`isFolderFile`, "Cancel" keeps them for next time).
- **Editing song info (local songs only):** title/artist/album are written **into the music file** (so other apps see
  them), never kept as an app-side override. Server: `library/tags.ts` (node-taglib-sharp; MP3, FLAC, Ogg Vorbis/Opus,
  M4A, WAV, where WAV's INFO chunk is folded into ID3), then the file is re-read into `tracks`. Android: `TagEditor.java`
  (jaudiotagger; no Opus) edits a copy in the cache dir and writes it back over the file; if that write fails, the
  untouched copy is written back. Before that, `MediaLibraryPlugin.writeTags` gets write access: `createWriteRequest`
  consent on 11+ (shown by `WriteConsentActivity` via Capacitor's `startActivityForResult`), `RecoverableSecurityException` on 10, `WRITE_EXTERNAL_STORAGE` on 8–9. The tags a file had before its
  **first** edit are kept (`tag_originals` table, schema v3 / `tagOriginals.v1` in IndexedDB) for "Reset to original".
  Input is cleaned by core `cleanSongTags` (title required).
  **M4A with other sound inside** (Opus, AC-3, FLAC in MP4): jaudiotagger 3.0.1 fails reading their audio details ("Integer.intValue()
  on a null object reference", `Mp4InfoReader` channel count), so `TagEditor.open` reads M4A/MP4/M4B with `LenientMp4Reader`, which
  falls back to default details (tags don't need them) and sets the file type for `commit()`.
  **Changing the cover (phone songs)**: Edit info › **Change cover…** picks a picture (`ui/pickImage.ts`: at most 1200 px, JPEG) and
  writes it into the file as the front cover (`MediaLibraryPlugin.writeArt` → `TagEditor.writeArt`, same consent and copy-edit-write-back
  as tags; MP3, FLAC, Ogg Vorbis, M4A, WAV). The file's cover before its first change is kept in `files/art_originals/<id>.img`
  (`.none` = it had none; left out of Android's backup) for **Original cover** (`reset`). The song then shows its own file's picture
  (`/_ump_art_/s<id>-<version>`, `MediaWebViewClient.songArt` via MediaMetadataRetriever), not the album's, under an address that
  changes with each change so nothing old is shown from a cache; kv `library.coverEdits.v1` (id → version, not in backups) and it
  counts as having a cover (`DeviceArt` `hasOwnCover`). Backend `setSongCover` / `resetSongCover`, `tagInfo().cover`; the computer
  version doesn't offer it.
- **Liked songs and albums** (all sources, one list): core `LikesStore`; server tables `liked_tracks` + `liked_albums`
  (schema v5) via `likes.ts`, device `likes.v1` in IndexedDB. Songs keep a title/artist snapshot; albums are keyed like
  browse albums. Removing a song drops its like. UI: hearts in Now Playing, song menus, album pages and YouTube results;
  Library › Liked and `#/liked`; the Liked songs tile is a picture (`web/src/assets/liked-songs.jpg`, a neon heart, the user's
  pick; `LikedTile` in `pages/Liked.tsx`) shown in grey and recoloured with the current song's cover colour (`--accent-rgb`, an
  `::after` layer with `mix-blend-mode: color`), so it follows the cover like the rest of the app (fixed purple in Neon Aurora). The Liked songs page has **Select** (TrackList `selected`/`onToggleSelect`: tap ticks a
  row, swipes and menus are off; Android back leaves it) to unlike several songs, with an Undo toast that puts them back
  exactly (`restoreLikedTracks`: `LikesStore.restoreTracks` / `PUT /api/likes/tracks/restore`, snapshot and like time
  kept, songs removed since stay out), and **Unlike all** (confirm, no undo). Liked albums (Library › Liked) get the same:
  Select + Unlike with Undo (`unlikeAlbums` / `restoreLikedAlbums`, `PUT /api/likes/albums/remove|restore`) and Unlike all
  (every liked album, also ones hidden because their songs are unavailable). Playlist pages get Select + Remove with Undo
  (`restorePlaylistEntries` / `PUT /api/playlists/:id/entries/restore`, which puts back the exact list incl. unavailable
  entries' snapshots) and Remove all (confirm; the playlist stays). Shared bits: `components/Select.tsx`
  (`useSelection`, `SelectBar`), `AlbumCard` `selected`/`onToggle`, toasts with an action (`toast(msg, {label, run})`).
  Restores are written oldest first so likes from the same moment keep their order. Server `setEntries` keeps the
  snapshot of an entry that's unavailable but kept (same as core `PlaylistStore`).
- **Shared playlists** (Android, both editions; core `sharedPlaylist.ts`: `mergeShared`, `diffShared`, `parseMemberFile`,
  `sharedSongOf`/`trackOfSharedSong`, `sharedFolderIdFrom`, `SharedDriveClient`; `backend/sharedPlaylists.ts` `SharedPlaylists` =
  `backend.shared`; `components/SharedPlaylist.tsx`): a playlist several Tunebridge users edit, kept in a Google Drive folder that anyone
  with its link can edit ("<name> (Tunebridge shared playlist)" in the sharer's My Drive). Each phone writes only its own
  `member-<member id>.json` (format `tunebridge-shared-playlist` v1: member {id, name} + its changes: `add` {uid, after, song},
  `remove` {uid}, `name`), so nobody overwrites anyone; every phone merges all files in time order (ties: member id, then
  their own order; removed places stay as markers so later adds find their spot; unknown spot = the end; latest name wins).
  Local edits (append, reorder/remove via `setPlaylistEntries`, Undo restores, rename) go through `DeviceBackend.edited` →
  `localEdit`, which diffs the stored list (`PlaylistStore.rawEntries`, hidden entries included) against the last merged view
  (longest common run kept, the rest removes + adds: a move is a remove and an add), then re-merges and writes the result back
  (`PlaylistStore.replaceAll`); saved to Drive 1.5 s later. Library removals and duplicate merges aren't edits of the shared
  list. Songs: YouTube/Spotify/TIDAL/SoundCloud/Audius/Mixcloud (`PORTABLE_PROVIDERS`) are saved to each phone's library
  (unless removed there); others match by `duplicateKey` (own files first), else show unavailable with the title/artist.
  Sync: at start-up (`backend.shared.start()`), every 2 min while on screen (`SHARED_SYNC_MS`), on coming back, on opening
  the playlist and **Sync now**; unchanged member files (same modifiedTime) aren't read again; a failed sync keeps the
  changes (`pending`) and shows the reason. kv `shared.playlists.v1` (folder → playlist id, member, own changes, merged view,
  the others' files). Playlists are marked `source: {service: 'shared', remoteId: <folder id>}` (blue people mark, "Shared
  playlist"; kept in backups, and a restored one joins again by itself, `adopt`). UI: playlist Edit › **Share with others**
  (explains, then `share`: folder + link-writer permission + own file) and **Leave shared playlist** (delete = leave; files stay
  for the others); `SharedPanel` under the title (who's in it, last sync, **Invite** = Android share sheet via
  `DiagnosticsPlugin.shareLink`, **Sync now** / **Sign in to Google**); Library › Playlists › **Join a shared playlist** (paste the
  link; `sharedFolderIdFrom` takes Drive folder links or a bare id). Needs full Drive access (`GooglePlugin.authorize` scope
  `driveFull` = `.../auth/drive`, asked only when sharing/joining; the music-folders feature keeps `drive.readonly`), the
  Drive API, and every member as a test user of the owner's Google Cloud project (guide `drive-setup.md` Part 3).
- **Play counts, skips and ratings** (`core/stats.ts`: `StatsStore`, `listenOutcome`, `compareStats`; all sources, by global id,
  kept when a song is removed): Last.fm's rule, a play after half the song or 4 minutes (songs over 30 s), a skip when the user
  moves on (next, previous, tapping a song) before that; an error, a stop or seeking to the end counts as nothing, and only steady
  progress counts as heard (jumps of over 10 s are seeks). The controller (`trackListen`/`endListen`, `onListen`) reports a play as
  soon as the threshold is reached. Server table `track_stats` (schema v7, `stats.ts`), phone `stats.v1` in IndexedDB. 1–5 stars
  (`components/Stars.tsx`, tapping the current rating clears it) with "Played N times" in Now Playing and the song menu
  (`components/useStats.ts`). Library › Songs sorts by Artist & album / Most played / Highest rated / Recently played
  (`TracksQuery.sort`, `ump.songSort.v1`; ties keep the default order on both backends, parity-tested).
- **Backup / restore** (`core/backup.ts`: `BackupFile` {format `tunebridge-backup`, version 1, data, ui}, `parseBackup`,
  `mergeStats`, `playlistsToAdd`, `smartToAdd`, `mergeUiSettings`): one JSON file with playlists (entries + title/artist
  snapshots, Spotify/YouTube source marks), likes, Removed, play counts/ratings, smart playlists, saved Spotify/YouTube/TIDAL
  songs (phone; so playlists and likes find them), backend settings (phone kv: lyrics, cover art, Spotify/TIDAL client ID,
  Subsonic address; never keys, tokens or passwords) and UI settings (`BACKUP_UI_KEYS` in `components/BackupCard.tsx`: sound
  + EQ presets, switches, sort, history; not the queue, error log or one-time prompts). **Restore merges, nothing is deleted
  or replaced:** playlists already here (same name and songs, or same Spotify/YouTube source) are skipped, others added (same
  names side by side); likes added; stats take the higher counts, the later last play and this device's rating unless it has
  none; smart playlists added unless the same id or name+rules exists; Removed songs from the backup are removed here too; a
  setting is only taken if this device doesn't have it (EQ presets combined by name). Restoring twice adds nothing.
  **Phone songs** (`local:<n>`) are numbered by Android, differently on each phone and after a reset, so a restore takes one only
  when its title and artist match (core `phoneIdMapper`, `sameSongKey`): the same id if that song has them, else the phone song
  here with that title + artist, else it's not on this phone (playlists keep the place as unavailable with a `local:missing-` id,
  likes/stats/Removed leave it out). Restored Removed entries get today's date, so Auto delete never acts on a restore at once.
  Settings › Backup: **Back up now** (share sheet: `DiagnosticsPlugin.shareText` with a `mimeType`, or the browser's
  share/download; `ui/shareFile.ts`), **Restore from a file** (`pickTextFile`, confirm, then offers a restart if settings changed).
  Server: `server/src/backup.ts` `BackupService`, `GET /api/backup`, `POST /api/backup/merge`.
- **M3U playlists** (`core/m3u.ts`: `parseM3U`, `writeM3U`, `m3uLocation`, `matchM3U`): export any playlist or smart playlist as
  `.m3u8` (playlist Edit › Export as M3U, smart page Export M3U): phone songs as `/storage/emulated/0/<RELATIVE_PATH><name>`
  (`MediaLibraryPlugin` reads `RELATIVE_PATH`, kept as `CatalogEntry.path`, stripped by `toPublicTrack`), server songs relative
  to MUSIC_DIR, Spotify/YouTube/TIDAL as web links, others `tunebridge:<id>`. Library › Playlists › **Import a playlist file**
  matches lines by id/link, then the longest matching end of the file path, then artist + title (#EXTINF or "Artist - Title"
  file names, case/accent-insensitive); unmatched lines are listed. Server: `POST /api/m3u/export` / `POST /api/m3u/import`.
- **Smart playlists** (`core/smart.ts`: `SmartRule`/`SmartPlaylist`, `cleanSmartInput`, `evaluateSmart`, `describeSmart`,
  `SmartStore`, `smartSummary`): rules on plays, skips, rating, added / last played (in or not in the last N days, never played),
  genre (any part of the tag), artist, album (is/contains/isn't, case- and accent-insensitive) and year range, matched all or any;
  a limit and an order (most played, top rated, recently played, recently added, shuffled once a day, artist & album; ties keep the
  default order). Only the rules are stored; the songs are worked out from the library and play counts on every read, so both
  backends agree. Four ready-made lists are added once (Most played, Not heard lately, Recently added, Top rated) and stay deleted
  if deleted. Server: table `smart_store` (schema v9, the store as JSON), `server/src/smart.ts`; phone: kv `smart.v1`. UI: with the
  playlists (Library › Playlists, Home "Your playlists" (non-empty ones), sidebar) with a ✨ mark (`PlaylistTile smart`,
  `SmartCard`), `#/smart/<id>` (`pages/SmartPlaylist.tsx`: rules in words, Play/Shuffle, Edit, Delete), editor sheet
  `components/SmartEditor.tsx`. AppData reloads their counts 1.5 s after a play count or rating changes (`onStatsChange`).
- **Queue tools and endless radio** (`core/radio.ts`: `pickRadio`, `similarity`, `favouriteScore`, `oftenSkipped`,
  `radioFromLibrary`; `components/QueueTools.tsx`): the Queue page's **Save as playlist** makes a playlist of the queue in play
  order. **Endless** (switch on the Queue page and in Now Playing's Up next, off by default, `ump.endless.v1`, in backups) asks
  `Backend.radio(seeds, exclude, count)` (server `POST /api/radio`) for 10 more songs once fewer than two are left after the
  current one (`controller.topUpRadio`, after every queue change; not with repeat on, which loops instead). Seeds = the current
  song and up to 4 before it; left out = songs still to come and the last 10 heard (if that leaves nothing, a small library, only
  the songs still to come). Picks: same artist (album artist, accent-insensitive) counts most, then the first genre, then a year
  within 5; liked, rated and often-played songs are likelier (weighted random), songs skipped more than played (3+ skips) are left
  out, at most 3 per artist per batch when there's a choice. Any saved song can be picked, Spotify/YouTube included (the user's
  choice). If the queue ended while waiting, the first new song starts.
- **Lyrics** (`core/lyrics.ts`: `parseLyrics` for LRC/plain, `activeLyricLine`, `lyricsQuery` strips YouTube title noise,
  `fetchLrclib`, cache rules): the song's own lyrics first (a `.lrc` file next to it, then the file's tags: server
  `LocalFileProvider.readLyrics` via music-metadata incl. SYLT; phone `MediaLibraryPlugin.readLyrics` → `TagEditor.readLyrics` on a
  cache copy), else LRCLIB (`/api/get` with album + length, else `/api/search` within ±3 s, synced preferred; a plain GET with no
  custom headers so there's no CORS preflight). Found lyrics are kept in the app and files are never changed; "none" is retried
  after 30 days. Server: `lyrics.ts` `LyricsService`, table `lyrics_cache` (schema v8, LRCLIB results only), `GET /api/tracks/:id/lyrics`,
  `FETCH_LYRICS=false` turns lookups off. Phone: `backend/deviceLyrics.ts` (kv `lyrics.<id>`, settings `settings.lyrics.v1`
  {online, wifiOnly}, Settings › Lyrics). Looked up 2 s after a song starts playing (`usePrefetchLyrics` in PlayerContext,
  `components/lyricsCache.ts` session cache). Now Playing's **Lyrics** button swaps the cover for `components/Lyrics.tsx`: synced
  lines highlight and scroll (paused 4 s after the user scrolls), tapping a line seeks there; plain lyrics just scroll. **Fixing lyrics**
  (`components/Lyrics.tsx` bar under the lyrics): **Wrong lyrics?** searches LRCLIB (`searchLrclib`, `/api/search`, closest length
  first, then synced; `Backend.searchLyrics`) and **Use these** keeps the pick for that song for good (`Backend.pickLyrics`, core
  `LyricsPick`/`LyricsFix`/`applyLyricsFix`; phone kv `lyrics.fix.<id>`, server table `lyrics_fix`, schema v13), with **Back to
  automatic lyrics**. **Add lyrics** takes pasted text or a .lrc/.txt file (source `mine`) and can **share them on LRCLIB**
  (`publishLrclib`: request-challenge, proof of work with core `sha256`, publish; asks first; phone only, `Backend.publishLyrics`).
  The fix also holds a timing offset (`setLyricsOffset`, `activeLyricLineAt`), with no buttons yet. **Lyrics colours** (Aa):
  Default (follows the look), Karaoke, Paper, Neon, Sunset (`ump.lyricsTheme.v1`, in backups; `.lyr-<id>` in styles.css).
- **Artist info** (`core/artistInfo.ts`: `ArtistInfoClient`, `ArtistInfoService`, `pickArtist`, `ownsRelease`, `activeYears`,
  `artistInfoKey`): artist pages (`pages/Artist.tsx`) get **About** (first paragraph + photo of the English Wikipedia article, with
  Show more and "Read more on Wikipedia"; facts: type, origin, active years / born, top 5 genres, members and former members) and a
  **Discography** (MusicBrainz albums, EPs and singles, studio releases only, newest first, max 300; singles show 10 until "Show all").
  A release whose name matches one of the artist's library albums (case/accents/"(Deluxe…)" aside) says "In your library"; tapping
  a row searches for artist + title (`searchFor`). The artist is found on MusicBrainz by exact name or alias with score ≥ 90 (else
  nothing is shown); Wikipedia via MusicBrainz's Wikipedia link, else Wikidata's enwiki sitelink; disambiguation pages are skipped.
  Looked up when the page opens, kept for 30 days (a failed refresh shows the older copy), rate-limited like cover art. Phone:
  `backend/deviceArtistInfo.ts`, kv `artistInfo.<key>`, settings `settings.artistInfo.v1` {online, wifiOnly} (in backups),
  Settings › Artist info. Server: `server/src/artistInfo.ts`, table `artist_info` (schema v14), `GET /api/artists/info?name=`,
  `FETCH_ARTIST_INFO=false` turns it off. Backend `artistInfo(name)`, `artistInfoSettings`.
- **Similar music** (`core/similar.ts`: `DeezerClient`, `SimilarService`; generic cache `CachedArtistLookup` in `core/artistInfo.ts`,
  which `ArtistInfoService` also uses): Deezer's free API, no key. The artist is found by exact name (`/search/artist`, "the" and
  case/accents aside; else nothing shows), then `/artist/{id}/related` (12 artists, with photos) and the top 2 songs of the first 5
  of them, mixed. `components/SimilarMusic.tsx`: "Fans also like" (round photos) + "Popular with their fans"; tapping searches
  for the artist or "artist title" (`searchFor`). Shown on artist pages (under About) and on Search for a submitted query (never
  while typing). Same 30-day cache, Settings › Artist info switch (online / Wi-Fi only) and `FETCH_ARTIST_INFO` as artist info.
  Phone: kv `similar.<key>`; server: `artist_info` table with keys prefixed `similar:`, `GET /api/artists/similar?name=`.
  Backend `similarMusic(name)`.
- **Genres for songs without one** (phone; core `genreTag.ts` `cleanGenreTag` (ID3v1 numbers like "(17)" → Rock), `genreLookup.ts`
  `DeezerGenreClient`, `genreLookupKey`, `cleanDeezerGenre`; `backend/deviceGenres.ts` `DeviceGenres`): shown on every read through
  `CatalogStore.setGenreFill` (only when a song has no genre of its own; songs and files never change), so Library › Genres, genre
  pages, smart playlists and radio see them. Phone songs: some phones (the user's Xiaomi) leave MediaStore's GENRE empty, so
  `MediaLibraryPlugin.readGenres` reads it from MediaStore's genre table, else the file tag (MediaMetadataRetriever), 40 at a time, once
  per file (kv `genres.file.v1`, id → genre, "" = none; unreadable ones are tried again). Then every song still without one (streaming
  songs, untagged files; not Mixcloud mixes) is looked up on Deezer's free API: the album by artist + album, else the song by artist +
  title (YouTube titles cleaned like lyrics) and its album; exact matches only; the album's first genre ("Rap/Hip Hop" → Hip-Hop,
  "Films/Games" → Soundtrack). One lookup per album (else per song), 300 ms apart, kept in kv `genres.online.v1` (key → genre + time;
  not found asked again after 30 days; 3 errors in a row stop the run until the next scan). Runs in the background after each scan,
  after covers. Follows Settings › Artist info (off / Wi-Fi only, `DeviceArtistInfo.blocked`). The computer version reads genres from
  the files already (music-metadata) and has no online lookup.
- **Downloaded cover art:** songs without artwork get a cover from MusicBrainz (release-group or recording search,
  score ≥ 85 and matching artist/title) + the Cover Art Archive (`front-500`), shared logic in `core/art.ts`
  (`planArtTargets` groups by album, falling back to per-song; `fetchMissingArt` with a 1 req/s MusicBrainz limit).
  Runs after every scan. Results are remembered per album/song key, and "not found" is retried after 30 days. Covers stay
  in the app and files are never changed. Server: `library/art.ts`, tables `art_lookups` + `track_art` (schema v4),
  images in `artwork`; `GET /api/artwork/status`, `POST /api/artwork/fetch`; `FETCH_ARTWORK=false` turns it off.
  Phone: `backend/deviceArt.ts` (IndexedDB `art.*` keys, blob: URLs; Settings switches incl. Wi-Fi only). Phone albums
  are probed once via `/_ump_art_/{albumId}` (404 = no art of their own; added-folder songs by their own id). Only a "yes"
  counts as own art when planning downloads and in the counts (`ownArt(e, strict)`): a probe that got no answer is asked
  again next time (logged under "artwork"), the song may get a downloaded cover meanwhile, and `artworkUrl` then prefers the
  downloaded one. `MediaWebViewClient.serveArt` always answers (404 on any failure).
- **Sound** (`core/sound.ts`, `player/soundGraph.ts`, `player/soundSettings.ts`, `components/SoundPanel.tsx`): a Sound sheet in
  Now Playing (also ⚙ Settings › Sound) with a 10-band EQ + presets (built-in and saved), crossfade 0–12 s ("Keep albums gapless"
  skips it within an album), playback speed, sleep timer (minutes or end of song, 10 s fade via `engine.setMasterFade`),
  volume levelling (ReplayGain `replayGainDb` on Track: scanner tags / OpenSubsonic `replayGain.trackGain`, `tracks.replay_gain_db`
  schema v6; else a gentle compressor), mono, balance and skip silence. Settings live in localStorage `ump.sound.v1` (`normalizeSound`).
  EQ/levelling compressor/mono/balance/skip silence go through Web Audio (`WebAudioSound`), created only once a setting needs it
  (`needsProcessing`), and only for same-origin URLs: a routed element plays silence for cross-origin audio without CORS, so
  `elementFor` swaps in a plain element for those (Subsonic streamed directly on the phone). Crossfade plays the standby element
  under the ending one with equal-power curves and emits `ended` at the start so the queue moves on. External players (Spotify,
  YouTube) can't be routed through Web Audio (Spotify's DRM, YouTube's terms), so: **EQ** via the phone's own effects
  (`AudioEffectsPlugin.java`: DynamicsProcessing 10 bands + preamp on Android 9+, else the built-in Equalizer with our bands
  interpolated; Spotify's session from its `ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION` broadcast, remembered in prefs; YouTube on
  session 0, which some phones refuse; `probe()` says which, `player/externalEffects.ts` `NativeExternalEffects` is the engine's
  `externalEffects`, `ExternalPlayer.effectsTarget` names the target, and the engine sets the target on every load, null for our
  own songs). **Crossfade** is one-sided at a change of source: `startOutro` moves our ending song to the standby element and
  fades it out while the queue moves on to the external song (`nextExternal`, from `preload`), and after an external song that
  ended by itself (`endedExternal`) our next song fades in (`startIntro`); a skip starts at full volume. **Spotify inside Tunebridge** (in-app player, `controlsVolume` + `overlapEnd`) gets a two-sided crossfade: after our
  song it fades in while ours fades out (`startExtRamp` 'in'), and before our song it reports its end early (`watchExternalEnd`)
  and keeps playing, fading out, while ours fades in, then stops. Spotify → Spotify can't overlap (one SDK player). **Tunebridge 2:** a pause the in-app Spotify player makes by itself while Tunebridge is out of sight (usually a phone call) is undone once any call is over (`resumeOwnPauses`, `PlaybackPlugin.callState` polled every 3 s, up to 2 h; not after a pause of ours, another song, or 3 times in a row), logged under "spotify". Its EQ is
  the phone's (like YouTube): Spotify's DRM audio can't go through Web Audio. Externals also get speed
  (YouTube) and the sleep timer's volume. `SoundSupport.eq` shows the EQ only where it reaches the song.
  The Now Playing Sound sheet shows only what can change the current song (`engine.soundSupport(track)`: effects need a
  same-origin own element, ReplayGain levelling only the element's volume, externals get crossfade only with `overlapEnd` (Spotify
  inside Tunebridge; YouTube, TIDAL and Mixcloud can't be faded, so it's hidden for them), the EQ only with a reachable `effectsTarget`, speed if they have `setSpeed` and
  the sleep fade unless `controlsVolume === false` (Spotify)); Settings › Sound shows everything with a note.
- **Visualizer** (`visual/Visualizer.tsx`, `visual/math.ts`: `barLevels` (log-spaced 40 Hz–16 kHz), `bassLevel`, `decay`): Now
  Playing's **Visualizer** button (next to Lyrics; icon only on narrow phones) swaps the cover for a canvas with four styles:
  Bars, Ring (around the round cover), Wave and Glow (bass pulse + particles), in the look's `--accent` colour; the style is kept
  (`ump.visualizer.v1`, in backups). Only for songs our own `<audio>` plays from a same-origin address (`engine.canVisualize`):
  phone, added-folder, Drive/OneDrive and server songs on the computer; the button is hidden for YouTube, Spotify, TIDAL, radio
  and Subsonic/Jellyfin/Plex on the phone (other origins, whose sound Web Audio can't read). `engine.startVisualizing()` (returns
  a stop function) routes the playing element through `WebAudioSound` like a sound setting would (`wantsGraph`), and
  `readSpectrum`/`readWave` read the per-element analyser (before volume and fades). Drawing runs only while it's on screen and
  stops on `visibilitychange`/`umphidden` (Tunebridge 2 keeps the page "visible"); routing stays once made, which sounds the same.
- **Long lists** (`ui/virtual.ts` `useWindowedRows`, `visibleRange`; used by `components/TrackList.tsx`, so every song list):
  from 80 rows on, only the rows near the screen are drawn (12 above and below), with padding standing in for the rest, so big
  lists open and scroll fast and only those rows re-render on each player tick. It follows whatever scrolls around the list
  (`.main`, a sheet, or the page) and measures a drawn row's height (`data-vrow`), so looks with other row sizes work. Behaviour
  is unchanged (swipes, menu, Select). Lists of 500+ songs note their first draw time in the error log (area "lists", at most
  once a minute).
- **Storage** (phone only; core `storage.ts`: `storageGroupOf`, `storedSize`, `isClearableCache`, `planTidy`; `DeviceBackend.storage`
  = `Backend.storage` {`usage`, `clearCaches`, `tidy`}, `components/StorageCard.tsx`, Settings › Backup & help › Storage): what the app
  keeps in IndexedDB by group (library and playlists, downloaded covers, lyrics, artist info and similar music, listening history,
  settings and other; rough sizes, binary by its length; `KeyValueStore.keys`) plus the WebView's own total
  (`navigator.storage.estimate`). **Clear caches** drops lyrics and artist/similar lookups found online (`lyrics.<id>`,
  `artistInfo.*`, `similar.*`; lyrics fixes `lyrics.fix.*` stay). **Tidy-up** (AppData, 45 s after start-up, at most weekly, kv
  `storage.tidiedAt.v1`; also **Tidy up now**): drops lyrics of songs the app no longer knows (not in the library incl. hidden,
  Removed, Liked or a playlist), artist lookups older than 180 days, and downloaded covers of unknown songs plus images nothing uses
  (`DeviceArt.prune`; their album lookups go too, so an album that comes back is looked up again). Logged under "storage".
- **Quiet progress while out of sight**: while the app is hidden (`controller.setHidden(true)`, screen off or another app in
  front; both editions), engine updates that only move the position reach the UI's listeners at most every 5 s
  (`PlayerController.QUIET_PROGRESS_MS`; `onlyProgress`/`publishQuietly`; the snapshot still follows), so the player isn't redrawn
  4 times a second with nobody looking. Play/pause, a new song or an error go out at once, and coming back publishes at once. The
  lock-screen progress (every 5 s), widget (15 s) and car keep working.
- **Media-session service (Android):** sending "playing" starts `@capgo/capacitor-media-session`'s foreground service,
  and "none" before it reached `startForeground` crashes the app on Android 12+ (ForegroundServiceDidNotStartInTimeException).
  So `player/mediaSession.ts` holds back "none" for 3 s after "playing" (`createPlaybackStateGate`), a loaded song that
  errored or stopped reports "paused", and "loading" reports nothing.
- **Start-up screen and name:** `index.html` holds a plain-CSS splash (icon, "Tunebridge", "Bridging all your music") that
  shows before the code loads; `main.tsx` fades it out 5 s after launch. Android 12+ shows its own icon launch screen first
  (`windowSplashScreenBackground` #09090c in `styles.xml`). The main tabs pass `brand` to `PageHead` for a small icon +
  name line above the title (phone only; the sidebar shows it on wide screens). `.statusbar-scrim` sits behind the status
  bar so pages scrolled under it stay readable.
- **Looks (themes)** (`ui/themes.ts`, `themes.css`, `components/LookCard.tsx`; Settings › Look, the first card): Classic (the
  original dark look in styles.css, no `data-theme`), Aurora Glass (Manrope), Studio (Space Grotesk, mono labels), Daylight
  (light, Inter), Vinyl (DM Sans + Fraunces titles, round covers) and Neon Aurora (`neon`, Manrope: navy with purple/teal
  aurora glows, purple→blue gradient buttons and chips with a glow, a glowing play ring; the only look with a fixed accent,
  purple `#a855f7` + cyan, set with `!important` so it beats the cover colour `ui/theme.ts` sets inline). Tapping a tile applies it at once via
  `<html data-theme="…">`; themes.css rules are all scoped under it. **Automatic** shows Daylight while the phone is in light
  mode (`prefers-color-scheme`) and the picked look otherwise. Every look but Neon Aurora keeps the album-art accent. localStorage
  `ump.theme.v1` {theme, auto} (in backups), applied in `main.tsx` before the first draw (`installTheme`); Daylight also turns
  the Android status/navigation-bar icons dark (`PlaybackPlugin.setLightBars`). Fonts are bundled from `@fontsource-variable/*`
  (OFL), nothing loads from the internet. The start-up splash stays dark.
  **Logo and accent colours** (`ui/colors.ts` `COLOR_PRESETS` (Sunset = the original pink→orange, Purple, Blue, Teal, Green,
  Orange, Red, Pink, Gold), `LOOK_LOGO`, `ui/Logo.tsx`; Settings › Look under the looks; localStorage `ump.colors.v1` {logo: 'look' |
  colour, accent: 'cover' | colour, homeIcon}, in backups): **Logo colour** recolours the logo everywhere it's drawn (`<Logo>`: brand
  line, sidebar, About, setup assistant) and the start-up splash (an inline script in index.html reads the setting before the code
  loads; its copy of the colours is checked against `colors.ts` by `test/colors.test.ts`). "Match the look" (default) = classic
  Sunset, aurora Teal, neon Purple, studio Red, daylight Orange, vinyl Gold. **Accent colour**: "From the song's cover" (default,
  as before) or a colour, set by `useApplyTheme` with `important` so it also beats Neon Aurora's fixed purple. **Home-screen icon
  too** (phone, off by default): the launcher icon takes the logo colour. Each colour is a launcher `activity-alias` in the manifest
  (`.MainActivity` = Sunset, the default, so shortcuts made before this keep working; `.Icon_<colour>`, adaptive icons
  `mipmap-anydpi-v26/ic_launcher_<colour>` with `drawable/ic_launcher_bg_<colour>`); the real activity is `AppActivity` (an empty
  subclass of `MainActivity`, which holds all the code), and explicit intents name `AppActivity`. `AppIconPlugin.setIcon` only stores
  the wish (prefs `app_icon`, left out of Android's backup); `MainActivity.onStop` applies it (`applyPending`: new alias on, the others
  off, `DONT_KILL_APP`). Some launchers drop the home-screen shortcut when the icon changes. Android 12+'s own launch screen shows the
  launched alias's icon, so it follows the home-screen icon. When adding UI, use the CSS variables (`--bg`,
  `--surface*`, `--text`, `--muted`, `--line`) rather than fixed dark colours, or add a Daylight rule in themes.css.
- **Error log** (`web/src/log/errorLog.ts`, `log/setup.ts`, `components/ErrorLogCard.tsx`, Settings › Error log): errors and
  warnings (and a few notes, level `info`, e.g. library load/save times) kept on the device (localStorage `ump.errorLog.v1`, last 500; the same message within 10 s is counted as `(×n)`).
  Logged: failed songs (`controller.onError`, also the quiet skips at start-up), player notices (warnings), sync failures
  (`DeviceBackend.sync`), Spotify/Google sign-in and token renewal, picked imports, cover-art downloads, Settings actions that
  fail, page loads and streaming searches, toasts starting "Couldn't/Can't/Something went wrong", Spotify reconnects, the phone
  refusing the EQ, uncaught JS errors and rejections, and Android crashes (`App.java` writes `last_crash.txt`,
  `DiagnosticsPlugin.takeCrash` hands it over at the next start). `scrub()` removes tokens, keys, passwords (as `name=value` and as JSON `"name":"value"`), Subsonic auth
  params and e-mail addresses before anything is stored. Share = a .txt file through Android's share sheet
  (`DiagnosticsPlugin.shareText`, FileProvider cache path) or the browser's share/download; Copy; Clear. The file starts with
  the app version, Android version and phone model (`DiagnosticsPlugin.info`). Log new failure paths with `logError`/`logWarn`.
- **Plain-language errors** (phase 3; core `plainError.ts`: `plainError`, `statusOf`, `plainSongError`, `songSourceOf`): every error
  shown on screen goes through one translator, and the exact message still goes in the error log. Service messages with an HTTP
  status ("X answered HTTP 401", "X error 503", "refused (403)") or a network failure ("Failed to fetch", timeouts) become what
  happened and what to do. The service is recognised by name: 401 (or 403 from an own server) means sign in again, other 403 means refused, 404/410 not found, 429 too
  many requests, 5xx having problems (own servers: "check it's switched on"), unreadable answers, can't reach. Plain messages are
  left as they are. Fixes: `{kind: 'settings', card}` opens that Settings card (`ui/settingsCard.ts` `openSettingsCard`, also
  when Settings is already open; the Streaming sheet uses it too) and `{kind: 'retry'}` shows only where the screen passes
  `onRetry`. UI: `components/ErrorNotice.tsx` replaces every `notice error` (and ok/error result notices); `toast()` in AppData
  translates the part after "Couldn't …:" and adds a Sign in again action. The player's skip notice says why by source
  (`plainSongError`: phone file moved/deleted/format, own server unreachable, streaming service wouldn't play it, station not
  broadcasting); a service's own explanation (e.g. TIDAL previews) is kept.
- **Crash screen (Android):** `App.java` catches uncaught exceptions and opens `CrashActivity` (process `:crash`) with the
  stack trace, Android version and phone model, plus Copy/Share/Restart.
- **Failure handling:** a track that fails to play is skipped with a notice, and skipping stops once every
  track in the queue has failed. From start-up until a song actually plays (`quietErrors`), failures (e.g. the song saved
  from before the app was closed) are skipped without a notice, and the skip only starts playback if it was asked for
  (`wantPlay`), since restoring never autoplays. The saved song is only handed to the player once the backend's library has loaded (`Backend.ready`, the controller's `ready`; play pressed meanwhile starts it then): before, the phone didn't know the song yet, so a saved phone song failed and was skipped at start-up. Quiet mode ends as soon as the user starts a song (play, tap a song, next/previous), so a song they picked that fails always says why. A failed Subsonic sync keeps the previous catalog. A missing MUSIC_DIR
  never wipes the local index. When our own `<audio>` fails, the engine also logs the player's own details under "playback"
  (`mediaErrorDetails`: error code and the browser's message, the second it stopped, buffered parts, ready/network state, file
  format), to tell a format the WebView can't handle from a file that breaks at one point (e.g. Opus inside M4A plays in
  Drive's player but stopped in Tunebridge).

### Adding a provider
1. Implement `MusicProvider` in `packages/server/src/providers/<name>.ts` (`refresh` upserts `CatalogRecord`s
   with `repo.upsertMany(records, repo.nextGeneration(id))`, then `repo.prune(id, gen)`).
2. Read its config/credentials in `config.ts` (env only), register it in `createContext()` in `app.ts`.
3. Add a label in `web/src/components/common.tsx` `PROVIDER_LABEL`.
4. Add tests next to `test/providers.test.ts` (use a fake HTTP server like `test/fake-subsonic.ts`).

## Android app
`packages/web` doubles as a Capacitor 9 Android app (`capacitor.config.ts`, `packages/web/android/`).
- **No server on the phone.** `web/src/backend/index.ts` picks `DeviceBackend` (`backend/device.ts`) when running
  natively (or with `?device` in a browser for previewing) and `HttpBackend` otherwise. All UI code talks to the
  `Backend` interface only. DeviceBackend uses core's `CatalogStore` (parity-tested against the SQLite repo in
  `server/test/catalog-parity.test.ts`), `PlaylistStore`, `SubsonicClient` and demo synthesizer (only with `?device&demo` in a browser or `demo: true` in tests), persisting to IndexedDB. The library is saved one source at a time (kv `catalog.v2.<provider>` + the list `catalog.v2.providers`), and only
  the sources whose songs changed (`CatalogStore.takeChanged`; an upsert that changes nothing isn't a change); the single list
  `catalog.v1` of older versions is moved over at the first start. A phone scan that suddenly finds no songs, or under half of a
  library over 50, is kept back (`checkPhoneScan`, kv `library.suspiciousScan.v1`, logged under "library"): the previous list and
  its "added" dates stay, and the count is taken when the next scan (also after a restart) finds the same. Load and save times go in the error log as notes (level `info`,
  `logInfo`, area "library"); the load note (`loadNote`, `CatalogStore.hiddenCounts`) gives every stored song, then how many show (Home's count)
  and why the rest are hidden (removed, switched-off folders, voice notes and recordings, switched-off services).
- **Native code** (`android/app/src/main/java/io/github/thegomtor/unifiedplayer/`):
  `MediaLibraryPlugin` lists MediaStore audio (TRACK is disc*1000+track) and handles READ_MEDIA_AUDIO /
  READ_EXTERNAL_STORAGE; **Added folders** (`FolderLibrary.java`; Settings › Sources › Add a folder, `AddedFolders` in
  SettingsView, `Backend.addedFolders`, device only): folders picked with Android's folder picker (`ACTION_OPEN_DOCUMENT_TREE`,
  persisted tree permission, read + write) are walked (hidden files/folders skipped) and each new or changed audio file's tags
  are read with `MediaMetadataRetriever` (title, artist, album, album artist, genre, year, track/disc, length, embedded cover;
  else cover/folder.jpg/png next to it), kept in `files/folder_index.json` so later scans only read new/changed files.
  They're added to the phone's music on every scan (start-up, Rescan), merged with MediaStore (`mergeFolderRows`: a file both
  list, same folder + name, stays MediaStore's row), and need no music permission. Ids are `d` + 16 hex (SHA-1 of the document
  URI; core `isAddedFolderSong`), served like MediaStore songs by `MediaWebViewClient` (`audioUri`/`artFor`, covers by song id)
  and `CastServer`; lyrics and Delete for good work (delete through the folder permission, no prompt); Edit info isn't offered
  for them yet. Scan progress comes as `folderScan` events. Removing a folder releases its permission; its songs go at the rescan. `MediaWebViewClient` serves `/_ump_media_/{id}` with real HTTP Range (Capacitor's
  content:// handler ignores Range, which breaks seeking) and `/_ump_art_/{albumId}` thumbnails.
- **Android back** (`MainActivity`, AndroidX `OnBackPressedCallback`, so predictive back works too): goes back in the WebView's
  history while it can (overlays from `ui/layers.ts` and hash routes are history entries), else closes the app
  (`finishAndRemoveTask`). Capacitor's core has no back handling of its own.
- **Links open inside Tunebridge** (`ui/inAppLinks.ts` `installInAppLinks`, `InAppBrowserPlugin.java`; phone only): a tap on a link
  to another site (guides, artist pages, set-up steps) opens it in a page over the app (✕, the page title, "Open in browser ↗"; Back
  goes back in the page, then closes it) instead of the phone's browser, so Tunebridge stays in front and the music doesn't stop.
  Sign-in pages (Spotify, TIDAL, Funkwhale, OneDrive, Last.fm) still use the real browser through their own open calls; a link
  with `data-external-browser` is left alone. Inside that page, links to other apps (mail, phone, Play Store…) open only when
  tapped (`hasGesture`, not redirects); `unifiedplayer:`, `intent:`, `file:`, `content:` and `javascript:` addresses never open. In-app Spotify logs when Spotify pauses by itself or goes offline (area "spotify",
  with how long after Tunebridge left the screen), to find why leaving the app can stop it.
- **Closing stops the music** (`AppClose.java`): back on the first screen or swiping the app away in recent apps
  (`MainActivity.onDestroy` when finishing, and `CloseWatchService.onTaskRemoved`, a plain service with
  `stopWithTask="false"`) pauses Spotify if it's playing (`SpotifyPlugin.pauseForClose`, which takes the connection
  first so the plugin's teardown can't disconnect before the pause; 1.5 s cap), stops TIDAL's player
  (`TidalPlugin.stopForClose`), stops the media-session service and ends the process. Home / screen off isn't closing: music keeps playing.
- Background playback / lock screen: `@capgo/capacitor-media-session` (foreground service), wired in
  `player/mediaSession.ts`. `PlaybackPlugin.java` holds a partial wake lock + Wi-Fi lock while a non-YouTube song plays
  or buffers (`useBackgroundPlayback` in PlayerContext, 6 h cap), asks once (`ump.batteryAsked.v1`) for the battery
  optimisation exemption, and backs Settings › Background playback (status, App settings shortcut for Xiaomi's Battery
  saver/Autostart). It also opens YouTube songs/albums in YouTube Music (`youtube/handoff.ts`, https YouTube hosts only),
  the way to hear them with the screen off. Subsonic password: `capacitor-secure-storage-plugin` (Keystore), never in IndexedDB.
- **Android's own backup** (`allowBackup`; rules in `res/xml/data_extraction_rules.xml` (12+, cloud and phone-to-phone) and
  `backup_rules.xml` (11 and older), keep both in step): the WebView's storage (library, playlists, likes, settings, error log; it
  can't be split) goes; left out are `cap_sec` (Keystore-bound secrets), the `onedrive`, `soundcloud`, `audio_effects` and `car`
  prefs, Drive/OneDrive covers, `folder_index.json`, `car_library.json`, `last_crash.txt`, the widget cover and WebView caches.
  Restored phone song numbers may belong to other songs on the new phone: after every phone scan, Removed entries whose number
  now has another title/artist are dropped (`dropStaleRemoved`), and Delete for good checks the same.
- Capacitor CLI needs **Node ≥ 24**. Building locally needs JDK 21 + Android SDK:
  `npm run build && (cd packages/web && npx cap sync android) && (cd packages/web/android && ./gradlew assembleRelease)`.
- **CI** (`.github/workflows/android.yml`) builds a release APK artifact (`Tunebridge-apk`, holding `Tunebridge-<version>.apk`). Each edition also gets a signed App Bundle for Google Play (`bundleRelease`; artifacts `Tunebridge-aab` and `Tunebridge-2-aab`, holding `Tunebridge-<version>.aab`). Both editions share the package name and version code, so only one of them can be uploaded to Play per run. Main pushes also publish both APKs to the public releases repo for in-app updates (see "In-app updates"). Signing secrets:
  `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (optional).
  Without them it signs with a throwaway debug key (updates won't install over each other). versionCode = run number. **Two editions from the same code**, built in every run with the same versionCode (either
  installs over the other, keeping the app's data, if it's from the same or a later run): **1.x** (artifact `Tunebridge-apk`,
  `Tunebridge-1.2.NN.apk`, NN = run − 106; was 1.1.<run> for #102–105, 1.0.x up to #101) and **Tunebridge 2** (artifact
  `Tunebridge-2-apk`, `Tunebridge-2.0.NN.apk`, NN = run − 157; personal, see below). After .99 the middle number goes up
  (1.2.99 → 1.3.00, 2.0.99 → 2.1.00). Every change and chunk goes into main and so into both editions.
- **Tunebridge 2 (personal edition)**: built with `VITE_EDITION=personal` + `UMP_EDITION=personal` (web `YT_BACKGROUND` in
  `backend/features.ts`, Android `BuildConfig.YT_BACKGROUND`). YouTube songs keep playing with the screen off, locked, with
  another app open and in the car, like YouTube Premium: `KeepAliveWebView` (our `capacitor_bridge_layout_main.xml` replaces
  Capacitor's WebView) always reports the window as visible (leaving the app reports GONE), `controller.setBackgroundVideo(true)` (nothing is "hidden"),
  `YouTubeExternalPlayer.backgroundPlay` (no pause on `umphidden`, no "never play unseen" check, and a pause YouTube makes by itself while the app is hidden is undone after 300 ms), the wake/Wi-Fi lock covers YouTube songs, no
  picture-in-picture, keep-screen-on or lock-screen takeover, and Android Auto lists include YouTube songs. Against YouTube's
  API terms (the key can be blocked): the owner's phone only, never for release. The 1.x edition keeps YouTube's rules.
  Tunebridge 2 also hides the Settings cards its owner doesn't use (`HIDE_UNUSED_SOURCES` in `backend/features.ts`):
  Subsonic / Navidrome, OneDrive, Plex, Jellyfin, Emby, Funkwhale and Android Auto (Google Drive is shown again). Only the cards; code and saved set-up stay.
- **YouTube Music** (`#/youtube`, `web/src/youtube/`, `core/src/youtube.ts`, `backend/youtube.ts`): song and album search
  (albums are playlists: search.list type=playlist, then playlistItems + videos.list; every song is read, up to
  `YOUTUBE_PLAYLIST_MAX` = 5,000, 2 quota units per 50 songs, also for picked imports from the user's account) via the YouTube Data API v3 with the
  user's own API key (entered in Settings, stored in the Keystore as `youtube.apiKey`, never in IndexedDB or the repo).
  YouTube songs are ordinary tracks (`youtube:<videoId>`, `core youtubeToTrack`): they go in the queue and in playlists
  next to any other source. Liking one, liking its album or adding it to a playlist saves it to the library (a liked album's saved copy is brought up to date each time it's opened from YouTube, `Backend.syncSavedAlbum`: missing songs saved, songs YouTube dropped taken out unless liked or in a playlist; Removed ones stay removed)
  (`Backend.saveTracks`, device only, catalog provider `youtube`; it then shows in Songs/Albums/Artists and search).
  **Playback:** YouTube's terms forbid extracting audio and require visible playback that stops in the background, so the
  engine hands these tracks to an `ExternalPlayer` (`youtube/externalPlayer.ts`, the official IFrame player) instead of
  `<audio>`. The iframe lives in one fixed `.yt-host` that follows the stage in Now Playing (moving an iframe reloads it):
  the `.np-art-video` square in the cover's place, so a YouTube song looks like any other, or `.np-video.small` above the
  queue; with Now Playing closed it plays in the mini player's 42 px cover square (`MiniVideo` in `components/Player.tsx`,
  stage `data-yt-mini`, host class `mini-stage` with `pointer-events: none` so taps open Now Playing). This is below
  YouTube's 200×200 minimum player size, which the user accepted because this build is for their own use only (the
  floating 200×200 box, `YouTubeFloat`, was removed; bring it back before any public release). In PiP the square fills
  the window. Stages hand over with `attach(el)` / `release(el)` (release only detaches its
  own stage, and a detach only pauses if no stage attached in the same tick). In the background
  (`visibilitychange`, plus `umphidden`/`umpvisible` document events from `MainActivity.onStop/onStart`, since Capacitor
  doesn't pause the WebView) the controller (`setHidden`) skips YouTube songs so other songs keep playing, and preloads
  past them. YouTube songs are never preloaded. A video YouTube starts after `stop()` (the stop arrived while it was still loading, e.g. a quick Next) is paused and stopped again (`onState` with no `videoId`, logged under "youtube"), so it never plays under the next song. **Blocked videos** (the uploader allows no other apps, or removed/private): the controller (`findReplacement`, `youtube/replacement.ts` `findYouTubeReplacement`) searches once for another upload of the same song (core `pickYouTubeReplacement`: same `duplicateKey`, length within 6 s, closest first; 100 quota units), plays it in its place in the queue and history, and swaps it in for good (`Backend.replaceSavedTrack` → save + `mergeDuplicates`: library, likes, playlists, counts); remembered in localStorage `ump.ytReplaced.v1` (a found copy for good, none found for 7 days); none found = skipped as before. While a YouTube song plays, `player/keepScreen.tsx` keeps the screen on (`PlaybackPlugin.setKeepScreenOn`,
  FLAG_KEEP_SCREEN_ON; Screen Wake Lock in a browser) and dims it after 30 s without a touch (`setDimmed`, window
  brightness); a full-screen shield eats the waking tap. Settings › YouTube playback (`ump.ytKeepScreenOn.v1`, on by default; 1.x only, Tunebridge 2 has no such card).
  While a YouTube song is current, `ShowOverLockScreen` (keepScreen.tsx, `ump.ytLockScreen.v1`, on by default) calls
  `PlaybackPlugin.setShowWhenLocked` so the player shows over the lock screen. The power button can't be stopped:
  `MainActivity.onStop` sends `umpscreenoff` before `umphidden` when the screen is off, `createVisibility` reports
  `(hidden, screenOff)` (hidden is reported 250 ms late so the order doesn't matter), and `controller.setHidden(…,
  {screenOff})` pauses the YouTube song and continues it on wake (`resumeOnWake`, cleared by a manual play/pause)
  instead of skipping it.
  Minimising while a YouTube song plays enters **picture-in-picture** instead (square window so the player stays near
  YouTube's 200×200 minimum): `usePictureInPicture` calls `PlaybackPlugin.setPip({auto, playing})` (auto-enter on 12+,
  `MainActivity.onUserLeaveHint` on every version, since MIUI ignores auto-enter; previous/play-pause/next RemoteActions come back as `pipAction`). PiP only
  pauses the activity, so `umphidden` doesn't fire and the video keeps playing; closing the window or locking the
  phone stops the activity and the song is skipped as before. `umppipenter`/`umppipexit` toggle `html.pip`
  (`ui/pip.ts`), which shows only the video or cover and the title; no dimming in PiP. Quota: search.list = 100 units of 10,000/day (~100 searches), so results
  are cached per kind/query/page (30 entries) for the session. Requests carry
  `X-Android-Package`/`X-Android-Cert` so a key restricted to this app (package + signing SHA-1) works.
- **Spotify** (`#/spotify`, `web/src/spotify/`, `core/src/spotify.ts`, `backend/spotify.ts`; Android only): song and album
  search, likes, playlists and a **picked import** (see "Picked import" below) through the Spotify Web API. Sign-in is PKCE
  with the user's own client ID (Settings, `settings.spotify.v1`), scopes `SPOTIFY_SCOPES` (`user-read-private` is needed by `market=from_token`; a saved sign-in missing a scope is signed out with a "sign in again" message); only the refresh token is kept, in the Keystore
  (`spotify.refreshToken`). Redirect `unifiedplayer://spotify-callback` (intent-filter, `SpotifyPlugin` `authRedirect`).
  Apps in development mode get smaller page sizes (search: 10, `SPOTIFY_SEARCH_LIMIT`); a refused `limit` drops the
  client's page size to 10 and retries, and paging follows the items received. Spotify songs (`spotify:<id>`) are saved to the library like YouTube songs. **Playback** remote-controls the Spotify app
  (Premium) with the vendored App Remote SDK (`android/app/libs/spotify-app-remote-release-0.8.0.aar` + Gson):
  `SpotifyPlugin.java` ↔ `spotify/externalPlayer.ts`, which detects the end of a song from the player state.
  **Playing inside Tunebridge without the Spotify app** (test, off by default): `spotify/webPlayer.ts` runs Spotify's official
  Web Playback SDK (`sdk.scdn.co/spotify-player.js`) in our WebView. `SpotifyWebDriver` has the App Remote plugin's interface
  (`SpotifyRemote`), so `SpotifyInAppPlayer extends SpotifyExternalPlayer` reuses its queue/seek/end logic; songs start on our
  SDK device ("Tunebridge") with `PUT /me/player/play?device_id=` (relinked songs reported by `linked_from`); volume works and the
  phone EQ targets the whole output like YouTube. It's registered before the App Remote adapter and handles Spotify songs only
  while `ump.spotifyInApp.v1` is on. Needs Premium, Widevine (Capacitor's `BridgeWebChromeClient` grants the WebView's
  protected-media request) and the scopes `SPOTIFY_PLAYBACK_SCOPES` (streaming, user-read-email, user-modify-playback-state,
  user-read-playback-state), now asked for at every sign-in but optional (older sign-ins sign in again;
  `SpotifyService.playbackToken()`). Settings › Spotify › **Play inside Tunebridge (test)** (`spotify/InAppSection.tsx`,
  `testSpotifyInApp`) checks Widevine, sign-in, permissions, the SDK's ready event and a few seconds of a song, logs the result,
  and only then offers the switch (`ump.spotifyInAppTested.v1`). With it on, "Install Spotify" is hidden. There's no
  "Connect the Spotify app" button: when Spotify songs play in the Spotify app, the connection is made by itself on the first one. Spotify documents the SDK for browsers, not app WebViews, and its developer terms may not allow it in a mobile app:
  check before phase 5. YouTube already needs no YouTube app (official IFrame player in the WebView; "Open in YouTube Music" is
  optional), so `android-youtube-player` (a native wrapper of the same IFrame API) isn't used.
  **Guided setup** (`spotify/SetupSteps.tsx`, phase 3): until signed in, Settings › Spotify shows four numbered steps: open the
  dashboard (real browser, `data-external-browser`), create the app (Redirect URI, package and SHA1 with Copy buttons), paste the
  Client ID (core `checkSpotifyClientId` checks as you type: spaces/invisible characters dropped, the ID picked out of a longer
  paste, plain "Too short: N of 32", redirect address, wrong characters), sign in (with the User Management / 25-people note).
  Saving ticks steps 1–3 and folds them (tap to reopen). An account missing from User Management (core `isSpotifyNotAdded`,
  403 "not registered…") gets `SPOTIFY_NOT_ADDED_MESSAGE` with the steps to add it, from the token swap or the first `/me`.
  **One queue:** Spotify songs mix with every other source (the user chose this knowing Spotify's developer rules
  forbid mixing, which can get the client ID revoked). The engine calls `prepare()` when a Spotify song is next, which
  connects early (one connection at a time: `ensureConnected` shares a pending connect, and `SpotifyPlugin.connect` makes later
  calls wait for the running one instead of refusing with "Already connecting"; it gives up after 30 s with a plain message); `SpotifyPlugin` brings our activity back in front (`bringBack`, if it was in front) after waking or
  playing Spotify, so the app stays the one player. Spotify still shows its own notification. Spotify keeps playing
  with the screen off.
- **TIDAL embed (Tunebridge 2 only)** (`tidal/embedPlayer.ts` `TidalEmbedPlayer`, `tidal/nostr.ts`, `tidal/EmbedSection.tsx`,
  `TidalEmbedPlugin.java`): Tunebridge 2 has TIDAL back (`TIDAL_ENABLED` = personal edition) to test full songs through TIDAL's
  official embed player (`embed.tidal.com/tracks/<id>`, open source at github.com/tidal-music/embed-player). TIDAL gives the embed
  full-length playback to subscribers who sign in with a **Nostr key** added at account.tidal.com › Profile. Tunebridge makes the key
  (`NostrKey`, secret in the Keystore as `tidal.nostrKey`, @noble/curves schnorr, npub via @scure/base) and only ever signs TIDAL's
  sign-in event (kind 9467, `cleanLoginTemplate`). `TidalEmbedPlugin.install` puts `EMBED_FRAME_SCRIPT` into embed.tidal.com frames
  only (androidx.webkit `addDocumentStartJavaScript`, Tunebridge 2 builds only): it offers `window.nostr` (asks the page, which signs),
  presses the embed's Login button by itself (only once TIDAL has opened its sign-in dialog, `dialog.open`, and the button's code is loaded; the dialog is always in the page; up to 3 presses) and holds the first play until sign-in settles, then sends TIDAL's play message and, if nothing starts, presses the embed's play button (`.player tidal-play-trigger`) itself; it reports its steps (`stage`), and a song asked to play that hasn't started within 30 s fails with the reason (logged under "tidal") so the queue moves on; reports position/pause/end of the
  page's media element (`HTMLMediaElement.play` is wrapped to find it) and presses play/pause via the embed's own `commandName`
  messages. Messages: frame → page `{ump:'tidal-embed', type: ready|media|login|nostr}`, page → frame `tidal-embed-cmd` /
  `tidal-embed-reply`, both checked by origin and source. The embed plays out of sight: only the song's cover shows (Now Playing and the mini player). Its
  `.yt-host.tidal-host` follows a stage like YouTube's (`useStagePlayer` in Player.tsx; in Now Playing `TidalHiddenStage`, the whole
  screen) and is fully transparent with taps passing through (`opacity: 0`), so it keeps playing unseen; only the Settings test shows it (`visible`, class `shown`). A second, unseen embed (`standby`) loads the next TIDAL song when the engine calls `prepare()`, signs in there too, and `load()` swaps to it instead of loading a page (the old one goes to about:blank); each start is logged (`Song started in N s`, loaded ahead / when asked). It can't seek (`ExternalPlayer.canSeek = false`, `engine.canSeek`, scrubber disabled) or set
  the volume. Settings › TIDAL › **Full songs in TIDAL's player (test)**: the key with Copy and steps, then a test that plays a song
  (a saved TIDAL song, else a search, else a TIDAL example) and passes past 32 s (a ≤35 s duration means a preview), logged; then the
  switch `ump.tidalEmbed.v1` (`ump.tidalEmbedTested.v1`). With it off TIDAL songs use the SDK player (previews).
- **Audius (both editions)** (`core/src/audius.ts` `AudiusClient`, `audiusPlayable`, `audiusToTrack`; `backend/audius.ts` `AudiusService`
  = `backend.audius`; `audius/AudiusView.tsx`): Audius's free public API (`api.audius.co/v1`, `app_name=Tunebridge`, no key or
  sign-in; allowed by its terms). Only songs anyone can stream in full: deleted, not streamable and gated songs (`stream_conditions`,
  e.g. pay or follow to unlock) are left out. `#/audius` (Songs / Playlists / Artists search, Load more), `#/audius/playlist/<id>`,
  `#/audius/user/<id>`, and an Audius section first in unified Search (submitted queries). Songs (`audius:<id>`, cover on
  `Track.artworkUrl`) are saved like SoundCloud's (like, playlist, queue save); no profile import. **Playback in our own player**:
  `streamUrl` = `/_ump_audius_/<id>`, which `MediaWebViewClient` (every edition) answers by opening `/tracks/<id>/stream`, following its
  redirect and passing Range through, so seeking, EQ, crossfade, levelling and the visualizer work. On/off switch `ump.streamingOn.v1`
  `audius`; Settings card always "Ready". Placeholder covers are purple (`.au-cover`).
- **Mixcloud (both editions)** (`core/src/mixcloud.ts` `MixcloudClient`, `mixcloudPlayable`, `mixcloudToTrack`, `mixcloudWidgetUrl`;
  `backend/mixcloud.ts` `MixcloudService` = `backend.mixcloud`; `mixcloud/MixcloudView.tsx`, `mixcloud/widgetPlayer.ts`): DJ mixes and radio
  shows through Mixcloud's public API (`api.mixcloud.com`, no key or sign-in): `#/mixcloud` (Mixes / DJs & shows search, Load more),
  `#/mixcloud/user/<username>` (uploads), a Mixcloud section in unified Search. Mixcloud Select / exclusive mixes are left out. A mix is
  a track `mixcloud:<user>~<slug>` (key `/<user>/<slug>/`, no slash in the id; `artworkUrl` cover), saved like SoundCloud songs.
  **Playback**: `MixcloudWidgetPlayer`, an external player on Mixcloud's official widget (`player-widget.mixcloud.com/?feed=…`,
  the widget's own host since a redirected frame loses autoplay), driven with the widget API's own messages (`getApi`, then
  `method` calls play/pause/seek/setVolume/getDuration and `event`s progress/play/pause/buffering/ended/error, origin and source
  checked) without loading Mixcloud's script into the app. It plays out of sight like TIDAL's embed (`.yt-host.tidal-host.mixcloud-host`,
  `useStagePlayer`), cover showing; seeking and volume work, EQ/crossfade/visualizer don't. A mix that doesn't load in 20 s fails;
  an end before anything was heard is an error. Mixes resume where they were left (the podcast spot store, `episodeResume` /
  `usePodcastProgress`), count in stats and listening history, and aren't scrobbled (`ScrobbleManager.add`). No lyrics lookups for mixes (LRCLIB refuses hour-long
  lengths): `loadLyrics` answers none, the prefetch skips them and Now Playing hides Lyrics. Switch `ump.streamingOn.v1` `mixcloud`.
- **SoundCloud (Tunebridge 2 only)** (`core/src/soundcloud.ts` `SoundCloudClient`, `findSoundCloudClientId`, `soundCloudPlayable`,
  `soundCloudToTrack`, `cleanSoundCloudLink`; `backend/soundcloud.ts` `SoundCloudService` = `backend.soundcloud`;
  `soundcloud/SoundCloudView.tsx`; `SoundCloudAccess.java`, `SoundCloudPlugin.java`; flag `SOUNDCLOUD_ENABLED` = personal edition):
  SoundCloud's public api-v2 with the client ID soundcloud.com's own web player uses (read from the site's page or its scripts, fetched with a desktop browser name so the mobile site isn't sent; kept in kv
  `soundcloud.clientId.v1`, found again and the request retried once when refused with 401/403). Not an approved API key: against
  SoundCloud's terms, can break when the site changes; the owner's phone only. No sign-in, nothing to set up (light always green
  while switched on). Only songs anyone can hear in full: Go+ (`policy` SNIP), previews (duration < full duration), blocked songs
  and songs without a full MP3 are left out everywhere. `#/soundcloud` (Songs / Playlists / Artists search, Load more),
  `#/soundcloud/playlist/<id>` (albums get track numbers and an album heart; "N songs left out" note), `#/soundcloud/user/<id>`
  (uploads + playlists); a SoundCloud section in unified Search (5 songs + playlists, "See all" via `showSoundCloud`). Songs
  (`soundcloud:<id>`, cover on `Track.artworkUrl` → catalog `artworkRef`) are saved like YouTube songs (like, playlist, queue
  save). **Playback in our own player**: `streamUrl` = `/_ump_sc_/<id>.m3u8`, an HLS list that `MediaWebViewClient` (personal builds only)
  answers through `SoundCloudAccess`: looks up the song (`/tracks/<id>`), picks a full stream (core `pickTranscoding` / Java `pickHls`:
  HLS AAC 160k, then any HLS AAC, then HLS MP3, then progressive MP3; SoundCloud now serves many songs as AAC only), asks it for
  the short-lived address (with `track_authorization`; kept 8 min, fetched again on 401/403/404/410), fetches the list (encrypted
  lists refused) and rewrites every segment and `#EXT-X-MAP` to `/_ump_scseg_/<id>/<n>`, each read whole on the phone and handed over as a plain 200 with its exact length (byte ranges in the list, `#EXT-X-BYTERANGE` / a start part's BYTERANGE, are taken out and asked for by the phone itself, so the page never sends Range; after a failure the log gets the list's shape and the last part handed over, `served`; the list is
  fetched again once if a part is refused). A progressive-only song gets a one-segment list pointing at `/_ump_sc_/<id>`. The page
  plays the list with hls.js (`player/hlsStream.ts` `hlsAttacher`, the light build loaded on demand, only in Tunebridge 2, with its `FetchLoader`: the WebView failed hls.js's default XHRs for intercepted parts with status 0 while fetch got them whole) through
  the engine's `attachStream` hook (`setSource`/`detachStream`; a fatal hls.js error marks the element failed so the queue moves on),
  so seeking works. The page hands the client ID over (`SoundCloudPlugin.setClientId`, prefs `soundcloud`), and Java can find it itself.
  Same origin, so EQ, crossfade, levelling and the visualizer work; not castable. When the proxy can't play a song it keeps the reason with the step (looking up the song / asking for the stream address / reading the stream list / playing the stream; no addresses or client ID), and the player asks for it after the failure (`controller.explainError` → `SoundCloudService.playbackError` → `SoundCloudPlugin.lastError`) and logs it under "soundcloud". **Profile import**: Settings › SoundCloud ›
  profile link (`resolveProfile`; Share links from the SoundCloud app, `on.soundcloud.com/<code>`, are followed to the real address first, else read from the page's canonical link; kv `settings.soundcloud.v1` {profile, import state}) → **Choose what to import** (public
  liked songs via `/users/<id>/track_likes`, playlists): the shared `PlaylistImport` with `source.service = 'soundcloud'`
  (orange mark, "Update from SoundCloud" on the playlist page). The on/off switch (`ump.streamingOn.v1` `soundcloud`) hides
  everything like the other services.
- **TIDAL is paused** (`web/src/backend/features.ts` `TIDAL_ENABLED = false`, until phase 4): TIDAL only serves 30-second
  previews to our developer app (basic THIRD_PARTY access tier, even with a paid plan). While paused: `DeviceBackend` gets
  `tidal: false` (no `backend.tidal`, so no Streaming row, Settings card or Search section), `isStreamingOn('tidal')` is false so
  saved TIDAL songs are hidden like a switched-off service, `#/tidal` and `#/guide/tidal` show Home, and the guide index omits it.
  All the code below is kept and tested; set the flag to true to bring it back.
- **TIDAL** (`#/tidal`, `web/src/tidal/`, `core/src/tidal.ts`, `backend/tidal.ts`, `TidalPlugin.kt`; Android only): song and
  album search, likes, playlists and an import of the user's TIDAL favourites (`syncLibrary`, on launch every 6 h and from
  Settings; un-likes stay). Uses TIDAL's official Android SDK from Maven Central (`com.tidal.sdk:player` 0.0.80 with the
  `auth` 0.10.1 / `eventproducer` 0.3.2 it was built against; TrueTime comes from JitPack, limited to `com.github.*`). The
  plugin is the app's only Kotlin file (AGP 9 built-in Kotlin). **Sign-in**: the user's own client ID (Settings,
  `settings.tidal.v1`, no secret); the auth module's login (Authorization Code + PKCE, scopes `TIDAL_SCOPES`; `user.read` + `entitlements.read` were added while track manifests answered 500, in case the stream needs them) opens in the
  browser and comes back to `unifiedplayer://tidal-callback` (intent-filter; `authResult` event). The SDK stores the tokens
  encrypted and refreshes them; JS only asks `token()` for a current one (plus the user id). `TidalAuth` is one instance per
  process, so a changed client ID needs an app restart (`restartNeeded`). **API**: `openapi.tidal.com/v2` (JSON:API,
  cursor paging); calls go through the plugin's `request()` (no CORS in the WebView; only that host). Search = search ids (songs show before albums in unified Search),
  then `/tracks?filter[id]&include=artists,albums,albums.coverArt` (batches in parallel; without `albums.coverArt` after a 400, then the albums' covers) and `/albums?filter[id]&include=artists,coverArt` (batches of 20).
  **Playback**: TIDAL's player (ExoPlayer) inside the app, so TIDAL songs mix in the one queue and keep playing with the
  screen off; `tidal/externalPlayer.ts` mirrors `playerState` (polled every 500 ms while playing), `ended` and
  `playerError` (TIDAL's error code is shown in the notice). The player is set to stereo AAC 320 (`immersiveAudio = false`, quality HIGH; the SDK defaults to Dolby Atmos + LOW). On a server error (code `0:<status>:…`) the plugin requests `/trackManifests/{id}` itself and adds TIDAL's own reason, which the SDK drops. An `ended` before any position was heard counts as a failure, not the end of the song. Without a subscription, or on TIDAL's basic client access tier (THIRD_PARTY; previewReason HIGHER_ACCESS_TIER, the user's case with a paid plan), TIDAL plays 30-second previews; the plugin also reports a preview without a reason; `preview` in the state triggers a notice
  (`controller.showNotice`). Its sound bypasses our EQ and it has no volume control (`controlsVolume = false`).
- **Home-screen widgets** (`WidgetProvider` Small 2×2 / Wide 4×1 / Large 4×2, `WidgetRenderer`, `WidgetPlugin`,
  `WidgetActionReceiver`; page side `player/homeWidget.ts` `useHomeWidget`, called in App's Shell): small = cover + play/pause,
  wide = cover, title/artist, previous/play-pause/next, large = also like and a progress bar. The background is a dark tint of
  the cover colour (`useArtColor`, `WidgetRenderer.background`). The page sends the song with `update` (on every change, and
  every 15 s while playing for the progress bar) and the cover with `setCover` (base64 JPEG it drew, or the URL of a cover on
  another site, e.g. Spotify/YouTube, which the phone downloads); both are kept (SharedPreferences `widget`, `widget_cover.png`)
  so widgets show after a reboot or with the app closed. Tapping the widget opens Now Playing. While the app runs, buttons are
  broadcasts handed to the page as `action` events; while it doesn't (`WidgetPlugin.instance` null, redrawn on load/destroy and by
  `AppClose`, which also shows the song as paused), they open the app with the action (`ump_widget` extra, kept until the page
  listens), which plays and then goes back to the background (`toBack`). **YouTube songs** only play visibly, so a button that
  lands on one (`controller.landsOnVisibleOnly`, sent as `ytPlay`/`ytNext`/`ytPrev`) opens the app even while it runs; the page
  un-hides the player (`setHidden(false)`, so the song isn't skipped as if in the background) and, once it plays, `enterPip`
  shrinks the app into the floating picture-in-picture window (after onResume, 300 ms later). PiP turned off: it plays in the app.
- **Android Auto** (`CarMediaService.java`, `CarPlugin.java`, `player/car.ts` `useCar`, guide `docs/guides/android-auto-setup.md`
  = `#/guide/auto`, Settings › Android Auto card): our own `MediaBrowserServiceCompat` + `MediaSessionCompat` (`androidx.media:media`,
  manifest meta-data `com.google.android.gms.car.application` → `xml/automotive_app_desc`), separate from capgo's media session.
  Browse tree: root → Recently played (`recent`), Playlists (`playlists` → `pl:<id>` / `sm:<id>` smart lists), Liked songs (`liked`);
  song media ids `<list>|<index>|<track id>` and `<list>|shuffle` (`resolveCarMedia` checks the index against the id). The page sends
  the lists (`setLibrary`, JSON kept in `files/car_library.json`, YouTube songs left out, caps `CAR_LIMITS`: recent 50, liked 200,
  50 playlists of 200) whenever the library, playlists, likes or history change (debounced), and now playing (`update`, prefs `car`);
  the cover is the widget's cover file (`WidgetPlugin.setCover` → `CarMediaService.coverChanged`). Car buttons (play, pause, next,
  previous, seek, playFromMediaId, playFromSearch → `backend.tracks({q})`) come to the page as `action` events; with the app not
  running the service opens MainActivity with the action (extras `ump_car_action`/`ump_car_arg`), which plays and goes back
  (`nativeWidget.toBack`). Connection = AndroidX CarConnection's way: query `content://androidx.car.app.connection` column
  `CarConnectionState` (0 = none) and re-query on `androidx.car.app.connection.action.CAR_CONNECTION_UPDATED`; our session is
  active only while connected (or when the car browses). `controller.setInCar(on)`: `hidden` = `appHidden || inCar`, so YouTube
  songs are skipped in the car ("can't play in the car"). Only Android Auto callers (gearhead, mediasimulator, Assistant) may browse.
  Sideloaded APKs need Android Auto › Developer settings › Unknown sources (the guide).
- **Casting** (Google Cast: Chromecast, Google/Nest speakers, TVs with Chromecast built in; `CastPlugin.java`, `CastServer.java`,
  `CastOptionsProvider.java`, `player/cast.ts`; `play-services-cast-framework` + `androidx.mediarouter`): Google's Default Media
  Receiver (no receiver app to register); Cast's own notification and media session are off, ours stay. The **Cast** button in
  Now Playing's header (only with Google Play services) opens Android's device list, or while casting the device's dialog (volume,
  Stop casting); a "Playing on <device>" line shows under the header. The queue stays in Tunebridge: `CastPlayer` is the engine's
  first external player (`addExternalPlayer(p, {first: true})`) and takes songs only while connected; `connectCast` follows the
  session and calls `controller.setCasting(castable | null)`: the current song moves to the device at its spot (playing if it was),
  and back to the phone paused when casting ends. Castable = the phone's own songs and Subsonic songs; others (Spotify, YouTube)
  are skipped while casting ("can't be cast", `controller.blocked`, also when preloading). Phone songs are served on the Wi-Fi by
  `CastServer` while a session is on: a socket on the phone's Wi-Fi/Ethernet IPv4, paths only under a random 32-hex token
  (`/<token>/m/<audio id>` with Range, `/<token>/a/<album id>` covers via `MediaWebViewClient.artBytes`; at most 8 requests at once, request lines ≤4 KB and ≤64 headers,
  15 s timeout, token compared in constant time); the page's
  `/_ump_media_/` and `/_ump_art_/` URLs are rewritten to it. Subsonic songs go straight from the server (its stream URL, with the
  salted-token auth, is sent to the device). The device keeps its own volume (`controlsVolume = false`). An `ended` only counts
  after the device reported playing (`sawPlaying`), so the previous song's idle state doesn't skip the new one.
- **Radio & Podcasts** (`#/radio`, `#/radio/podcasts`, `#/podcast/<feed>`; `pages/RadioPodcasts.tsx`, `radio/api.ts`, `radio/store.ts`;
  core `stations.ts`, `podcast.ts`): opened from the Streaming sheet (row "Radio & Podcasts", nothing to set up) and Library's radio
  button. **Radio**: radio-browser.info (free, no key; servers tried in turn by core `radioHostOrder`: the one that worked last (localStorage `ump.radioServer.v1`), then the current list radio-browser gives at `/json/servers` (fetched once per run, `parseRadioServers`, only `*.api.radio-browser.info` names, `ump.radioServers.v1`), then the built-in de1/de2/fi1/nl1/at1, then `all.api.radio-browser.info`; a fallback is noted under "radio"): search by name, popular by country (the
  phone's language region at first, then the picked one, `ump.radioCountry.v1`) and genre chips; broken/HLS stations left out. Star =
  Your stations; Recently played (10). A station is a track `radio:<uuid>` (`stationToTrack`, `durationSec` null, `url`/`artworkUrl`
  on the Track, which both backends' `streamUrl`/`artworkUrl` return as is) and **replaces the queue** when played; it never counts
  as a play or skip (`trackListen` skips `radio`), endless radio leaves it alone, and Now Playing shows LIVE. It always plays
  what's on now: the engine ignores a saved spot for it (`isLiveStream`) and reconnects when it's played after a pause, instead
  of carrying on from the audio buffered when it paused. Each connection gets a fresh address (`?ump_live=<time>`,
  engine `liveUrl`) so the WebView can't hand back audio it kept from an earlier connection to the same address (that started
  where the old connection started); a station that refuses the mark is retried once on its plain address (`plainLive`).
  Stations are never preloaded. **Song on air** (phone): stations play straight from their address; while one plays or
  loads, `radio/onAir.ts` `connectOnAir` asks `RadioPlugin.watch({id, url})`, which every 20 s opens a short connection with
  `Icy-MetaData: 1` (`RadioStream.look`: follows redirects incl. http↔https, skips the audio up to the first metadata block
  (`icy-metaint`, ≤256 KB) and reads its `StreamTitle`, then hangs up) and sends each new title as a `title` event; a station
  without metadata is reported once (`noTitles`) and left alone, three failed looks in a row are logged (`failed`, under "radio");
  `unwatch` when it stops. (Proxying the audio itself through the app was tried first: the WebView refused to play the
  intercepted stream, "format not supported", on both test stations.) Core `parseOnAir` ("Artist - Song"; empty, dashes, web
  addresses and the station's own name ignored) → `controller.setOnAir` (snapshot `onAir`, only while that station is current) →
  `nowShowing`: Now Playing ("On air" tag + artist · station), mini player, lock screen, widget and car. Each station keeps its
  last 20 songs (`pushOnAir`, localStorage `ump.radioPlayed.v1`, in backups): the station's ⋯ menu › **Played on this station**,
  each with a search (`searchFor` in Search.tsx) and Clear. The computer version has no song on air.
  **Reconnecting**: a station that errors or "ends" while it should play is connected again after 2, 5, 10, 15, 15, 15 s
  (`retryStation`, "Reconnecting to …" notice, nothing else starts), then pauses with "Couldn't reconnect…"; a user action or
  pause cancels it. A station's or episode's ⋯ menu has **Copy stream address** (the address radio-browser or
  the feed gives), for checking a station that misbehaves. **Podcasts**: search via
  Apple's directory (iTunes Search API, `media=podcast`), RSS feeds parsed by core `parseFeed` (audio enclosures only, newest 50,
  id `podcast:<md5(feed+guid)>`). Follow keeps the show and its episodes; episodes out before following aren't new (`newSince`); New
  episodes = later and not played, "Mark all as seen" clears them. Followed feeds are checked at start-up (at most hourly,
  `refreshFollowed`) and with the refresh button. Tapping an episode plays it alone; its ⋯ menu queues it or marks it (not) played.
  **Where you stopped**: `usePodcastProgress` (PlayerContext) saves the spot every 5 s and on pause/change (`noteProgress`: played once
  under 30 s or 3 % is left, then it starts from the beginning again); `controller.resumeAt` starts an episode there. Stations and
  episodes aren't in the library: no likes, playlists, stats, lyrics or Go to artist (TrackMenu `outside`). localStorage
  `ump.radio.v1`, `ump.podcasts.v1`, `ump.podcastPos.v1` (in backups). On the phone fetch is native (CapacitorHttp), so feeds without
  CORS work; on the computer some podcast feeds may not load.
- **Jellyfin** (phone only; `core/src/jellyfin.ts` `JellyfinClient`, `jellyfinSignIn`, `jellyfinServerInfo`, `cleanJellyfinUrl`;
  Settings › Streaming services › Jellyfin, `JellyfinForm` in SettingsView): a source like Subsonic. Sign-in checks the address
  (`/System/Info/Public`, typed addresses cleaned: no scheme → https, or http with a port; a pasted `/web/index.html` is cut), then
  `POST /Users/AuthenticateByName` with the password, which is sent once and never kept; only Jellyfin's access token is stored,
  in the Keystore (`jellyfin.token`). kv `settings.jellyfin.v1` {url, user, userId, serverName} (in backups, so a restored phone shows
  "Signed out — sign in again"), `jellyfin.deviceId.v1` (random, sent in the `MediaBrowser` header). Every sync reads all Audio items
  of the user (`/Users/{id}/Items`, pages of 500) into the catalog as provider `jellyfin` (artists joined with "; " so each counts,
  `NormalizationGain` as ReplayGain, cover = the song's own image else its album's). Songs stream in original quality from
  `/Audio/{id}/stream?static=true&api_key=<token>` (Range works; Cast devices get the same URL), covers from
  `/Items/{id}/Images/Primary`. A failed sync keeps the previous catalog. Sign out ends the session on the server
  (`/Sessions/Logout`), forgets the token and removes its songs (playlists keep them as unavailable). Delete for good keeps them
  hidden, like Subsonic (`SERVER_PROVIDERS`).
- **Emby** (phone only, both editions; its card is hidden in Tunebridge 2 (`HIDE_UNUSED_SOURCES`); Settings › Streaming services › Emby): Emby speaks Jellyfin's API
  (Jellyfin began as a copy of it), so it reuses `JellyfinClient` with `label: 'Emby'` and the same sign-in form (`JellyfinForm kind`).
  `embyServerInfo` tries the typed address, then `<address>/emby` (Emby's API is often only there behind a proxy) and keeps the one
  that answered; a server whose public info says `ProductName` Jellyfin is sent to the Jellyfin card. API calls also send
  `X-Emby-Token`. Songs are provider `emby` (`emby:<item id>`), token in the Keystore as `emby.token`, kv `settings.emby.v1` (in
  backups) and `emby.deviceId.v1`. In `DeviceBackend` both servers share `mb[kind]`, `connectMediaServer`, `syncMediaServer`,
  `saveMediaServer`, `removeMediaServer` (`MEDIA_SERVER` keys). Castable like Jellyfin; Delete for good keeps them hidden.
- **Funkwhale** (phone only, both editions; its card is hidden in Tunebridge 2 (`HIDE_UNUSED_SOURCES`); `core/src/funkwhale.ts`, `backend/funkwhale.ts` `FunkwhaleService`
  = `backend.funkwhale`, `FunkwhalePlugin.java`, Settings › Streaming services › Funkwhale `FunkwhaleCard`): a federated music server.
  Sign-in is Funkwhale's OAuth for apps: the address is checked (`/api/v1/instance/nodeinfo/2.0/`, software funkwhale), Tunebridge
  registers itself on that server once (`POST /api/v1/oauth/apps/`, scope `read`, redirect `unifiedplayer://funkwhale-callback`;
  intent-filter, `FunkwhalePlugin` hands the redirect over as `authRedirect` and only opens `/authorize` addresses), the user signs in
  on the server's own page in the browser (PKCE), and the code is swapped at `/api/v1/oauth/token/`. No password goes through the app.
  Keystore only: `funkwhale.clientSecret`, `funkwhale.refreshToken`, `funkwhale.listenToken`; kv `settings.funkwhale.v1` {url,
  serverName, user, clientId} (in backups) and `funkwhale.pending.v1` while the browser is open. Access tokens stay in memory and are
  renewed with the refresh token; a refused renewal keeps the songs and asks to sign in again. Each sync reads `/api/v1/users/me/`
  (the user's **listen token**, which audio addresses carry as `token=`), then the user's songs: `/api/v1/tracks/?scope=me&playable=true`,
  `scope=subscribed` (libraries they follow; skipped on servers that refuse it) and `/api/v1/favorites/tracks/`, each song once, only
  ones with an upload (`funkwhaleToRecord`; `artist_credit` (1.4+) or `artist`; catalog `uri` = the upload's listen address, cover =
  album cover; max 50,000). `next` links to another host aren't followed. Songs (`funkwhale:<id>`) stream from
  `<server><listen url>&token=<listen token>` (Range; castable). Sign out forgets everything and removes the songs; Delete for good
  keeps them hidden (`SERVER_PROVIDERS`).
- **Plex** (phone only; `core/src/plex.ts`: `plexCreatePin`, `plexCheckPin`, `plexAccount`, `plexServers`, `plexPickConnection`,
  `orderConnections`, `PlexServerClient`, `plexToRecord`; Settings › Streaming services › Plex, `PlexCard` in SettingsView): sign-in is
  Plex's PIN flow: "Sign in with Plex" shows a 4-character code (`POST plex.tv/api/v2/pins`) to enter at plex.tv/link, and the card
  polls the PIN every 2 s until it carries the account token (an expired code says "start again"). No password goes through the app.
  The account token (`plex.token`) and each server's access token (`plex.serverTokens`, JSON) live only in the Keystore; kv
  `settings.plex.v1` {account, servers: id, name, connections, libraries with on/off} (in backups, so a restored phone shows
  "Signed out"), `plex.clientId.v1` (random `X-Plex-Client-Identifier`). Servers come from `plex.tv/api/v2/resources`; each sync
  refreshes them (plex.tv unreachable: the saved ones are used) and tries their addresses home network → remote → relay with
  `/identity` (4 s each), then lists music libraries (`type=artist`; new ones on, switches per library in the card; a switch takes
  effect at the sync it starts). Songs are `plex:<server id>.<ratingKey>` (catalog `uri` = the file's part key, `artworkRef` = thumb,
  artist = `originalTitle` else album artist), read from `/library/sections/<key>/all?type=10` in pages of 500, and stream from
  `<address><part key>?X-Plex-Token=` (Range; Cast devices get the same URL), covers via `/photo/:/transcode`. A server that can't be
  reached keeps its previous songs (the status says so, with the Remote Access hint when none answers). Sign out forgets the tokens
  and removes the songs. Delete for good keeps them hidden (`SERVER_PROVIDERS`).
- **Google Drive** (phone only; `core/src/drive.ts` `DriveClient` (`children`, `folders`, `walk`), `isDriveAudio`, `driveRecord`,
  `driveFileChanged`; `backend/drive.ts` `GoogleDriveService` = `backend.drive`; `DriveAccess.java`, `DrivePlugin.java`; Settings ›
  Library › Google Drive (after Sources, with OneDrive: own files, not a streaming service), `DriveCard` + `DriveFolderPicker` in SettingsView; guide `docs/guides/drive-setup.md` = `#/guide/drive`):
  music in Drive folders the user picks (My Drive or Shared with me; folders inside them included, each folder once, max 50,000
  files) joins the library as provider `gdrive` (kind streaming) and streams from Drive. Sign-in is Play services'
  AuthorizationClient with scope `drive.readonly` (`GooglePlugin.authorize({scope: 'drive'})`, same Google Cloud project and Android
  client as YouTube sign-in, plus the Drive API enabled and the scope on the consent screen; restricted scope, so testing mode only
  (test users) until a Google security review). Play services keeps the token; JS asks for one per file listing, and the native side
  gets its own (`DriveAccess.token`, silent, kept in memory 45 min, refreshed after a 401). Streaming: `/_ump_drive_/<file id>`
  (MediaWebViewClient proxies `drive/v3/files/<id>?alt=media` with the Authorization header and passes Range through, so the page
  never sees a token and Web Audio sound works). Tags: `DrivePlugin.readTags` (MediaMetadataRetriever over HTTP with the header;
  embedded cover saved to `files/drive_art/<id>`, served at `/_ump_drive_art_/<id>`), 3 at a time, only for new or changed files
  (kv `gdrive.index.v1` by modifiedTime + size); an unreadable file shows by file name (album = folder) and is retried next scan.
  kv `settings.gdrive.v1` {signedIn, folders}. A failed scan keeps the songs; removing the last folder or signing out drops them
  (playlists keep them as unavailable; Delete for good keeps them hidden, `SERVER_PROVIDERS`). Not castable yet (CastServer doesn't
  proxy Drive). An API that's off says so in plain words.
- **OneDrive** (phone only; `core/src/onedrive.ts` `OneDriveClient` (`folders`, `walk`, `account`), `graphFolder`, ids
  `<drive id>~<item id>` (`oneDriveId`/`splitOneDriveId`, so folders shared from someone else's drive work too);
  `backend/onedrive.ts` `OneDriveService` = `backend.onedrive`; `OneDriveAccess.java`, `OneDrivePlugin.java`; Settings ›
  Library › OneDrive (the Drive card and picker, shared via `CloudSpec`); guide `docs/guides/onedrive-setup.md`
  = `#/guide/onedrive`): works like Google Drive (pick folders in My files or Shared with me, songs as provider `onedrive`,
  tags + covers read once per file, kv `settings.onedrive.v1` {signedIn, account, folders} / `onedrive.index.v1`). Both
  services share `CloudFolderService` (backend/drive.ts) and the device backend's `syncCloud`/`dropCloud`. Personal and
  work/school accounts: Authorization Code + PKCE in the browser against the `common` tenant, scopes
  `Files.Read.All offline_access`, redirect `unifiedplayer://onedrive-callback` (intent-filter); the outcome comes back as
  a `signInResult` event (returning to the app without an answer = cancelled after 1.5 s). One shared app registration
  (the owner's, guide Part 2): its client ID comes from the GitHub Actions variable `ONEDRIVE_CLIENT_ID` →
  `BuildConfig.ONEDRIVE_CLIENT_ID` (empty = the card explains sign-in is off). Tokens live only on the phone: the refresh
  token AES-GCM-encrypted with a Keystore key (prefs `onedrive`), access tokens in memory; the page asks `token()` only to
  list folders. Streaming: `/_ump_onedrive_/<id>` (MediaWebViewClient asks Graph `/content` for the short-lived download
  address, kept 40 min, and passes Range through), covers `/_ump_onedrive_art_/<id>` (`files/onedrive_art`). Not castable
  yet. Delete for good keeps the songs hidden (`SERVER_PROVIDERS`).
- **Demo stream removed (v1.2):** no demo songs on the phone or the server. On start-up, songs with ids `mock:*` left by
  older versions are deleted from the library, likes, playlists and Removed (`DeviceBackend.purgeDemo`, server `purgeDemo`).
  Previews in a browser can still use them with `?device&demo`; server tests with `MOCK_STREAMING=true` / `mockStreaming`.
- **Picked import** (`backend/playlistImport.ts` `PlaylistImport`, used by Spotify and by YouTube's Sign in with Google):
  nothing is imported automatically. Settings › Spotify / YouTube (Your playlists) › **Choose what to import** (`components/ImportPicker.tsx`)
  lists liked songs (id `liked`) and the user's playlists with tick boxes (none ticked). Liked songs become likes (only new
  ones, `importedLikes`, so un-likes stay); each picked playlist becomes an app playlist with `source: {service, remoteId}`
  (core `PlaylistSource`, stored by `PlaylistStore.setSource`, shown as a green Spotify / red YouTube mark on the cover,
  "Spotify playlist" in Library and on its page). Importing it again or **Update from Spotify/YouTube** on its page refreshes
  the same playlist (`playlistMap` remote id → app id, kv `spotify.sync.v1` / `youtube.account.v1`); a deleted one is
  only re-created if picked again. Playlists imported by older versions (automatic sync) get their mark on start-up
  (`markExisting`). `PlaylistStore.has` finds playlists hidden because their service is off, so no copy is made.
  A playlist the service won't share (Spotify refuses development-mode apps some playlists, usually its own like Daily Mix or
  Discover Weekly: 403) is skipped with its reason (`importSelected` → `skipped`, logged under "import") and the others still
  come across; the picker stays open listing them. Spotify playlist songs are read from `/playlists/{id}/items`, falling back to
  `/tracks` on 403/404.
  **Songs hidden here** (removed, deleted for good, or swapped after YouTube blocked them) don't stop a playlist any more: each
  keeps its place, taken by a working copy when one is found (`ImportWriter.replacement`: the same song in the library by
  `duplicateKey`, else for YouTube songs another upload via `youTubeCopy` in `youtube/replacement.ts`, sharing the blocked-song memo
  `ump.ytReplaced.v1`; at most `IMPORT_COPY_SEARCHES` = 10 searches per import), else shown unavailable with its title/artist
  (written with `restoreEntries`, `importEntries`). The import's message says how many were swapped / unavailable (logged under "import").
  AppData reloads playlists whenever the library changes, so imports show without a restart.
- **Sign in with Google for YouTube** (brought back from the `phase-3` branch; `GooglePlugin.java` with
  `play-services-auth` `AuthorizationClient`, scope `youtube.readonly`; consent shown through `WriteConsentActivity`,
  which forwards the result data; `backend/youtubeAccount.ts`; the "Your playlists" part of Settings › YouTube, one card with the API key part "Search and playback"). Google Play services
  keeps the token; only signed-in/name is stored. It needs the one-time Google Cloud setup in the YouTube guide's Part 4
  (Android OAuth client with package + signing SHA-1 in the same project, the user's Gmail as a test user). Search still
  uses the API key. Used only for the picked import of YouTube playlists and liked music (videos in the Music category).
- **Unified search** (`pages/Search.tsx` + `components/StreamingSearch.tsx`): the library results update as you type; Spotify
  and TIDAL (songs + albums) and YouTube (songs + albums, two searches of quota) are searched only for a submitted query (Search key
  or a recent search) and kept in module memory. "See all" and album cards open the Spotify/YouTube tab on those
  results via `showSpotify` / `showTidal` / `showYouTube` (they set the tab's memory), so nothing is searched again.
  Each service's results fold to one line (`components/ResultFold.tsx`: name + "20 songs · 8 playlists", closed for every new
  search, See all in the line once open); a service that found nothing is left out, a failed search shows "Couldn't search" with
  the reason inside, and one line says "Searching …" while services are still looking or "Nothing found on …" when none found
  anything. Your own library's results (Songs, Artists, Albums) are a folded "Your library" line too, at the top. Similar music on Search is a folded "Similar artists" line (`SimilarMusic folded`; open on artist pages).
- **Only set-up services show** (`components/useStreaming.ts` `useStreamingSetup`: YouTube = key saved, via
  `YouTubeSource.subscribe`; Spotify, TIDAL = signed in): their Search sections appear only once set up, without a restart.
  The menu has one **Streaming** button instead of a tab per service (`components/StreamingMenu.tsx`, `StreamingButton` in
  App.tsx; hidden on the computer, which has no services). It opens a sheet listing the services with a light each
  (`lightOf`: red = switched off, yellow = on but not set up, green = on and set up); the button's dot is the best of them
  (`overallLight`). Green opens the service's page; red/yellow open Settings scrolled to its card (`#service-<id>`). Once set up,
  each Settings card has an on/off switch (`backend/streamingSwitch.ts`, localStorage `ump.streamingOn.v1`, on by default):
  off hides the Search section (its light turns red) and skips TIDAL's automatic favourites import; the key/sign-in and saved songs stay.
  Off also **hides all of that service's songs** (provider id = service name) until it's switched back on, nothing deleted:
  `DeviceBackend.setHiddenProviders` (fed by `streamingOff()` in `backend/index.ts`) → `CatalogStore.setHiddenProviders`
  (library, search, albums/artists, liked albums), `likesView()` (Liked songs) and `PlaylistStore.setHiddenProviders`:
  their entries are left out of reads (positions keep the stored index), a playlist of only their songs is hidden, and
  `setEntries` / `restoreEntries` put the hidden entries back in their places (`withHidden`), so editing a playlist while
  a service is off keeps them. `PlayerController.setHiddenProviders` takes them out of the queue and leaves them out of
  Recently played. The switch stays visible while off, even if no longer set up, so it can be switched back on.
  `useStreamingSetup` = set up and on; `useStreamingConfigured` = set up.

- **First-run setup assistant** (phase 3; `setup/firstRun.ts`, `setup/SetupAssistant.tsx`, both editions): full-screen steps
  Welcome → Music on this phone (Allow access starts the first scan; refused → Open app settings / Add a folder later) →
  Background playback (battery exemption, with Xiaomi/Samsung hints; sets `ump.batteryAsked.v1` so the automatic ask doesn't
  repeat) → Look (`LookPicker`, shared with Settings › Look) → Add more music (the streaming services with their state, Set up
  opens their Settings card via `openServiceSettings`; own server/cloud → Settings › Sources, hidden in Tunebridge 2) → Done.
  Music and background steps only in the Android app. **Skip setup** at the top, Back on every step. Shown only on a new install:
  `detectFirstRun` runs first thing in `main.tsx`; any existing `ump.*` key marks an existing user (`ump.setupDone.v1` =
  `existing`), else it shows until finished/skipped (`done`/`skipped`). While it's pending the launch scan waits
  (`backend/index.ts`), so Android's music permission is asked from the Music step (or when the assistant closes).
  Settings › About Tunebridge › **Run the setup assistant** opens it again (`reopenSetup`).
- **Settings layout** (`components/Fold.tsx`, `SettingsView.tsx`): cards in groups (Library, Playback & sound, Streaming
  services, Scrobbling & stats, Backup & help), each a folding card: a header with the title and a one-line state ("Signed in
  as …", "Off", "Not set up") that opens/closes it. Until the user taps one, a card is closed when its service is off or not
  set up (`defaultOpen`; streaming cards via `ServiceFold`, whose on/off switch sits in the header, left of the arrow: the arrow is always last, so every card's and the Advanced group's arrows line up in one column in every look) and open otherwise; after
  that the choice is kept (localStorage `ump.settingsOpen.v1`, not in backups). The Streaming services cards and the Streaming menu sheet are in alphabetical order (Radio & Podcasts last in the sheet). **Open all / Close all** at the top. **Advanced** (`FoldGroup` in Fold.tsx, id `advanced`, closed until opened, remembered like a card, counts for Open all) sits last before About and holds Album art, Lyrics, Artist info, Background playback (phone), Storage and Error log; keys and IDs stay in their service cards. `openSettingsCard` opens the group first when the card asked for is inside it. Closed
  bodies are hidden, not unmounted, so forms and running checks keep their state. The Streaming sheet's yellow/red rows open
  the service's card before scrolling to it (`setFoldOpen`).
- **About Tunebridge** (`components/AboutCard.tsx`, last card in Settings › Backup & help, closed by default): the app's version and
  build (`DiagnosticsPlugin.info().app`, "2.0.07 (build 164)", split by `splitAppVersion`; "Computer version" without the native
  side) and edition (Tunebridge 2 personal when `YT_BACKGROUND`, else standard 1.x). Its header line shows the version.
- **In-app updates** (core `updates.ts`: `pickUpdate`, `UPDATE_REPO` = `TheGomTor/Tunebridge-releases`; `update/updates.ts`;
  `UpdatePlugin.java`; setup `docs/release/updates.md`): the code repo is private, so CI publishes every **main push** build (merges only,
  never test branches, pull requests or manual runs) as a release `build-<run>` with both editions' APKs and the newest CHANGELOG section in
  the public releases repo (secret `RELEASES_TOKEN`, a token that can only write there; missing = a warning, nothing published). The app
  reads `api.github.com/repos/<repo>/releases` without a token and offers the newest build above its own of its own edition (1.x → 1.x,
  Tunebridge 2 → 2.x); drafts, pre-releases and downloads not under `github.com/<repo>/releases/download/` are ignored. About Tunebridge ›
  **Check for updates** / **Update to X** (progress, What's new) and **Check at every start-up** (`ump.autoUpdate.v1`, on; last check
  `ump.updateCheckedAt.v1`): 20 s after every start-up (no daily limit since 1.4.06), a popup (`update/UpdatePrompt.tsx`, opened by `useAutoUpdateCheck` in
  App's Shell): the logo, "Update available", the version and size, What's new (the release notes through `ui/Markdown`), **Cancel**
  (skips that version: `ump.updateSkipped.v1`, only a newer build opens the popup again; About Tunebridge still offers it; Android
  back = Cancel) and **Update** (download progress in the popup, which closes when Android's installer opens). Install:
  "Install unknown apps" asked first (`canInstall`/`openInstallSettings`), then the plugin downloads to `cache/updates/` (https only,
  ≤200 MB, `progress` events) and hands the APK to Android's installer only if it's this package, newer than this build, the build offered
  and signed with the same key (`REQUEST_INSTALL_PACKAGES`). Logged under "update". Android always asks; nothing installs silently.
- **Setup guides** (`docs/guides/`: README index, youtube-setup, spotify-setup, tidal-setup, scrobbling-setup): written for non-technical
  people (numbered steps, exact button names, "What you should see now", "If something goes wrong"). Bundled with Vite
  `?raw` (`web/src/guides/guides.ts`) and shown by `pages/Guide.tsx` at `#/guide/<id>` with a tiny React Markdown reader
  (`ui/Markdown.tsx`: headings, lists with one sub-level, quotes, bold, code, links; no HTML strings). Code spans copy on
  tap; bold web addresses open in the browser. Opened from each Settings card ("Show me how") and the Streaming sheet.
  `web/test/guides.test.ts` checks the guides quote the app's package, signing SHA-1, redirect URIs and TIDAL scopes, so
  edit both together. The dashboard steps were written without access to the live sites; fix them if a user reports a
  different button name.

## Planned: phase 7 (agreed order, one chunk at a time, each its own branch and APK)
1. [done] Lyrics fixes: search and pick, add your own + share on LRCLIB, lyrics colours (see "Lyrics").
1b. [done] TIDAL songs through TIDAL's embed player with a Nostr key (Tunebridge 2 only, see "TIDAL embed").
2. [done] Radio: song on air + reconnect when a station drops (see "Radio & Podcasts").
3. [done] Artist page extras (see "Artist info").
4. [done] Visualizer (see "Visualizer").
5. [done] Similar music after a search (Deezer related artists; see "Similar music").
6. [done] SoundCloud via the website's public client ID, **Tunebridge 2 only**, Go+ songs skipped (see "SoundCloud").
7. Apple Music through Apple's official MusicKit (**Tunebridge 2 only**, after SoundCloud is tested): search, library and playlists,
   full songs for subscribers if MusicKit's player works in the WebView (tested first, like Spotify's in-app test). Needs an Apple
   Developer account ($99/year) for the MusicKit key; the user has an Apple Music subscription but not yet the developer account.
8. [dropped] Deezer: the test (branch `deezer-test`, not merged; Deezer sign-in in our WebView + Deezer's official widget player) got only
   30-second previews while signed in with Deezer Premium, so Deezer isn't built (the user's choice). Deezer's free API stays for Similar music.
Then more services (both editions, one chunk each): [done] Audius, [done] Mixcloud, [done] Emby, [done] Funkwhale.
Then performance: [done] saving the library (only what changed, see "No server on the phone"), [done] long lists (see "Long lists"), [done] YouTube quality test (the mini player gets 240p video, no audible difference, so nothing changed; the check stayed on branch `yt-quality`), [done] storage + battery (see "Storage" and "Quiet progress while out of sight").
Not doing: downloads through yt-dlp, Pandora (US only), getting full TIDAL songs by posing as TIDAL's own app, Amazon Music
(no public API or player; full songs would mean getting around its DRM).

## Planned: phase 3 (started: chunks in this order, each its own APK)
1. [done] First-run setup assistant (see "First-run setup assistant").
2. [done] Guided Spotify setup (see "Spotify": guided setup). 3. [done] Plain-language errors (see "Plain-language errors"). 4. [done] Advanced group in Settings (see "Settings layout"). Both editions; no screenshots in the guides for now.

Goal: setup that people who aren't technical can finish alone. Each person keeps using their **own** Spotify client ID and
Google/YouTube project (so no shared limits or keys inside the APK), and every step that needs a developer dashboard gets a
**step-by-step guide** written for non-technical people (short numbered steps, exact button names, a screenshot per step,
"what you should see now", common mistakes).
- **Guides:** done for YouTube, Spotify and TIDAL (see "Setup guides" above). Still open: background-playback for
  Xiaomi/Samsung battery settings, screenshots per step, and shareable links (GitHub Pages or a public repo) only if the
  user wants them, since the repo is private.
- **Spotify:** keep the existing official sign-in (PKCE); the client ID step becomes a guided screen: open the dashboard
  button → guide → paste field that checks the ID's format and says plainly what's wrong. Spell out that development mode
  only works for accounts added in the dashboard's User Management (max 25), and how to add someone.
- **YouTube (Sign in with Google is now in main, for picked import; the rest is on the `phase-3` branch):** offer **Sign in with Google** (OAuth through the system browser with PKCE; Google blocks WebView sign-in)
  using the person's own Google Cloud OAuth client, plus import of their YouTube playlists and liked videos (`LL`). Keep the
  API key as the simpler fallback for search only. The guide covers creating the project, enabling the YouTube Data API,
  the consent screen (adding themselves as a test user) and the Android OAuth client (package + signing SHA-1, shown in the
  app with a Copy button). Expect Google's "hasn't verified this app" screen; the guide shows what to tap.
- **Also (assumed, confirm before building):** a first-run setup assistant (music access → background playback → optional
  Spotify/YouTube, each skippable), technical settings (Subsonic, keys, IDs, battery details) under **Advanced**, and
  plain-language errors that say what to do next.
- **Not doing:** logging in to the Spotify/YouTube websites and reusing their session (against both services' terms,
  blocked by Google in WebViews, Spotify's web player needs DRM that WebViews lack, and it breaks with every site change).

## Planned: phase 4 (only if TIDAL grants full access)
Bring TIDAL back once TIDAL raises the developer app's access tier for full-length playback: set `TIDAL_ENABLED` to true,
put the TIDAL line back in `docs/guides/README.md`, remove the "paused" note from `tidal-setup.md`, and test on the phone
(sign-in, favourites import, search, full-length playback). Users sign out and in again after the update.
- **Option to try if TIDAL won't raise the tier: TIDAL Embeds** (being tested in Tunebridge 2, see "TIDAL embed") (TIDAL's official embeddable iframe player, like the YouTube
  IFrame player). It doesn't go through our developer app, so the access tier may not apply. Unknown: whether it plays full
  songs in the WebView (probably only when the user is signed in to TIDAL in that WebView, else previews), whether TIDAL
  allows that sign-in there, whether it reports the end of a song so the queue can move on, and what TIDAL's terms say about
  embeds in an app. First step: a test in Settings like Spotify's in-app test (sign in, play one song, log whether it plays
  past 30 s). Limits even if it works: its own visible player, so no EQ/crossfade through Web Audio.
  Not an option: the Web/iOS Player SDKs (same developer app and tier, so the same previews) or bypassing the tier or DRM.

## Planned: phase 5: Google Play release (not started; the user decides when, after testing this version)
Follow `docs/release/play-store.md` (personal developer account, worldwide; free, or paid per its Part 8). App changes to make then:
- Remove in-app updates from the Play build (`REQUEST_INSTALL_PACKAGES`, `UpdatePlugin`; Play updates the app itself and refuses
  apps that install other APKs).
- Remove `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` and the direct prompt (`PlaybackPlugin.requestUnrestrictedBattery`,
  `ump.batteryAsked.v1`); keep the App settings shortcut in Settings › Background playback.
- Play App Signing with the existing release key, so the SHA-1 (guides, `ANDROID_CERT_SHA1`, Spotify dashboard, Google
  Cloud Android client, YouTube key restrictions) and GitHub-APK updates keep working.
- No phone equalizer on YouTube songs (YouTube's rules forbid modifying its audio): drop `effectsTarget` for YouTube.
- YouTube Terms of Service link in Settings › YouTube; privacy policy and guides on a public page.
- Spotify: the user decides between its own queue (safe), mixing at their own risk, or no Spotify in the public build.
- Sign in with Google: Google's OAuth verification for `youtube.readonly`, or leave it out of the public build.
- Google Drive (`drive.readonly`, a restricted scope): Google's verification plus a paid security assessment, or leave Drive out
  of the public build.
- OneDrive: Microsoft's publisher verification (shows a verified name on the consent screen; work/school tenants may
  otherwise refuse unverified multitenant apps).
- If paid (guide Part 8): decide paid vs free with an unlock (Google Play Billing) before the first release, since a free
  app can't become paid; check Spotify's ban on commercial use and YouTube's on charging for its content first.

## Planned: phase 6: features from other music apps (one chunk at a time; each its own branch and APK, tested before the next)
Order agreed with the user; tick a chunk off once it's tested and merged.
1. [done] Play counts, skips + 1–5 star ratings (see "Play counts, skips and ratings").
2. [done] Lyrics: synced `.lrc` / embedded tags, missing ones from LRCLIB (not Musixmatch/Genius), shown in Now Playing.
3. [done] Smart playlists: rule-based lists (most played, not heard lately, added this month, genre, year).
4. [done] Backup/restore (playlists, likes, Removed, ratings, EQ presets, settings in one file) + M3U playlist import/export.
5. [done] Home-screen widget (cover, play/pause, next): see "Home-screen widgets".
6. [done] Queue tools + endless radio: see "Queue tools and endless radio" (the user picked only Save as playlist from the queue tools).
7. [done] Folder view (with excluded folders), genre and year browsing, multiple artists per song ("feat.").
   - 7a [done] Genres + Years tabs, several artists per song (see "Genres, years and several artists").
   - 7b [done] Folders tab + switched-off folders (see "Folders").
8. [done] Duplicate finder + batch tag editing (see "Duplicates and batch editing").
9. [done] Scrobbling to Last.fm and ListenBrainz + listening stats / yearly recap (see "Scrobbling and listening stats").
10. [done] Android Auto (see "Android Auto").
11. [done] Casting (Chromecast) for own and Subsonic songs (see "Casting").
12. [done] Internet radio (radio-browser.info) + podcasts (RSS): see "Radio & Podcasts".
13. Jellyfin + Plex.
   - 13a [done] Jellyfin (see "Jellyfin").
   - 13b [done] Plex (see "Plex").
14. Google Drive / OneDrive folders.
   - 14a [done] Google Drive (see "Google Drive").
   - 14b [done] OneDrive (see "OneDrive").
Play Store care (phase 5): radio/mixes stay to own and server songs (no Spotify/YouTube mixing), Drive sign-in needs Google's
verification, never offline downloads of Spotify/YouTube songs.

## Environment variables
See `.env.example`. Summary:

| Var | Default | Notes |
|---|---|---|
| `PORT`, `HOST` | `4000`, `127.0.0.1` | Vite proxies `/api` to `PORT` (or `API_URL`) |
| `ALLOWED_HOSTS` | unset | comma-separated extra names the server answers to (besides localhost, IP addresses and `HOST`); see "Request guard" |
| `MUSIC_DIR` | `~/Music` | scanned recursively; hidden dirs skipped |
| `DB_PATH` | `data/library.db` | `:memory:` allowed |
| `SCAN_ON_START` | `true` | refresh all providers at boot |
| `MOCK_STREAMING` | `false` | made-up demo songs, for tests/development only; when off, demo songs left from older versions are deleted at start-up (`purgeDemo` in app.ts) |
| `SUBSONIC_URL`, `SUBSONIC_USER`, `SUBSONIC_PASSWORD` | unset | all three required to enable |
| `SUBSONIC_TRANSCODE`, `SUBSONIC_MAX_BITRATE`, `SUBSONIC_MAX_TRACKS` | unset | optional |
| `FETCH_ARTWORK` | `true` | download covers for songs without art (MusicBrainz + Cover Art Archive) |
| `FETCH_LYRICS` | `true` | look up lyrics on LRCLIB for songs without their own |
| `FETCH_ARTIST_INFO` | `true` | artist pages: Wikipedia bio/photo, MusicBrainz facts and discography; Deezer similar artists |
| `WEB_DIST` | `packages/web/dist` | empty string disables static UI serving |

## API
`GET /api/tracks?q&source=all|local|streaming&provider&artist&album&limit&offset` ·
`GET /api/tracks/:id` · `GET|HEAD /api/tracks/:id/stream` (Range) · `GET /api/tracks/:id/artwork` ·
`GET /api/albums?q&artist&genre&yearFrom&yearTo&source&sort=name|recent&limit&offset` · `GET /api/artists?q&source&limit&offset` ·
`GET /api/artists/info?name` (→ `{status, info}`) · `GET /api/artists/similar?name` (→ `{status, info}`) · `GET /api/genres?q&source` · `GET /api/years?source` · `GET /api/folders?path` · `GET /api/folders/tracks?path` (→ `{tracks}`) ·
`GET /api/duplicates` (→ `{groups}`) · `POST /api/duplicates/merge` (`{merges: [{keep, remove}]}` → `{removed, playlists}`) · `GET /api/folders/all` (→ `{folders, excluded}`) · `PUT /api/folders/excluded` (`{path, excluded}`) · `GET /api/browse/songs?artist&genre&yearFrom&yearTo&source` (→ `{tracks}`) ·
`GET /api/providers` · `POST /api/providers/:id/refresh` · `POST /api/library/refresh[?wait=false]` · `GET /api/library/status` ·
`GET|POST /api/playlists` · `GET|PATCH|DELETE /api/playlists/:id` · `PUT|POST /api/playlists/:id/entries` (`{trackIds}`) ·
`DELETE /api/playlists/:id/entries/:position` · `POST /api/library/remove` (`{trackIds}`) · `GET /api/library/removed` ·
`POST /api/library/restore` (`{trackIds}` or `{all: true}`) · `POST /api/library/removed/delete` (`{trackIds}` or `{all: true}` → `{deleted, kept}`) ·
`POST /api/library/browse-ids` (`{kind: albums|artists, keys?, q?, source?}` → `{trackIds}`) ·
`GET|PUT|DELETE /api/tracks/:id/tags` (info + original / write `{title, artist, album}` / reset to original) ·
`GET /api/artwork/status` · `POST /api/artwork/fetch[?wait=false]` ·
`GET /api/backup` · `POST /api/backup/merge` (backup `data`) · `POST /api/m3u/export` (`{trackIds, name}` → .m3u8 text) · `POST /api/m3u/import` (`{text, name}`) · `POST /api/radio` (`{seeds, exclude, count}` → `{tracks}`) · `GET|POST /api/smart` · `GET|PUT|DELETE /api/smart/:id` (`{name, match, rules, limit, sort}`) · `GET /api/tracks/:id/lyrics` (`{lyrics, status: found|none|off|error}`) · `POST /api/stats` (`{trackIds}`) · `POST /api/stats/listen` (`{trackId, outcome: play|skip, info?: {startedAt, title, artist, album, durationSec}}`) · `GET /api/stats/listening?period=week|month|year|all` · `GET /api/stats/recap/:year` (→ `{recap}`) · `PUT /api/stats/rating` (`{trackId, rating}`) · `GET /api/tracks?sort=default|plays|rating|recent` ·
`GET /api/likes` · `GET /api/likes/songs` · `PUT /api/likes/tracks` (`{trackIds, liked}`) · `PUT /api/likes/tracks/restore` (`{tracks}`: undo an unlike) · `PUT /api/likes/albums` (`{album, artist, liked}`) · `PUT /api/likes/albums/remove` (`{keys}`) ·
`PUT /api/likes/albums/restore` (`{albums}`) · `PUT /api/playlists/:id/entries/restore` (`{entries: [{trackId, title, artist}]}`). Track ids contain `:`, so URL-encode them.

## Tests
- `core/test/queue.test.ts`: every queue state transition (repeat modes, shuffle invariants, remove/move edge cases).
- `server/test/library.test.ts`: real ffmpeg fixtures in all 5 formats, covering tags, artwork (embedded and folder),
  path fallback, incremental rescans, symlink loops, FTS ranking and escaping.
- `server/test/providers.test.ts`: Local/Mock/Subsonic adapters against `fake-subsonic.ts` (checks token auth).
- `server/test/api.test.ts`: Fastify `inject` integration covering Range streaming for each source type,
  mixed playlists, error mapping and SPA serving.
- `web/test/player.test.ts`: engine and controller with `FakeAudio`, covering gapless swap, auto-advance across
  sources, error skipping and persistence.
- `core/test/stats.test.ts` + `server/test/catalog-parity.test.ts` (stats sorts) + `web/test/player.test.ts` (play counting):
  Last.fm rule, skips, seeking, restarts; same order on both backends.
- `core/test/backup.test.ts`, `core/test/m3u.test.ts`, `server/test/backup.test.ts`, `web/test/device-backend.test.ts` (backup):
  merge rules (restoring twice adds nothing), settings, M3U parsing/matching/round trips with phone and server paths.
- `core/test/smart.test.ts`, `server/test/api.test.ts` + `web/test/device-backend.test.ts` (smart): every rule, any/all, limits,
  the daily shuffle, ready-made lists, edits and deletes on both backends.
- `core/test/lyrics.test.ts`, `server/test/lyrics.test.ts`, `web/test/device-backend.test.ts` (lyrics): LRC parsing, LRCLIB
  matching, title cleanup, file lyrics first, caching and the off switch.
- `core/test/podcast.test.ts` + `web/test/player.test.ts` (Radio & Podcasts): feed and search parsing, stations, where you stopped,
  new episodes, episode resume, stations never counted.
- `core/test/radio.test.ts`, `web/test/player.test.ts` (endless radio), `server/test/api.test.ts` + `web/test/device-backend.test.ts`
  (radio): similarity order, skipped songs left out, favourites preferred, top-up timing, ended queue, repeat.
- `core/test/browse.test.ts`, `server/test/api.test.ts`, `web/test/device-backend.test.ts` (browse): artist splitting
  (feat., ";", known names), per-artist counts, genres, decades/years, year and genre filters on both backends.
- `core/test/folders.test.ts`, `server/test/api.test.ts`, `web/test/device-backend.test.ts` (folders): browsing levels, recording folders and the hide-recordings switch,
  folder spelling, switched-off folders hidden from every read and kept across restarts, the top folder refused.
- `core/test/duplicates.test.ts`, `server/test/duplicates.test.ts`, `web/test/device-backend.test.ts` (duplicates): matching,
  keep order, merging playlists/likes/counts on both backends, batch editing with one access request.
- `core/test/listening.test.ts`, `core/test/scrobble.test.ts`, `server/test/listening.test.ts`, `web/test/device-backend.test.ts`
  (scrobbling): stats periods/ranking/artist splitting, recaps, Last.fm signing and requests, ListenBrainz payloads, batching,
  retries and sign-outs, offline queue, secrets only in the keystore.
- `web/test/spotify-web.test.ts`: Spotify Web Playback SDK adapter with a fake SDK (device play request, state, seek, volume, end,
  DRM/permission/Premium errors, the in-app test, Tunebridge 2's resume after a call).
- `core/test/youtube-replacement.test.ts`, `web/test/player.test.ts`, `web/test/device-backend.test.ts` (blocked YouTube songs): picking
  another copy, playing it in place, swapping it into the library, likes and playlists.
- `web/test/player.test.ts` (casting): hand-over at the same spot, skipping songs the device can't play, back to the phone paused.
- `web/test/car.test.ts` + `web/test/player.test.ts` (in the car): Android Auto lists, tap resolution, now playing, YouTube skipped.
- `web/test/device-backend.test.ts` (added folders): folder songs join the phone music with covers and stream URLs, a file
  MediaStore also lists stays once, folders read without the music permission, add/remove and rescan.
- `web/test/removed-auto.test.ts`, `web/test/device-backend.test.ts`, `server/test/api.test.ts` (deleting removed songs): phone
  files after consent, refused ones kept, tombstones never come back, the 7-day pick.
- `core/test/jellyfin.test.ts`, `web/test/device-backend.test.ts` (Jellyfin, against `web/test/fake-jellyfin.ts`): address cleanup,
  sign-in with only the token kept, paging, song fields, Range streaming, restart, sign-out, outage keeps songs, backups without the token.
- `core/test/jellyfin.test.ts` + `web/test/device-backend.test.ts` (Emby, `startFakeJellyfin({emby: true})`): the /emby address, its own
  token, X-Emby-Token, streaming and covers under /emby, sign-out, a Jellyfin server sent to the Jellyfin card.
- `core/test/funkwhale.test.ts`, `web/test/device-backend.test.ts` (Funkwhale, against `web/test/fake-funkwhale.ts`): address
  cleanup, sign-in page with PKCE, artist credits old and new, browser sign-in round trip, tokens only in the keystore, paging, favourites
  without duplicates, Range streaming with the listen token, refresh after a restart, one app registration, cancelled/mismatched
  sign-in, an ended sign-in keeps the songs, sign-out.
- `core/test/plex.test.ts`, `web/test/device-backend.test.ts` (Plex, against `web/test/fake-plex.ts`): code sign-in, tokens only in
  the keystore, address order, library switches, Range streaming, restart, unreachable server keeps songs, expired code, sign-out.
- `core/test/drive.test.ts`, `web/test/device-backend.test.ts` (Google Drive, against `web/test/fake-drive.ts`): audio detection, tag
  fallbacks, browsing and paging, nested and looping folders, rescans read only changed files, unreadable files retried, API off,
  sign-out and removing the last folder drop the songs.
- `core/test/onedrive.test.ts`, `web/test/device-backend.test.ts` (OneDrive, against `web/test/fake-onedrive.ts`): ids,
  shortcuts to shared folders, paging, browser sign-in result, account name, cancelled sign-in, no registration, an ended
  sign-in keeps the songs, sign-out; `web/test/guides.test.ts` checks the Java redirect/scopes match core and the guide.
- `core/test/artistInfo.test.ts`, `server/test/artist-info.test.ts`, `web/test/device-backend.test.ts` (artist info): exact-name
  matching, facts/members/genres, studio releases only, paging, Wikipedia direct or via Wikidata, disambiguation, 30-day cache,
  off/Wi-Fi only, older copy when offline.
- `core/test/similar.test.ts`, `server/test/artist-info.test.ts`, `web/test/device-backend.test.ts` (similar music): exact-name
  match, mixing top songs, Deezer errors, cache, off/Wi-Fi only.
- `core/test/genreTag.test.ts`, `core/test/genreLookup.test.ts`, `web/test/device-backend.test.ts` (genres): ID3v1 numbers, lookup keys,
  album then song matching on Deezer, the catalog fill, phone files read once, online lookups remembered, off with Artist info.
- `core/test/audius.test.ts`, `web/test/device-backend.test.ts` (Audius): gated/unstreamable songs left out, paging, playlists with
  left-out counts, errors, stream address through the proxy, saved songs keep their cover, off when not wanted.
- `core/test/mixcloud.test.ts`, `web/test/mixcloud.test.ts`, `web/test/device-backend.test.ts` (Mixcloud): ids from keys, Select left
  out, search/paging/DJs, errors, widget address; the widget player's handshake, play, resume seek, progress, end, early end, load
  timeout and foreign messages; saving with cover, off when not wanted.
- `core/test/soundcloud.test.ts`, `web/test/device-backend.test.ts` (SoundCloud): client ID found in the site's scripts and again
  when refused, Go+/previews/opus-only left out, playlists with bare song ids in order, profile links and likes paging, saved
  songs keep their cover, stream address, picked profile import, off in 1.x.
- `web/test/visualizer.test.ts` + `web/test/sound.test.ts` (visualizer): bar spacing, bass, decay, saved style; routing only while
  it shows, nothing for other origins.
- `core/test/storage.test.ts`, `web/test/device-backend.test.ts` (storage), `web/test/player.test.ts` (quiet progress): grouping,
  sizes, caches vs fixes, the tidy-up plan, unused covers and lookups dropped, weekly gating, progress at most every 5 s while hidden.
- `core/test/plainError.test.ts`: status wordings, sign-in/outage/not-found/limit/network sentences and fixes, plain messages kept,
  song failures by source, a service's own reason kept.
- `core/test/sharedPlaylist.test.ts`, `web/test/shared-playlists.test.ts` (shared playlists, two phones on a fake Drive): merging in
  time order, markers for removed places, clocks out of step, edits as changes, broken files, links, share/join/edit at once/rename,
  own files matched by title, restart, leave, offline edits kept.
- `web/test/youtube-account.test.ts` (import): a playlist with removed, deleted and blocked songs imports; copies from the library or
  YouTube take their place, the rest show unavailable, no repeat search at the next update.
- `web/test/setup-assistant.test.ts`: the assistant shows only on a new install; existing data marks an existing user.
- `web/test/device-backend.test.ts` (covers) + `web/test/pick-image.test.ts`: cover written and shown from the file, new address per
  change, kept across a restart, reset, refusal, other songs of the album unchanged; picture size.
- `web/test/themes.test.ts`: default look, broken settings, Automatic, applying at once, in backups.
- `web/test/about.test.ts`: version split and edition name.
- `web/test/fold.test.ts`: Settings cards follow their default until tapped, then remember it.
- `web/test/home-widget.test.ts`: what the home-screen widget shows (song, playing, like, progress, colour).
- `web/test/sound.test.ts` / `core/test/sound.test.ts`: crossfade, album gapless, routing, ReplayGain, speed, skip silence,
  sleep timer; presets and settings normalisation.

## Conventions
- **Security rules** (from the December 2026 vulnerability test): no source maps in builds (`sourcemap: false` in
  `packages/web/vite.config.ts`; the APKs are public). **Request guard** (`server/src/requestGuard.ts`): the computer
  server answers only requests addressed to localhost, an IP address, `HOST` or `ALLOWED_HOSTS` (421 otherwise, against
  DNS rebinding), and refuses changes (not GET/HEAD/OPTIONS) whose `Origin` differs from `Host`, is `null`, or that the
  browser marks `Sec-Fetch-Site: cross-site` (403). Widget and car intents to the exported main screen carry a per-install
  key (`IntentGuard.java`, prefs `intent_guard`, not in Android backup); without it their actions are ignored. The
  FileProvider shares only `cache/logs/`, `cache/updates/` and Capacitor's capture folder. OneDrive ids may not start
  with "." or contain "..". `scrub()` also hides camelCase JSON secrets, header values (`X-…-Token: …`), `client_id`,
  `track_authorization`, `nsec1…` keys and 64-hex secrets. npm `overrides` pin patched `tar` and `uuid`.
- `CHANGELOG.md` lists 1.x versions (first main build with a change). Add a section for each merge to main.
- TypeScript everywhere, ESM, no build step for server/core (tsx/Vite/Vitest consume TS sources directly).
- Never put credentials in `packages/web` or in API responses. `api.test.ts` asserts the Subsonic password never leaks.
- Keep `core` free of I/O and DOM so it stays trivially testable.
- `node:sqlite` on Node 22 cuts TEXT read back at the first NUL (writes and `WHERE x = ?` keep the whole string). Keys
  with a NUL separator (core `albumKey`) must be rebuilt from their parts after a read, never taken from a row (`likes.ts`).
- TIDAL `auth` 0.10.1: `finalizeLogin` takes the **whole** return URI (it sends the part before `?` as `redirect_uri`);
  newer SDK versions take only the query. Passing only the query made TIDAL refuse the token swap ("UnexpectedError").
  Check the SDK version's sources (Maven Central `-sources.jar`) before changing auth calls, not the GitHub main branch.
- Android plugins: read numbers from JS with `call.getData().optLong/optDouble`, not `call.getLong`, which returns the
  default for any number JSON parsed as an Integer (that once made every Spotify seek restart the song).
