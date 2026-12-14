# Set up scrobbling (Last.fm and ListenBrainz)

**Time:** about 5 minutes, once. **Cost:** free.
**You need:** a Last.fm and/or ListenBrainz account, and a browser.

"Scrobbling" means Tunebridge sends a note of each song you play to your Last.fm or ListenBrainz profile, so
they can show your listening history and charts. A song counts once you've heard half of it or 4 minutes. You
can use one service or both.

## Part 1: Last.fm, get your API key (once)

Last.fm asks every app that sends plays to have an **API account**. It's free and takes a minute.

1. In a browser, go to **www.last.fm/api/account/create** and log in with your Last.fm account.
2. Fill in the form:
   - **Contact email:** your email address
   - **Application name:** `Tunebridge`
   - **Application description:** `My music player`
   - Leave **Callback URL** and **Application homepage** empty.
3. Tap **Submit**.
4. The next page shows two codes of 32 letters and numbers: the **API key** and the **Shared secret**.
   Keep this page open, you'll copy both in Part 2.

**What you should see now:** a page called **API account created** with your API key and shared secret.

> Lost the page? Go to **www.last.fm/api/accounts** to see your API key and shared secret again.

## Part 2: Last.fm, sign in from Tunebridge

1. Open Tunebridge, tap **Settings** and find **Scrobbling**.
2. Copy the **API key** from the Last.fm page and paste it in the **API key** box.
3. Copy the **Shared secret** and paste it in the **Shared secret** box.
4. Tap **Sign in with Last.fm**. A Last.fm page opens in your browser.
5. Tap **Yes, allow access**.
6. Go back to Tunebridge (with the back button or the recent-apps view).
7. Tunebridge finishes signing in by itself. If it doesn't, tap **I've allowed it**.

**What you should see now:** "Signed in as" with your Last.fm user name under **Last.fm**.

## Part 3: ListenBrainz (optional)

1. In a browser, go to **listenbrainz.org** and sign in (it uses a free MusicBrainz account).
2. Open your user menu and tap **Settings**.
3. Find **User token** and tap **Copy**.
4. In Tunebridge, go to **Settings** › **Scrobbling** and paste it in the **User token** box under **ListenBrainz**.
5. Tap **Save token**.

**What you should see now:** "Signed in as" with your ListenBrainz user name under **ListenBrainz**.

## Good to know

- **No internet?** Plays wait on your phone and are sent once you're back online. Last.fm only takes plays up to 2
  weeks old, so open Tunebridge online at least once every 2 weeks.
- **Spotify songs counted twice?** If you connected Spotify to Last.fm in Spotify's own settings, Spotify already
  scrobbles its songs. Turn off **Scrobble Spotify songs** in Tunebridge's Scrobbling settings.
- **Your stats** in Tunebridge (Library › chart button) work without Last.fm or ListenBrainz: they come from the
  songs you play in Tunebridge.

## If something goes wrong

- **"The API key should be 32 letters and numbers":** the key was copied only partly. Copy it again from
  **www.last.fm/api/accounts**.
- **"Last.fm didn't accept this API key and shared secret":** the two codes may be swapped, or one is from an old
  API account. Copy both again from the same API account.
- **"Tunebridge isn't allowed yet":** go back to the Last.fm page and tap **Yes, allow access**, then tap
  **I've allowed it** again.
- **"That sign-in took too long and expired":** tap **Sign in with Last.fm** again and allow it within an hour.
- **"ListenBrainz didn't accept this token":** copy the token again from ListenBrainz's **Settings** page. If you
  reset your token there, paste the new one.

> These steps were written in December 2026. The Last.fm and ListenBrainz websites change their look from time
> to time, so a button may have a slightly different name. Look for the closest match.
