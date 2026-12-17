package io.github.thegomtor.unifiedplayer;

import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Rational;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.util.ArrayList;
import java.util.List;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keeps playback alive with the screen off: a partial wake lock (CPU) and a Wi-Fi lock (streams)
 * while a song plays, plus the battery-optimisation exemption that phones like Xiaomi need before
 * they leave a background app alone. Also opens YouTube songs in the YouTube Music app.
 */
@CapacitorPlugin(name = "Playback")
public class PlaybackPlugin extends Plugin {

    /** Safety net: a lock is never held longer than this even if "off" never arrives. */
    private static final long MAX_HOLD_MS = 6L * 60 * 60 * 1000;

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        if (on) acquire(); else release();
        call.resolve();
    }

    @SuppressWarnings("deprecation") // WIFI_MODE_FULL_HIGH_PERF is still what background streaming needs
    private synchronized void acquire() {
        Context ctx = getContext().getApplicationContext();
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Tunebridge:playback");
                wakeLock.setReferenceCounted(false);
            }
        }
        if (wakeLock != null) wakeLock.acquire(MAX_HOLD_MS);
        if (wifiLock == null) {
            WifiManager wm = (WifiManager) ctx.getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Tunebridge:stream");
                wifiLock.setReferenceCounted(false);
            }
        }
        if (wifiLock != null && !wifiLock.isHeld()) wifiLock.acquire();
    }

    private synchronized void release() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
    }

    @Override
    protected void handleOnDestroy() {
        if (pipReceiver != null) { try { getContext().unregisterReceiver(pipReceiver); } catch (IllegalArgumentException ignored) { } pipReceiver = null; }
        release();
        super.handleOnDestroy();
    }

    /** Whether Android lets the app run unrestricted in the background. */
    @PluginMethod
    public void batteryStatus(PluginCall call) {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject r = new JSObject();
        r.put("unrestricted", pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(r);
    }

    /** Android's own "Let the app always run in the background?" prompt. */
    @PluginMethod
    public void requestUnrestrictedBattery(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
        if (!start(i)) start(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        call.resolve();
    }

    /** The app's info page (on Xiaomi it has Battery saver → No restrictions, and Autostart). */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        start(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())));
        call.resolve();
    }

    /** Open a YouTube link; Android hands it to the YouTube Music / YouTube app when installed. */
    @PluginMethod
    public void openYouTube(PluginCall call) {
        String url = call.getString("url", "");
        Uri u = Uri.parse(url);
        String host = u.getHost();
        boolean allowed = "https".equals(u.getScheme()) && host != null
            && (host.equals("music.youtube.com") || host.equals("www.youtube.com") || host.equals("youtube.com"));
        JSObject r = new JSObject();
        r.put("opened", allowed && start(new Intent(Intent.ACTION_VIEW, u)));
        call.resolve(r);
    }

    private boolean start(Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }

    /** Stop the phone from locking itself while a YouTube video plays (it has to stay visible). */
    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        onWindow(call, (w) -> {
            if (on) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    /**
     * Whether a phone or internet call is ringing or going on (AudioManager's mode; needs no phone permission), so music that
     * paused for the call isn't started again during it.
     */
    @PluginMethod
    public void callState(PluginCall call) {
        android.media.AudioManager am = (android.media.AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        int mode = am == null ? android.media.AudioManager.MODE_NORMAL : am.getMode();
        JSObject r = new JSObject();
        r.put("inCall", mode == android.media.AudioManager.MODE_IN_CALL || mode == android.media.AudioManager.MODE_IN_COMMUNICATION
            || mode == android.media.AudioManager.MODE_RINGTONE || (Build.VERSION.SDK_INT >= 30 && mode == android.media.AudioManager.MODE_CALL_SCREENING));
        call.resolve(r);
    }

    /** Dark status- and navigation-bar icons for a light theme (Daylight), light icons for the dark ones. */
    @PluginMethod
    public void setLightBars(PluginCall call) {
        boolean light = Boolean.TRUE.equals(call.getBoolean("light", false));
        onWindow(call, (w) -> {
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
            c.setAppearanceLightStatusBars(light);
            c.setAppearanceLightNavigationBars(light);
        });
    }

    /** Lower the app's screen brightness to save battery, or give it back to the system setting. */
    @PluginMethod
    public void setDimmed(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        onWindow(call, (w) -> {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.screenBrightness = on ? 0.02f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
            w.setAttributes(lp);
        });
    }

    /**
     * Show the app on top of the lock screen (no unlock needed) while a YouTube song is current, so the
     * video can keep playing there and is right there when the phone wakes.
     */
    @PluginMethod
    public void setShowWhenLocked(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        if (getActivity() == null) { call.resolve(); return; }
        getActivity().runOnUiThread(() -> {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O_MR1) {
                getActivity().setShowWhenLocked(on);
            } else {
                Window w = getActivity().getWindow();
                if (w != null) {
                    if (on) w.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
                    else w.clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
                }
            }
            call.resolve();
        });
    }

    private interface WindowChange { void apply(Window w); }

    private void onWindow(PluginCall call, WindowChange change) {
        if (getActivity() == null) { call.resolve(); return; }
        getActivity().runOnUiThread(() -> {
            Window w = getActivity().getWindow();
            if (w != null) change.apply(w);
            call.resolve();
        });
    }

    // ---- Picture-in-picture: YouTube songs keep playing in a small floating window when the app is
    // minimised (YouTube allows it: the video stays visible). The page says when it's wanted (a YouTube
    // song playing) and whether something plays (for the play/pause button on the window).

    static final String PIP_ACTION = "io.github.thegomtor.unifiedplayer.PIP_ACTION";
    /** Read by MainActivity.onUserLeaveHint on Android 8-11, which have no auto-enter. */
    static volatile boolean pipWanted = false;
    private static volatile boolean pipPlaying = false;
    private BroadcastReceiver pipReceiver;

    @Override
    public void load() {
        super.load();
        pipReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                JSObject d = new JSObject();
                d.put("action", intent.getStringExtra("action"));
                notifyListeners("pipAction", d);
            }
        };
        ContextCompat.registerReceiver(getContext(), pipReceiver, new IntentFilter(PIP_ACTION), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @PluginMethod
    public void setPip(PluginCall call) {
        pipWanted = Boolean.TRUE.equals(call.getBoolean("auto", false));
        pipPlaying = Boolean.TRUE.equals(call.getBoolean("playing", false));
        if (getActivity() == null) { call.resolve(); return; }
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().setPictureInPictureParams(pipParams(getActivity()));
            } catch (IllegalStateException | IllegalArgumentException ignored) {
                // Some phones turn picture-in-picture off; minimising then works as before.
            }
            call.resolve();
        });
    }

    /** Square window (YouTube needs its player at least ~200x200) with previous / play-pause / next. */
    static PictureInPictureParams pipParams(Context ctx) {
        List<RemoteAction> actions = new ArrayList<>();
        actions.add(pipAction(ctx, "previous", android.R.drawable.ic_media_previous, "Previous", 1));
        actions.add(pipPlaying
            ? pipAction(ctx, "pause", android.R.drawable.ic_media_pause, "Pause", 2)
            : pipAction(ctx, "play", android.R.drawable.ic_media_play, "Play", 2));
        actions.add(pipAction(ctx, "next", android.R.drawable.ic_media_next, "Next", 3));
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder()
            .setAspectRatio(new Rational(1, 1))
            .setActions(actions);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(pipWanted).setSeamlessResizeEnabled(false);
        return b.build();
    }

    private static RemoteAction pipAction(Context ctx, String action, int icon, String title, int requestCode) {
        Intent i = new Intent(PIP_ACTION).setPackage(ctx.getPackageName()).putExtra("action", action);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, requestCode, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new RemoteAction(Icon.createWithResource("android", icon), title, title, pi);
    }
}
