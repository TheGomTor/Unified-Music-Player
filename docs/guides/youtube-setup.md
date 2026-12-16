# Set up YouTube Music

**Time:** about 10 minutes, once. **Cost:** free. **You need:** a Google account (the one you use for Gmail or YouTube)
and a computer or phone browser.

Tunebridge searches YouTube with your own free **API key**. Think of it as a password that lets the app ask YouTube for
search results. It allows about 100 searches a day.

You can also **Sign in with Google** to bring your YouTube playlists and liked songs into Tunebridge (Part 4). That
part is optional.

> **Someone gave you a key already?** Skip to Part 3.

## Part 1: Create a Google Cloud project

1. In a browser, go to **console.cloud.google.com** and sign in with your Google account.
2. If Google asks you to accept its terms, choose your country, tick the box and tap **Agree and continue**.
3. At the top of the page, tap the project picker (it may say **Select a project**). Then tap **New project**.
4. For **Project name** type `Tunebridge` and tap **Create**.
5. Wait a few seconds, then make sure **Tunebridge** is selected in the project picker at the top.

> **What you should see now:** the Google Cloud welcome page, with "Tunebridge" at the top.

## Part 2: Turn on YouTube and make the key

1. Open the menu (☰, top left), then **APIs & Services** › **Library**.
2. In the search box type `YouTube Data API v3` and tap the result with that exact name.
3. Tap **Enable**.
4. Open the menu again, then **APIs & Services** › **Credentials**.
5. Tap **Create credentials** › **API key**.
6. A long code starting with `AIza` appears. That's your key. Tap **Copy** (or **Show key**, then copy it).

**Recommended: lock the key to Tunebridge**, so nobody else can use it if it leaks:

7. Tap the key's name (or **Edit API key**).
8. Under **Application restrictions**, choose **Android apps**, then **Add** (or **Add an item**), and fill in:
   - Package name: `io.github.thegomtor.unifiedplayer`
   - SHA-1 certificate fingerprint: `AB:5D:54:3B:6A:A4:E5:F7:84:E4:2C:24:88:64:43:80:64:2E:1D:D0`
9. Under **API restrictions**, choose **Restrict key** and tick only **YouTube Data API v3**.
10. Tap **Save**. It can take up to 5 minutes before the key works.

> **What you should see now:** your key listed under **API keys**, with a green tick or "Android apps" next to it.

## Part 3: Put the key in Tunebridge

1. Open Tunebridge and tap the **Streaming** button at the bottom.
2. Tap **YouTube Music**. The **Set up YouTube Music** page opens.
3. Under **Search YouTube**, paste the key into **API key** and tap **Save & test**.
4. You should see a green message saying the key works.

> **Done!** The Streaming button shows a 🟢 green light for YouTube Music, and Search now shows YouTube results.

## Part 4 (optional): Sign in with Google

This lets you bring the YouTube playlists you choose, and the music you liked on YouTube or YouTube Music, into
Tunebridge. Nothing is added until you pick it. Videos that aren't music are left out of your liked music.

**If the person who gave you Tunebridge has set this up for you:**

1. Open **⚙ Settings**, open **YouTube** under Streaming services and, under **Your playlists**, tap **Sign in with Google**.
2. Choose your Google account.
3. Google may show **"Google hasn't verified this app"**. That's normal for a personal app: tap **Continue**.
4. Tap **Allow** (or tick the YouTube box, then **Continue**).

5. Tap **Choose what to import**, tick the playlists you want (and **Liked music** if you like), then tap **Import**.

> **What you should see now:** "Signed in as …". The playlists you picked appear under Library › Playlists with a small
> red YouTube mark, and your liked music under Liked. To get later changes, open the playlist and tap
> **Update from YouTube**.

**For the person who looks after Tunebridge (once, about 10 minutes, in the same Google Cloud project as Part 1):**

1. Go to **console.cloud.google.com**, open the menu (☰) and choose **Google Auth Platform** (on older screens:
   **APIs & Services › OAuth consent screen**).
2. Tap **Get started**. Fill in:
   - App name: `Tunebridge`
   - User support email: your email
   - Audience: **External**
   - Contact email: your email
   Agree to the policy and tap **Create**.
3. Open **Data access**, tap **Add or remove scopes**, tick the one ending in `/auth/youtube.readonly`
   (YouTube Data API v3), tap **Update**, then **Save**.
4. Open **Audience**. Under **Test users**, tap **Add users** and add the Gmail address of everyone who will sign in,
   including your own (up to 100 people).
5. Open **Clients**, tap **Create client** and choose **Android** as the application type. Fill in:
   - Package name: `io.github.thegomtor.unifiedplayer`
   - SHA-1 certificate fingerprint: `AB:5D:54:3B:6A:A4:E5:F7:84:E4:2C:24:88:64:43:80:64:2E:1D:D0`
   Tap **Create**. There's nothing to copy into Tunebridge: Google recognises the app by these two values.

> **What you should see now:** an Android client named after your package in the **Clients** list, and your test
> users under **Audience**. People can sign in a few minutes later.

## If something goes wrong

- **"API key not valid":** the key was copied with a missing letter or an extra space. Copy it again.
- **"YouTube Data API has not been used in project…" or "disabled":** you skipped Part 2, step 3. Enable the API, wait
  a minute, then tap **Save & test** again.
- **"Requests from this Android client are blocked":** the package name or fingerprint in step 8 has a typo. Copy them
  again exactly as written above, then wait 5 minutes.
- **"Quota exceeded" in the evening:** you've used the day's 100 searches. It resets at midnight Pacific time (US).
- **Sign in with Google says "Google doesn't recognise this app yet" (code 10):** Part 4's Android client is missing
  or has a typo in the package name or fingerprint. Only one Google project in the world can hold these two values,
  so it has to be the Tunebridge owner's project.
- **"Google's sign-in screen closed without signing in" right after you pick your account:** Part 4 isn't finished
  yet (most often the Android client in step 5 is missing), or your Gmail address isn't a test user. Finish Part 4,
  wait 5 minutes, then tap **Sign in with Google** again.
- **"Access blocked: Tunebridge has not completed the Google verification process":** your Gmail address isn't in the
  **Test users** list (Part 4, step 4). Ask the person who looks after Tunebridge to add it.
- **YouTube songs stop when the screen turns off:** that's YouTube's rule for apps like this, not a fault. Tunebridge
  keeps the screen on while a YouTube song plays.
