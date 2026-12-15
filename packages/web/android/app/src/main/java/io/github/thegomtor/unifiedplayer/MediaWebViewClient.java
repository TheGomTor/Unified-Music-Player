package io.github.thegomtor.unifiedplayer;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.LruCache;
import android.util.Size;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Serves the phone's audio and album art to the WebView with correct HTTP Range support.
 *
 * Capacitor's built-in content:// proxy always streams from byte 0 even when a Range is
 * requested, which breaks seeking. These routes open the file through the ContentResolver,
 * jump to the requested offset and answer 206 Partial Content.
 *
 *   https://localhost/_ump_media_/{MediaStore audio id}
 *   https://localhost/_ump_art_/{MediaStore album id}
 *
 * Only numeric MediaStore ids are accepted, so the page cannot read arbitrary files.
 */
public class MediaWebViewClient extends BridgeWebViewClient {

    static final String MEDIA_PREFIX = "/_ump_media_/";
    static final String ART_PREFIX = "/_ump_art_/";
    private static final Pattern ID = Pattern.compile("^(\\d{1,19})$");
    private static final Pattern FOLDER_ID = Pattern.compile("^d[0-9a-f]{16}$");
    private static final Pattern RANGE = Pattern.compile("^bytes=(\\d*)-(\\d*)$");

    private final Bridge bridge;
    private final LruCache<String, byte[]> artCache = new LruCache<String, byte[]>(8 * 1024 * 1024) {
        @Override
        protected int sizeOf(String key, byte[] value) {
            return value.length;
        }
    };

    public MediaWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        if (path != null && bridge.getHost().equals(url.getHost())) {
            if (path.startsWith(MEDIA_PREFIX)) return serveAudio(path.substring(MEDIA_PREFIX.length()), request);
            if (path.startsWith(ART_PREFIX)) return serveArt(path.substring(ART_PREFIX.length()));
        }
        return super.shouldInterceptRequest(view, request);
    }

    private ContentResolver resolver() {
        return bridge.getContext().getContentResolver();
    }

    private static Long parseId(String raw) {
        Matcher m = ID.matcher(raw);
        if (!m.matches()) return null;
        try {
            return Long.parseLong(m.group(1));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static WebResourceResponse status(int code, String reason) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "UTF-8", code, reason, h, new ByteArrayInputStream(new byte[0]));
    }

    /** The file behind a phone song id: a MediaStore id, or a song from a folder added by hand ("d…"). */
    static Uri audioUri(android.content.Context ctx, String rawId) {
        if (FOLDER_ID.matcher(rawId).matches()) return FolderLibrary.uriOf(ctx, rawId);
        Long id = parseId(rawId);
        return id == null ? null : ContentUris.withAppendedId(MediaLibraryPlugin.audioCollection(), id);
    }

    /** A cover by MediaStore album id, or by a folder song's id. */
    static byte[] artFor(android.content.Context ctx, String rawId) {
        if (FOLDER_ID.matcher(rawId).matches()) return FolderLibrary.artBytes(ctx, rawId);
        Long id = parseId(rawId);
        return id == null ? null : artBytes(ctx.getContentResolver(), id);
    }

    private WebResourceResponse serveAudio(String rawId, WebResourceRequest request) {
        Uri uri = audioUri(bridge.getContext(), rawId);
        if (uri == null) return status(404, "Not Found");
        AssetFileDescriptor afd;
        try {
            afd = resolver().openAssetFileDescriptor(uri, "r");
        } catch (SecurityException e) {
            return status(403, "Forbidden");
        } catch (Exception e) {
            return status(404, "Not Found");
        }
        if (afd == null) return status(404, "Not Found");

        try {
            long size = afd.getLength();
            if (size < 0) size = afd.getParcelFileDescriptor().getStatSize();
            String mime = resolver().getType(uri);
            if (mime == null || !mime.startsWith("audio/")) mime = "audio/mpeg";

            long start = 0;
            long end = size - 1;
            boolean partial = false;
            String rangeHeader = header(request, "Range");
            if (rangeHeader != null && size > 0) {
                Matcher m = RANGE.matcher(rangeHeader.trim());
                if (m.matches()) {
                    String s = m.group(1);
                    String e = m.group(2);
                    if (s.isEmpty() && e.isEmpty()) return unsatisfiable(afd, size);
                    if (s.isEmpty()) {
                        long suffix = Long.parseLong(e);
                        if (suffix == 0) return unsatisfiable(afd, size);
                        start = Math.max(0, size - suffix);
                    } else {
                        start = Long.parseLong(s);
                        if (!e.isEmpty()) end = Math.min(Long.parseLong(e), size - 1);
                    }
                    if (start >= size || start > end) return unsatisfiable(afd, size);
                    partial = true;
                }
            }

            InputStream in = afd.createInputStream();
            long toSkip = start;
            while (toSkip > 0) {
                long skipped = in.skip(toSkip);
                if (skipped <= 0) break;
                toSkip -= skipped;
            }
            long length = Math.max(0, end - start + 1);

            Map<String, String> h = new HashMap<>();
            h.put("Accept-Ranges", "bytes");
            h.put("Content-Length", String.valueOf(length));
            h.put("Cache-Control", "no-store");
            if (partial) h.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
            return new WebResourceResponse(mime, null, partial ? 206 : 200, partial ? "Partial Content" : "OK", h, new BoundedInputStream(in, length, afd));
        } catch (IOException | RuntimeException e) {
            closeQuietly(afd);
            return status(500, "Internal Server Error");
        }
    }

    private static WebResourceResponse unsatisfiable(AssetFileDescriptor afd, long size) {
        closeQuietly(afd);
        Map<String, String> h = new HashMap<>();
        h.put("Content-Range", "bytes */" + size);
        return new WebResourceResponse("text/plain", "UTF-8", 416, "Range Not Satisfiable", h, new ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse serveArt(String rawId) {
        byte[] data = artCache.get(rawId);
        if (data == null) {
            // Always answer: a request that fails instead of a 404 left the page thinking the cover was fine.
            try { data = artFor(bridge.getContext(), rawId); } catch (Throwable t) { data = null; }
            if (data == null) return status(404, "Not Found");
            artCache.put(rawId, data);
        }
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "max-age=86400");
        return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new ByteArrayInputStream(data));
    }

    /** An album's cover as JPEG bytes (also served to a Chromecast by CastServer), or null. */
    static byte[] artBytes(ContentResolver resolver, long albumId) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                Uri album = ContentUris.withAppendedId(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, albumId);
                Bitmap bmp = resolver.loadThumbnail(album, new Size(512, 512), null);
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.JPEG, 85, out);
                bmp.recycle();
                return out.toByteArray();
            }
            Uri legacy = ContentUris.withAppendedId(Uri.parse("content://media/external/audio/albumart"), albumId);
            try (InputStream in = resolver.openInputStream(legacy)) {
                if (in == null) return null;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return out.toByteArray();
            }
        } catch (Exception e) {
            return null; // no artwork for this album
        }
    }

    private static String header(WebResourceRequest request, String name) {
        Map<String, String> headers = request.getRequestHeaders();
        if (headers == null) return null;
        for (Map.Entry<String, String> e : headers.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase(name)) return e.getValue();
        }
        return null;
    }

    private static void closeQuietly(AssetFileDescriptor afd) {
        try {
            afd.close();
        } catch (IOException ignored) {}
    }

    /** Returns at most `remaining` bytes, and closes the file descriptor when done. */
    private static final class BoundedInputStream extends FilterInputStream {

        private long remaining;
        private final AssetFileDescriptor afd;

        BoundedInputStream(InputStream in, long remaining, AssetFileDescriptor afd) {
            super(in);
            this.remaining = remaining;
            this.afd = afd;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = super.read();
            if (b >= 0) remaining--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int n = super.read(b, off, (int) Math.min(len, remaining));
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(super.available(), remaining);
        }

        @Override
        public void close() throws IOException {
            try {
                super.close();
            } finally {
                closeQuietly(afd);
            }
        }
    }
}
