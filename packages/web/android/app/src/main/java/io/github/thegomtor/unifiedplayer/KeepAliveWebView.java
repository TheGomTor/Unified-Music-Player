package io.github.thegomtor.unifiedplayer;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;

/**
 * The app's WebView (replaces Capacitor's in capacitor_bridge_layout_main.xml). In Tunebridge 2
 * (BuildConfig.YT_BACKGROUND) it keeps telling the page it's visible when the app is minimised or the screen
 * is off, so YouTube's player keeps playing in the background. In the 1.2 edition it behaves like Capacitor's.
 */
public class KeepAliveWebView extends CapacitorWebView {

    public KeepAliveWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        // Leaving the app or switching the screen off reports GONE: keep the page visible so YouTube plays on.
        if (BuildConfig.YT_BACKGROUND) super.onWindowVisibilityChanged(View.VISIBLE);
        else super.onWindowVisibilityChanged(visibility);
    }
}
