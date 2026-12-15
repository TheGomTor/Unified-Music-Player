package io.github.thegomtor.unifiedplayer;

import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Collections;

/**
 * TIDAL's embed player (Tunebridge 2 only): puts the page's small helper script into TIDAL's embed frames
 * (https://embed.tidal.com only) before their own code runs. The script reports the song's position and end to
 * the app, presses play/pause, and offers the Nostr sign-in TIDAL's embed uses for full-length playback; the
 * signing itself is done by the app page, which keeps the key.
 */
@CapacitorPlugin(name = "TidalEmbed")
public class TidalEmbedPlugin extends Plugin {
    private static final String ORIGIN = "https://embed.tidal.com";
    private ScriptHandler handler;

    @PluginMethod
    public void install(PluginCall call) {
        JSObject out = new JSObject();
        if (!BuildConfig.YT_BACKGROUND) {
            out.put("supported", false);
            out.put("reason", "Only in Tunebridge 2");
            call.resolve(out);
            return;
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            out.put("supported", false);
            out.put("reason", "This phone's Android System WebView is too old: update it in the Play Store");
            call.resolve(out);
            return;
        }
        String script = call.getString("script", "");
        getActivity().runOnUiThread(() -> {
            try {
                if (handler != null) handler.remove();
                handler = WebViewCompat.addDocumentStartJavaScript(getBridge().getWebView(), script, Collections.singleton(ORIGIN));
                out.put("supported", true);
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Couldn't set up TIDAL's player: " + e.getMessage());
            }
        });
    }
}
