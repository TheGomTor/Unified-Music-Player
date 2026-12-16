package io.github.thegomtor.unifiedplayer;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Funkwhale sign-in: the page opens the user's Funkwhale server's own sign-in page (/authorize) in the browser;
 * the server sends the browser to unifiedplayer://funkwhale-callback, which opens this app again, and the
 * address is handed to the page as an "authRedirect" event. The page swaps the code for tokens itself.
 */
@CapacitorPlugin(name = "Funkwhale")
public class FunkwhalePlugin extends Plugin {

    static final String REDIRECT_SCHEME = "unifiedplayer";
    static final String REDIRECT_HOST = "funkwhale-callback";

    @Override
    public void load() {
        super.load();
        // The app may have been closed while the browser was open: the redirect then starts it.
        if (getActivity() != null) handleRedirect(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleRedirect(intent);
    }

    private void handleRedirect(Intent intent) {
        Uri u = intent == null ? null : intent.getData();
        if (u == null || !REDIRECT_SCHEME.equals(u.getScheme()) || !REDIRECT_HOST.equals(u.getHost())) return;
        JSObject d = new JSObject();
        d.put("url", u.toString());
        notifyListeners("authRedirect", d, true); // kept until the page listens
        intent.setData(null);
    }

    /** Opens a Funkwhale server's sign-in page in the browser. Only http(s) addresses whose path is /authorize. */
    @PluginMethod
    public void openAuth(PluginCall call) {
        Uri u = Uri.parse(call.getString("url", ""));
        String scheme = u.getScheme();
        if (!("https".equals(scheme) || "http".equals(scheme)) || u.getHost() == null || !"/authorize".equals(u.getPath())) {
            call.reject("Not a Funkwhale sign-in address");
            return;
        }
        Intent i = new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); } catch (ActivityNotFoundException | SecurityException e) { call.reject("No browser found to sign in with"); return; }
        call.resolve();
    }
}
