package io.github.thegomtor.unifiedplayer;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Tells the page what a radio station says is on air (from RadioStream). */
@CapacitorPlugin(name = "Radio")
public class RadioPlugin extends Plugin {
    private static volatile RadioPlugin instance;

    @Override
    public void load() { instance = this; }

    @Override
    protected void handleOnDestroy() { if (instance == this) instance = null; }

    static void started(String id, String name, String type) {
        RadioPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("id", id);
        if (name != null) o.put("name", name);
        if (type != null) o.put("type", type);
        p.notifyListeners("connected", o);
    }

    static void failed(String id, String reason) {
        RadioPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("reason", reason);
        p.notifyListeners("failed", o);
    }

    static void title(String id, String title) {
        RadioPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("title", title);
        p.notifyListeners("title", o);
    }
}
