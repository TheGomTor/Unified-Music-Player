package io.github.thegomtor.unifiedplayer;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.util.Log;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The home-screen icon's colour (Settings › Look › Logo colour, "Home-screen icon too"). Each colour is a launcher
 * activity-alias in the manifest (".MainActivity" = Sunset, the default; ".Icon_<colour>" the others); exactly one is on.
 * The page's choice is only stored here, and applied when the app leaves the screen (MainActivity.onStop), because
 * switching launcher entries while the app is in front can make some launchers close or redraw it.
 */
@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {
    static final String[] COLORS = { "sunset", "purple", "blue", "teal", "green", "orange", "red", "pink", "gold" };
    private static final String PREFS = "app_icon";

    @PluginMethod
    public void setIcon(PluginCall call) {
        String name = call.getString("name", "sunset");
        boolean known = false;
        for (String c : COLORS) if (c.equals(name)) known = true;
        if (!known) { call.reject("unknown icon " + name, "BAD_REQUEST"); return; }
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("wanted", name).apply();
        call.resolve();
    }

    private static String aliasOf(Context ctx, String color) {
        return ctx.getPackageName() + ("sunset".equals(color) ? ".MainActivity" : ".Icon_" + color);
    }

    /** Turns on the wanted icon's alias and the others off, if it isn't already so. Safe to call often. */
    static void applyPending(Context ctx) {
        try {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String wanted = p.getString("wanted", null);
            if (wanted == null || wanted.equals(p.getString("applied", "sunset"))) return;
            PackageManager pm = ctx.getPackageManager();
            // The new one first, so there's never a moment without a launcher entry.
            pm.setComponentEnabledSetting(new ComponentName(ctx, aliasOf(ctx, wanted)),
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            for (String c : COLORS) {
                if (c.equals(wanted)) continue;
                pm.setComponentEnabledSetting(new ComponentName(ctx, aliasOf(ctx, c)),
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
            p.edit().putString("applied", wanted).apply();
        } catch (Exception e) {
            Log.w("AppIcon", "Couldn't change the home-screen icon", e);
        }
    }
}
