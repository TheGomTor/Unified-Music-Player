package io.github.thegomtor.unifiedplayer;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.provider.DocumentsContract;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONObject;

/**
 * Music folders the user picked by hand (Settings › Sources › Add a folder), read through Android's folder picker
 * (Storage Access Framework) instead of MediaStore, for music Android's own index misses (.nomedia, unscanned folders).
 *
 * Each picked folder is a persisted tree permission; the files in it are walked, and each new or changed audio file's
 * tags are read with MediaMetadataRetriever. Results are kept in files/folder_index.json so later scans only read new
 * or changed files. A file's id is "d" + 16 hex characters (a hash of its document URI), so it can't clash with
 * MediaStore's numeric ids; MediaWebViewClient and CastServer resolve those ids with uriOf().
 */
final class FolderLibrary {

    private static final String INDEX = "folder_index.json";
    private static final Set<String> AUDIO_EXT = new HashSet<>(java.util.Arrays.asList(
        "mp3", "flac", "ogg", "oga", "opus", "m4a", "aac", "mp4", "wav", "wma", "aif", "aiff", "ape", "wv", "mka"));
    private static final String[] IMAGE_NAMES = { "cover.jpg", "folder.jpg", "front.jpg", "album.jpg", "cover.png", "folder.png", "front.png" };

    interface Progress { void update(int processed, int total); }

    /** id → entry: uri, size, modified, art (embedded | folder image uri | none), row. */
    private static Map<String, JSONObject> index;

    private FolderLibrary() {}

    // ---------- picked folders ----------

    static boolean isFolderId(String id) { return id != null && id.length() == 17 && id.charAt(0) == 'd'; }

    /** The folders the user picked, as persisted tree permissions: [{uri, name, path}]. */
    static JSArray folders(Context ctx) {
        JSArray out = new JSArray();
        for (Uri tree : trees(ctx)) {
            JSObject f = new JSObject();
            f.put("uri", tree.toString());
            String path = pathOf(DocumentsContract.getTreeDocumentId(tree));
            f.put("path", path);
            f.put("name", path.isEmpty() ? storageName(DocumentsContract.getTreeDocumentId(tree)) : lastSegment(path));
            f.put("storage", storageName(DocumentsContract.getTreeDocumentId(tree)));
            out.put(f);
        }
        return out;
    }

    static List<Uri> trees(Context ctx) {
        List<Uri> out = new ArrayList<>();
        for (UriPermission p : ctx.getContentResolver().getPersistedUriPermissions()) {
            if (p.isReadPermission() && DocumentsContract.isTreeUri(p.getUri())) out.add(p.getUri());
        }
        return out;
    }

    static void keep(Context ctx, Uri tree) {
        int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
        try {
            ctx.getContentResolver().takePersistableUriPermission(tree, flags | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException e) {
            ctx.getContentResolver().takePersistableUriPermission(tree, flags);
        }
    }

    static void forget(Context ctx, Uri tree) {
        for (UriPermission p : ctx.getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(tree)) {
                int flags = (p.isReadPermission() ? Intent.FLAG_GRANT_READ_URI_PERMISSION : 0)
                    | (p.isWritePermission() ? Intent.FLAG_GRANT_WRITE_URI_PERMISSION : 0);
                ctx.getContentResolver().releasePersistableUriPermission(tree, flags);
            }
        }
    }

    /** "primary:Music/Rock" → "Music/Rock" ("" for the top of a storage). */
    static String pathOf(String docId) {
        int c = docId == null ? -1 : docId.indexOf(':');
        return c < 0 ? "" : docId.substring(c + 1);
    }

    private static String storageName(String docId) {
        return docId != null && docId.startsWith("primary:") ? "Internal storage" : "SD card / USB";
    }

    private static String lastSegment(String path) {
        int s = path.lastIndexOf('/');
        return s < 0 ? path : path.substring(s + 1);
    }

    // ---------- scanning ----------

    private static final class Found {
        final Uri uri; final String docId; final String name; final String mime; final long size; final long modified; final Uri folderImage;
        Found(Uri uri, String docId, String name, String mime, long size, long modified, Uri folderImage) {
            this.uri = uri; this.docId = docId; this.name = name; this.mime = mime; this.size = size; this.modified = modified; this.folderImage = folderImage;
        }
    }

    /** Walk every picked folder and return its songs as MediaStore-shaped rows (see MediaLibraryPlugin.query). */
    static synchronized JSArray scan(Context ctx, Progress progress) {
        Map<String, JSONObject> idx = load(ctx);
        List<Found> found = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Uri tree : trees(ctx)) {
            try { walk(ctx.getContentResolver(), tree, DocumentsContract.getTreeDocumentId(tree), found, seen, 0); }
            catch (RuntimeException ignored) { /* folder gone or permission lost: skip it */ }
        }
        Map<String, JSONObject> next = new HashMap<>();
        JSArray rows = new JSArray();
        int done = 0;
        for (Found f : found) {
            String id = idOf(f.uri);
            JSONObject old = idx.get(id);
            JSONObject e;
            if (old != null && old.optLong("size") == f.size && old.optLong("modified") == f.modified && old.has("row")) {
                e = old;
            } else {
                e = new JSONObject();
                try {
                    e.put("uri", f.uri.toString());
                    e.put("size", f.size);
                    e.put("modified", f.modified);
                    e.put("row", readRow(ctx, id, f, e));
                } catch (Exception ex) { continue; }
            }
            try {
                // A cover image next to the file may have been added since it was read.
                if (!e.optBoolean("embedded") ) e.put("folderArt", f.folderImage == null ? JSONObject.NULL : f.folderImage.toString());
                JSONObject row = e.getJSONObject("row");
                boolean hasArt = e.optBoolean("embedded") || f.folderImage != null;
                row.put("albumId", hasArt ? id : JSONObject.NULL);
                rows.put(row);
            } catch (Exception ignored) { continue; }
            next.put(id, e);
            done++;
            if (progress != null && (done % 25 == 0 || done == found.size())) progress.update(done, found.size());
        }
        index = next;
        save(ctx, next);
        return rows;
    }

    private static void walk(ContentResolver r, Uri tree, String docId, List<Found> out, Set<String> seen, int depth) {
        if (depth > 24) return;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        String[] cols = { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED };
        List<String> dirs = new ArrayList<>();
        List<String[]> files = new ArrayList<>();
        Uri image = null;
        try (Cursor c = r.query(children, cols, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                String id = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                if (id == null || name == null || name.startsWith(".")) continue; // hidden files and folders
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) { dirs.add(id); continue; }
                String lower = name.toLowerCase(Locale.ROOT);
                if (image == null) for (String n : IMAGE_NAMES) if (lower.equals(n)) image = DocumentsContract.buildDocumentUriUsingTree(tree, id);
                int dot = lower.lastIndexOf('.');
                String ext = dot < 0 ? "" : lower.substring(dot + 1);
                if (AUDIO_EXT.contains(ext) || (mime != null && mime.startsWith("audio/"))) {
                    files.add(new String[]{ id, name, mime, c.isNull(3) ? "0" : String.valueOf(c.getLong(3)), c.isNull(4) ? "0" : String.valueOf(c.getLong(4)) });
                }
            }
        }
        for (String[] f : files) {
            if (!seen.add(f[0])) continue; // two picked folders overlap
            out.add(new Found(DocumentsContract.buildDocumentUriUsingTree(tree, f[0]), f[0], f[1], f[2], Long.parseLong(f[3]), Long.parseLong(f[4]), image));
        }
        for (String d : dirs) walk(r, tree, d, out, seen, depth + 1);
    }

    private static JSONObject readRow(Context ctx, String id, Found f, JSONObject entry) throws Exception {
        JSONObject t = new JSONObject();
        t.put("id", id);
        t.put("displayName", f.name);
        String path = pathOf(f.docId);
        int slash = path.lastIndexOf('/');
        t.put("relativePath", slash < 0 ? "" : path.substring(0, slash + 1));
        t.put("uri", f.uri.toString());
        t.put("mimeType", f.mime);
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(ctx, f.uri);
            t.put("title", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE));
            t.put("artist", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST));
            t.put("album", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM));
            t.put("albumArtist", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST));
            t.put("genre", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE));
            t.put("year", year(mmr));
            int track = leadingInt(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER));
            int disc = leadingInt(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER));
            t.put("track", track > 0 ? Math.max(disc, 0) * 1000 + track % 1000 : 0);
            String dur = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            t.put("durationMs", dur == null ? 0 : Long.parseLong(dur.trim()));
            String m = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE);
            if (m != null && m.startsWith("audio/")) t.put("mimeType", m);
            entry.put("embedded", mmr.getEmbeddedPicture() != null);
        } catch (Exception e) {
            // Unreadable tags: the file name and folder still give a title (nativeToRecord).
            t.put("durationMs", 0);
            entry.put("embedded", false);
        } finally {
            try { mmr.release(); } catch (Exception ignored) { }
        }
        return t;
    }

    private static int year(MediaMetadataRetriever mmr) {
        int y = leadingInt(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR));
        if (y <= 0) {
            String d = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE);
            if (d != null && d.length() >= 4) y = leadingInt(d.substring(0, 4));
        }
        return y >= 1000 && y <= 9999 ? y : 0;
    }

    /** "3/12" → 3, "07" → 7, junk → 0. */
    static int leadingInt(String s) {
        if (s == null) return 0;
        int n = 0, i = 0;
        s = s.trim();
        while (i < s.length() && Character.isDigit(s.charAt(i)) && i < 6) n = n * 10 + (s.charAt(i++) - '0');
        return n;
    }

    // ---------- lookups for playback and covers ----------

    /** The document URI behind a folder song's id, or null. */
    static synchronized Uri uriOf(Context ctx, String id) {
        JSONObject e = load(ctx).get(id);
        String u = e == null ? null : e.optString("uri", null);
        return u == null ? null : Uri.parse(u);
    }

    /** A folder song's cover as JPEG (embedded picture, else cover/folder image next to it), or null. */
    static byte[] artBytes(Context ctx, String id) {
        JSONObject e;
        synchronized (FolderLibrary.class) { e = load(ctx).get(id); }
        if (e == null) return null;
        byte[] raw = null;
        try {
            if (e.optBoolean("embedded")) {
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try { mmr.setDataSource(ctx, Uri.parse(e.getString("uri"))); raw = mmr.getEmbeddedPicture(); }
                finally { try { mmr.release(); } catch (Exception ignored) { } }
            }
            String folderArt = e.optString("folderArt", "");
            if (raw == null && !folderArt.isEmpty() && !"null".equals(folderArt)) {
                try (InputStream in = ctx.getContentResolver().openInputStream(Uri.parse(folderArt))) {
                    if (in != null) {
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        raw = out.toByteArray();
                    }
                }
            }
        } catch (Throwable ex) {
            return null; // unreadable file or a picture too big to load
        }
        try { return raw == null ? null : toJpeg(raw); } catch (Throwable ex) { return null; }
    }

    private static byte[] toJpeg(byte[] raw) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
        int sample = 1;
        while (o.outWidth / (sample * 2) >= 512 && o.outHeight / (sample * 2) >= 512) sample *= 2;
        BitmapFactory.Options d = new BitmapFactory.Options();
        d.inSampleSize = sample;
        Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length, d);
        if (bmp == null) return null;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.JPEG, 85, out);
        bmp.recycle();
        return out.toByteArray();
    }

    /** Delete a folder song's file (the folder permission allows it; no extra prompt). */
    static boolean delete(Context ctx, String id) {
        Uri uri = uriOf(ctx, id);
        if (uri == null) return true;
        try {
            if (!exists(ctx, uri)) return true;
            return DocumentsContract.deleteDocument(ctx.getContentResolver(), uri);
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean exists(Context ctx, Uri uri) {
        try (Cursor c = ctx.getContentResolver().query(uri, new String[]{ DocumentsContract.Document.COLUMN_DOCUMENT_ID }, null, null, null)) {
            return c != null && c.moveToFirst();
        } catch (Exception e) {
            return false;
        }
    }

    // ---------- index file ----------

    static String idOf(Uri uri) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-1").digest(uri.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder("d");
            for (int i = 0; i < 8; i++) sb.append(String.format(Locale.ROOT, "%02x", h[i]));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static Map<String, JSONObject> load(Context ctx) {
        if (index != null) return index;
        Map<String, JSONObject> m = new HashMap<>();
        File f = new File(ctx.getFilesDir(), INDEX);
        if (f.exists()) {
            try (FileInputStream in = new FileInputStream(f)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                JSONObject all = new JSONObject(out.toString("UTF-8"));
                java.util.Iterator<String> keys = all.keys();
                while (keys.hasNext()) { String k = keys.next(); m.put(k, all.getJSONObject(k)); }
            } catch (Exception ignored) { /* unreadable: scan again from scratch */ }
        }
        index = m;
        return m;
    }

    private static void save(Context ctx, Map<String, JSONObject> m) {
        JSONObject all = new JSONObject();
        try {
            for (Map.Entry<String, JSONObject> e : m.entrySet()) all.put(e.getKey(), e.getValue());
            File tmp = new File(ctx.getFilesDir(), INDEX + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(all.toString().getBytes(StandardCharsets.UTF_8)); }
            if (!tmp.renameTo(new File(ctx.getFilesDir(), INDEX))) tmp.delete();
        } catch (Exception ignored) { /* next scan reads everything again */ }
    }
}
