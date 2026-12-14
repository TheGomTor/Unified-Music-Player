package io.github.thegomtor.unifiedplayer;

import android.net.Uri;
import androidx.mediarouter.app.MediaRouteChooserDialog;
import androidx.mediarouter.app.MediaRouteControllerDialog;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.cast.MediaInfo;
import com.google.android.gms.cast.MediaLoadRequestData;
import com.google.android.gms.cast.MediaMetadata;
import com.google.android.gms.cast.MediaSeekOptions;
import com.google.android.gms.cast.MediaStatus;
import com.google.android.gms.cast.framework.CastContext;
import com.google.android.gms.cast.framework.CastSession;
import com.google.android.gms.cast.framework.SessionManager;
import com.google.android.gms.cast.framework.SessionManagerListener;
import com.google.android.gms.cast.framework.media.RemoteMediaClient;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.images.WebImage;
import org.json.JSONObject;

/**
 * Google Cast (Chromecast, Google/Nest speakers, TVs with Chromecast built in). The page picks the device
 * (pick → Android's device list), then sends each song with load; the queue stays in Tunebridge. Phone songs are
 * served by CastServer on the Wi-Fi while a session is on; Subsonic songs go straight from the server.
 * Events: "session" {state: none|connecting|connected, device}, "state" {status, time, duration}, "ended", "error".
 */
@CapacitorPlugin(name = "Cast")
public class CastPlugin extends Plugin {
    private CastContext cast;
    private CastServer server;
    private RemoteMediaClient client;
    private boolean sawPlaying;
    private String state = "none";
    private String device = null;

    private final RemoteMediaClient.Callback mediaCallback = new RemoteMediaClient.Callback() {
        @Override
        public void onStatusUpdated() { reportStatus(); }
    };
    private final RemoteMediaClient.ProgressListener progress = (pos, dur) -> {
        JSObject o = new JSObject();
        o.put("time", pos / 1000.0);
        if (dur > 0) o.put("duration", dur / 1000.0);
        notifyListeners("state", o);
    };

    private final SessionManagerListener<CastSession> sessions = new SessionManagerListener<CastSession>() {
        @Override public void onSessionStarting(CastSession s) { setSession("connecting", s); }
        @Override public void onSessionStarted(CastSession s, String id) { attach(s); }
        @Override public void onSessionStartFailed(CastSession s, int error) { detach("Couldn't connect to the device (" + error + ")."); }
        @Override public void onSessionEnding(CastSession s) { }
        @Override public void onSessionEnded(CastSession s, int error) { detach(null); }
        @Override public void onSessionResuming(CastSession s, String id) { setSession("connecting", s); }
        @Override public void onSessionResumed(CastSession s, boolean wasSuspended) { attach(s); }
        @Override public void onSessionResumeFailed(CastSession s, int error) { detach(null); }
        @Override public void onSessionSuspended(CastSession s, int reason) { }
    };

    @Override
    public void load() {
        getActivity().runOnUiThread(() -> {
            try {
                if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(getContext()) != ConnectionResult.SUCCESS) return;
                cast = CastContext.getSharedInstance(getContext());
                SessionManager sm = cast.getSessionManager();
                sm.addSessionManagerListener(sessions, CastSession.class);
                CastSession s = sm.getCurrentCastSession();
                if (s != null && s.isConnected()) attach(s);
            } catch (RuntimeException e) {
                cast = null; // no Google Play services / Cast on this phone
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (cast != null) cast.getSessionManager().removeSessionManagerListener(sessions, CastSession.class);
        stopServer();
    }

    private void setSession(String st, CastSession s) {
        state = st;
        device = s != null && s.getCastDevice() != null ? s.getCastDevice().getFriendlyName() : device;
        JSObject o = new JSObject();
        o.put("state", state);
        o.put("device", device);
        notifyListeners("session", o, true);
    }

    private void attach(CastSession s) {
        if (client != null) { client.unregisterCallback(mediaCallback); client.removeProgressListener(progress); }
        client = s.getRemoteMediaClient();
        if (client != null) { client.registerCallback(mediaCallback); client.addProgressListener(progress, 1000); }
        if (server == null) server = CastServer.start(getContext());
        setSession("connected", s);
    }

    private void detach(String error) {
        if (client != null) { client.unregisterCallback(mediaCallback); client.removeProgressListener(progress); }
        client = null;
        stopServer();
        if (error != null) emitError(error);
        device = null;
        setSession("none", null);
    }

    private void stopServer() {
        if (server != null) server.stop();
        server = null;
    }

    private void reportStatus() {
        if (client == null) return;
        MediaStatus st = client.getMediaStatus();
        if (st == null) return;
        int ps = st.getPlayerState();
        JSObject o = new JSObject();
        if (ps == MediaStatus.PLAYER_STATE_PLAYING) { sawPlaying = true; o.put("status", "playing"); }
        else if (ps == MediaStatus.PLAYER_STATE_PAUSED) o.put("status", "paused");
        else if (ps == MediaStatus.PLAYER_STATE_BUFFERING || ps == MediaStatus.PLAYER_STATE_LOADING) o.put("status", "loading");
        else if (ps == MediaStatus.PLAYER_STATE_IDLE) {
            int reason = st.getIdleReason();
            if (reason == MediaStatus.IDLE_REASON_FINISHED && sawPlaying) { sawPlaying = false; notifyListeners("ended", new JSObject()); return; }
            if (reason == MediaStatus.IDLE_REASON_ERROR) { sawPlaying = false; emitError("The device couldn't play this song."); return; }
            return;
        }
        o.put("time", client.getApproximateStreamPosition() / 1000.0);
        long d = client.getStreamDuration();
        if (d > 0) o.put("duration", d / 1000.0);
        notifyListeners("state", o);
    }

    private void emitError(String msg) {
        JSObject o = new JSObject();
        o.put("message", msg);
        notifyListeners("error", o);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject o = new JSObject();
        o.put("available", cast != null);
        o.put("state", state);
        o.put("device", device);
        call.resolve(o);
    }

    /** Android's device list (not connected), or the connected device's dialog with Stop casting. */
    @PluginMethod
    public void pick(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (cast == null) { call.reject("Casting needs Google Play services."); return; }
            try {
                CastSession s = cast.getSessionManager().getCurrentCastSession();
                if (s != null && s.isConnected()) {
                    new MediaRouteControllerDialog(getActivity()).show();
                } else {
                    MediaRouteChooserDialog d = new MediaRouteChooserDialog(getActivity());
                    d.setRouteSelector(cast.getMergedSelector());
                    d.show();
                }
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Couldn't open the device list: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (cast != null) cast.getSessionManager().endCurrentSession(true);
            call.resolve();
        });
    }

    @PluginMethod
    public void loadMedia(PluginCall call) {
        JSONObject d = call.getData();
        getActivity().runOnUiThread(() -> {
            if (client == null) { call.reject("Not casting."); return; }
            String url = d.optString("url", "");
            boolean local = url.startsWith("/") || url.startsWith("https://localhost/") || url.startsWith("http://localhost/");
            if (local && server == null) server = CastServer.start(getContext());
            if (local && server == null) { call.reject("Connect the phone to the same Wi-Fi as the device to cast its songs."); return; }
            String mime = local ? server.mimeOf(url) : null;
            if (mime == null) mime = d.optString("contentType", "audio/mpeg");
            MediaMetadata md = new MediaMetadata(MediaMetadata.MEDIA_TYPE_MUSIC_TRACK);
            md.putString(MediaMetadata.KEY_TITLE, d.optString("title", ""));
            md.putString(MediaMetadata.KEY_ARTIST, d.optString("artist", ""));
            md.putString(MediaMetadata.KEY_ALBUM_TITLE, d.optString("album", ""));
            String art = d.optString("art", "");
            if (!art.isEmpty() && server != null) art = server.rewrite(art);
            if (art.startsWith("http")) md.addImage(new WebImage(Uri.parse(art)));
            MediaInfo.Builder info = new MediaInfo.Builder(local ? server.rewrite(url) : url)
                .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED)
                .setContentType(mime)
                .setMetadata(md);
            double dur = d.optDouble("durationSec", 0);
            if (dur > 0) info.setStreamDuration((long) (dur * 1000));
            sawPlaying = false;
            MediaLoadRequestData req = new MediaLoadRequestData.Builder()
                .setMediaInfo(info.build())
                .setAutoplay(d.optBoolean("play", true))
                .setCurrentTime((long) (d.optDouble("startSec", 0) * 1000))
                .build();
            client.load(req);
            call.resolve();
        });
    }

    @PluginMethod
    public void play(PluginCall call) { onClient(call, c -> c.play()); }

    @PluginMethod
    public void pause(PluginCall call) { onClient(call, c -> c.pause()); }

    @PluginMethod
    public void stopMedia(PluginCall call) { onClient(call, c -> { sawPlaying = false; c.stop(); }); }

    @PluginMethod
    public void seek(PluginCall call) {
        long ms = (long) (call.getData().optDouble("sec", 0) * 1000);
        onClient(call, c -> c.seek(new MediaSeekOptions.Builder().setPosition(ms).build()));
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        double v = call.getData().optDouble("volume", 1);
        boolean muted = call.getData().optBoolean("muted", false);
        getActivity().runOnUiThread(() -> {
            CastSession s = cast != null ? cast.getSessionManager().getCurrentCastSession() : null;
            try {
                if (s != null && s.isConnected()) { s.setVolume(Math.max(0, Math.min(1, v))); s.setMute(muted); }
            } catch (Exception ignored) {
                // The device refused the volume change.
            }
            call.resolve();
        });
    }

    private interface ClientAction { void run(RemoteMediaClient c); }

    private void onClient(PluginCall call, ClientAction a) {
        getActivity().runOnUiThread(() -> {
            if (client != null) a.run(client);
            call.resolve();
        });
    }
}
