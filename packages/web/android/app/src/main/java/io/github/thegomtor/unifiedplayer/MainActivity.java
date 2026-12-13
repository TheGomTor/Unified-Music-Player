package io.github.thegomtor.unifiedplayer;

import android.content.res.Configuration;
import android.os.Bundle;
import android.os.PowerManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The app's own plugin must be registered before the bridge is created in super.onCreate.
        registerPlugin(MediaLibraryPlugin.class);
        registerPlugin(PlaybackPlugin.class);
        registerPlugin(SpotifyPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Serve phone audio/artwork with proper Range support (see MediaWebViewClient).
        if (getBridge() != null) getBridge().setWebViewClient(new MediaWebViewClient(getBridge()));
        // Android's back button/gesture steps back through the page's history: song menus, Now Playing,
        // selection mode and pages each own a history entry (ui/layers.ts, hash routes). Capacitor's core
        // doesn't do this by itself. Uses the AndroidX dispatcher, which also works with predictive back
        // (Android 13+, on by default for apps targeting Android 16+), where onBackPressed() isn't called.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (web != null && web.canGoBack()) {
                    web.goBack();
                    return;
                }
                // Nothing left to go back to: let Android do its default (send the app to the background).
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    // Tell the page when the app is no longer visible (home button, screen off) and when it's back.
    // Capacitor doesn't pause the WebView (so our audio keeps playing), so the page may not get a
    // visibilitychange; YouTube songs must stop then (they only play visibly) and get skipped.
    @Override
    public void onStart() {
        super.onStart();
        if (getBridge() != null) getBridge().triggerDocumentJSEvent("umpvisible");
    }

    @Override
    public void onStop() {
        if (getBridge() != null) {
            // Screen turned off (power button), as opposed to leaving the app: the page pauses a YouTube song
            // and continues it on wake instead of skipping it.
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) getBridge().triggerDocumentJSEvent("umpscreenoff");
            getBridge().triggerDocumentJSEvent("umphidden");
        }
        super.onStop();
    }

    // Android 12+ can enter picture-in-picture by itself (setAutoEnterEnabled), but some phones (Xiaomi's
    // MIUI/HyperOS) ignore that, so ask for it here on every version when it hasn't happened yet.
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (PlaybackPlugin.pipWanted && !isInPictureInPictureMode()) {
            try {
                enterPictureInPictureMode(PlaybackPlugin.pipParams(this));
            } catch (IllegalStateException | IllegalArgumentException ignored) {
                // Picture-in-picture turned off for this app: the song pauses like before.
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration newConfig) {
        super.onPictureInPictureModeChanged(inPip, newConfig);
        if (getBridge() != null) getBridge().triggerDocumentJSEvent(inPip ? "umppipenter" : "umppipexit");
    }
}
