package io.github.thegomtor.unifiedplayer;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** A widget button tapped while the app runs: hand it to the page (WidgetPlugin). */
public class WidgetActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (a == null || !a.startsWith(WidgetRenderer.ACTION_PREFIX)) return;
        String action = a.substring(WidgetRenderer.ACTION_PREFIX.length());
        WidgetPlugin p = WidgetPlugin.instance;
        if (p != null) {
            p.fire(action, false);
            return;
        }
        // The app was ended by the system since the widget was drawn: start it with the action.
        WidgetRenderer.renderAll(ctx);
        try {
            ctx.startActivity(WidgetRenderer.launch(ctx, action));
        } catch (RuntimeException ignored) {
            // Android refused to open the app from here; the redrawn widget opens it on the next tap.
        }
    }
}
