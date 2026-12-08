package io.github.thegomtor.unifiedplayer;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;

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
    }
)
public class MediaLibraryPlugin extends Plugin {

    static final String ALIAS_MODERN = "audioModern";
    static final String ALIAS_LEGACY = "audioLegacy";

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

    private JSObject query() {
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
        if (r) {
            cols.add(MediaStore.Audio.Media.ALBUM_ARTIST);
            cols.add(MediaStore.Audio.Media.GENRE);
        }

        Uri collection = audioCollection();
        ContentResolver resolver = getContext().getContentResolver();
        JSArray tracks = new JSArray();
        String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0";
        try (Cursor c = resolver.query(collection, cols.toArray(new String[0]), selection, null, null)) {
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
