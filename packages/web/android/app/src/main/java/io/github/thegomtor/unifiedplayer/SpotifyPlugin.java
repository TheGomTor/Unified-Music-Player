package io.github.thegomtor.unifiedplayer;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.os.Handler;
import android.os.Looper;
import java.util.ArrayList;
import java.util.List;
import androidx.lifecycle.Lifecycle;
import androidx.appcompat.app.AppCompatActivity;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.spotify.android.appremote.api.ConnectionParams;
import com.spotify.android.appremote.api.Connector;
import com.spotify.android.appremote.api.SpotifyAppRemote;
import com.spotify.android.appremote.api.error.CouldNotFindSpotifyApp;
import com.spotify.android.appremote.api.error.NotLoggedInException;
import com.spotify.android.appremote.api.error.UserNotAuthorizedException;
import com.spotify.protocol.client.CallResult;
import com.spotify.protocol.client.Subscription;
import com.spotify.protocol.types.Empty;
import com.spotify.protocol.types.PlayerState;

/**
 * Spotify for the Android app.
 *
 * Playback: Spotify songs are DRM-protected, so they play in the Spotify app, remote-controlled with
 * the official App Remote SDK (needs the Spotify app installed and Premium to pick songs). Player state
 * changes come back as "playerState" events.
 *
 * Sign-in for the Web API (search, the user's library): the page opens Spotify's authorize page in the
 * browser (openAuth, accounts.spotify.com only); Spotify redirects to unifiedplayer://spotify-callback,
 * which opens this app again, and the URL is handed to the page as an "authRedirect" event.
 */
@CapacitorPlugin(name = "Spotify")
public class SpotifyPlugin extends Plugin {

    static final String REDIRECT_SCHEME = "unifiedplayer";
    static final String REDIRECT_HOST = "spotify-callback";

    private SpotifyAppRemote remote;
    private Subscription<PlayerState> stateSub;
    private boolean connecting = false;
    /** Calls that asked to connect while a connection was already being made: answered together with it. */
    private final List<PluginCall> waiting = new ArrayList<>();
    /** Counts connection attempts, so a time-out only ends the attempt it was set for. */
    private int attempt = 0;
    /** How long to wait for the Spotify app before giving up (it may need a moment to start, or show its consent screen). */
    private static final long CONNECT_TIMEOUT_MS = 30_000;

    /** The live plugin, so closing the app can pause Spotify (AppClose). */
    private static volatile SpotifyPlugin instance;

    @Override
    public void load() {
        super.load();
        instance = this;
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

    @PluginMethod
    public void isInstalled(PluginCall call) {
        JSObject r = new JSObject();
        r.put("installed", SpotifyAppRemote.isSpotifyInstalled(getContext()));
        call.resolve(r);
    }

    /** Open Spotify's sign-in page in the browser. Only accounts.spotify.com is allowed. */
    @PluginMethod
    public void openAuth(PluginCall call) {
        String url = call.getString("url", "");
        Uri u = Uri.parse(url);
        if (!"https".equals(u.getScheme()) || !"accounts.spotify.com".equals(u.getHost())) { call.reject("Not a Spotify sign-in address"); return; }
        if (!open(new Intent(Intent.ACTION_VIEW, u))) { call.reject("No browser found to sign in with"); return; }
        call.resolve();
    }

    /** The Play Store page of the Spotify app. */
    @PluginMethod
    public void openStore(PluginCall call) {
        if (!open(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.spotify.music"))))
            open(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=com.spotify.music")));
        call.resolve();
    }

    private boolean open(Intent i) {
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); return true; } catch (ActivityNotFoundException | SecurityException e) { return false; }
    }

    /** Connect to the Spotify app (first time: Spotify asks to allow this app). */
    @PluginMethod
    public void connect(PluginCall call) {
        String clientId = call.getString("clientId", "");
        if (clientId == null || clientId.isEmpty()) { call.reject("Add your Spotify client ID in Settings first"); return; }
        if (remote != null && remote.isConnected()) { call.resolve(); return; }
        if (!SpotifyAppRemote.isSpotifyInstalled(getContext())) { call.reject("Install the Spotify app to play Spotify songs", "NOT_INSTALLED"); return; }
        // A second request (e.g. "play" while the early connect for the next song is still running) waits for the same one.
        final int mine;
        synchronized (this) {
            waiting.add(call);
            if (connecting) return;
            connecting = true;
            mine = ++attempt;
        }
        final boolean wasInFront = inFront();
        ConnectionParams params = new ConnectionParams.Builder(clientId)
            .setRedirectUri(REDIRECT_SCHEME + "://" + REDIRECT_HOST)
            .showAuthView(true)
            .build();
        // If Spotify never answers (it can stay asleep on phones that stop background apps), don't stay stuck "connecting".
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            finish(mine, false, "The Spotify app didn't answer. Open Spotify once, check you're logged in, then try again.", "CONNECT_TIMEOUT");
        }, CONNECT_TIMEOUT_MS);
        SpotifyAppRemote.connect(getActivity() != null ? getActivity() : getContext(), params, new Connector.ConnectionListener() {
            private boolean answered = false;

            @Override
            public void onConnected(SpotifyAppRemote r) {
                remote = r;
                subscribe();
                // Waking Spotify can bring its screen up: the app is one player, so come back in front.
                if (wasInFront) bringBack();
                if (!answered) { answered = true; finish(mine, true, null, null); }
            }

            @Override
            public void onFailure(Throwable error) {
                if (attempt == mine) dropRemote(); // an old attempt failing late mustn't drop a newer connection
                if (!answered) { answered = true; finish(mine, false, describe(error), code(error)); return; }
                notifyListeners("disconnected", new JSObject()); // the connection was lost later
            }
        });
    }

    /** Ends connection attempt `mine` (if it's still the current one) and answers every call waiting for it. */
    private void finish(int mine, boolean ok, String message, String code) {
        List<PluginCall> calls;
        synchronized (this) {
            if (!connecting || attempt != mine) return; // already timed out, or a newer attempt owns the waiting calls
            connecting = false;
            calls = new ArrayList<>(waiting);
            waiting.clear();
        }
        for (PluginCall c : calls) { if (ok) c.resolve(); else c.reject(message, code); }
    }

    /** Our screen is showing (not in the background, not in picture-in-picture behind another app). */
    private boolean inFront() {
        Activity a = getActivity();
        return a instanceof AppCompatActivity && ((AppCompatActivity) a).getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
    }

    /**
     * Spotify sometimes opens its own screen when it's woken up or told to play. Put ours back on top, twice:
     * right away and once Spotify has finished starting. Android may refuse this if we're no longer in front;
     * that only means Spotify's screen stays up.
     */
    private void bringBack() {
        Runnable r = () -> {
            Activity a = getActivity();
            if (a == null || inFront()) return;
            try {
                Intent i = new Intent(a, MainActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                a.startActivity(i);
            } catch (RuntimeException ignored) { /* not allowed from the background: nothing else to do */ }
        };
        Handler h = new Handler(Looper.getMainLooper());
        h.postDelayed(r, 150);
        h.postDelayed(r, 900);
    }

    private static String describe(Throwable e) {
        if (e instanceof CouldNotFindSpotifyApp) return "Install the Spotify app to play Spotify songs";
        if (e instanceof NotLoggedInException) return "Log in to the Spotify app first";
        if (e instanceof UserNotAuthorizedException) return "Spotify didn't allow this app: check the client ID, package name and SHA-1 in the Spotify dashboard";
        String m = e.getMessage();
        return m == null || m.isEmpty() ? "Couldn't connect to the Spotify app" : "Couldn't connect to the Spotify app: " + m;
    }

    private static String code(Throwable e) {
        if (e instanceof CouldNotFindSpotifyApp) return "NOT_INSTALLED";
        if (e instanceof NotLoggedInException) return "NOT_LOGGED_IN";
        if (e instanceof UserNotAuthorizedException) return "NOT_AUTHORIZED";
        return "CONNECT_FAILED";
    }

    private void subscribe() {
        if (remote == null) return;
        if (stateSub != null) stateSub.cancel();
        stateSub = remote.getPlayerApi().subscribeToPlayerState();
        stateSub.setEventCallback(s -> {
            JSObject d = new JSObject();
            d.put("uri", s.track != null ? s.track.uri : null);
            d.put("paused", s.isPaused);
            d.put("positionMs", s.playbackPosition);
            d.put("durationMs", s.track != null ? s.track.duration : 0);
            notifyListeners("playerState", d);
        });
    }

    private void dropRemote() {
        if (stateSub != null) { stateSub.cancel(); stateSub = null; }
        if (remote != null) { SpotifyAppRemote.disconnect(remote); remote = null; }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        dropRemote();
        call.resolve();
    }

    @PluginMethod
    public void play(PluginCall call) {
        String uri = call.getString("uri", "");
        if (uri == null || !uri.startsWith("spotify:track:")) { call.reject("Not a Spotify song"); return; }
        if (!connected(call)) return;
        final boolean wasInFront = inFront();
        CallResult<Empty> r = remote.getPlayerApi().play(uri);
        r.setResultCallback(e -> { if (wasInFront) bringBack(); call.resolve(); });
        r.setErrorCallback(err -> call.reject(err.getMessage() == null ? "Spotify didn't accept that" : err.getMessage()));
    }

    @PluginMethod
    public void pause(PluginCall call) {
        if (!connected(call)) return;
        answer(call, remote.getPlayerApi().pause());
    }

    @PluginMethod
    public void resume(PluginCall call) {
        if (!connected(call)) return;
        answer(call, remote.getPlayerApi().resume());
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        if (!connected(call)) return;
        // Not call.getLong: it only accepts values JSON parsed as Long, and a position like 95000 arrives as an
        // Integer, so it fell back to 0 and every seek restarted the song. optLong takes any number.
        long ms = call.getData().optLong("ms", -1L);
        if (ms < 0) { call.reject("No position to seek to"); return; }
        answer(call, remote.getPlayerApi().seekTo(Math.max(0L, ms)));
    }

    private boolean connected(PluginCall call) {
        if (remote != null && remote.isConnected()) return true;
        call.reject("Not connected to the Spotify app", "NOT_CONNECTED");
        return false;
    }

    private static void answer(PluginCall call, CallResult<Empty> r) {
        r.setResultCallback(e -> call.resolve());
        r.setErrorCallback(err -> call.reject(err.getMessage() == null ? "Spotify didn't accept that" : err.getMessage()));
    }

    /**
     * Closing the app: pause Spotify if it's playing (it runs in its own app, so it would otherwise keep
     * going), then disconnect and call done. The connection is taken from the plugin first, so the
     * plugin's own teardown doesn't disconnect before the pause gets through.
     */
    static void pauseForClose(Runnable done) {
        SpotifyPlugin p = instance;
        SpotifyAppRemote r = p != null ? p.remote : null;
        if (r == null || !r.isConnected()) { done.run(); return; }
        if (p.stateSub != null) { p.stateSub.cancel(); p.stateSub = null; }
        p.remote = null;
        Runnable finish = () -> { SpotifyAppRemote.disconnect(r); done.run(); };
        CallResult<PlayerState> state = r.getPlayerApi().getPlayerState();
        state.setResultCallback(s -> {
            if (s == null || s.isPaused) { finish.run(); return; }
            CallResult<Empty> pause = r.getPlayerApi().pause();
            pause.setResultCallback(e -> finish.run());
            pause.setErrorCallback(e -> finish.run());
        });
        state.setErrorCallback(e -> finish.run());
    }

    @Override
    protected void handleOnDestroy() {
        dropRemote();
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }
}
