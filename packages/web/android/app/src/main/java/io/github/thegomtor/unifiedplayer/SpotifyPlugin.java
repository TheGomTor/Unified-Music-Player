package io.github.thegomtor.unifiedplayer;

import android.content.ActivityNotFoundException;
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
        if (connecting) { call.reject("Already connecting to Spotify"); return; }
        connecting = true;
        ConnectionParams params = new ConnectionParams.Builder(clientId)
            .setRedirectUri(REDIRECT_SCHEME + "://" + REDIRECT_HOST)
            .showAuthView(true)
            .build();
        SpotifyAppRemote.connect(getActivity() != null ? getActivity() : getContext(), params, new Connector.ConnectionListener() {
            private boolean answered = false;

            @Override
            public void onConnected(SpotifyAppRemote r) {
                connecting = false;
                remote = r;
                subscribe();
                if (!answered) { answered = true; call.resolve(); }
            }

            @Override
            public void onFailure(Throwable error) {
                connecting = false;
                dropRemote();
                if (!answered) { answered = true; call.reject(describe(error), code(error)); return; }
                notifyListeners("disconnected", new JSObject()); // the connection was lost later
            }
        });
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
        answer(call, remote.getPlayerApi().play(uri));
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

    @Override
    protected void handleOnDestroy() {
        dropRemote();
        super.handleOnDestroy();
    }
}
