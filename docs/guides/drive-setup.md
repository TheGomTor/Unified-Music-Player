# Play music from Google Drive

Tunebridge can play the music you keep in folders on your **Google Drive**. You pick the folders; their songs show up
in your library next to the music on your phone and play straight from Drive (you need internet while they play).
Tunebridge only **reads** your files. It never changes, moves or deletes anything on your Drive.

This uses the same Google Cloud project as YouTube's **Sign in with Google** (YouTube guide, Part 4). If that's not set
up yet, the person who looks after Tunebridge does Part 2 below first.

## Part 1: Add your music folder

1. Open **⚙ Settings**, scroll to **Library › Google Drive** and tap **Sign in with Google**.
2. Choose your Google account.
3. Google may show **"Google hasn't verified this app"**. That's normal for a personal app: tap **Continue**.
4. Tap **Allow** to let Tunebridge see your Drive files (read-only).
5. A folder list opens. Tap your way to the folder that holds your music (or switch to **Shared with me**), then tap
   **Use "…"** at the bottom.

> **What you should see now:** the folder under Google Drive, and after a moment "… songs" in its line. The first time,
> Tunebridge reads each song's details (title, artist, album, cover) from the file, which takes a while for big folders;
> after that only new or changed files are read. Folders inside the one you picked are included.

6. To add another folder, tap **Add a folder** again. To stop using one, tap **Remove** next to it.

## Part 2: One-time Google Cloud setup (for the person who looks after Tunebridge)

Do this in the same Google Cloud project as YouTube Part 4. It takes about 5 minutes.

1. Go to **console.cloud.google.com** and check the project name at the top is your Tunebridge project.
2. Open the menu (☰), choose **APIs & Services › Library**, search for `Google Drive API`, open it and tap **Enable**.
3. Open the menu (☰) and choose **Google Auth Platform**, then **Data access**. Tap **Add or remove scopes**, tick the
   one ending in `/auth/drive.readonly` (Google Drive API), tap **Update**, then **Save**.
4. Open **Audience** and check everyone who will use Drive is under **Test users** (the same list as for YouTube).
5. The Android client from YouTube Part 4, step 5 is used for Drive too. If you skipped it, create it now:
   - Package name: `io.github.thegomtor.unifiedplayer`
   - SHA-1 certificate fingerprint: `AB:5D:54:3B:6A:A4:E5:F7:84:E4:2C:24:88:64:43:80:64:2E:1D:D0`

> **What you should see now:** "Google Drive API" under **APIs & Services › Enabled APIs & services**, and
> `.../auth/drive.readonly` in the scopes list. People can sign in a few minutes later.

## Part 3: Shared playlists (optional)

A **shared playlist** is one playlist that several Tunebridge users edit together: everyone can add, remove and reorder
songs, and sees the others' changes when the app opens and every 2 minutes. It's kept in a folder in Google Drive.

**Setting it up (the person who looks after Tunebridge, once):**

1. Do Part 2, steps 1–2 and 5 if you haven't (the Google Drive API and the Android client).
2. In **Google Auth Platform › Data access**, tap **Add or remove scopes**, tick the one ending in `/auth/drive`
   (see, edit, create and delete all of your Google Drive files), tap **Update**, then **Save**. Shared playlists need it
   because each person saves their changes into a folder someone else made.
3. In **Audience**, add the Google account (Gmail address) of **everyone** you'll share playlists with under
   **Test users** (up to 100).

> **What you should see now:** `.../auth/drive` in the scopes list and everyone's address under **Test users**.

**Sharing a playlist:**

1. Open the playlist, tap **Edit**, then **Share with others**, then **Share**.
2. Google asks which account to use and whether Tunebridge may see and edit your Drive files: tap **Continue** / **Allow**.
   (If Google says the app hasn't been verified, tap **Continue**.)
3. Tap **Send the link** and send it by WhatsApp, e-mail or anything else.

**Joining one:**

1. Copy the link you were sent.
2. In Tunebridge open **Library › Playlists › Join a shared playlist**, paste the link and tap **Join**.
3. Allow Google access the same way.

> **What you should see now:** the playlist with a blue people mark, "Shared playlist" above its name, and under it who's
> in it and when it last synced. **Invite** sends the link again; **Sync now** checks for changes straight away.

Good to know:
- Songs from YouTube, Spotify, SoundCloud, Audius and Mixcloud play for everyone (they're saved to each person's library).
  Songs from your phone's own files play for others only if they have the same song (same title and artist); otherwise
  they show greyed out.
- The playlist lives in a folder called "<name> (Tunebridge shared playlist)" in the Google Drive of the person who shared it.
  Anyone with the link can open and edit that folder, so only send it to people you want in it.
- **Leave shared playlist** (Edit) removes it from your phone only; the others keep it, with the songs you added.

## If something goes wrong

- **Shared playlist says "Sign in to Google to sync shared playlists":** tap **Sign in to Google** on the playlist page.
  If Google's screen closes without signing in, your account isn't under **Test users** (Part 3, step 3).
- **"Google Drive refused" when sharing or joining:** Part 3, step 2 (the `/auth/drive` scope) is missing, or the link
  was turned off in Drive.

- **"The Google Drive API isn't turned on in your Google Cloud project":** Part 2, step 2 is missing. Enable the API,
  wait a minute or two, then tap **Add a folder** again (or **Rescan all sources** in Settings › Sources if folders
  were already added).
- **"Google's sign-in screen closed without signing in" right after you pick your account:** your Gmail address isn't a
  test user, or the Android client is missing (Part 2, steps 4 and 5). Fix it, wait 5 minutes, then try again.
- **"Google Drive refused" or "Google Drive sign-in expired":** sign out of Google Drive in Settings and sign in again.
- **Some songs show the file name instead of the title:** Tunebridge couldn't read those files' details (a weak
  connection, or a format the phone doesn't know). They still play, and they're tried again at the next scan.
- **Songs stop or skip on mobile data:** Drive songs stream like any online music. On a slow connection, try Wi-Fi.
- **Drive songs can't be cast to a Chromecast:** that's not possible yet; they play on the phone.
