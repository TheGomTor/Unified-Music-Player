package io.github.thegomtor.unifiedplayer;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Hands the page's SoundCloud client ID to the stream proxy (SoundCloudAccess). Tunebridge 2 builds only. */
@CapacitorPlugin(name = "SoundCloud")
public class SoundCloudPlugin extends Plugin {
    @PluginMethod
    public void setClientId(PluginCall call) {
        if (BuildConfig.YT_BACKGROUND) SoundCloudAccess.setClientId(getContext(), call.getString("id"));
        JSObject r = new JSObject();
        r.put("ok", BuildConfig.YT_BACKGROUND);
        call.resolve(r);
    }

    /** Why the phone's stream proxy couldn't play a song (then forgotten), or nothing. */
    @PluginMethod
    public void lastError(PluginCall call) {
        String id = call.getString("id", "");
        JSObject r = new JSObject();
        r.put("reason", BuildConfig.YT_BACKGROUND ? SoundCloudAccess.lastError(id) : null);
        call.resolve(r);
    }
}
