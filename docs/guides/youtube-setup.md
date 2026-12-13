# Set up YouTube Music

**Time:** about 10 minutes, once. **Cost:** free. **You need:** a Google account (the one you use for Gmail or YouTube)
and a computer or phone browser.

Tunebridge searches YouTube with your own free **API key**. Think of it as a password that lets the app ask YouTube for
search results. It allows about 100 searches a day.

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
2. Tap **YouTube Music**. Settings opens at the YouTube Music card.
3. Paste the key into **API key** and tap **Save & test**.
4. You should see a green message saying the key works.

> **Done!** The Streaming button shows a 🟢 green light for YouTube Music, and Search now shows YouTube results.

## If something goes wrong

- **"API key not valid":** the key was copied with a missing letter or an extra space. Copy it again.
- **"YouTube Data API has not been used in project…" or "disabled":** you skipped Part 2, step 3. Enable the API, wait
  a minute, then tap **Save & test** again.
- **"Requests from this Android client are blocked":** the package name or fingerprint in step 8 has a typo. Copy them
  again exactly as written above, then wait 5 minutes.
- **"Quota exceeded" in the evening:** you've used the day's 100 searches. It resets at midnight Pacific time (US).
- **YouTube songs stop when the screen turns off:** that's YouTube's rule for apps like this, not a fault. Tunebridge
  keeps the screen on while a YouTube song plays.
