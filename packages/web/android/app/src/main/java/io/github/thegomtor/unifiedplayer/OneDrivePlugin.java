package io.github.thegomtor.unifiedplayer;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * OneDrive: sign-in in the browser (Microsoft redirects to unifiedplayer://onedrive-callback, which opens this app
 * again), access tokens for listing folders, tags read on the phone, covers kept in files/onedrive_art.
 * Streaming is MediaWebViewClient's /_ump_onedrive_/. The outcome of a sign-in comes as a "signInResult" event.
 */
@CapacitorPlugin(name = "OneDrive")
public class OneDrivePlugin extends Plugin {
    static final String REDIRECT_HOST = "onedrive-callback";
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final Handler main = new Handler(Looper.getMainLooper());
    /** A sign-in page is open in the browser and its answer hasn't come back yet. */
    private boolean waiting = false;
    /** The answer came and is being checked with Microsoft. */
    private boolean finishing = false;

    @Override
    public void load() {
        super.load();
        if (getActivity() != null) handleRedirect(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleRedirect(intent);
    }

    /** Back in the app without an answer (back button, closed browser): the sign-in was cancelled. */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (!waiting) return;
        main.postDelayed(() -> {
            if (waiting && !finishing) {
                waiting = false;
                result(false, "Sign-in was cancelled");
            }
        }, 1500);
    }

    private void handleRedirect(Intent intent) {
        Uri u = intent == null ? null : intent.getData();
        if (u == null || !"unifiedplayer".equals(u.getScheme()) || !REDIRECT_HOST.equals(u.getHost())) return;
        intent.setData(null);
        finishing = true;
        pool.execute(() -> {
            try {
                OneDriveAccess.finishSignIn(getContext(), u);
                main.post(() -> { waiting = false; finishing = false; result(true, null); });
            } catch (Exception e) {
                String msg = e.getMessage() == null ? "Sign-in didn't work — try again" : e.getMessage();
                main.post(() -> { waiting = false; finishing = false; result(false, msg); });
            }
        });
    }

    private void result(boolean ok, String error) {
        JSObject d = new JSObject();
        d.put("ok", ok);
        if (error != null) d.put("error", error);
        notifyListeners("signInResult", d);
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("configured", OneDriveAccess.configured());
        call.resolve(r);
    }

    /** Opens Microsoft's sign-in page in the browser. */
    @PluginMethod
    public void signIn(PluginCall call) {
        if (!OneDriveAccess.configured()) { call.reject("This build has no Microsoft app registration"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, OneDriveAccess.authorizeUrl(getContext()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            waiting = true;
            finishing = false;
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("No browser found to sign in with");
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Couldn't start the sign-in" : e.getMessage());
        }
    }

    @PluginMethod
    public void token(PluginCall call) {
        pool.execute(() -> {
            try {
                String t = OneDriveAccess.token(getContext());
                if (t == null) { call.reject("Sign in to OneDrive again in Settings", "NEEDS_SIGN_IN"); return; }
                JSObject r = new JSObject();
                r.put("token", t);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Can't reach Microsoft: " + (e.getMessage() == null ? "no connection" : e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void readTags(PluginCall call) {
        String id = call.getString("fileId", "");
        if (!OneDriveAccess.ITEM_ID.matcher(id).matches()) { call.reject("Not a OneDrive file id"); return; }
        pool.execute(() -> {
            try {
                JSONObject o = OneDriveAccess.readTags(getContext(), id);
                call.resolve(JSObject.fromJSONObject(o));
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Couldn't read the file" : e.getMessage());
            }
        });
    }

    /** Deletes kept covers of songs that are gone. */
    @PluginMethod
    public void keepCovers(PluginCall call) {
        JSArray keep = call.getArray("ids", new JSArray());
        Set<String> ids = new HashSet<>();
        try { for (int i = 0; i < keep.length(); i++) ids.add(keep.getString(i)); } catch (Exception ignored) {}
        File[] files = new File(getContext().getFilesDir(), "onedrive_art").listFiles();
        if (files != null) for (File f : files) if (!ids.contains(f.getName())) //noinspection ResultOfMethodCallIgnored
            f.delete();
        call.resolve();
    }

    /** Signing out: forget the tokens and every kept cover. */
    @PluginMethod
    public void signOut(PluginCall call) {
        OneDriveAccess.signOut(getContext());
        File[] files = new File(getContext().getFilesDir(), "onedrive_art").listFiles();
        if (files != null) for (File f : files) //noinspection ResultOfMethodCallIgnored
            f.delete();
        call.resolve();
    }
}
