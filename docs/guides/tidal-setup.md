# Set up TIDAL

> **TIDAL is paused in Tunebridge for now.** TIDAL only allows 30-second previews in apps like Tunebridge until it
> grants full-length access. This guide is kept for when TIDAL comes back.

**Time:** about 5 minutes, once. **Cost:** free to set up; full songs need a **TIDAL subscription** (without one,
TIDAL plays 30-second previews). **You need:** a TIDAL account and a browser.

TIDAL asks every app that connects to it to be registered once, which gives it a **Client ID**.

> **Someone gave you a Client ID?** Skip to Part 2.

## Part 1: Register Tunebridge with TIDAL

1. In a browser, go to **developer.tidal.com**, log in with your TIDAL account and open the **Dashboard**.
2. Create a new app. Name it `Tunebridge`.
3. In the app's settings, add this **Redirect URI**: `unifiedplayer://tidal-callback`
4. Under **Scopes**, turn on all six of these: `search.read`, `collection.read`, `playlists.read`, `playback`, `user.read`, `entitlements.read`.
5. Tap **Save**.
6. Copy the app's **Client ID**. Don't copy the **Client Secret**: Tunebridge doesn't need it, and it should stay
   private.

> **What you should see now:** your Tunebridge app in the TIDAL dashboard, with its Client ID.

## Part 2: Sign in from Tunebridge

1. Open Tunebridge and tap the **Streaming** button at the bottom.
2. Tap **TIDAL**. Settings opens at the TIDAL card.
3. Paste the Client ID into **Client ID** and tap **Save client ID**.
4. If Tunebridge says to restart: swipe Tunebridge away in recent apps and open it again.
5. Tap **Sign in to TIDAL**. TIDAL's login page opens in your browser: log in and allow access.
6. You're taken back to Tunebridge and see **Signed in to TIDAL**.

> **Done!** The Streaming button shows a 🟢 green light for TIDAL. Your TIDAL favourites are imported automatically;
> **Update from TIDAL** imports new ones any time.

## If something goes wrong

- **The browser shows an error about the redirect URI:** the Redirect URI in Part 1 has a typo. It must be exactly
  `unifiedplayer://tidal-callback`.
- **After logging in, nothing happens:** go back to Tunebridge and tap **Sign in to TIDAL** again. If your browser
  asks which app should open the link, choose **Tunebridge**.
- **Search works but songs don't play:** the `playback` scope is missing (Part 1, step 4). Turn it on, save, then sign
  out and in again in Tunebridge.
- **Songs stop after 30 seconds:** either your TIDAL account has no subscription, or (with a subscription) your
  developer app is on TIDAL's basic access level, which only allows 30-second previews in other apps. On
  **developer.tidal.com**, open your app and look for its **access tier**; ask TIDAL's developer support to raise it
  for full-length playback. Nothing in Tunebridge can change this.
