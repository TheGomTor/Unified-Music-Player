package io.github.thegomtor.unifiedplayer;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * OneDrive songs (read-only, Microsoft Graph). The sign-in is Microsoft's own page in the browser (Authorization Code +
 * PKCE, public client, "common" tenant: personal and work/school accounts) with the app's built-in registration
 * (BuildConfig.ONEDRIVE_CLIENT_ID). The refresh token is kept encrypted with a key in the Android Keystore; access
 * tokens and download addresses only in memory. The WebView's /_ump_onedrive_/ route streams files through here, so
 * no token or download address reaches the page.
 */
final class OneDriveAccess {
    static final String REDIRECT_URI = "unifiedplayer://onedrive-callback";
    static final String SCOPES = "Files.Read.All offline_access";
    private static final String LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0/";
    private static final String GRAPH = "https://graph.microsoft.com/v1.0/";
    /** "<drive id>~<item id>" */
    /** drive id ~ item id. Each part starts with a letter, digit or "!" and has no "..", so it can't walk Graph's paths. */
    static final Pattern ITEM_ID = Pattern.compile("^(?!.*\\.\\.)([A-Za-z0-9!][A-Za-z0-9!_.-]{0,199})~([A-Za-z0-9!][A-Za-z0-9!_.-]{0,199})$");
    private static final Pattern GUID = Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
    private static final String PREFS = "onedrive";
    private static final String KEY_ALIAS = "ump_onedrive";
    private static final long URL_MS = 40L * 60 * 1000;

    private static String access;
    private static long accessUntil;
    private static final Map<String, String[]> urls = new HashMap<>(); // id → {download address, time}

    private OneDriveAccess() {}

    static String clientId() { return BuildConfig.ONEDRIVE_CLIENT_ID == null ? "" : BuildConfig.ONEDRIVE_CLIENT_ID.trim(); }
    static boolean configured() { return GUID.matcher(clientId()).matches(); }

    private static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    // ---- sign-in ----

    private static String b64url(byte[] b) { return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP); }

    /** Microsoft's sign-in address for a fresh PKCE pair; the verifier and state wait in prefs for the redirect. */
    static Uri authorizeUrl(Context ctx) throws Exception {
        SecureRandom r = new SecureRandom();
        byte[] v = new byte[32], s = new byte[16];
        r.nextBytes(v);
        r.nextBytes(s);
        String verifier = b64url(v), state = b64url(s);
        String challenge = b64url(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        prefs(ctx).edit().putString("pkce_verifier", verifier).putString("pkce_state", state).apply();
        return Uri.parse(LOGIN + "authorize").buildUpon()
            .appendQueryParameter("client_id", clientId())
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("redirect_uri", REDIRECT_URI)
            .appendQueryParameter("response_mode", "query")
            .appendQueryParameter("scope", SCOPES)
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("state", state)
            .appendQueryParameter("prompt", "select_account")
            .build();
    }

    /** Finishes the sign-in from the redirect address; throws with a plain message when it didn't work. Blocks. */
    static void finishSignIn(Context ctx, Uri redirect) throws Exception {
        SharedPreferences p = prefs(ctx);
        String verifier = p.getString("pkce_verifier", null), state = p.getString("pkce_state", null);
        p.edit().remove("pkce_verifier").remove("pkce_state").apply();
        String err = redirect.getQueryParameter("error");
        if (err != null) {
            String desc = redirect.getQueryParameter("error_description");
            if ("access_denied".equals(err)) throw new IllegalStateException("Sign-in was cancelled");
            throw new IllegalStateException("Microsoft refused the sign-in: " + (desc != null ? desc.split("\\r?\\n")[0] : err));
        }
        String code = redirect.getQueryParameter("code");
        if (code == null || verifier == null || state == null || !state.equals(redirect.getQueryParameter("state")))
            throw new IllegalStateException("That sign-in didn't come from this sign-in attempt — try again");
        Map<String, String> form = new HashMap<>();
        form.put("client_id", clientId());
        form.put("grant_type", "authorization_code");
        form.put("code", code);
        form.put("redirect_uri", REDIRECT_URI);
        form.put("code_verifier", verifier);
        form.put("scope", SCOPES);
        JSONObject t = tokenRequest(form);
        if (t == null) throw new IllegalStateException("Microsoft didn't accept the sign-in — try again");
        keep(ctx, t);
    }

    static synchronized void signOut(Context ctx) {
        access = null;
        accessUntil = 0;
        synchronized (urls) { urls.clear(); }
        prefs(ctx).edit().clear().apply();
    }

    // ---- tokens ----

    /** POSTs to the token endpoint; null when Microsoft refuses the grant (signed out), throws on network errors. */
    private static JSONObject tokenRequest(Map<String, String> form) throws IOException {
        StringBuilder body = new StringBuilder();
        for (Map.Entry<String, String> e : form.entrySet()) {
            if (body.length() > 0) body.append('&');
            body.append(URLEncoder.encode(e.getKey(), "UTF-8")).append('=').append(URLEncoder.encode(e.getValue(), "UTF-8"));
        }
        HttpURLConnection c = (HttpURLConnection) new URL(LOGIN + "token").openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int code = c.getResponseCode();
            if (code == 400 || code == 401) return null; // invalid_grant and the like: the sign-in is gone
            if (code != 200) throw new IOException("Microsoft answered HTTP " + code);
            return new JSONObject(readAll(c.getInputStream()));
        } catch (org.json.JSONException e) {
            throw new IOException("Microsoft's answer couldn't be read");
        } finally {
            c.disconnect();
        }
    }

    private static synchronized void keep(Context ctx, JSONObject t) throws Exception {
        access = t.getString("access_token");
        accessUntil = System.currentTimeMillis() + Math.max(60, t.optLong("expires_in", 3600)) * 1000L;
        String refresh = t.optString("refresh_token", "");
        if (!refresh.isEmpty()) prefs(ctx).edit().putString("refresh", encrypt(refresh)).apply();
    }

    static boolean signedIn(Context ctx) { return prefs(ctx).contains("refresh"); }

    /** A current access token, or null when there's no sign-in (or Microsoft ended it). Blocks: never on the main thread. */
    static synchronized String token(Context ctx) throws Exception {
        if (access != null && System.currentTimeMillis() < accessUntil - 120_000) return access;
        String enc = prefs(ctx).getString("refresh", null);
        if (enc == null || !configured()) return null;
        String refresh;
        try { refresh = decrypt(enc); } catch (Exception e) { prefs(ctx).edit().remove("refresh").apply(); return null; }
        Map<String, String> form = new HashMap<>();
        form.put("client_id", clientId());
        form.put("grant_type", "refresh_token");
        form.put("refresh_token", refresh);
        form.put("scope", SCOPES);
        JSONObject t = tokenRequest(form);
        if (t == null) { prefs(ctx).edit().remove("refresh").apply(); access = null; return null; }
        keep(ctx, t);
        return access;
    }

    // ---- refresh token at rest: AES-GCM with a Keystore key ----

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            return g.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
    }

    private static String encrypt(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    private static String decrypt(String stored) throws Exception {
        String[] parts = stored.split(":", 2);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    // ---- files ----

    /** The file's short-lived download address (Graph answers /content with a redirect to it), kept 40 minutes. */
    static String downloadUrl(Context ctx, String id, boolean fresh) throws Exception {
        Matcher m = ITEM_ID.matcher(id);
        if (!m.matches()) return null;
        if (!fresh) synchronized (urls) {
            String[] u = urls.get(id);
            if (u != null && System.currentTimeMillis() - Long.parseLong(u[1]) < URL_MS) return u[0];
        }
        String t = token(ctx);
        if (t == null) return null;
        HttpURLConnection c = (HttpURLConnection) new URL(GRAPH + "drives/" + m.group(1) + "/items/" + m.group(2) + "/content").openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Authorization", "Bearer " + t);
            int code = c.getResponseCode();
            String loc = c.getHeaderField("Location");
            if (code / 100 != 3 || loc == null || !loc.startsWith("https://")) return null;
            synchronized (urls) { urls.put(id, new String[] { loc, String.valueOf(System.currentTimeMillis()) }); }
            return loc;
        } finally {
            c.disconnect();
        }
    }

    /** Opens the file (with a Range, if any); a download address that stopped working is fetched again once. */
    static HttpURLConnection open(Context ctx, String id, String range) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            String u = downloadUrl(ctx, id, attempt > 0);
            if (u == null) return null;
            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            if (range != null) c.setRequestProperty("Range", range);
            int code = c.getResponseCode();
            if (attempt == 0 && (code == 401 || code == 403 || code == 404 || code == 410)) { c.disconnect(); continue; }
            return c;
        }
        return null;
    }

    static File artFile(Context ctx, String id) {
        File dir = new File(ctx.getFilesDir(), "onedrive_art");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, id);
    }

    /** Reads a file's tags over the network (only the parts the reader needs); keeps an embedded cover. */
    static JSONObject readTags(Context ctx, String id) throws Exception {
        String u = downloadUrl(ctx, id, false);
        if (u == null) throw new IllegalStateException("OneDrive access isn't allowed — sign in again in Settings");
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(u, new HashMap<>());
            JSONObject o = new JSONObject();
            o.put("title", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE));
            o.put("artist", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST));
            o.put("album", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM));
            o.put("albumArtist", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST));
            o.put("genre", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE));
            o.put("year", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR));
            o.put("track", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER));
            o.put("disc", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER));
            o.put("durationMs", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            byte[] pic = mmr.getEmbeddedPicture();
            File f = artFile(ctx, id);
            if (pic != null && pic.length > 0) {
                try (FileOutputStream out = new FileOutputStream(f)) { out.write(pic); }
                o.put("hasCover", true);
            } else {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
                o.put("hasCover", false);
            }
            return o;
        } finally {
            try { mmr.release(); } catch (Exception ignored) {}
        }
    }

    private static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        in.close();
        return out.toString("UTF-8");
    }
}
