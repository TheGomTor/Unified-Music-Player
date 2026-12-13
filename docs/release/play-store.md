# Publishing Tunebridge on Google Play

A step-by-step plan for releasing Tunebridge to everyone, for free, worldwide, from a **personal** Google Play
developer account.

> **Before you start:** this guide was written in December 2026 from what was known about Google Play,
> Spotify and YouTube rules at the time, without access to the live Play Console or the developer
> dashboards. Their rules and button names change often. Where a step says **check**, look up the current
> rule before relying on it.

The work comes in seven parts. Parts 1–3 are changes to the app and decisions about Spotify and YouTube.
Parts 4–7 happen in Google Play.

---

## Part 1: Changes the app needs first

These would very likely get the app rejected, or break it for people who install it from Play.

1. **Stop asking for "unrestricted battery" directly.**
   The app asks Android once to ignore battery optimisation (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`).
   Google Play only allows that for a short list of app types, and music players aren't on it.
   - **Change:** remove that permission and the direct prompt, and keep the **App settings** shortcut in
     Settings › Background playback, so people can change it themselves.
   - Music still plays in the background through the media notification, which Play allows.

2. **Build an App Bundle (.aab), not only an APK.**
   Play only accepts App Bundles for new apps. The GitHub build needs a second step, `bundleRelease`,
   that produces `Tunebridge-<version>.aab` next to the APK.

3. **Decide how the app is signed** (this matters more than it looks).
   Play re-signs every app with a key it keeps ("Play App Signing"). Two choices:
   - **Upload your own key (recommended).** In the Play Console, choose to use your existing key and
     upload it with Google's tool. The app keeps its current signature (SHA-1
     `AB:5D:54:3B:6A:A4:E5:F7:84:E4:2C:24:88:64:43:80:64:2E:1D:D0`), so:
     - the Spotify dashboard, the Google Cloud Android client and the YouTube key restriction keep working;
     - people who installed the APK from GitHub can update to the Play version without losing their library.
   - **Let Google create a new key.** Then the signature changes, and you must update it in the Spotify
     dashboard, the Google Cloud Android client, every YouTube API key restriction, the app's built-in
     value and the setup guides. Anyone with the GitHub APK must uninstall it first, which deletes their
     playlists, likes and settings on the phone.

4. **Turn off the equalizer for YouTube songs** in the public version.
   YouTube's developer rules forbid changing YouTube's audio, and the phone-wide equalizer does exactly that.
   Keep it for Spotify (see Part 2) and your own songs.

5. **Decide about Spotify** (Part 2) and **YouTube** (Part 3) before you submit.

6. **Write a privacy policy and put it on a public web page.**
   Play requires a link to one, and the repository is private. A free GitHub Pages site or any simple web
   page works. It must say, in plain words:
   - the library, playlists, likes, settings and the error log stay on the phone;
   - nothing is sent to you (the developer);
   - song titles and artists are sent to MusicBrainz and the Cover Art Archive to find missing covers
     (this can be switched off in Settings);
   - Spotify, YouTube/Google and the user's own music server get what's needed to search and play, under
     their own privacy policies (link to them);
   - the error log leaves the phone only when the user taps Share.

7. **Check the name.** Search Google Play and a trademark database (for example WIPO's Global Brand
   Database) for "Tunebridge". If another music app uses it, choose a new name now. The package name
   (`io.github.thegomtor.unifiedplayer`) can never change after the first upload, but users don't see it.

8. **TIDAL** is switched off in the app and can stay that way. Its code and Google Play are fine together.

---

## Part 2: Spotify

How the app uses Spotify now: each person creates their **own** Spotify developer app and pastes its client
ID, and Spotify songs play in the Spotify app (Premium) from the same queue as everything else.

**What's fine for a public release**
- Each person brings their own client ID, so Spotify's limit on users per developer app (25 in development
  mode when this was written; **check**, Spotify has been tightening it) applies to each person's own app,
  where they're the only user.
- Spotify doesn't give individuals wider access (it's for registered companies), so this own-client-ID design
  is the only way that works for an individual.

**What's a problem**
- **Mixing Spotify songs with other songs in one queue** goes against Spotify's developer rules. In a
  public app this is a bigger risk than in your own: Spotify can complain to Google, and Google Play's
  rules forbid apps that break the terms of other services' APIs. That can get the app removed.
- **The equalizer on Spotify** is a grey area (Spotify itself lets equalizer apps attach to its sound).
  Probably fine; **check** Spotify's developer rules.
- **Spotify's name and logo** (the green mark on imported playlists, "Spotify" labels) must follow Spotify's
  design guidelines, and the store listing must not suggest the app is made or endorsed by Spotify.

**Choices**
1. **Safest:** Spotify songs play only from Spotify playlists, albums and searches, in a queue of their own
   (the app did this before). I can bring that back for the public version.
2. **Keep mixing, at your own risk:** the app may be pulled from Play, and people's client IDs may be blocked.
3. **Leave Spotify out** of the public version.

---

## Part 3: YouTube

How the app uses YouTube now: each person enters their **own** YouTube API key for search, songs play in
YouTube's own visible player, and "Sign in with Google" imports playlists through **your** Google Cloud
project.

**Search with each person's own key: fine.** Each key has its own daily limit. YouTube's rules still apply:
- the store listing and the app must not suggest YouTube made or endorses the app;
- the privacy policy must link to Google's privacy policy, and the app must point people to YouTube's Terms
  of Service (a line in Settings › YouTube with a link is enough);
- playback stays visible and stops in the background (the app already does this; the picture-in-picture
  window keeps the video visible).

**Sign in with Google for strangers: needs Google's review.** Your Google Cloud project is in "Testing", which
allows only the test users you add (up to 100), and shows a warning screen. To let anyone sign in:
1. In Google Cloud › **Google Auth Platform**, fill in the app name, logo, home page and privacy policy link.
2. Verify the home page's domain in Google Search Console.
3. Set the app to **In production** and submit it for verification. The `youtube.readonly` permission is a
   "sensitive" one, so Google asks for a short video showing the sign-in and what the app does with it.
   Expect a few days to a few weeks.
4. Until it's approved, either keep Sign in with Google out of the public version, or keep it for test
   users only.

---

## Part 4: Google Play developer account and testing

1. Go to **play.google.com/console**, sign in with the Google account you want to publish under, choose
   **Personal**, and pay the one-time fee (25 US dollars when this was written).
2. Verify your identity when asked (an ID document; Google may also check your address and phone).
   Your name and country are shown on the store page.
3. Create the app: **Create app** › name "Tunebridge", **App**, **Free**, accept the declarations.
4. **Closed test first (required for new personal accounts):** at least **12 testers** must be opted in for
   **14 days in a row** before you can apply for production (**check** the numbers; they were changed before).
   - **Testing › Closed testing › Create track**, upload the .aab, add testers by e-mail list or Google Group.
   - Send them the opt-in link. Family and friends with Android phones are fine; they must stay opted in for
     the full 14 days.
   - Ask them to use the app and send you their error log (Settings › Error log › Share) if something breaks.
5. After 14 days: **Dashboard › Apply for production**, answering a few questions about the test.

---

## Part 5: The forms in the Play Console (App content)

Under **Policy and programs › App content**, fill in each section:

1. **Privacy policy:** the public link from Part 1.
2. **App access:** "All or some functionality is restricted". Explain that Spotify, YouTube and a music server
   are optional and need the user's own accounts, and that the app works with music on the phone without any
   sign-in. Reviewers need some songs on their test phone; say so.
3. **Ads:** No ads.
4. **Content rating:** answer the questionnaire (category: Music/Audio; no user-to-user content). Expect
   "Everyone" or similar.
5. **Target audience:** 13+ or 18+ (choosing children's ages brings extra rules).
6. **Data safety:** declare that no data is collected by you or shared with third parties for your benefit;
   data sent to Spotify, Google and MusicBrainz happens at the user's request to provide the feature. Data is
   encrypted in transit (HTTPS). Users can delete their data by clearing the app's storage. **Check** Google's
   help page on what counts as "collected" before you submit.
7. **Foreground service declaration:** the app uses a **media playback** foreground service (the playback
   notification). Describe it ("plays music the user started while the app is in the background") and add a
   short screen recording showing music continuing with the screen off.
8. **Permissions:** music access (READ_MEDIA_AUDIO) is normal for a music player. If the battery permission
   from Part 1 was removed, nothing else needs a special declaration.
9. **Government / financial / health / news:** No.

---

## Part 6: The store listing

Under **Grow users › Store presence › Main store listing**:

1. **App name:** Tunebridge (up to 30 characters).
2. **Short description** (80 characters), for example: "All your music in one player: phone songs, your
   music server, Spotify and YouTube."
3. **Full description** (up to 4,000 characters): what it does, that Spotify needs Premium and the person's
   own developer app, that YouTube needs the person's own API key, with links to the setup guides (they need
   a public home, like the privacy policy). Mention that Spotify and YouTube are trademarks of their owners
   and the app isn't made by them.
4. **App icon:** 512 × 512 PNG (the pink-to-orange note).
5. **Feature graphic:** 1024 × 500 PNG.
6. **Phone screenshots:** at least 2, ideally 4–8 (Home, Library, Now Playing, Sound, Search). Don't show other
   companies' logos big enough to look like endorsement.
7. **Category:** Music & Audio. **Contact e-mail:** an address you're happy to show publicly.

---

## Part 7: Release and updates

1. **Production › Create new release**, upload the .aab, write release notes, and start with a **staged
   rollout** (for example 20 % of users) so problems reach fewer people.
2. Google's review takes from a few hours to several days for the first release.
3. **Every update needs a higher version code.** The GitHub build already counts up with each run. Only
   upload builds from `main`.
4. Keep the GitHub APK and the Play version signed with the same key (Part 1, step 3), or people will have
   two incompatible copies.
5. Watch **Quality › Android vitals** for crashes, and Play's policy e-mails (they give a deadline to fix
   things).
6. Each year Google raises the minimum Android version apps must target (the app targets the newest now).

---

## Checklist

- [ ] App: no direct battery-optimisation prompt (Part 1.1)
- [ ] App: GitHub build makes an .aab (Part 1.2)
- [ ] Play App Signing with your existing key (Part 1.3)
- [ ] App: no equalizer on YouTube songs (Part 1.4)
- [ ] Spotify decision made, and the app changed to match (Part 2)
- [ ] YouTube: Terms link in the app; Sign in with Google verified, or left out (Part 3)
- [ ] Privacy policy and setup guides on a public page (Part 1.6)
- [ ] Name checked (Part 1.7)
- [ ] Developer account paid and verified (Part 4)
- [ ] Closed test: 12 testers, 14 days (Part 4)
- [ ] App content forms filled in, incl. the foreground service video (Part 5)
- [ ] Store listing: texts, icon, feature graphic, screenshots (Part 6)
- [ ] Production release with staged rollout (Part 7)
