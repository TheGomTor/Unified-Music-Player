package io.github.thegomtor.unifiedplayer;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.view.View;
import android.widget.RemoteViews;
import java.io.File;

/**
 * Draws the home-screen widgets (small 2×2, wide 4×1, large 4×2) from the last state the page sent
 * (WidgetPlugin.update), kept in SharedPreferences and a cover file so widgets also show after a reboot
 * or with the app closed. While the app runs, buttons are broadcasts to WidgetActionReceiver; while it
 * doesn't, they open the app with the action, which then plays (and goes back to the background).
 */
final class WidgetRenderer {
    static final String PREFS = "widget";
    static final String EXTRA = "ump_widget";
    static final String ACTION_PREFIX = "io.github.thegomtor.unifiedplayer.widget.";
    private static final String COVER_FILE = "widget_cover.png";

    enum Kind {
        SMALL(WidgetProvider.Small.class, R.layout.widget_small),
        WIDE(WidgetProvider.Wide.class, R.layout.widget_wide),
        LARGE(WidgetProvider.Large.class, R.layout.widget_large);

        final Class<?> cls;
        final int layout;
        Kind(Class<?> cls, int layout) { this.cls = cls; this.layout = layout; }
    }

    private WidgetRenderer() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static File coverFile(Context ctx) { return new File(ctx.getApplicationContext().getFilesDir(), COVER_FILE); }

    static int count(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        if (m == null) return 0;
        int n = 0;
        for (Kind k : Kind.values()) n += m.getAppWidgetIds(new ComponentName(ctx, k.cls)).length;
        return n;
    }

    static void renderAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        if (m == null) return;
        Bitmap cover = null;
        boolean loaded = false;
        for (Kind k : Kind.values()) {
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, k.cls));
            if (ids.length == 0) continue;
            if (!loaded) { cover = loadCover(ctx); loaded = true; }
            RemoteViews v = build(ctx, k, cover);
            for (int id : ids) m.updateAppWidget(id, v);
        }
    }

    static void render(Context ctx, Kind k, int[] ids) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        if (m == null || ids.length == 0) return;
        RemoteViews v = build(ctx, k, loadCover(ctx));
        for (int id : ids) m.updateAppWidget(id, v);
    }

    /** The app has closed: show the song as paused (its process ends right after). */
    static void markStopped(Context ctx) {
        prefs(ctx).edit().putBoolean("playing", false).commit();
        renderAll(ctx);
    }

    private static Bitmap loadCover(Context ctx) {
        File f = coverFile(ctx);
        if (!f.exists()) return null;
        try {
            Bitmap b = BitmapFactory.decodeFile(f.getAbsolutePath());
            return b == null ? null : rounded(b);
        } catch (RuntimeException | OutOfMemoryError e) {
            return null;
        }
    }

    private static Bitmap rounded(Bitmap src) {
        int size = Math.min(src.getWidth(), src.getHeight());
        Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        BitmapShader sh = new BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        android.graphics.Matrix mx = new android.graphics.Matrix();
        mx.setTranslate(-(src.getWidth() - size) / 2f, -(src.getHeight() - size) / 2f);
        sh.setLocalMatrix(mx);
        p.setShader(sh);
        float r = size * 0.09f;
        c.drawRoundRect(new RectF(0, 0, size, size), r, r, p);
        return out;
    }

    private static RemoteViews build(Context ctx, Kind k, Bitmap cover) {
        SharedPreferences s = prefs(ctx);
        boolean hasTrack = s.getBoolean("hasTrack", false);
        boolean playing = hasTrack && s.getBoolean("playing", false);
        boolean alive = WidgetPlugin.instance != null;
        RemoteViews v = new RemoteViews(ctx.getPackageName(), k.layout);

        v.setInt(R.id.w_bg, "setColorFilter", background(s.getInt("color", 0xFF8B5CF6)));
        if (cover != null) v.setImageViewBitmap(R.id.w_cover, cover);
        else v.setImageViewResource(R.id.w_cover, R.mipmap.ic_launcher);

        v.setOnClickPendingIntent(R.id.w_root, open(ctx));
        v.setImageViewResource(R.id.w_play, playing ? R.drawable.ic_w_pause : R.drawable.ic_w_play);
        v.setContentDescription(R.id.w_play, playing ? "Pause" : "Play");
        // A button that lands on a YouTube song opens the app (it then shrinks into the floating window),
        // since YouTube only plays visibly; the others work in the background.
        v.setOnClickPendingIntent(R.id.w_play, button(ctx, playing ? "pause" : "play", alive && !(!playing && s.getBoolean("ytPlay", false))));

        if (k != Kind.SMALL) {
            v.setTextViewText(R.id.w_title, hasTrack ? s.getString("title", "") : "Tunebridge");
            v.setTextViewText(R.id.w_artist, hasTrack ? s.getString("artist", "") : "Tap to start listening");
            v.setOnClickPendingIntent(R.id.w_prev, button(ctx, "previous", alive && !s.getBoolean("ytPrev", false)));
            v.setOnClickPendingIntent(R.id.w_next, button(ctx, "next", alive && !s.getBoolean("ytNext", false)));
        }
        if (k == Kind.LARGE) {
            boolean liked = s.getBoolean("liked", false);
            v.setImageViewResource(R.id.w_like, liked ? R.drawable.ic_w_heart_fill : R.drawable.ic_w_heart);
            v.setContentDescription(R.id.w_like, liked ? "Remove from Liked songs" : "Like");
            v.setViewVisibility(R.id.w_like, hasTrack ? View.VISIBLE : View.INVISIBLE);
            v.setOnClickPendingIntent(R.id.w_like, button(ctx, "like", alive));
            long dur = s.getLong("duration", 0);
            long pos = s.getLong("position", 0);
            if (playing) pos += System.currentTimeMillis() - s.getLong("updatedAt", System.currentTimeMillis());
            if (dur > 0) {
                v.setViewVisibility(R.id.w_progress, View.VISIBLE);
                v.setProgressBar(R.id.w_progress, 1000, (int) Math.max(0, Math.min(1000, pos * 1000 / dur)), false);
            } else {
                v.setViewVisibility(R.id.w_progress, View.INVISIBLE);
            }
        }
        return v;
    }

    /** A dark tint of the cover colour, like the app's own background glow. */
    static int background(int accent) {
        int r = Color.red(accent), g = Color.green(accent), b = Color.blue(accent);
        return Color.argb(0xF2, (int) (r * 0.32f + 12), (int) (g * 0.32f + 12), (int) (b * 0.32f + 16));
    }

    private static PendingIntent open(Context ctx) {
        return activity(ctx, "open", 100);
    }

    private static int code(String action) {
        switch (action) {
            case "play": return 101;
            case "pause": return 102;
            case "previous": return 103;
            case "next": return 104;
            case "like": return 105;
            default: return 109;
        }
    }

    /** inBackground: a broadcast handled while the app stays where it is; otherwise the tap opens the app. */
    private static PendingIntent button(Context ctx, String action, boolean inBackground) {
        if (!inBackground) return activity(ctx, action, code(action) + 100);
        Intent i = new Intent(ctx, WidgetActionReceiver.class).setAction(ACTION_PREFIX + action);
        return PendingIntent.getBroadcast(ctx, code(action), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Intent launch(Context ctx, String action) {
        return IntentGuard.stamp(ctx, new Intent(ctx, AppActivity.class)
            .setAction(ACTION_PREFIX + "open." + action)
            .putExtra(EXTRA, action)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private static PendingIntent activity(Context ctx, String action, int code) {
        return PendingIntent.getActivity(ctx, code, launch(ctx, action), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
