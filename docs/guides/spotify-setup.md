# Set up Spotify

**Time:** about 5 minutes, once. **Cost:** free to set up; playing songs needs **Spotify Premium**.
**You need:** the Spotify app installed on your phone and signed in, and a browser.

Spotify asks every app that connects to it to be registered once, which gives it a **Client ID**. One person (for
example whoever set up Tunebridge for the family) creates it, and can share it with up to 25 people.

> **Someone gave you a Client ID?** Ask them to add you first (Part 2), then skip to Part 3.

## Part 1: Register Tunebridge with Spotify (one person does this)

1. In a browser, go to **developer.spotify.com/dashboard** and log in with your Spotify account.
2. If asked, accept the **Developer Terms of Service**.
3. Tap **Create app** and fill in the form:
   - **App name:** `Tunebridge`
   - **App description:** `My music player`
   - **Redirect URIs:** type `unifiedplayer://spotify-callback` and tap **Add**
   - Under the question about which APIs/SDKs you'll use, tick **Web API** and **Android**.
4. Tick the box to agree to the terms and tap **Save**.
5. Open the app's **Settings** and tap **Edit**. Under **Android packages**, add:
   - **Package name:** `io.github.thegomtor.unifiedplayer`
   - **SHA1 fingerprint:** `AB:5D:54:3B:6A:A4:E5:F7:84:E4:2C:24:88:64:43:80:64:2E:1D:D0`
6. Tap **Add**, then **Save** at the bottom.
7. Still under **Settings**, find **Client ID** (a 32-character code of letters and numbers) and copy it.

> **What you should see now:** your Tunebridge app in the dashboard, with a Client ID showing.

## Part 2: Add the people who will use it

While a Spotify app is new it only works for people you add by name, at most 25 (you, as its owner, are included
automatically).

1. In the dashboard, open your Tunebridge app and go to **User Management**.
2. Type the person's name and the **email address of their Spotify account**, then tap **Add user**.
3. Repeat for everyone else, then send them the Client ID.

## Part 3: Sign in from Tunebridge

1. Open Tunebridge and tap the **Streaming** button at the bottom.
2. Tap **Spotify**. Settings opens at the Spotify card, with four numbered steps (steps 1 and 2 are Part 1 of this
   guide, with **Copy** buttons for the Redirect URI, package name and SHA1).
3. In step 3, paste the Client ID into **Client ID**. Under the box it says **Looks right**, or what's wrong (for
   example "Too short: copy the whole Client ID"). Tap **Save client ID**: the first three steps get a tick.
4. Tap **Sign in to Spotify**. Spotify's own login page opens: log in and tap **Agree**.
5. You're taken back to Tunebridge. (If the Spotify app asks to allow Tunebridge the first time a Spotify song plays, tap **Agree**.)

> **Done!** The Streaming button shows a 🟢 green light for Spotify. To bring in your music, tap **Choose what to import**
> in the Spotify card, tick the playlists you want (and **Liked Songs** if you like) and tap **Import**. Nothing is
> added until you pick it. The playlists appear under Library › Playlists with a small green Spotify mark; to get later
> changes, open one and tap **Update from Spotify**.

## If something goes wrong

- **"INVALID_CLIENT: Invalid redirect URI":** the Redirect URI in Part 1 has a typo. It must be exactly
  `unifiedplayer://spotify-callback`, with no space at the end.
- **"Spotify won't let this account use the app yet"**, **"User not registered in the Developer Dashboard"** or sign-in fails for one person: they're missing from User
  Management, or the email isn't the one on their Spotify account (Spotify app › Settings › Account shows it).
- **Songs don't play or "Couldn't connect to Spotify":** open the Spotify app once and make sure you're signed in,
  then try again. Playing chosen songs needs Spotify Premium.
- **"Sign in again":** Tunebridge needs a newer permission. Tap **Sign in to Spotify** again.
