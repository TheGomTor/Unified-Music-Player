package io.github.thegomtor.unifiedplayer;

import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import com.capgo.mediasession.MediaSessionService;

/**
 * Closing the app (back on the first screen, or swiping it away in recent apps) stops every song.
 * Spotify plays in its own app, so it's paused first; then the playback notification's service is
 * stopped and the process ends, which stops our own audio, YouTube's player and the wake locks.
 * Pressing Home or locking the phone isn't closing: music keeps playing then.
 */
final class AppClose {
    private static final long SPOTIFY_WAIT_MS = 1500;
    private static boolean closing = false;

    private AppClose() {}

    static synchronized void stopAll(Context ctx) {
        if (closing) return;
        closing = true;
        final Context app = ctx.getApplicationContext();
        final Handler main = new Handler(Looper.getMainLooper());
        final boolean[] done = { false };
        // Home-screen widgets: show the song as paused, with buttons that start the app again.
        WidgetPlugin.instance = null;
        try { WidgetRenderer.markStopped(app); } catch (RuntimeException ignored) { /* no widgets */ }
        final Runnable end = () -> {
            if (done[0]) return;
            done[0] = true;
            try {
                app.stopService(new Intent(app, MediaSessionService.class));
            } catch (RuntimeException ignored) {
                // Not running.
            }
            android.os.Process.killProcess(android.os.Process.myPid());
        };
        // Don't wait for Spotify forever (not answering, or the app was killed).
        main.postDelayed(end, SPOTIFY_WAIT_MS);
        // TIDAL plays inside our process: stopping its player is enough (the process ends anyway).
        try { TidalPlugin.stopForClose(); } catch (RuntimeException ignored) { /* not loaded */ }
        try {
            SpotifyPlugin.pauseForClose(() -> main.post(end));
        } catch (RuntimeException e) {
            main.post(end);
        }
    }
}
