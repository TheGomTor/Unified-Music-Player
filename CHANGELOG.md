# Tunebridge 1.x — changelog

Each version is the first normal build from `main` that had the change (test APKs from feature branches are left
out). The version is set by the build number: **1.0.N** = build N (up to #101), **1.1.N** = builds #102–105,
**1.2.NN** = build − 106 (1.2.00 = build #106). Tunebridge 2 (personal edition) gets the same changes; it isn't
listed here. Newest first. Features and notable fixes only.

## 1.4.16 (build #322)
- **Libre.fm sign-in, step by step**: the scrobbling guide and Settings › Scrobbling › Libre.fm now walk through it in numbered steps, including what to do when it says Tunebridge isn't allowed yet.

## 1.4.14 (build #320)
- **Smart shuffle**: every Shuffle gives a new order, spread out so songs by the same artist or from the same album don't come right after each other, with recently played songs at the end and a start on a song you haven't just heard. Shuffle and Play in Library › Songs and Home's Shuffle now use all your songs, not just the first 200 (or 1,000) in A–Z order.

## 1.4.12 (build #318)
- **Folders**: Google Drive and OneDrive folders now show in Library › Folders. Once a cloud has songs, Folders opens on "On this phone", "Google Drive" and "OneDrive", each with its folders inside, with Play and Shuffle at every level.

## 1.4.10 (build #316)
- **Importing playlists**: a song that's hidden in Tunebridge (removed, deleted for good, or blocked on YouTube) no longer stops the whole playlist. It keeps its place, taken by a working copy when one is found (the same song in your library, else another YouTube upload), otherwise shown as unavailable. The message after importing says how many were swapped or unavailable.

## 1.4.08 (build #314)
- **Shared playlists**: several Tunebridge users edit one playlist together. Playlist › Edit › **Share with others** puts it in a Google Drive folder and gives you a link to send; others join with Library › Playlists › **Join a shared playlist**. Everyone can add, remove, reorder and rename; changes sync when the app opens, every 2 minutes and with **Sync now**, and edits made at the same time never overwrite each other. Streaming songs play for everyone; your own files play for others who have the same song. Needs Google sign-in with full Drive access and every member on the Google Cloud project's test users (Google Drive guide, Part 3).

## 1.4.06 (build #312)
- Updates: Tunebridge now looks for a new version 20 s after every start-up, not just once a day, so builds released the same day show the update popup too. The switch in About Tunebridge is now called **Check at every start-up**. A version you cancelled still doesn't pop up again.

## 1.4.05 (build #311)
- Radio stations load more reliably: Tunebridge also tries the station list's newer servers, learns its current server list, and tries the server that worked last first.

## 1.4.03 (build #309)
- The error log's library note now says how many songs are in your library (the same number as Home) and why any others are hidden (removed, switched-off folders, voice notes, switched-off services).

## 1.4.01 (build #307)
- SoundCloud profile import now accepts Share links from the SoundCloud app (on.soundcloud.com/…), not only soundcloud.com/your-name.

## 1.3.99 (build #305)
- When a song fails to play, the error log now also shows the player's own reason, where it stopped and the file type.

## 1.3.97 (build #303)
- **Change a song's cover**: Edit info › Change cover… puts a picture from the phone into the music file (only that song; Android asks first). Original cover puts the old one back.
- Fixed: saving song info failed for M4A files holding Opus, AC-3 or FLAC sound ("Integer.intValue()" error).
- Fixed: skipping a YouTube song while the next one was loading could leave two songs playing at once.

## 1.3.94 (build #300)
- Settings: **Google Drive** and **OneDrive** moved from Streaming services to **Library**, right after Sources, since they hold your own files.
- The Drive guide's fix for "The Google Drive API isn't turned on" now says to tap **Add a folder** again once it's on.

## 1.3.92 (build #298)
- **Blocked YouTube songs**: when the uploader doesn't let a video play outside YouTube (or it was removed), Tunebridge looks once for another upload of the same song and plays that instead; it also takes the blocked one's place in your library, likes and playlists.

## 1.3.90 (build #296)
- **Security fixes** from a vulnerability test: the APKs no longer include the app's source code; the computer version only answers requests sent to its own address and refuses changes from other websites; the error log hides more kinds of keys and tokens; other apps can no longer send widget or car buttons to Tunebridge; file sharing is limited to logs and updates; updated build tools with known issues.
- Tunebridge 2: the Google Drive card is shown again.

## 1.3.87 (build #293)
- **Update popup**: when a newer version is out, a popup shows the version, its size and what's new, with **Cancel** (skips that version until a newer one) and **Update** (downloads with progress, then Android's installer). Settings › About Tunebridge still offers a skipped version.

## 1.3.85 (build #291)
- **Logo and accent colours** in Settings › Look: pick the logo's colour (Match the look, or Sunset, Purple, Blue, Teal, Green, Orange, Red, Pink, Gold) for the app and the start-up screen, optionally also the home-screen icon (changes when you leave the app; some launchers make you add the icon again), and an accent colour for buttons and highlights (From the song's cover, as before, or a fixed colour).

## 1.3.83 (build #289)
- Fixed: the **Liked albums** heading sat lower than its Select and Unlike all buttons; they now line up.

## 1.3.81 (build #287)
- The **Liked songs** heart now takes its colour from the current song's cover, like the rest of the app (stays purple in Neon Aurora).

## 1.3.79 (build #285)
- **Liked songs** has a new picture: a neon heart, in Library › Liked and at the top of the Liked songs page.

## 1.3.77 (build #283)
- **Genres for songs without one**: phone songs read their genre from the file when Android's index has none (some phones, e.g. Xiaomi, leave it empty; numbered genres like "(17)" become "Rock"), and songs still without one, mostly streaming songs, get their album's genre from Deezer. Nothing in your files changes; follows Settings › Artist info (off / Wi-Fi only). Library › Genres, smart playlists and endless radio use them.

## 1.3.75 (build #281)
- Search: your own library's results are one closed line too ("Your library · 37 songs · 3 artists · 1 album"); tap to open.

## 1.3.73 (build #279)
- **Search** is tidier: each streaming service that found something is one closed line ("Audius · 7 songs · 1 playlist");
  tap it to see the results. Services that found nothing are left out; Similar artists folds the same way.
- Settings: every card's arrow lines up in one column (on/off switches sit left of it).

## 1.3.69 (build #275)
- About Tunebridge: **Check for updates** and **Update** are clear coloured buttons now (they looked like plain text).

## 1.3.67 (build #273)
- **In-app updates**: Settings › About Tunebridge › **Check for updates** / **Update to X**, and a daily check by itself (switch
  "Check once a day by itself"). Each edition updates only to its own newer builds from main, published to the public
  Tunebridge-releases repo; Android's installer always asks, and only an APK of this app signed with the same key is offered.
- README rewritten for the phone app and both editions; a README for the releases repo.

## 1.3.65 (build #271)
- Every build also makes a signed App Bundle (.aab) for Google Play, for both editions (only the 1.x one is meant for Play).

## 1.3.63 (build #269)
- Android's own cloud backup leaves out sign-in files that only work on this phone, per-phone lists, crash notes and caches.
- After a phone scan, Removed entries whose song number now belongs to another song are dropped (that song shows again; nothing deleted).
- In-app browser: links to other apps (mail, phone, Play Store) open only when tapped; pages can't open apps by redirecting.
- Casting server: at most 8 requests at once, oversized requests refused, idle connections closed after 15 s.
- Error log: keys and tokens written as JSON are removed too.

## 1.3.61 (build #267)
- Fixed: restoring a backup on another phone could attach likes, play counts, playlist places and Removed to the wrong phone songs (Android numbers songs differently on each phone). Phone songs are now matched by title and artist; ones not on this phone show as unavailable. Restored Removed songs start their 7 days again.
- Fixed: a phone file is only deleted for good while it's still the song that was removed.
- Auto delete now asks in Tunebridge before deleting files from added folders (Android doesn't ask for those).
- Fixed: a phone scan that suddenly found no songs (or under half) dropped them and reset "Recently added"; the previous list is now kept until the next scan agrees.

## 1.3.59 (build #265)
- Settings: a closed **Advanced** group near the bottom holds Album art, Lyrics, Artist info, Background playback, Storage and Error log, so everyday settings stay up front. Links to those cards open the group by themselves.

## 1.3.57 (build #263)
- **Plain-language errors**: messages on screen say what happened and what to do (e.g. "Your Jellyfin sign-in has ended… Sign in again in Settings", "Can't reach Deezer right now") instead of codes like "HTTP 401"; a **Sign in again** button opens the right Settings card. The exact message still goes in the error log.
- Songs that fail to play say why, by source (phone file moved or unsupported, own server unreachable, streaming service wouldn't play it, station not broadcasting).
- Fixed: tapping a service in the Streaming sheet while Settings was already open didn't open its card.

## 1.3.55 (build #261)
- **Guided Spotify setup**: until you're signed in, Settings › Spotify shows four numbered steps (open the dashboard, create the app with Copy buttons for the Redirect URI, package and SHA1, paste the Client ID, sign in). The Client ID is checked as you paste, with plain messages; finished steps tick off and fold away.
- Spotify: an account that isn't in the app's User Management now gets plain steps to add it instead of "Spotify refused".
- **Scrobbling**: ListenBrainz first (free, recommended), **Libre.fm** added (free, sign in on Libre.fm's page, nothing to copy), Last.fm marked "Needs Last.fm Pro" (its API keys need Pro since December 2026). The scrobbling guide is rewritten to match.

## 1.3.52 (build #258)
- **First-run setup assistant** on a new install: Welcome, music access, background playback, look, more music, done; each step skippable, with Skip setup at the top. Existing users don't see it; Settings › About Tunebridge › Run the setup assistant opens it again.
- Fixed: the yellow "not set up" dot in the Streaming sheet stays a dot.

## 1.3.49 (build #255)
- **Storage** (Settings › Backup & help › Storage): what Tunebridge keeps on the phone, by group, with the total; **Clear caches**
  (lyrics and artist info found online; your lyrics fixes stay) and **Tidy up now**.
- A weekly tidy-up drops lyrics, artist info and downloaded covers of songs no longer anywhere in Tunebridge.
- Battery: with the screen off or another app in front, the player no longer redraws its screen several times a second.

## 1.3.46 (build #252)
- **Funkwhale** (Settings › Streaming services › Funkwhale): sign in on your server's own page in the browser (no password in
  the app); your songs, followed libraries and favourites join the library, stream in original quality and can be cast.
- **Links open inside Tunebridge**: links to other sites (guides, artist pages, set-up steps) open in a page over the app, with
  "Open in browser" if needed, so the music keeps playing. Sign-ins still use your browser.
- In-app Spotify now notes in the error log when Spotify pauses by itself or goes offline.
- Fixed: Mixcloud mixes no longer look up lyrics (LRCLIB refused them); the Lyrics button is hidden for mixes.

## 1.3.42 (build #248)
- Fixed: a TIDAL or Spotify song still in the queue after the app was closed came back without its cover.

## 1.3.39 (build #245)
- **Emby**: sign in to your Emby server in Settings › Streaming services › Emby (like Jellyfin: the password is sent once, only the sign-in is kept). Its music joins your library, streams in original quality and can be cast. An address that only answers under /emby is found by itself.

## 1.3.37 (build #243)
- **Mixcloud**: search DJ mixes and radio shows (Mixes / DJs & shows), open a DJ's uploads, a Mixcloud section in Search. Mixes play through Mixcloud's own player out of sight (cover shows, seeking works), resume where you stopped, count in your stats and aren't scrobbled. Like, add to playlists and save them like other songs.
- Now Playing's Sound sheet only shows crossfade and the EQ where they reach the song (crossfade: your own songs and Spotify inside Tunebridge; hidden for YouTube, TIDAL and Mixcloud).

## 1.3.35 (build #241)
- **Audius**: search songs, playlists and artists (Streaming › Audius and in Search), save and like them, and play full songs in
  Tunebridge's own player (seeking, EQ, crossfade, visualizer). Free, nothing to set up; locked songs are left out.
- Streaming services in Settings and the Streaming menu are in alphabetical order.
- Long song lists (Songs, Liked, big playlists and albums) only draw the rows on screen, so they open and scroll quickly.
- TIDAL (Tunebridge 2): the next TIDAL song loads ahead in a hidden player so it starts sooner; TIDAL search shows songs first
  and needs one request less. Each TIDAL start time goes in the error log.
- Covers of the playing and next song are fetched early, so Now Playing shows them at once.

## 1.3.30 (build #236)
- SoundCloud (Tunebridge 2 only): songs SoundCloud now sends only as AAC play again, in the app's own player (EQ, crossfade, visualizer and skipping forward work). The error log says at which step a SoundCloud song failed.

## 1.3.20 (build #226)
- Settings: the two YouTube cards are one **YouTube** card, with **Search and playback** (API key) and **Your playlists**
  (Sign in with Google, Choose what to import); its line shows both, e.g. "API key saved · Signed in as …".

## 1.3.18 (build #224)
- **Faster library saving on the phone**: the library is saved one source at a time, and only the sources that changed (liking a
  YouTube song no longer re-saves every song; a rescan that finds nothing new saves nothing). Moved over by itself at the first start.
- Settings › Error log also keeps a few notes (marked Info), e.g. how long loading and saving the library took.
- Fixed (Tunebridge 2): SoundCloud search failing with "Couldn't find SoundCloud's client ID": the site is read as a desktop
  browser and the ID is looked for in more places.

## 1.3.15 (build #221)
- Fixed: the song you closed the app on, if stored on the phone, failed and was skipped at start-up. It now waits until the library has loaded.

## 1.3.10 (build #216)
- Internal: groundwork for SoundCloud, which is only in Tunebridge 2 (search, playlists, artists, profile import, free full songs in Tunebridge's own player). Nothing changes in 1.x.

## 1.3.08 (build #214)
- **Similar music**: "Fans also like" artists and their popular songs (from Deezer) after a search and on artist pages; tapping one searches for it. Follows the Artist info switch.

## 1.3.06 (build #212)
- **Visualizer** in Now Playing: Bars, Ring, Wave or Glow that move with the music, for your own phone, folder and cloud
  songs. It only runs while it's on screen.

## 1.3.04 (build #210)
- **Artist pages**: a short bio and photo from Wikipedia, facts (origin, years active, genres, members) and the full
  discography from MusicBrainz, with albums you own marked and a tap to search for the rest. Settings › Artist info turns
  it off or to Wi-Fi only.

## 1.3.02 (build #208)
- **Radio: song on air**: stations that send it show the song playing now (Now Playing with an "On air" tag, mini player,
  lock screen, widget, car); a station's ⋯ menu › **Played on this station** lists the last 20 songs heard there, each
  with a search.
- Radio stations that drop **reconnect by themselves** for about a minute instead of the queue moving on.

## 1.2.98 (build #204)
- **Neon Aurora** look (Settings › Look): navy aurora background, purple–blue gradient buttons, glowing play button,
  fixed purple + cyan highlights.
- **Fixing lyrics**: "Wrong lyrics?" searches LRCLIB and lets you pick the right ones (kept for that song), "Add
  lyrics" takes pasted text or a .lrc/.txt file, optionally shared on LRCLIB for everyone; lyric colours (follow the
  look, Karaoke, Paper, Neon, Sunset).
- Songs that can't jump within the song show progress without a draggable bar.

## 1.2.89 (build #195)
- Fixed: Now Playing's Up next repeated the current song (with a YouTube video showing, it was all that fit).

## 1.2.87 (build #193)
- **Looks** (Settings › Look): pick Classic, Aurora Glass, Studio, Daylight (light) or Vinyl; applies at once, keeps
  the cover accent colour and is kept in backups. **Automatic** uses Daylight while the phone is in light mode.
- Fixed: a selected button (e.g. Lyrics) could look washed out after tapping it.

## 1.2.84 (build #190)
- **OneDrive** (Settings › Streaming services › OneDrive): sign in with a personal or work/school Microsoft account and
  play the music in the OneDrive folders you pick, streamed from OneDrive. Sign-in is switched on once the app's
  Microsoft registration is added (OneDrive guide, Part 2).
- Google Drive and OneDrive share one Settings card and folder picker.

## 1.2.82 (build #188)
- **Google Drive** (Settings › Streaming services › Google Drive): play the music in the Drive folders you pick
  (My Drive or Shared with me), streamed from Drive, with tags and covers read from the files.

## 1.2.80 (build #186)
- **Plex** (Settings › Streaming services › Plex): sign in with a code at plex.tv/link, pick your servers' music
  libraries; songs stream from the server at home or away (Remote Access) and can be cast.

## 1.2.78 (build #184)
- **Jellyfin** (Settings › Streaming services › Jellyfin): sign in to your server; its songs join the library, stream
  in original quality and can be cast.

## 1.2.76 (build #182)
- **Hide voice notes and recordings** (Settings › Music folders, on by default): WhatsApp voice notes, voice and call
  recordings and Zoom/Teams/Meet audio are hidden from the library, unavailable in playlists and taken out of the queue.
- **Add music folders by hand** (Settings › Sources › Add a folder), scanned with their tags and covers.
- Phone songs with no cover now get one downloaded (a cover check that got no answer no longer counts as a cover).
- **YouTube albums and playlists load every song** (up to 5,000), also when imported from your account.
- A **liked YouTube album catches up** when opened from YouTube: new songs added, dropped ones removed.
- Radio & Podcasts: **Copy stream address** in a station's or episode's menu; every station starts at what's on now.
- Streaming sheet: Radio & Podcasts row lines up with the other services.

## 1.2.67 (build #173)
- **Library › Removed: Select, Delete and Delete all** (phone files deleted after Android asks), plus **auto delete**
  of songs removed more than 7 days ago (Settings › Removed songs, on by default).
- Radio always plays what's on now instead of carrying on from where it was paused.

## 1.2.63 (build #169)
- **About Tunebridge** card in Settings with the version and edition.
- Spotify import skips playlists Spotify won't share instead of stopping the whole import.

## 1.2.57 (build #163)
- **Radio & Podcasts**: internet radio (search, popular by country, genres, Your stations) and podcasts (search,
  follow, new episodes, carries on where you stopped).

## 1.2.55 (build #161)
- **Casting** to Chromecast, Google/Nest speakers and TVs for your own and Subsonic songs.

## 1.2.53 (build #159)
- Builds now come in two editions; 1.x keeps YouTube's rules (Tunebridge 2 is the personal edition).

## 1.2.49 (build #155)
- **Android Auto**: Recently played, Playlists and Liked songs on the car screen, with car controls.
- **YouTube video plays in the mini player's cover square**; the floating video box was removed.

## 1.2.46 (build #152)
- Two-sided crossfade between your songs and Spotify playing inside Tunebridge.

## 1.2.44 (build #150)
- The "Connect the Spotify app" button was removed (the connection is made by itself).

## 1.2.41 (build #147)
- **Scrobbling** to Last.fm and ListenBrainz (offline plays sent later).
- **Your stats** (top songs, artists, albums, genres, listening time) and a **yearly recap**.
- **Play Spotify inside Tunebridge (test)**: Spotify songs without the Spotify app (Premium, after a built-in test).
- **Settings in groups of folding cards**, with Open all / Close all.

## 1.2.36 (build #142)
- **Find duplicates**: keep the best copy, moving playlist places, likes and play counts to it.
- **Batch Edit info**: change the artist/album of several songs at once.

## 1.2.33 (build #139)
- **Library › Folders**, and **Settings › Music folders** to switch folders off.

## 1.2.31 (build #137)
- **Library › Genres and Years** tabs; songs with several artists ("feat.", "A; B") count under each artist.

## 1.2.29 (build #135)
- Queue **Save as playlist** and **Endless** radio from your library.

## 1.2.27 (build #133)
- **Home-screen widgets** (small, wide, large).

## 1.2.24 (build #130)
- **Backup and restore** in one file (merges, never replaces), plus **M3U playlist import/export**.

## 1.2.22 (build #128)
- **Smart playlists** (rules on plays, ratings, dates, genre, artist, album, year), four ready-made.

## 1.2.20 (build #126)
- **Lyrics** in Now Playing: from the song's file or .lrc, else LRCLIB; synced lines follow the song.

## 1.2.18 (build #124)
- **Play counts, skips and 1–5 star ratings**; Songs sort by most played, highest rated, recently played.

## 1.2.12 (build #118)
- **Error log** (Settings › Error log): share or copy it; crashes and failed songs are recorded.

## 1.2.09 (build #115)
- **Phone equalizer for Spotify and YouTube songs**; your songs fade out/in around them (crossfade).
- Fix: no more endless loading spinner when Spotify or YouTube already plays.

## 1.2.05 (build #111)
- The APK file is named after the app (`Tunebridge-<version>.apk`).

## 1.2.03 (build #109)
- Fix: a second Spotify connect waits for the first instead of failing.

## 1.2.01 (build #107)
- **Pick which Spotify and YouTube playlists to import** (nothing automatic); imported playlists get a Spotify/YouTube
  mark and **Update from Spotify/YouTube**. **Sign in with Google** for your YouTube playlists and liked music.
- The demo stream was removed. Version numbers move to 1.2.NN.

## 1.1.105 (build #105)
- The Spotify step-by-step guide button always shows in Settings.

## 1.1.103 (build #103)
- **Clear** for Recently added on Home (just the list, or also remove its songs). Version numbers move to 1.1.

## 1.0.97 (build #97)
- **TIDAL paused** until TIDAL allows full-length playback (it only gives this app 30-second previews).
- TIDAL fixes: sign-in permissions, search, favourites import, stereo quality, and the reason a song fails.
- Player notices show on top of Now Playing.

## 1.0.87 (build #87)
- **Step-by-step setup guides** in the app for YouTube, Spotify and TIDAL.

## 1.0.85 (build #85)
- **One Streaming button** with status lights (green/yellow/red) instead of a tab per service.

## 1.0.83 (build #83)
- A switched-off streaming service's songs, albums and playlists are hidden until it's switched back on.

## 1.0.81 (build #81)
- **TIDAL**: sign-in, search, likes, playlists, favourites import and playback.

## 1.0.78 (build #78)
- **On/off switches** for set-up streaming services.

## 1.0.76 (build #76)
- Songs that fail right after start-up are skipped without a warning.

## 1.0.74 (build #74)
- The start-up screen stays for 5 seconds.

## 1.0.72 (build #72)
- **Start-up screen** with the name and "Bridging all your music"; app name above page titles.

## 1.0.70 (build #70)
- **Closing the app stops the music** (back on the first screen, or swiping it away).

## 1.0.68 (build #68)
- YouTube albums in Search.

## 1.0.66 (build #66)
- **Renamed to Tunebridge.**

## 1.0.64 (build #64)
- YouTube and Spotify show in the menu and Search only once they're set up.

## 1.0.62 (build #62)
- The Sound sheet shows only the options that work for the playing song.

## 1.0.59 (build #59)
- **Android back** goes back through pages and closes overlays.

## 1.0.57 (build #57)
- **Unified search** across your library, Spotify and YouTube.

## 1.0.55 (build #55)
- Library › Albums and Artists: **Select + Remove** (with Undo) and **Remove all**.

## 1.0.53 (build #53)
- **Select** for liked albums and playlist songs, with Undo; Unlike all / Remove all.

## 1.0.50 (build #50)
- Liked songs: **Select** to unlike several with Undo, and **Unlike all**.

## 1.0.48 (build #48)
- **Sound**: 10-band EQ with presets, crossfade, speed, sleep timer, volume levelling, mono, balance, skip silence.

## 1.0.46 (build #46)
- YouTube player can show over the lock screen.

## 1.0.44 (build #44)
- **One queue for every source**: Spotify songs mix with the rest; YouTube video plays in the cover's place.

## 1.0.42 (build #42)
- Fix: Spotify seeking restarted the song.

## 1.0.40 (build #40) / 1.0.38 (build #38)
- Spotify fixes: smaller search pages for development-mode apps; the missing sign-in permission.

## 1.0.36 (build #36)
- **Spotify**: sign-in, search, likes, playlists and playback through the Spotify app (Premium).

## 1.0.34 (build #34)
- New **app icon**.

## 1.0.32 (build #32)
- Floating YouTube video box (removed again in 1.2.49).

## 1.0.30 (build #30)
- **Picture-in-picture** for YouTube songs when you leave the app.

## 1.0.28 (build #28)
- Screen stays on (dimmed) while a YouTube song plays.

## 1.0.26 (build #26)
- **Background playback** with the screen off (wake lock, battery settings help).

## 1.0.24 (build #24)
- Generated playlist covers.

## 1.0.22 (build #22)
- **Liked songs and albums** for every source; YouTube songs can be saved to the library.

## 1.0.20 (build #20)
- Fix: crash on Android 12+ when the media notification stopped.

## 1.0.17 (build #17)
- **Downloaded covers** for songs without one (MusicBrainz / Cover Art Archive). Fix: a start-up crash.

## 1.0.14 (build #14)
- **Edit song info** (title, artist, album) written into the music file, with Reset to original.

## 1.0.11 (build #11)
- **New design**: Home, Library, album and artist pages, full-screen Now Playing, album-colour accent.

## 1.0.9 (build #9)
- **Remove from library**, with Library › Removed to restore.

## 1.0.7 (build #7)
- **YouTube Music**: search and play with your own API key.

## 1.0.5 (build #5)
- First Android app: your phone's music and a Subsonic/Navidrome server in one library and one queue, gapless
  playback, playlists, search, lock-screen controls.
