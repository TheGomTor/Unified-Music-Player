package io.github.thegomtor.unifiedplayer;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Tells the page what a radio station says is on air: while the page asks (`watch`), RadioStream takes a short look
 * at the station's stream every 20 s and each new title is sent as a `title` event. A station that sends no titles
 * is reported once (`noTitles`) and left alone; failed looks are retried and reported as `failed` after three in a row.
 */
@CapacitorPlugin(name = "Radio")
public class RadioPlugin extends Plugin {
    private static final long EVERY_SEC = 20;
    private final ScheduledExecutorService pool = Executors.newSingleThreadScheduledExecutor();
    private ScheduledFuture<?> task;
    private String watching;
    private String last;
    private int failures;

    @PluginMethod
    public void watch(PluginCall call) {
        String id = call.getString("id");
        String url = call.getString("url");
        if (id == null || url == null || !(url.startsWith("http://") || url.startsWith("https://"))) { call.reject("No station address"); return; }
        synchronized (this) {
            if (id.equals(watching) && task != null && !task.isDone()) { call.resolve(); return; }
            stop();
            watching = id;
            last = null;
            failures = 0;
            final String station = id;
            task = pool.scheduleWithFixedDelay(() -> lookOnce(station, url), 0, EVERY_SEC, TimeUnit.SECONDS);
        }
        call.resolve();
    }

    @PluginMethod
    public void unwatch(PluginCall call) {
        synchronized (this) { stop(); watching = null; }
        call.resolve();
    }

    private void stop() {
        if (task != null) task.cancel(true);
        task = null;
    }

    private void lookOnce(String id, String url) {
        try {
            RadioStream.Result r = RadioStream.look(url);
            synchronized (this) {
                if (!id.equals(watching)) return;
                failures = 0;
                if (!r.sendsTitles) { emit("noTitles", id, null, null); stop(); return; }
                if (r.title != null && !r.title.equals(last)) { last = r.title; emit("title", id, "title", r.title); }
            }
        } catch (Exception e) {
            synchronized (this) {
                if (!id.equals(watching)) return;
                if (++failures == 3) emit("failed", id, "reason", e.getClass().getSimpleName() + (e.getMessage() != null ? ": " + e.getMessage() : ""));
            }
        }
    }

    private void emit(String event, String id, String key, String value) {
        JSObject o = new JSObject();
        o.put("id", id);
        if (key != null) o.put(key, value);
        notifyListeners(event, o);
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) { stop(); }
        pool.shutdownNow();
    }
}
