package io.github.thegomtor.unifiedplayer;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Intent;
import android.content.IntentSender;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.provider.MediaStore;
import androidx.activity.result.ActivityResult;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Reads the phone's music from Android's MediaStore (the system's own audio index),
 * so the app does not need to walk the file system. JS side: src/backend/native.ts.
 */
@CapacitorPlugin(
    name = "MediaLibrary",
    permissions = {
        // Android 13+ (API 33): granular media permission.
        @Permission(alias = MediaLibraryPlugin.ALIAS_MODERN, strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        // Android 8–12 (API 26–32).
        @Permission(alias = MediaLibraryPlugin.ALIAS_LEGACY, strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        // Android 8–9 (API 26–28): writing tags into a music file needs the legacy write permission.
        // Android 10+ asks per file instead (see ensureWriteAccess).
        @Permission(alias = MediaLibraryPlugin.ALIAS_WRITE_LEGACY, strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }),
    }
)
public class MediaLibraryPlugin extends Plugin {

    static final String ALIAS_MODERN = "audioModern";
    static final String ALIAS_LEGACY = "audioLegacy";
    static final String ALIAS_WRITE_LEGACY = "writeLegacy";


    private String alias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? ALIAS_MODERN : ALIAS_LEGACY;
    }

    private String state() {
        PermissionState s = getPermissionState(alias());
        if (s == PermissionState.GRANTED) return "granted";
        if (s == PermissionState.DENIED) return "denied";
        return "prompt";
    }

    @Override
    @PluginMethod
    public void checkPermissions(PluginCall call) {
        JSObject r = new JSObject();
        r.put("audio", state());
        call.resolve(r);
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (getPermissionState(alias()) == PermissionState.GRANTED) {
            checkPermissions(call);
            return;
        }
        requestPermissionForAlias(alias(), call, "onPermissionResult");
    }

    @PermissionCallback
    private void onPermissionResult(PluginCall call) {
        checkPermissions(call);
    }

    static Uri audioCollection() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
            : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
    }

    @PluginMethod
    public void listTracks(PluginCall call) {
        if (getPermissionState(alias()) != PermissionState.GRANTED) {
            call.reject("Permission to read music is not granted", "PERMISSION_DENIED");
            return;
        }
        // MediaStore queries can take a while on big libraries: keep them off the main thread.
        getBridge().execute(() -> {
            try {
                call.resolve(query());
            } catch (Exception e) {
                call.reject("Could not read the music library: " + e.getMessage(), "QUERY_FAILED", e);
            }
        });
    }

    // ---------- editing tags ----------

    /**
     * Write title/artist/album into a song's file. Args: id (MediaStore id), title, artist, album.
     * Resolves { original: {title, artist, album}, track } where original is what the file said before
     * this write and track is the song's refreshed MediaStore row (same shape as listTracks).
     *
     * The file is copied to the app's cache, edited there (TagEditor), then written back over the
     * original. If writing back fails part-way, the untouched copy is written back instead.
     */
    @PluginMethod
    public void writeTags(PluginCall call) {
        String id = call.getString("id");
        if (id == null || call.getString("title") == null || call.getString("artist") == null || call.getString("album") == null) {
            call.reject("id, title, artist and album are required", "BAD_REQUEST");
            return;
        }
        if (FolderLibrary.isFolderId(id)) { call.reject("Songs from added folders can't be edited yet", "NOT_SUPPORTED"); return; }
        ensureWriteAccess(call, uriFor(id));
    }

    /**
     * Change the front cover inside a phone song's file (same consent and copy-edit-write-back as writeTags).
     * Args: id, and either image (base64) + mime (+ width, height), or reset: true to put back the cover the file had
     * before its first cover change (kept in files/art_originals, left out of Android's backup). Resolves { track }.
     */
    @PluginMethod
    public void writeArt(PluginCall call) {
        String id = call.getString("id");
        boolean reset = Boolean.TRUE.equals(call.getBoolean("reset", false));
        if (id == null || !id.matches("\\d+") || (!reset && call.getString("image") == null)) {
            call.reject("id and image (or reset) are required", "BAD_REQUEST");
            return;
        }
        ensureWriteAccess(call, uriFor(id));
    }

    /**
     * Ask once for write access to several songs (batch editing). Args: ids (MediaStore ids).
     * Android 11+ shows one "Allow Tunebridge to modify these audio files?" prompt for all files not yet
     * allowed; older versions resolve straight away and writeTags asks per file as before.
     * Resolves { granted }.
     */
    @PluginMethod
    public void requestWriteAccess(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) { call.reject("ids is required", "BAD_REQUEST"); return; }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) { resolveGranted(call, true); return; }
        List<Uri> need = new ArrayList<>();
        try {
            for (int i = 0; i < ids.length(); i++) {
                if (FolderLibrary.isFolderId(ids.getString(i))) continue;
                Uri uri = uriFor(ids.getString(i));
                int granted = getContext().checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                if (granted != PackageManager.PERMISSION_GRANTED) need.add(uri);
            }
        } catch (Exception e) {
            call.reject("Bad song id: " + e.getMessage(), "BAD_REQUEST");
            return;
        }
        if (need.isEmpty()) { resolveGranted(call, true); return; }
        PendingIntent pi = MediaStore.createWriteRequest(getContext().getContentResolver(), need);
        Intent intent = new Intent(getContext(), WriteConsentActivity.class).putExtra(WriteConsentActivity.EXTRA_SENDER, pi.getIntentSender());
        startActivityForResult(call, intent, "onBatchWriteConsent");
    }

    @ActivityCallback
    private void onBatchWriteConsent(PluginCall call, ActivityResult result) {
        if (call == null) return;
        resolveGranted(call, result.getResultCode() == Activity.RESULT_OK);
    }

    /**
     * Delete phone songs' files for good (Library › Removed › Delete). Android 11+ asks the user once for the whole
     * batch (createDeleteRequest); older versions delete directly (Android 10 refuses files the app didn't make).
     * Resolves with the ids that are gone now (incl. ones already missing); a refusal resolves with only the missing ones.
     */
    @PluginMethod
    public void deleteFiles(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) { call.reject("ids is required", "BAD_REQUEST"); return; }
        ContentResolver resolver = getContext().getContentResolver();
        JSArray gone = new JSArray();
        List<String> present = new ArrayList<>();
        List<Uri> uris = new ArrayList<>();
        try {
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.getString(i);
                if (FolderLibrary.isFolderId(id)) {
                    // The folder's permission covers deleting: no Android prompt for these.
                    if (FolderLibrary.delete(getContext(), id)) gone.put(id);
                    continue;
                }
                Uri uri = uriFor(id);
                boolean exists;
                try (android.database.Cursor c = resolver.query(uri, new String[]{MediaStore.Audio.Media._ID}, null, null, null)) {
                    exists = c != null && c.moveToFirst();
                }
                if (exists) { present.add(id); uris.add(uri); } else gone.put(id);
            }
        } catch (Exception e) {
            call.reject("Bad song id: " + e.getMessage(), "BAD_REQUEST");
            return;
        }
        if (uris.isEmpty()) { resolveDeleted(call, gone); return; }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            JSArray presentIds = new JSArray();
            for (String id : present) presentIds.put(id);
            call.getData().put("present", presentIds);
            call.getData().put("gone", gone);
            PendingIntent pi = MediaStore.createDeleteRequest(resolver, uris);
            Intent intent = new Intent(getContext(), WriteConsentActivity.class).putExtra(WriteConsentActivity.EXTRA_SENDER, pi.getIntentSender());
            startActivityForResult(call, intent, "onDeleteConsent");
            return;
        }
        for (int i = 0; i < uris.size(); i++) {
            try { if (resolver.delete(uris.get(i), null, null) > 0) gone.put(present.get(i)); } catch (Exception ignored) { /* refused: keep it */ }
        }
        resolveDeleted(call, gone);
    }

    @ActivityCallback
    private void onDeleteConsent(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray gone = new JSArray();
        try {
            JSArray before = call.getArray("gone");
            if (before != null) for (int i = 0; i < before.length(); i++) gone.put(before.getString(i));
            if (result.getResultCode() == Activity.RESULT_OK) {
                JSArray present = call.getArray("present");
                if (present != null) for (int i = 0; i < present.length(); i++) gone.put(present.getString(i));
            }
        } catch (Exception ignored) { /* keep what we have */ }
        resolveDeleted(call, gone);
    }

    private void resolveDeleted(PluginCall call, JSArray gone) {
        JSObject out = new JSObject();
        out.put("deleted", gone);
        call.resolve(out);
    }

    private void resolveGranted(PluginCall call, boolean granted) {
        JSObject out = new JSObject();
        out.put("granted", granted);
        call.resolve(out);
    }

    /**
     * Lyrics stored in a phone song's tags. jaudiotagger needs a file, so the song is copied to the cache
     * (reading only needs READ_MEDIA_AUDIO), read and deleted. Null when there are none or the type isn't supported.
     */
    @PluginMethod
    public void readLyrics(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("id is required", "BAD_REQUEST"); return; }
        getBridge().execute(() -> {
            File work = null;
            try {
                Uri uri = uriFor(id);
                ContentResolver resolver = getContext().getContentResolver();
                String displayName = null;
                try (Cursor c = resolver.query(uri, new String[] { MediaStore.Audio.Media.DISPLAY_NAME }, null, null, null)) {
                    if (c != null && c.moveToFirst()) displayName = c.getString(0);
                }
                String ext = TagEditor.supportedExtension(displayName);
                JSObject out = new JSObject();
                if (ext == null) { out.put("lyrics", JSONObject.NULL); call.resolve(out); return; }
                File dir = new File(getContext().getCacheDir(), "lyrics-read");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("no cache space");
                work = new File(dir, id + "." + ext);
                try (InputStream in = resolver.openInputStream(uri); OutputStream o = new FileOutputStream(work)) {
                    if (in == null) throw new IllegalStateException("can't read the file");
                    copy(in, o);
                }
                String lyrics = TagEditor.readLyrics(work);
                out.put("lyrics", lyrics == null ? JSONObject.NULL : lyrics);
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Couldn't read the song's lyrics: " + e.getMessage(), "READ_FAILED", e);
            } finally {
                if (work != null) work.delete();
            }
        });
    }

    /**
     * Genres of phone songs whose MediaStore row has none (some phones, e.g. Xiaomi, leave GENRE empty). Each id is tried
     * through MediaStore's genre table first, then the file's own tag (MediaMetadataRetriever); the file isn't changed.
     * Answers {genres: {id: genre or ""}}; ids that couldn't be read at all are left out, so they're tried again later.
     */
    @PluginMethod
    public void readGenres(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) { call.reject("ids is required", "BAD_REQUEST"); return; }
        getBridge().execute(() -> {
            JSObject genres = new JSObject();
            ContentResolver resolver = getContext().getContentResolver();
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.optString(i, null);
                if (id == null || !id.matches("\\d{1,18}")) continue;
                String genre = null;
                boolean read = false;
                try (Cursor c = resolver.query(MediaStore.Audio.Genres.getContentUriForAudioId("external", (int) Long.parseLong(id)),
                        new String[] { MediaStore.Audio.Genres.NAME }, null, null, null)) {
                    if (c != null && c.moveToFirst()) genre = c.getString(0);
                } catch (Exception ignored) { /* some phones refuse the genre table; the file tag below still works */ }
                if (genre != null && !genre.trim().isEmpty()) read = true;
                else {
                    android.media.MediaMetadataRetriever r = new android.media.MediaMetadataRetriever();
                    try {
                        r.setDataSource(getContext(), ContentUris.withAppendedId(audioCollection(), Long.parseLong(id)));
                        genre = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_GENRE);
                        read = true;
                    } catch (Exception ignored) {
                        // unreadable now (moved, no access): left out, tried again at a later scan
                    } finally {
                        try { r.release(); } catch (Exception ignored) { }
                    }
                }
                if (read) genres.put(id, genre == null ? "" : genre.trim());
            }
            JSObject out = new JSObject();
            out.put("genres", genres);
            call.resolve(out);
        });
    }

    private Uri uriFor(String id) {
        if (FolderLibrary.isFolderId(id)) {
            Uri u = FolderLibrary.uriOf(getContext(), id);
            if (u == null) throw new IllegalArgumentException("unknown folder song " + id);
            return u;
        }
        return ContentUris.withAppendedId(audioCollection(), Long.parseLong(id));
    }

    // ---------- folders picked by hand (FolderLibrary) ----------

    /** The folders added in Settings › Sources: { folders: [{uri, name, path, storage}] }. */
    @PluginMethod
    public void listFolders(PluginCall call) {
        JSObject out = new JSObject();
        out.put("folders", FolderLibrary.folders(getContext()));
        call.resolve(out);
    }

    /** Open Android's folder picker; resolves { folder } (null when the user backed out). */
    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject out = new JSObject();
        Intent data = result.getData();
        Uri tree = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || tree == null) {
            out.put("folder", JSONObject.NULL);
            call.resolve(out);
            return;
        }
        try {
            FolderLibrary.keep(getContext(), tree);
        } catch (Exception e) {
            call.reject("Android didn't let Tunebridge keep access to that folder: " + e.getMessage(), "NOT_KEPT");
            return;
        }
        JSArray all = FolderLibrary.folders(getContext());
        for (int k = 0; k < all.length(); k++) {
            try {
                JSONObject f = all.getJSONObject(k);
                if (f.getString("uri").equals(tree.toString())) { out.put("folder", f); call.resolve(out); return; }
            } catch (Exception ignored) { }
        }
        out.put("folder", JSONObject.NULL);
        call.resolve(out);
    }

    /** Stop using an added folder (its songs go at the next scan). */
    @PluginMethod
    public void removeFolder(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null) { call.reject("uri is required", "BAD_REQUEST"); return; }
        FolderLibrary.forget(getContext(), Uri.parse(uri));
        call.resolve();
    }

    /** Songs in the added folders, MediaStore-shaped like listTracks. Sends "folderScan" {processed, total} events. */
    @PluginMethod
    public void listFolderTracks(PluginCall call) {
        getBridge().execute(() -> {
            try {
                JSArray rows = FolderLibrary.scan(getContext(), (done, total) -> {
                    JSObject p = new JSObject();
                    p.put("processed", done);
                    p.put("total", total);
                    notifyListeners("folderScan", p);
                });
                JSObject out = new JSObject();
                out.put("tracks", rows);
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Could not read the added folders: " + e.getMessage(), "QUERY_FAILED", e);
            }
        });
    }

    private void ensureWriteAccess(PluginCall call, Uri uri) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int granted = getContext().checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (granted == PackageManager.PERMISSION_GRANTED) { startWrite(call); return; }
            PendingIntent pi = MediaStore.createWriteRequest(getContext().getContentResolver(), Collections.singletonList(uri));
            askConsent(call, pi.getIntentSender());
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ensureWriteAccessQ(call, uri);
            return;
        }
        if (getPermissionState(ALIAS_WRITE_LEGACY) == PermissionState.GRANTED) startWrite(call);
        else requestPermissionForAlias(ALIAS_WRITE_LEGACY, call, "onWritePermissionResult");
    }

    /** Android 10: opening for writing throws RecoverableSecurityException carrying the consent prompt. */
    @RequiresApi(Build.VERSION_CODES.Q)
    private void ensureWriteAccessQ(PluginCall call, Uri uri) {
        try (ParcelFileDescriptor probe = getContext().getContentResolver().openFileDescriptor(uri, "rw")) {
            startWrite(call);
        } catch (RecoverableSecurityException e) {
            askConsent(call, e.getUserAction().getActionIntent().getIntentSender());
        } catch (Exception e) {
            call.reject("Can't open the file for writing: " + e.getMessage(), "WRITE_FAILED", e);
        }
    }

    @PermissionCallback
    private void onWritePermissionResult(PluginCall call) {
        if (getPermissionState(ALIAS_WRITE_LEGACY) == PermissionState.GRANTED) startWrite(call);
        else call.reject("You didn't allow the app to change music files", "PERMISSION_DENIED");
    }

    /** Show Android's "Allow Tunebridge to modify this audio file?" prompt (Android 10+). */
    private void askConsent(PluginCall call, IntentSender sender) {
        Intent intent = new Intent(getContext(), WriteConsentActivity.class).putExtra(WriteConsentActivity.EXTRA_SENDER, sender);
        startActivityForResult(call, intent, "onWriteConsent");
    }

    @ActivityCallback
    private void onWriteConsent(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) startWrite(call);
        else call.reject("You didn't allow the app to change this file", "PERMISSION_DENIED");
    }

    private void startWrite(PluginCall call) {
        getBridge().execute(() -> {
            try {
                call.resolve(doWrite(call));
            } catch (UnsupportedOperationException e) {
                call.reject(e.getMessage(), "UNSUPPORTED");
            } catch (Exception e) {
                call.reject("Couldn't save the song info: " + e.getMessage(), "WRITE_FAILED", e);
            }
        });
    }

    private JSObject doWrite(PluginCall call) throws Exception {
        String id = call.getString("id");
        Uri uri = uriFor(id);
        ContentResolver resolver = getContext().getContentResolver();

        String displayName = null;
        String dataPath = null;
        try (Cursor c = resolver.query(uri, new String[] { MediaStore.Audio.Media.DISPLAY_NAME, MediaStore.Audio.Media.DATA }, null, null, null)) {
            if (c == null || !c.moveToFirst()) throw new IllegalStateException("song not found on this phone");
            displayName = c.getString(0);
            dataPath = c.getString(1);
        }
        String ext = TagEditor.supportedExtension(displayName);
        if (ext == null) throw new UnsupportedOperationException("Editing isn't supported for this file type");

        File dir = new File(getContext().getCacheDir(), "tag-edit");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("no cache space");
        File backup = new File(dir, id + ".orig." + ext);
        File work = new File(dir, id + "." + ext);
        try {
            try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(backup)) {
                if (in == null) throw new IllegalStateException("can't read the file");
                copy(in, out);
            }
            copyFile(backup, work);

            boolean art = "writeArt".equals(call.getMethodName());
            String[] before = art ? null : TagEditor.read(work);
            if (art) editArt(call, id, work);
            else TagEditor.write(work, call.getString("title"), call.getString("artist"), call.getString("album"));

            try {
                writeBack(resolver, uri, work);
            } catch (Exception e) {
                try { writeBack(resolver, uri, backup); } catch (Exception ignored) { /* nothing more we can do */ }
                throw e;
            }
            rescan(dataPath, uri);

            JSObject result = new JSObject();
            if (before != null) {
                JSObject original = new JSObject();
                original.put("title", before[0]);
                original.put("artist", before[1]);
                original.put("album", before[2]);
                result.put("original", original);
            }
            org.json.JSONArray rows = query(MediaStore.Audio.Media._ID + " = ?", new String[] { id }).getJSONArray("tracks");
            if (rows.length() > 0) result.put("track", rows.getJSONObject(0));
            return result;
        } finally {
            //noinspection ResultOfMethodCallIgnored
            work.delete();
            //noinspection ResultOfMethodCallIgnored
            backup.delete();
        }
    }

    /** Cover change for writeArt, on the cache copy. The file's first cover before any change is kept for reset. */
    private void editArt(PluginCall call, String id, File work) throws Exception {
        File dir = new File(getContext().getFilesDir(), "art_originals");
        File keptImage = new File(dir, id + ".img"), keptNone = new File(dir, id + ".none");
        if (Boolean.TRUE.equals(call.getBoolean("reset", false))) {
            if (keptImage.isFile()) TagEditor.writeArt(work, java.nio.file.Files.readAllBytes(keptImage.toPath()), sniffImageMime(keptImage), 0, 0);
            else if (keptNone.isFile()) TagEditor.writeArt(work, null, null, 0, 0);
            //noinspection ResultOfMethodCallIgnored
            keptImage.delete();
            //noinspection ResultOfMethodCallIgnored
            keptNone.delete();
            return;
        }
        byte[] image = android.util.Base64.decode(call.getString("image"), android.util.Base64.DEFAULT);
        if (image.length == 0 || image.length > 8 * 1024 * 1024) throw new IllegalArgumentException("The picture is empty or too big");
        if (!keptImage.isFile() && !keptNone.isFile()) {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("no space to keep the original cover");
            byte[] old = TagEditor.readArt(work);
            if (old == null) { if (!keptNone.createNewFile()) throw new IllegalStateException("can't keep the original cover"); }
            else try (FileOutputStream out = new FileOutputStream(keptImage)) { out.write(old); }
        }
        TagEditor.writeArt(work, image, call.getString("mime", "image/jpeg"), call.getData().optInt("width", 0), call.getData().optInt("height", 0));
    }

    private static String sniffImageMime(File f) {
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[4];
            return in.read(b) == 4 && (b[0] & 0xff) == 0x89 && b[1] == 'P' ? "image/png" : "image/jpeg";
        } catch (Exception e) {
            return "image/jpeg";
        }
    }

    /** Overwrite the song's file with src, truncating it to src's length. */
    private static void writeBack(ContentResolver resolver, Uri uri, File src) throws Exception {
        try (ParcelFileDescriptor pfd = resolver.openFileDescriptor(uri, "rw")) {
            if (pfd == null) throw new IllegalStateException("can't open the file for writing");
            try (FileOutputStream out = new FileOutputStream(pfd.getFileDescriptor()); FileInputStream in = new FileInputStream(src)) {
                FileChannel dst = out.getChannel();
                dst.position(0);
                FileChannel from = in.getChannel();
                long size = from.size(), pos = 0;
                while (pos < size) pos += from.transferTo(pos, size - pos, dst);
                dst.truncate(size);
                out.getFD().sync();
            }
        }
    }

    /** Ask MediaStore to re-read the file's tags so the library shows the new info (waits up to 10 s). */
    private void rescan(String dataPath, Uri uri) throws InterruptedException {
        if (dataPath == null) return;
        CountDownLatch done = new CountDownLatch(1);
        MediaScannerConnection.scanFile(getContext(), new String[] { dataPath }, null, (path, scanned) -> done.countDown());
        done.await(10, TimeUnit.SECONDS);
    }

    private static void copyFile(File from, File to) throws Exception {
        try (InputStream in = new FileInputStream(from); OutputStream out = new FileOutputStream(to)) {
            copy(in, out);
        }
    }

    private static void copy(InputStream in, OutputStream out) throws Exception {
        byte[] buf = new byte[1 << 16];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    private JSObject query() {
        return query(null, null);
    }

    private JSObject query(String extraSelection, String[] args) {
        boolean r = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R;
        List<String> cols = new ArrayList<>();
        cols.add(MediaStore.Audio.Media._ID);
        cols.add(MediaStore.Audio.Media.TITLE);
        cols.add(MediaStore.Audio.Media.ARTIST);
        cols.add(MediaStore.Audio.Media.ALBUM);
        cols.add(MediaStore.Audio.Media.ALBUM_ID);
        cols.add(MediaStore.Audio.Media.TRACK);
        cols.add(MediaStore.Audio.Media.YEAR);
        cols.add(MediaStore.Audio.Media.DURATION);
        cols.add(MediaStore.Audio.Media.MIME_TYPE);
        cols.add(MediaStore.Audio.Media.DISPLAY_NAME);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) cols.add(MediaStore.Audio.Media.RELATIVE_PATH);
        if (r) {
            cols.add(MediaStore.Audio.Media.ALBUM_ARTIST);
            cols.add(MediaStore.Audio.Media.GENRE);
        }

        Uri collection = audioCollection();
        ContentResolver resolver = getContext().getContentResolver();
        JSArray tracks = new JSArray();
        String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0";
        if (extraSelection != null) selection += " AND " + extraSelection;
        try (Cursor c = resolver.query(collection, cols.toArray(new String[0]), selection, args, null)) {
            if (c != null) {
                int iId = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
                int iTitle = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
                int iArtist = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
                int iAlbum = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
                int iAlbumId = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID);
                int iTrack = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TRACK);
                int iYear = c.getColumnIndexOrThrow(MediaStore.Audio.Media.YEAR);
                int iDuration = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION);
                int iMime = c.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE);
                int iName = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME);
                int iAlbumArtist = r ? c.getColumnIndex(MediaStore.Audio.Media.ALBUM_ARTIST) : -1;
                int iGenre = r ? c.getColumnIndex(MediaStore.Audio.Media.GENRE) : -1;
                int iPath = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? c.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH) : -1;
                while (c.moveToNext()) {
                    long id = c.getLong(iId);
                    JSObject t = new JSObject();
                    t.put("id", String.valueOf(id));
                    t.put("title", c.getString(iTitle));
                    t.put("artist", c.getString(iArtist));
                    t.put("album", c.getString(iAlbum));
                    t.put("albumId", c.isNull(iAlbumId) ? null : String.valueOf(c.getLong(iAlbumId)));
                    t.put("track", c.isNull(iTrack) ? 0 : c.getInt(iTrack));
                    t.put("year", c.isNull(iYear) ? 0 : c.getInt(iYear));
                    t.put("durationMs", c.isNull(iDuration) ? 0 : c.getLong(iDuration));
                    t.put("mimeType", c.getString(iMime));
                    t.put("displayName", c.getString(iName));
                    if (iAlbumArtist >= 0) t.put("albumArtist", c.getString(iAlbumArtist));
                    if (iGenre >= 0) t.put("genre", c.getString(iGenre));
                    if (iPath >= 0) t.put("relativePath", c.getString(iPath));
                    t.put("uri", ContentUris.withAppendedId(collection, id).toString());
                    tracks.put(t);
                }
            }
        }
        JSObject result = new JSObject();
        result.put("tracks", tracks);
        return result;
    }
}
