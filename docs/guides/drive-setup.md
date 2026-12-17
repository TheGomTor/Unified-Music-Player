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

## If something goes wrong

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
