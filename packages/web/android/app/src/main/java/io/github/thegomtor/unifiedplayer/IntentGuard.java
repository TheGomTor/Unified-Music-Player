package io.github.thegomtor.unifiedplayer;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * The main screen is exported (the launcher, sign-in returns and widgets open it), so any app could start it with a
 * widget or car action ("play", "next", a search to play). Our own intents carry a random key made once on this phone
 * (kept in prefs "intent_guard", left out of Android's backup); actions without it are ignored. Holders of our
 * PendingIntents (the launcher, the car) can't read the extras.
 */
final class IntentGuard {
    static final String EXTRA = "ump_key";
    private static final String PREFS = "intent_guard";
    private static String key;

    private IntentGuard() {}

    private static synchronized String key(Context ctx) {
        if (key != null) return key;
        SharedPreferences p = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String k = p.getString("key", null);
        if (k == null || k.length() < 32) {
            byte[] b = new byte[24];
            new SecureRandom().nextBytes(b);
            StringBuilder s = new StringBuilder();
            for (byte x : b) s.append(String.format(java.util.Locale.ROOT, "%02x", x));
            k = s.toString();
            p.edit().putString("key", k).apply();
        }
        key = k;
        return k;
    }

    static Intent stamp(Context ctx, Intent i) {
        return i.putExtra(EXTRA, key(ctx));
    }

    /** True if the intent came from us; the key is taken out either way. */
    static boolean ours(Context ctx, Intent i) {
        if (i == null) return false;
        String got = i.getStringExtra(EXTRA);
        i.removeExtra(EXTRA);
        return got != null && MessageDigest.isEqual(got.getBytes(StandardCharsets.US_ASCII), key(ctx).getBytes(StandardCharsets.US_ASCII));
    }
}
