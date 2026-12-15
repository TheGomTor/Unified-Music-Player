package io.github.thegomtor.unifiedplayer;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Tasks;
import java.io.File;
import java.io.FileOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * Google Drive songs (read-only). Play services keeps the sign-in; this asks it for a current token without showing
 * anything (the user allowed Drive once in Settings) and keeps it in memory for 45 minutes. The WebView's
 * /_ump_drive_/ route streams files through it with the Authorization header, so tokens never reach the page.
 */
final class DriveAccess {
    static final String DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly";
    static final Pattern FILE_ID = Pattern.compile("^[A-Za-z0-9_-]{10,120}$");
    private static final long TOKEN_MS = 45L * 60 * 1000;

    private static String token;
    private static long tokenAt;

    private DriveAccess() {}

    static AuthorizationRequest request() {
        return AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(DRIVE_READONLY))).build();
    }

    static synchronized void remember(String t) {
        token = t;
        tokenAt = System.currentTimeMillis();
    }

    static synchronized void forget() {
        token = null;
        tokenAt = 0;
    }

    /** A current token, or null if Drive access was never allowed or was taken back. Blocks: never on the main thread. */
    static synchronized String token(Context ctx) {
        if (token != null && System.currentTimeMillis() - tokenAt < TOKEN_MS) return token;
        try {
            AuthorizationResult r = Tasks.await(Identity.getAuthorizationClient(ctx).authorize(request()), 20, TimeUnit.SECONDS);
            if (r.hasResolution() || r.getAccessToken() == null) { forget(); return null; }
            remember(r.getAccessToken());
            return token;
        } catch (Exception e) {
            return null;
        }
    }

    static String mediaUrl(String fileId) {
        return "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media&supportsAllDrives=true";
    }

    /** Opens the file with the token (and a Range, if any); retries once with a fresh token after a 401. */
    static HttpURLConnection open(Context ctx, String fileId, String range) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            String t = token(ctx);
            if (t == null) return null;
            HttpURLConnection c = (HttpURLConnection) new URL(mediaUrl(fileId)).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("Authorization", "Bearer " + t);
            if (range != null) c.setRequestProperty("Range", range);
            int code = c.getResponseCode();
            if (code == 401 && attempt == 0) { c.disconnect(); forget(); continue; }
            return c;
        }
        return null;
    }

    static File artFile(Context ctx, String fileId) {
        File dir = new File(ctx.getFilesDir(), "drive_art");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, fileId);
    }

    /** Reads a Drive file's tags over the network (only the parts the reader needs); keeps an embedded cover. */
    static JSONObject readTags(Context ctx, String fileId) throws Exception {
        String t = token(ctx);
        if (t == null) throw new IllegalStateException("Google Drive access isn't allowed — sign in again in Settings");
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("Authorization", "Bearer " + t);
            mmr.setDataSource(mediaUrl(fileId), headers);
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
            File f = artFile(ctx, fileId);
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
}
