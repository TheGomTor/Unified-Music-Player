package io.github.thegomtor.unifiedplayer;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.support.v4.media.MediaBrowserCompat.MediaItem;
import android.support.v4.media.MediaDescriptionCompat;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media.MediaBrowserServiceCompat;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Android Auto: the car screen browses Recently played, Playlists and Liked songs, and shows and controls what
 * plays. The music itself plays in the app (the page's player), so this service only forwards the car's taps to the
 * page (CarPlugin) and mirrors the page's now-playing info. The lists come from the page (car_library.json), so
 * they're there even before the app runs; a tap while the app isn't running opens it to play, then it goes back.
 */
public class CarMediaService extends MediaBrowserServiceCompat {
    static volatile CarMediaService instance;

    static final String ROOT = "root";
    static final String RECENT = "recent";
    static final String PLAYLISTS = "playlists";
    static final String LIKED = "liked";
    static final String EMPTY = "empty";
    static final String EXTRA_ACTION = "ump_car_action";
    static final String EXTRA_ARG = "ump_car_arg";
    private static final String LIBRARY_FILE = "car_library.json";

    /** Apps that may browse the library: Android Auto, Google's media test app, the Assistant and this app. */
    private static final Set<String> CALLERS = new HashSet<>(Arrays.asList(
        "com.google.android.projection.gearhead",
        "com.google.android.mediasimulator",
        "com.google.android.carassistant",
        "com.google.android.googlequicksearchbox"));

    private MediaSessionCompat session;

    @Override
    public void onCreate() {
        super.onCreate();
        session = new MediaSessionCompat(this, "TunebridgeCar");
        session.setCallback(new Callback());
        setSessionToken(session.getSessionToken());
        instance = this;
        applyNowPlaying();
        CarPlugin p = CarPlugin.instance;
        if (p != null) session.setActive(p.isConnected());
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        session.setActive(false);
        session.release();
        super.onDestroy();
    }

    @Nullable
    @Override
    public BrowserRoot onGetRoot(@NonNull String clientPackageName, int clientUid, @Nullable Bundle rootHints) {
        if (!clientPackageName.equals(getPackageName()) && !CALLERS.contains(clientPackageName)) return null;
        // The car asked: our session is the one it shows and controls.
        if (!clientPackageName.equals(getPackageName())) session.setActive(true);
        Bundle extras = new Bundle();
        extras.putBoolean("android.media.browse.CONTENT_STYLE_SUPPORTED", true);
        extras.putInt("android.media.browse.CONTENT_STYLE_BROWSABLE_HINT", 1); // lists
        extras.putInt("android.media.browse.CONTENT_STYLE_PLAYABLE_HINT", 1);
        return new BrowserRoot(ROOT, extras);
    }

    @Override
    public void onLoadChildren(@NonNull String parentId, @NonNull Result<List<MediaItem>> result) {
        result.sendResult(children(parentId));
    }

    // ---------- the library ----------

    private List<MediaItem> children(String parentId) {
        List<MediaItem> out = new ArrayList<>();
        JSONObject lib = readLibrary(this);
        if (lib == null) {
            if (ROOT.equals(parentId)) out.add(folder(EMPTY, "Open Tunebridge on your phone once", "Your lists appear here after that"));
            return out;
        }
        switch (parentId) {
            case ROOT:
                out.add(folder(RECENT, "Recently played", null));
                out.add(folder(PLAYLISTS, "Playlists", null));
                out.add(folder(LIKED, "Liked songs", null));
                break;
            case RECENT:
                songs(out, RECENT, lib.optJSONArray("recent"), false);
                break;
            case LIKED:
                songs(out, LIKED, lib.optJSONArray("liked"), true);
                break;
            case PLAYLISTS: {
                JSONArray pls = lib.optJSONArray("playlists");
                for (int i = 0; pls != null && i < pls.length(); i++) {
                    JSONObject p = pls.optJSONObject(i);
                    if (p == null) continue;
                    int n = p.optJSONArray("songs") != null ? p.optJSONArray("songs").length() : 0;
                    out.add(folder(p.optString("key"), p.optString("name"), n == 1 ? "1 song" : n + " songs"));
                }
                break;
            }
            default: {
                JSONObject p = playlist(lib, parentId);
                if (p != null) songs(out, parentId, p.optJSONArray("songs"), true);
            }
        }
        return out;
    }

    @Nullable
    private static JSONObject playlist(JSONObject lib, String key) {
        JSONArray pls = lib.optJSONArray("playlists");
        for (int i = 0; pls != null && i < pls.length(); i++) {
            JSONObject p = pls.optJSONObject(i);
            if (p != null && key.equals(p.optString("key"))) return p;
        }
        return null;
    }

    /** A list's songs; media ids are "<list>|<index>|<track id>" (or "<list>|shuffle") for the page to resolve. */
    private static void songs(List<MediaItem> out, String list, @Nullable JSONArray songs, boolean shuffle) {
        if (songs == null || songs.length() == 0) return;
        if (shuffle && songs.length() > 1) out.add(song(list + "|shuffle", "Shuffle", songs.length() + " songs"));
        for (int i = 0; i < songs.length(); i++) {
            JSONObject s = songs.optJSONObject(i);
            if (s == null) continue;
            out.add(song(list + "|" + i + "|" + s.optString("id"), s.optString("title"), s.optString("artist")));
        }
    }

    private static MediaItem folder(String id, String title, @Nullable String subtitle) {
        MediaDescriptionCompat d = new MediaDescriptionCompat.Builder().setMediaId(id).setTitle(title).setSubtitle(subtitle).build();
        return new MediaItem(d, MediaItem.FLAG_BROWSABLE);
    }

    private static MediaItem song(String id, String title, @Nullable String subtitle) {
        MediaDescriptionCompat d = new MediaDescriptionCompat.Builder().setMediaId(id).setTitle(title).setSubtitle(subtitle).build();
        return new MediaItem(d, MediaItem.FLAG_PLAYABLE);
    }

    @Nullable
    static JSONObject readLibrary(Context ctx) {
        File f = new File(ctx.getFilesDir(), LIBRARY_FILE);
        if (!f.exists()) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int off = 0;
            while (off < b.length) {
                int n = in.read(b, off, b.length - off);
                if (n < 0) break;
                off += n;
            }
            return new JSONObject(new String(b, 0, off, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    /** The page sent new lists: keep them and tell the car. Called off the main thread. */
    static void writeLibrary(Context ctx, String json) {
        File f = new File(ctx.getFilesDir(), LIBRARY_FILE);
        File tmp = new File(ctx.getFilesDir(), LIBRARY_FILE + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(json.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return;
        }
        //noinspection ResultOfMethodCallIgnored
        tmp.renameTo(f);
        CarMediaService s = instance;
        if (s == null) return;
        JSONObject lib = readLibrary(ctx);
        s.notifyChildrenChanged(ROOT);
        s.notifyChildrenChanged(RECENT);
        s.notifyChildrenChanged(LIKED);
        s.notifyChildrenChanged(PLAYLISTS);
        JSONArray pls = lib != null ? lib.optJSONArray("playlists") : null;
        for (int i = 0; pls != null && i < pls.length(); i++) {
            JSONObject p = pls.optJSONObject(i);
            if (p != null) s.notifyChildrenChanged(p.optString("key"));
        }
    }

    // ---------- now playing ----------

    static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences("car", Context.MODE_PRIVATE); }

    /** The page's current song and state (kept, so the car shows it at once next time). */
    static void nowPlaying(Context ctx, JSONObject o) {
        prefs(ctx).edit().putString("now", o.toString()).apply();
        CarMediaService s = instance;
        if (s != null) s.applyNowPlaying();
    }

    /** The widget's cover file changed (WidgetPlugin.setCover): show it in the car too. */
    static void coverChanged() {
        CarMediaService s = instance;
        if (s != null) s.applyNowPlaying();
    }

    /** Android Auto connected or not (CarPlugin): only then is our session the active one. */
    static void setCarConnected(boolean connected) {
        CarMediaService s = instance;
        if (s != null) s.session.setActive(connected);
    }

    private void applyNowPlaying() {
        JSONObject o;
        try {
            o = new JSONObject(prefs(this).getString("now", "{}"));
        } catch (Exception e) {
            o = new JSONObject();
        }
        boolean hasTrack = o.optBoolean("hasTrack", false);
        MediaMetadataCompat.Builder m = new MediaMetadataCompat.Builder();
        if (hasTrack) {
            m.putString(MediaMetadataCompat.METADATA_KEY_TITLE, o.optString("title"));
            m.putString(MediaMetadataCompat.METADATA_KEY_ARTIST, o.optString("artist"));
            m.putString(MediaMetadataCompat.METADATA_KEY_ALBUM, o.optString("album"));
            m.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, o.optLong("duration", 0));
            File cover = WidgetRenderer.coverFile(this);
            if (cover.exists()) {
                Bitmap b = BitmapFactory.decodeFile(cover.getAbsolutePath());
                if (b != null) m.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, b);
            }
        }
        session.setMetadata(m.build());

        long actions = PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_STOP | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH;
        if (hasTrack) actions |= PlaybackStateCompat.ACTION_SEEK_TO | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS;
        if (o.optBoolean("canNext", false)) actions |= PlaybackStateCompat.ACTION_SKIP_TO_NEXT;
        boolean playing = o.optBoolean("playing", false);
        int state = !hasTrack ? PlaybackStateCompat.STATE_NONE : playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
        PlaybackStateCompat.Builder p = new PlaybackStateCompat.Builder().setActions(actions)
            .setState(state, o.optLong("position", 0), playing ? 1f : 0f, android.os.SystemClock.elapsedRealtime());
        String error = o.optString("error", "");
        if (!error.isEmpty()) p.setErrorMessage(PlaybackStateCompat.ERROR_CODE_APP_ERROR, error);
        session.setPlaybackState(p.build());
    }

    /** The app isn't running and Android didn't let us open it: say so on the car screen. */
    private void showError(String message) {
        PlaybackStateCompat st = new PlaybackStateCompat.Builder()
            .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID)
            .setState(PlaybackStateCompat.STATE_ERROR, 0, 0f)
            .setErrorMessage(PlaybackStateCompat.ERROR_CODE_APP_ERROR, message)
            .build();
        session.setPlaybackState(st);
    }

    // ---------- the car's buttons ----------

    private void send(String action, @Nullable String arg) {
        CarPlugin p = CarPlugin.instance;
        if (p != null) {
            p.fire(action, arg, false);
            return;
        }
        // The app isn't running: open it with the action; it plays, then goes back to the background.
        Intent i = IntentGuard.stamp(this, new Intent(this, AppActivity.class)
            .setAction("io.github.thegomtor.unifiedplayer.CAR." + action)
            .putExtra(EXTRA_ACTION, action)
            .putExtra(EXTRA_ARG, arg)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            startActivity(i);
        } catch (RuntimeException e) {
            showError("Open Tunebridge on your phone to start playing.");
        }
    }

    private final class Callback extends MediaSessionCompat.Callback {
        @Override public void onPlay() { send("play", null); }
        @Override public void onPause() { send("pause", null); }
        @Override public void onStop() { send("pause", null); }
        @Override public void onSkipToNext() { send("next", null); }
        @Override public void onSkipToPrevious() { send("previous", null); }
        @Override public void onSeekTo(long pos) { send("seek", String.valueOf(pos)); }
        @Override public void onPlayFromMediaId(String mediaId, Bundle extras) { send("playFrom", mediaId); }
        @Override public void onPlayFromSearch(String query, Bundle extras) { send("search", query == null ? "" : query); }
    }
}
