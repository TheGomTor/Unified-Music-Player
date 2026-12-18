# Set up scrobbling (ListenBrainz, Libre.fm and Last.fm)

**Time:** about 3 minutes, once. **Cost:** ListenBrainz and Libre.fm are free; Last.fm now needs **Last.fm Pro** (paid).
**You need:** a ListenBrainz, Libre.fm or Last.fm account, and a browser.

"Scrobbling" means Tunebridge sends a note of each song you play to your profile, so the site can show your
listening history and charts. A song counts once you've heard half of it or 4 minutes. You can use one service or
several.

> **Last.fm changed in December 2026:** its API keys only work while the account that made them has Last.fm Pro.
> Without Pro, use **ListenBrainz** (Part 1) or **Libre.fm** (Part 2) instead: both are free.

## Part 1: ListenBrainz (free, recommended)

1. In a browser, go to **listenbrainz.org** and sign in. No account yet? Create a free MetaBrainz account there.
2. Open your user menu (your name at the top) and tap **Settings**.
3. Find **User token** and tap **Copy**.
4. In Tunebridge, go to **Settings** › **Scrobbling** and paste it in the **User token** box under **ListenBrainz**.
5. Tap **Save token**.

**What you should see now:** "Signed in as" with your ListenBrainz user name under **ListenBrainz**.

> Coming from Last.fm? ListenBrainz can bring in your old Last.fm plays: on listenbrainz.org open **Settings** ›
> **Import listens** and follow its steps.

## Part 2: Libre.fm (free)

Libre.fm is a free, open-source site that works like Last.fm. There's nothing to copy: you allow Tunebridge on
Libre.fm's own page.

1. **Make an account.** In your phone's browser, go to **libre.fm** and tap **Sign up** (or **Log in** if you already
   have an account). If Libre.fm e-mails you a link to confirm the account, tap it first.
2. **Stay logged in.** Make sure you're logged in on libre.fm in that browser, so the next page knows who you are.
3. **Start signing in.** In Tunebridge, go to **Settings** › **Scrobbling** and, under **Libre.fm**, tap
   **Sign in with Libre.fm**. A Libre.fm page opens in the browser.
4. **Allow Tunebridge.** That page asks whether Tunebridge may use your account. Tap the button that allows it
   (something like **Yes, allow access**). If it asks you to log in first, log in and make sure the "allow" page
   comes up afterwards.
5. **Come back to Tunebridge.** It finishes signing in by itself. If it doesn't, tap **I've allowed it**.

**What you should see now:** "Signed in as" with your Libre.fm user name under **Libre.fm**.

**If it says "Libre.fm says Tunebridge isn't allowed yet":** the allow step didn't happen, usually because Libre.fm asked
you to log in and didn't show the "allow" page afterwards. Tap **Start again**, check you're logged in on libre.fm,
then tap **Sign in with Libre.fm** again: this time you go straight to the "allow" page.

## Part 3: Last.fm (needs Last.fm Pro)

### Get your API key (once)

Last.fm asks every app that sends plays to have an **API account**. Since December 2026 the key only works while your
Last.fm account has **Last.fm Pro**.

1. In a browser, go to **www.last.fm/api/account/create** and log in with your Last.fm account.
2. Fill in the form:
   - **Contact email:** your email address
   - **Application name:** `Tunebridge`
   - **Application description:** `My music player`
   - Leave **Callback URL** and **Application homepage** empty.
3. Tap **Submit**.
4. The next page shows two codes of 32 letters and numbers: the **API key** and the **Shared secret**.
   Keep this page open, you'll copy both in the next step.

**What you should see now:** a page called **API account created** with your API key and shared secret.

> Lost the page? Go to **www.last.fm/api/accounts** to see your API key and shared secret again.

### Sign in from Tunebridge

1. Open Tunebridge, tap **Settings** and find **Scrobbling**.
2. Copy the **API key** from the Last.fm page and paste it in the **API key** box.
3. Copy the **Shared secret** and paste it in the **Shared secret** box.
4. Tap **Sign in with Last.fm**. A Last.fm page opens in your browser.
5. Tap **Yes, allow access**.
6. Go back to Tunebridge (with the back button or the recent-apps view).
7. Tunebridge finishes signing in by itself. If it doesn't, tap **I've allowed it**.

**What you should see now:** "Signed in as" with your Last.fm user name under **Last.fm**.

## Good to know

- **No internet?** Plays wait on your phone and are sent once you're back online. Last.fm only takes plays up to 2
  weeks old, so open Tunebridge online at least once every 2 weeks.
- **Spotify songs counted twice?** If you connected Spotify to Last.fm or ListenBrainz in their own settings, Spotify already
  scrobbles its songs. Turn off **Scrobble Spotify songs** in Tunebridge's Scrobbling settings.
- **Your stats** in Tunebridge (Library › chart button) work without any of these: they come from the
  songs you play in Tunebridge.

## If something goes wrong

- **Last.fm: "Invalid API key" or plays stopped going to Last.fm:** the key's account no longer has Last.fm Pro.
  Use ListenBrainz or Libre.fm instead, or renew Pro.
- **Libre.fm: "Couldn't start signing in":** libre.fm may be down for a while (it's run by volunteers). Try again later.
- **"Libre.fm says Tunebridge isn't allowed yet":** go back to the Libre.fm page and allow it, then tap **I've allowed it**.

- **"The API key should be 32 letters and numbers":** the key was copied only partly. Copy it again from
  **www.last.fm/api/accounts**.
- **"Last.fm didn't accept this API key and shared secret":** the two codes may be swapped, or one is from an old
  API account. Copy both again from the same API account.
- **"Tunebridge isn't allowed yet":** go back to the Last.fm page and tap **Yes, allow access**, then tap
  **I've allowed it** again.
- **"That sign-in took too long and expired":** tap **Sign in with Last.fm** again and allow it within an hour.
- **"ListenBrainz didn't accept this token":** copy the token again from ListenBrainz's **Settings** page. If you
  reset your token there, paste the new one.

> These steps were written in December 2026. The ListenBrainz, Libre.fm and Last.fm websites change their look from time
> to time, so a button may have a slightly different name. Look for the closest match.
