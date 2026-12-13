package io.github.thegomtor.unifiedplayer;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.media.audiofx.AudioEffect;
import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.Equalizer;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

/**
 * The app's equalizer for sound that doesn't go through our own player: Spotify songs (played by the
 * Spotify app) and YouTube songs (YouTube's player). The audio itself never comes to us.
 *
 * Spotify tells Android which audio session it plays on (ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION, the
 * broadcast equalizer apps use), and we attach Android's own effect to that session. YouTube's player has no
 * session of its own we can see, so for YouTube the effect goes on the phone's output (session 0), which
 * some phones refuse; probe() says what this phone allows.
 *
 * DynamicsProcessing (Android 9+) gives the same 10 bands as the app's EQ; older phones or ones without it
 * get the phone's built-in Equalizer with our bands mapped onto its own.
 */
@CapacitorPlugin(name = "AudioEffects")
public class AudioEffectsPlugin extends Plugin {

    private static final String SPOTIFY = "com.spotify.music";
    private static final int[] BANDS = {31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000};

    private BroadcastReceiver receiver;
    private SharedPreferences prefs;

    // All below guarded by `this`.
    private boolean enabled = false;
    private float preampDb = 0f;
    private float[] gains = new float[BANDS.length];
    private String target = null;
    private int spotifySession = -1;
    private int attachedSession = -1;
    private DynamicsProcessing dp;
    private Equalizer eq;
    private String lastError = null;

    @Override
    public void load() {
        prefs = getContext().getSharedPreferences("audio_effects", Context.MODE_PRIVATE);
        // The broadcast comes when Spotify starts playing; remember its session in case Spotify was
        // already playing when the app started (a stale id just means nothing is equalized).
        spotifySession = prefs.getInt("spotifySession", -1);
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String pkg = intent.getStringExtra(AudioEffect.EXTRA_PACKAGE_NAME);
                int session = intent.getIntExtra(AudioEffect.EXTRA_AUDIO_SESSION, -1);
                if (!SPOTIFY.equals(pkg) || session < 0) return;
                boolean open = AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION.equals(intent.getAction());
                onSpotifySession(open ? session : -1, session);
            }
        };
        IntentFilter f = new IntentFilter();
        f.addAction(AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION);
        f.addAction(AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION);
        ContextCompat.registerReceiver(getContext(), receiver, f, ContextCompat.RECEIVER_EXPORTED);
    }

    private synchronized void onSpotifySession(int now, int closed) {
        if (now < 0 && closed != spotifySession) return;
        spotifySession = now;
        prefs.edit().putInt("spotifySession", now).apply();
        apply();
    }

    @Override
    protected void handleOnDestroy() {
        try { getContext().unregisterReceiver(receiver); } catch (Exception ignored) {}
        synchronized (this) { release(); }
    }

    /** What this phone allows: an effect on an app's session (Spotify), and on the phone's output (YouTube). */
    @PluginMethod
    public void probe(PluginCall call) {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        JSObject r = new JSObject();
        r.put("session", canAttach(am.generateAudioSessionId()));
        r.put("global", canAttach(0));
        call.resolve(r);
    }

    private boolean canAttach(int session) {
        try {
            Equalizer e = new Equalizer(0, session);
            e.release();
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    @PluginMethod
    public void setEq(PluginCall call) {
        JSONArray g = call.getData().optJSONArray("gains");
        synchronized (this) {
            enabled = call.getData().optBoolean("enabled", false);
            preampDb = (float) call.getData().optDouble("preampDb", 0);
            for (int i = 0; i < BANDS.length; i++) gains[i] = g == null ? 0f : (float) g.optDouble(i, 0);
            apply();
        }
        call.resolve(status());
    }

    /** Whose sound to equalize: "spotify", "youtube" or none (our own songs use the app's Web Audio EQ). */
    @PluginMethod
    public void setTarget(PluginCall call) {
        String t = call.getData().optString("target", "");
        synchronized (this) {
            target = t.isEmpty() || "null".equals(t) ? null : t;
            apply();
        }
        call.resolve(status());
    }

    @PluginMethod
    public void status(PluginCall call) { call.resolve(status()); }

    private synchronized JSObject status() {
        JSObject r = new JSObject();
        r.put("target", target);
        r.put("attached", dp != null || eq != null);
        r.put("kind", dp != null ? "dynamics" : eq != null ? "equalizer" : null);
        r.put("spotifySessionKnown", spotifySession >= 0);
        r.put("error", lastError);
        return r;
    }

    private boolean active() {
        if (!enabled) return false;
        if (preampDb != 0f) return true;
        for (float g : gains) if (g != 0f) return true;
        return false;
    }

    private int wantedSession() {
        if ("spotify".equals(target)) return spotifySession;
        if ("youtube".equals(target)) return 0;
        return -1;
    }

    /** Attach to, update or release the effect for the current target and settings. */
    private void apply() {
        int session = active() ? wantedSession() : -1;
        if (session < 0) { release(); lastError = null; return; }
        if (session != attachedSession) {
            release();
            attach(session);
        }
        update();
    }

    private void attach(int session) {
        lastError = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                DynamicsProcessing.Config cfg = new DynamicsProcessing.Config.Builder(
                        DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION, 2,
                        true, BANDS.length, false, 0, false, 0, false).build();
                dp = new DynamicsProcessing(0, session, cfg);
                dp.setEnabled(true);
                attachedSession = session;
                return;
            } catch (Throwable t) {
                dp = null;
                lastError = String.valueOf(t.getMessage());
            }
        }
        try {
            eq = new Equalizer(0, session);
            eq.setEnabled(true);
            attachedSession = session;
            lastError = null;
        } catch (Throwable t) {
            eq = null;
            lastError = String.valueOf(t.getMessage());
        }
    }

    private void update() {
        try {
            if (dp != null) {
                DynamicsProcessing.Eq e = new DynamicsProcessing.Eq(true, true, BANDS.length);
                for (int i = 0; i < BANDS.length; i++) {
                    // Each band reaches up to halfway (on a log scale) to the next one.
                    float cutoff = i + 1 < BANDS.length ? (float) Math.sqrt((double) BANDS[i] * BANDS[i + 1]) : 20000f;
                    e.setBand(i, new DynamicsProcessing.EqBand(true, cutoff, gains[i]));
                }
                dp.setPreEqAllChannelsTo(e);
                dp.setInputGainAllChannelsTo(preampDb);
            } else if (eq != null) {
                short n = eq.getNumberOfBands();
                short[] range = eq.getBandLevelRange();
                for (short b = 0; b < n; b++) {
                    float hz = eq.getCenterFreq(b) / 1000f;
                    float mb = (gainAt(hz) + preampDb) * 100f;
                    eq.setBandLevel(b, (short) Math.max(range[0], Math.min(range[1], Math.round(mb))));
                }
            }
        } catch (Throwable t) {
            lastError = String.valueOf(t.getMessage());
        }
    }

    /** Our EQ's gain at a frequency, interpolated between band centres on a log scale. */
    private float gainAt(float hz) {
        if (hz <= BANDS[0]) return gains[0];
        for (int i = 0; i + 1 < BANDS.length; i++) {
            if (hz <= BANDS[i + 1]) {
                double p = Math.log(hz / BANDS[i]) / Math.log((double) BANDS[i + 1] / BANDS[i]);
                return (float) (gains[i] + (gains[i + 1] - gains[i]) * p);
            }
        }
        return gains[BANDS.length - 1];
    }

    private void release() {
        try { if (dp != null) dp.release(); } catch (Throwable ignored) {}
        try { if (eq != null) eq.release(); } catch (Throwable ignored) {}
        dp = null;
        eq = null;
        attachedSession = -1;
    }
}
