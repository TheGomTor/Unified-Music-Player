package io.github.thegomtor.unifiedplayer;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Page side of the home-screen widgets: the page sends the current song (update, setCover) and gets the
 * widget's buttons back as "action" events. Opened from a widget button while closed, the app plays and
 * then goes back to the background (toBack), so a tap on play doesn't leave the app in front.
 */
@CapacitorPlugin(name = "Widget")
public class WidgetPlugin extends Plugin {
    static volatile WidgetPlugin instance;
    private boolean launchedToPlay = false;
    private boolean resumed = false;
    private boolean pendingPip = false;
    private int coverToken = 0;

    @Override
    public void load() {
        instance = this;
        // Buttons drawn while the app was closed open the app; now they can be broadcasts again.
        WidgetRenderer.renderAll(getContext());
        Activity a = getActivity();
        if (a != null) take(a.getIntent(), true);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        take(intent, false);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        resumed = true;
        if (pendingPip) {
            pendingPip = false;
            Activity a = getActivity();
            // Give the page a moment to show the video before shrinking.
            if (a != null) a.getWindow().getDecorView().postDelayed(() -> pip(a), 300);
        }
    }

    @Override
    protected void handleOnPause() {
        resumed = false;
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        WidgetRenderer.renderAll(getContext());
        super.handleOnDestroy();
    }

    /** launched: the tap opened the app (from the widget's activity intent). */
    private void take(Intent intent, boolean launched) {
        if (intent == null) return;
        String action = intent.getStringExtra(WidgetRenderer.EXTRA);
        if (action == null) return;
        intent.removeExtra(WidgetRenderer.EXTRA); // not again if the activity is recreated
        if (!IntentGuard.ours(getContext(), intent)) return; // another app, not our widget
        fire(action, launched);
    }

    /** launched: the tap opened the app, so it goes back to the background (or the floating window) once playing. */
    void fire(String action, boolean launched) {
        if (launched && !"open".equals(action) && !"like".equals(action) && !"pause".equals(action)) launchedToPlay = true;
        JSObject d = new JSObject();
        d.put("action", action);
        d.put("launched", launched);
        notifyListeners("action", d, true);
    }

    void requestRefresh() {
        notifyListeners("refresh", new JSObject());
    }

    @PluginMethod
    public void update(PluginCall call) {
        SharedPreferences.Editor e = WidgetRenderer.prefs(getContext()).edit();
        e.putBoolean("hasTrack", Boolean.TRUE.equals(call.getBoolean("hasTrack", false)));
        e.putString("title", call.getString("title", ""));
        e.putString("artist", call.getString("artist", ""));
        e.putBoolean("playing", Boolean.TRUE.equals(call.getBoolean("playing", false)));
        e.putBoolean("liked", Boolean.TRUE.equals(call.getBoolean("liked", false)));
        // Numbers through getData().optLong: call.getLong mishandles values JSON parsed as Integer.
        e.putInt("color", (int) call.getData().optLong("color", 0xFF8B5CF6L));
        e.putLong("position", call.getData().optLong("position", 0));
        e.putLong("duration", call.getData().optLong("duration", 0));
        e.putLong("updatedAt", System.currentTimeMillis());
        e.putBoolean("ytPlay", Boolean.TRUE.equals(call.getBoolean("ytPlay", false)));
        e.putBoolean("ytNext", Boolean.TRUE.equals(call.getBoolean("ytNext", false)));
        e.putBoolean("ytPrev", Boolean.TRUE.equals(call.getBoolean("ytPrev", false)));
        e.apply();
        WidgetRenderer.renderAll(getContext());
        call.resolve();
    }

    /** data: base64 JPEG/PNG drawn by the page; url: a cover the page couldn't read (other site); neither: no cover. */
    @PluginMethod
    public void setCover(PluginCall call) {
        final Context ctx = getContext();
        final int token = ++coverToken;
        String data = call.getString("data");
        String url = call.getString("url");
        File f = WidgetRenderer.coverFile(ctx);
        if (data != null) {
            try {
                byte[] bytes = Base64.decode(data, Base64.DEFAULT);
                try (FileOutputStream out = new FileOutputStream(f)) { out.write(bytes); }
            } catch (Exception ex) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
            WidgetRenderer.renderAll(ctx);
            CarMediaService.coverChanged();
        } else if (url != null && (url.startsWith("https://") || url.startsWith("http://"))) {
            new Thread(() -> download(ctx, url, token), "widget-cover").start();
        } else {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
            WidgetRenderer.renderAll(ctx);
            CarMediaService.coverChanged();
        }
        call.resolve();
    }

    private void download(Context ctx, String url, int token) {
        Bitmap b = null;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(15000);
            if (c.getResponseCode() == 200) {
                try (InputStream in = c.getInputStream()) { b = BitmapFactory.decodeStream(in); }
            }
        } catch (Exception ignored) {
            // No cover then.
        } finally {
            if (c != null) c.disconnect();
        }
        if (token != coverToken) return; // a newer song's cover came meanwhile
        File f = WidgetRenderer.coverFile(ctx);
        if (b != null) {
            int max = 320;
            if (b.getWidth() > max || b.getHeight() > max) {
                float s = (float) max / Math.max(b.getWidth(), b.getHeight());
                b = Bitmap.createScaledBitmap(b, Math.round(b.getWidth() * s), Math.round(b.getHeight() * s), true);
            }
            try (FileOutputStream out = new FileOutputStream(f)) {
                b.compress(Bitmap.CompressFormat.PNG, 100, out);
            } catch (Exception ex) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        } else {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
        WidgetRenderer.renderAll(ctx);
        CarMediaService.coverChanged();
    }

    @PluginMethod
    public void count(PluginCall call) {
        JSObject r = new JSObject();
        r.put("count", WidgetRenderer.count(getContext()));
        call.resolve(r);
    }

    /** A widget tap opened the app for a YouTube song and it plays: shrink into the floating window. */
    @PluginMethod
    public void enterPip(PluginCall call) {
        final Activity a = getActivity();
        if (launchedToPlay && a != null) {
            launchedToPlay = false;
            a.runOnUiThread(() -> {
                if (resumed) pip(a); else pendingPip = true;
            });
        }
        call.resolve();
    }

    private static void pip(Activity a) {
        try {
            if (!a.isInPictureInPictureMode() && !a.isFinishing()) a.enterPictureInPictureMode(PlaybackPlugin.pipParams(a));
        } catch (IllegalStateException | IllegalArgumentException ignored) {
            // Picture-in-picture turned off for this app: the song plays in the app instead.
        }
    }

    /** Playing after a widget tap opened the app: go back to where the user was. */
    @PluginMethod
    public void toBack(PluginCall call) {
        final Activity a = getActivity();
        if (launchedToPlay && a != null) {
            launchedToPlay = false;
            a.runOnUiThread(() -> a.moveTaskToBack(true));
        }
        call.resolve();
    }
}
