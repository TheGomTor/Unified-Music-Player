# Publishing Tunebridge on Google Play

A step-by-step plan for releasing Tunebridge to everyone, worldwide, from a **personal** Google Play developer
account: for free (Parts 1–7) or as a paid app (Part 8 adds what's different).

> **Before you start:** this guide was written in December 2026 from what was known about Google Play,
> Spotify and YouTube rules at the time, without access to the live Play Console or the developer
> dashboards. Their rules and button names change often. Where a step says **check**, look up the current
> rule before relying on it.

The work comes in seven parts, plus Part 8 for a paid app. Parts 1–3 are changes to the app and decisions about Spotify and YouTube.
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
   Play only accepts App Bundles for new apps. Done: every GitHub build also runs `bundleRelease` and uploads
   `Tunebridge-<version>.aab` (artifacts `Tunebridge-aab` for 1.x and `Tunebridge-2-aab` for Tunebridge 2, which must
   never go on Play).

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
3. Create the app: **Create app** › name "Tunebridge", **App**, **Free** (or **Paid**, see Part 8), accept the declarations.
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

## Part 8: Publishing as a paid app instead

Everything above still applies. A paid app adds the steps below, and a few decisions that are hard to undo.

**Decide this first**
1. **Free and paid can't be swapped both ways.** A paid app can later become free, but a free app can never
   become paid. Publishing free first and charging later would need a second app with a new package name, and
   people would have to move to it (losing their data on the phone). Choose before the first release.
2. **Two ways to charge:**
   - **Paid app:** people pay once before they can install it. No code changes; set the price in the Play Console.
   - **Free app with a one-time "unlock"** (in-app purchase): anyone can try it first. Needs Google Play Billing
     added to the app (a few days of work and testing). Better for an app people want to try first.
3. **Spotify and YouTube when you charge money** (**check** both before you decide):
   - Spotify's developer rules don't allow commercial use of its platform without Spotify's written approval.
     Selling an app that plays Spotify could break that even when each person uses their own client ID. The
     safe choice is to leave Spotify out of a paid version, or ask Spotify first.
   - YouTube's developer rules don't allow charging for access to YouTube content. Charging for the app as a whole
     is allowed only if the YouTube part isn't what people pay for. Safest: keep the YouTube features clearly
     optional, or available without paying.
4. **The free APK on GitHub.** While the repository is private nobody else can download it, but if the GitHub APK
   is ever shared, people get for free what others pay for. Stop sharing the APK once the paid version is out.

**Set up payments (once)**
1. In the Play Console, go to **Setup › Payments profile** (from the account's settings) and create a
   **payments profile**: legal name, address and a contact. A personal account can sell apps.
2. Add a **bank account** for payouts. Google sends a small test deposit to check it; enter the amount when asked.
3. Fill in the **tax information** (the US tax form Google asks for, even outside the US, and your own country's
   tax details if asked). Google collects and pays VAT/GST for you in most countries; income tax on your
   earnings is yours to sort out.
4. **Check** that your country can have a payments profile for selling apps (Google lists the countries
   where developers can sell).

**Set the price**
1. Create the app as **Paid** (or, for an app already created as Free that hasn't been published yet, change
   **Monetize › Products › App pricing** before the first release).
2. **Monetize › Products › App pricing › Set price:** enter one price; Google converts it for each country.
   You can adjust single countries. In most countries the price shown includes tax.
3. Google keeps a **service fee**: 15 % of the first 1 million US dollars of earnings each year, 30 % above that
   (**check** the current rate).
4. Countries: choose them in **Production › Countries/regions**. Paid apps can only be sold where Google supports
   paid apps.

**Testing a paid app**
1. Testers in a closed test may have to buy the app (and can ask for a refund); **check** the current rule.
   Add your testers as **license testers** (**Setup › License testing**) so they can install it without paying.
2. The 12-tester, 14-day closed test from Part 4 is still required.

**After release**
1. People can get a refund within 48 hours through Google Play, and you can refund anyone from **Order management**.
2. Earnings arrive monthly, once they pass the minimum payout for your country.
3. Optional: **Google Play's license check** (Play Integrity) makes it harder to share the paid APK. It needs code
   in the app; ask for it if piracy becomes a problem.

---

## Checklist

- [ ] App: no direct battery-optimisation prompt (Part 1.1)
- [x] App: GitHub build makes an .aab (Part 1.2)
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

If paid (Part 8):
- [ ] Paid app or free with an unlock decided (free can't become paid later)
- [ ] Spotify and YouTube rules for paid apps checked; their features adjusted
- [ ] Payments profile, bank account and tax information done
- [ ] Price set; countries chosen; license testers added
