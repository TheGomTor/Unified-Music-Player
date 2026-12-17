package io.github.thegomtor.unifiedplayer;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Page side of Android Auto (CarMediaService): the page sends its lists (setLibrary) and what plays (update), and
 * gets the car's taps as "action" events and the connection as "car" events. Whether Android Auto is connected is
 * read the way AndroidX's CarConnection does: Android Auto's content provider plus its update broadcast.
 */
@CapacitorPlugin(name = "Car")
public class CarPlugin extends Plugin {
    static volatile CarPlugin instance;

    private static final Uri CONNECTION_URI = new Uri.Builder().scheme("content").authority("androidx.car.app.connection").build();
    private static final String CONNECTION_STATE = "CarConnectionState";
    private static final String ACTION_CONNECTION_UPDATED = "androidx.car.app.connection.action.CAR_CONNECTION_UPDATED";

    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean connected = false;
    private BroadcastReceiver receiver;

    boolean isConnected() { return connected; }

    @Override
    public void load() {
        instance = this;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) { queryConnection(); }
        };
        IntentFilter filter = new IntentFilter(ACTION_CONNECTION_UPDATED);
        // Android Auto sends it from its own app.
        if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
        else getContext().registerReceiver(receiver, filter);
        queryConnection();
        Activity a = getActivity();
        if (a != null) take(a.getIntent(), true);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        take(intent, true);
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        try { getContext().unregisterReceiver(receiver); } catch (RuntimeException ignored) { /* not registered */ }
        super.handleOnDestroy();
    }

    /** Opened by a tap in the car while the app wasn't running. */
    private void take(Intent intent, boolean launched) {
        if (intent == null) return;
        String action = intent.getStringExtra(CarMediaService.EXTRA_ACTION);
        if (action == null) return;
        String arg = intent.getStringExtra(CarMediaService.EXTRA_ARG);
        intent.removeExtra(CarMediaService.EXTRA_ACTION); // not again if the activity is recreated
        intent.removeExtra(CarMediaService.EXTRA_ARG);
        if (!IntentGuard.ours(getContext(), intent)) return; // another app, not the car service
        fire(action, arg, launched);
    }

    void fire(String action, String arg, boolean launched) {
        JSObject d = new JSObject();
        d.put("action", action);
        if (arg != null) d.put("arg", arg);
        d.put("launched", launched);
        notifyListeners("action", d, true);
    }

    private void queryConnection() {
        new Thread(() -> {
            int type = 0;
            try (Cursor c = getContext().getContentResolver().query(CONNECTION_URI, new String[] { CONNECTION_STATE }, null, null, null)) {
                if (c != null) {
                    int col = c.getColumnIndex(CONNECTION_STATE);
                    if (col >= 0 && c.moveToNext()) type = c.getInt(col);
                }
            } catch (RuntimeException ignored) {
                // No Android Auto on this phone: not connected.
            }
            final boolean now = type != 0;
            main.post(() -> {
                boolean changed = now != connected;
                connected = now;
                CarMediaService.setCarConnected(now);
                if (changed) {
                    JSObject d = new JSObject();
                    d.put("connected", now);
                    notifyListeners("car", d, true);
                }
            });
        }, "car-connection").start();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("connected", connected);
        call.resolve(r);
    }

    /** json: {recent, liked: [{id, title, artist}], playlists: [{key, name, songs}]}. */
    @PluginMethod
    public void setLibrary(PluginCall call) {
        final String json = call.getString("json");
        if (json == null) { call.reject("json is required"); return; }
        final Context ctx = getContext();
        new Thread(() -> CarMediaService.writeLibrary(ctx, json), "car-library").start();
        call.resolve();
    }

    /** What plays now: hasTrack, title, artist, album, duration/position (ms), playing, canNext, error. */
    @PluginMethod
    public void update(PluginCall call) {
        CarMediaService.nowPlaying(getContext(), call.getData());
        call.resolve();
    }
}
