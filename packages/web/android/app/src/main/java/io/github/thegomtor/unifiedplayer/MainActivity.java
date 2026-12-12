package io.github.thegomtor.unifiedplayer;

import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The app's own plugin must be registered before the bridge is created in super.onCreate.
        registerPlugin(MediaLibraryPlugin.class);
        registerPlugin(PlaybackPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Serve phone audio/artwork with proper Range support (see MediaWebViewClient).
        if (getBridge() != null) getBridge().setWebViewClient(new MediaWebViewClient(getBridge()));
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
        if (getBridge() != null) getBridge().triggerDocumentJSEvent("umphidden");
        super.onStop();
    }

    // Android 12+ enters picture-in-picture by itself (setAutoEnterEnabled); older versions do it here.
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && PlaybackPlugin.pipWanted) {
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
