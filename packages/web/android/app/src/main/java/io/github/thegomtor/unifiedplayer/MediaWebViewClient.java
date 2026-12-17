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
    static final String DRIVE_PREFIX = "/_ump_drive_/";
    static final String DRIVE_ART_PREFIX = "/_ump_drive_art_/";
    static final String ONEDRIVE_PREFIX = "/_ump_onedrive_/";
    static final String ONEDRIVE_ART_PREFIX = "/_ump_onedrive_art_/";
    static final String SOUNDCLOUD_PREFIX = "/_ump_sc_/";
    static final String SOUNDCLOUD_SEG_PREFIX = "/_ump_scseg_/";
    static final String AUDIUS_PREFIX = "/_ump_audius_/";
    private static final Pattern AUDIUS_ID = Pattern.compile("^[A-Za-z0-9]{1,24}$");
    private static final Pattern SC_PART = Pattern.compile("^(\\d{1,20})/(\\d{1,6})$");
    private static final Pattern ID = Pattern.compile("^(\\d{1,19})$");
    private static final Pattern FOLDER_ID = Pattern.compile("^d[0-9a-f]{16}$");
    /** A phone song's own embedded cover, after its cover was changed in Tunebridge: s<audio id>-<version>. */
    private static final Pattern SONG_ART = Pattern.compile("^s([0-9]{1,18})-[0-9]{1,15}$");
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
            if (path.startsWith(DRIVE_ART_PREFIX)) return serveDriveArt(path.substring(DRIVE_ART_PREFIX.length()));
            if (path.startsWith(DRIVE_PREFIX)) return serveDrive(path.substring(DRIVE_PREFIX.length()), request);
            if (path.startsWith(ONEDRIVE_ART_PREFIX)) return serveOneDriveArt(Uri.decode(path.substring(ONEDRIVE_ART_PREFIX.length())));
            if (path.startsWith(ONEDRIVE_PREFIX)) return serveOneDrive(Uri.decode(path.substring(ONEDRIVE_PREFIX.length())), request);
            if (BuildConfig.YT_BACKGROUND && path.startsWith(SOUNDCLOUD_PREFIX)) {
                String rest = path.substring(SOUNDCLOUD_PREFIX.length());
                return rest.endsWith(".m3u8") ? serveSoundCloudList(rest.substring(0, rest.length() - 5)) : serveSoundCloud(rest, request);
            }
            if (path.startsWith(AUDIUS_PREFIX)) return serveAudius(path.substring(AUDIUS_PREFIX.length()), request);
            if (BuildConfig.YT_BACKGROUND && path.startsWith(SOUNDCLOUD_SEG_PREFIX)) return serveSoundCloudPart(path.substring(SOUNDCLOUD_SEG_PREFIX.length()), request);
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
        java.util.regex.Matcher song = SONG_ART.matcher(rawId);
        if (song.matches()) return songArt(ctx, Long.parseLong(song.group(1)));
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

    /** A Google Drive song, fetched with the Drive token (never given to the page), passing Range through. */
    private WebResourceResponse serveDrive(String fileId, WebResourceRequest request) {
        if (!DriveAccess.FILE_ID.matcher(fileId).matches()) return status(404, "Not Found");
        java.net.HttpURLConnection c;
        try {
            c = DriveAccess.open(bridge.getContext(), fileId, header(request, "Range"));
        } catch (Exception e) {
            return status(502, "Bad Gateway");
        }
        return proxied(c);
    }

    private WebResourceResponse serveOneDrive(String id, WebResourceRequest request) {
        if (!OneDriveAccess.ITEM_ID.matcher(id).matches()) return status(404, "Not Found");
        java.net.HttpURLConnection c;
        try {
            c = OneDriveAccess.open(bridge.getContext(), id, header(request, "Range"));
        } catch (Exception e) {
            return status(502, "Bad Gateway");
        }
        return proxied(c);
    }

    /** A SoundCloud song (Tunebridge 2): its current stream, passed through (see SoundCloudAccess). */
    /** A SoundCloud song's HLS list for the page's player (hls.js), with its addresses pointing back here. */
    private WebResourceResponse serveSoundCloudList(String id) {
        if (!SoundCloudAccess.TRACK_ID.matcher(id).matches()) return status(404, "Not Found");
        try {
            String text = SoundCloudAccess.playlist(bridge.getContext(), id, false);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            return new WebResourceResponse("application/vnd.apple.mpegurl", "UTF-8", 200, "OK", h, new ByteArrayInputStream(text.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (Exception e) {
            SoundCloudAccess.failed(id, e instanceof IOException && e.getMessage() != null && e.getMessage().contains(": ") ? e.getMessage() : SoundCloudAccess.step("opening the song", e).getMessage());
            return status(502, "Bad Gateway");
        }
    }

    /** One part of a SoundCloud song's HLS list. */
    private WebResourceResponse serveSoundCloudPart(String rest, WebResourceRequest request) {
        Matcher m = SC_PART.matcher(rest);
        if (!m.matches()) return status(404, "Not Found");
        String id = m.group(1);
        SoundCloudAccess.served(id, SoundCloudAccess.shape(id) + "; part " + m.group(2) + " was asked for" + (header(request, "Range") != null ? " (" + header(request, "Range") + ")" : "") + " and not handed over");
        try {
            String n = m.group(2);
            java.net.HttpURLConnection c = SoundCloudAccess.part(bridge.getContext(), id, Integer.parseInt(n), header(request, "Range"));
            int code = c.getResponseCode();
            if (code != 200 && code != 206) {
                SoundCloudAccess.failed(id, "playing the stream: part " + n + ", SoundCloud answered " + code);
                c.disconnect();
                return status(code == 404 ? 404 : code == 403 ? 403 : 502, "SoundCloud Error");
            }
            // Read whole (parts are a few hundred KB) and handed over with its exact length: a part streamed straight
            // through broke off for the page's player with no answer.
            String cr = c.getHeaderField("Content-Range");
            String mime = c.getContentType();
            byte[] body;
            try (java.io.InputStream in = c.getInputStream()) {
                java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream(256 * 1024);
                byte[] chunk = new byte[64 * 1024];
                int k;
                while ((k = in.read(chunk)) != -1) {
                    buf.write(chunk, 0, k);
                    if (buf.size() > 32 * 1024 * 1024) throw new IOException("part too big");
                }
                body = buf.toByteArray();
            } catch (IOException e) {
                SoundCloudAccess.failed(id, SoundCloudAccess.step("playing the stream: reading part " + n, e).getMessage());
                return status(502, "Bad Gateway");
            } finally {
                c.disconnect();
            }
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("Content-Length", String.valueOf(body.length));
            // The page asked for the whole part (byte ranges of the list are the phone's own): always a plain 200.
            String asked = header(request, "Range");
            int out = asked != null && code == 206 ? 206 : 200;
            if (out == 206 && cr != null) h.put("Content-Range", cr);
            if (mime == null || !(mime.startsWith("audio/") || mime.startsWith("video/"))) mime = "audio/mp4";
            int semi = mime.indexOf(';');
            if (semi > 0) mime = mime.substring(0, semi).trim();
            SoundCloudAccess.served(id, SoundCloudAccess.shape(id) + "; last part handed over: part " + n + ", " + body.length
                + " bytes " + mime + (asked != null ? ", the page asked " + asked : "") + ", SoundCloud answered " + code);
            return new WebResourceResponse(mime, null, out, out == 206 ? "Partial Content" : "OK", h, new ByteArrayInputStream(body));
        } catch (Exception | Error e) {
            Exception x = e instanceof Exception ? (Exception) e : new IOException(e.getClass().getSimpleName() + ": " + e.getMessage());
            SoundCloudAccess.failed(id, x instanceof IOException && x.getMessage() != null && x.getMessage().contains(": ") ? x.getMessage() : SoundCloudAccess.step("playing the stream", x).getMessage());
            return status(502, "Bad Gateway");
        }
    }

    private WebResourceResponse serveSoundCloud(String id, WebResourceRequest request) {
        if (!SoundCloudAccess.TRACK_ID.matcher(id).matches()) return status(404, "Not Found");
        Object o;
        try {
            o = SoundCloudAccess.open(bridge.getContext(), id, header(request, "Range"));
        } catch (Exception e) {
            SoundCloudAccess.failed(id, e instanceof IOException && e.getMessage() != null && e.getMessage().contains(": ") ? e.getMessage() : SoundCloudAccess.step("opening the song", e).getMessage());
            return status(502, "Bad Gateway");
        }
        if (o == null) { SoundCloudAccess.failed(id, "the stream was refused twice"); return status(403, "Forbidden"); }
        if (o instanceof SoundCloudAccess.Hls) {
            SoundCloudAccess.Hls h = (SoundCloudAccess.Hls) o;
            Map<String, String> hd = new HashMap<>();
            hd.put("Accept-Ranges", "bytes");
            hd.put("Cache-Control", "no-store");
            hd.put("Content-Length", String.valueOf(h.length - h.start));
            boolean partial = header(request, "Range") != null;
            if (partial) hd.put("Content-Range", "bytes " + h.start + "-" + (h.length - 1) + "/" + h.length);
            return new WebResourceResponse("audio/mpeg", null, partial ? 206 : 200, partial ? "Partial Content" : "OK", hd, h.stream);
        }
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) o;
        try {
            int code = c.getResponseCode();
            if (code != 200 && code != 206) SoundCloudAccess.failed(id, "playing the stream: SoundCloud answered " + code);
        } catch (IOException ignored) { /* proxied says so */ }
        return proxied(c);
    }

    /**
     * An Audius song (both editions): the free public API's stream address, which redirects to the file on an Audius
     * content node, passed through with Range so seeking works and the page's Web Audio sound (EQ, visualizer) applies.
     */
    private WebResourceResponse serveAudius(String id, WebResourceRequest request) {
        if (!AUDIUS_ID.matcher(id).matches()) return status(404, "Not Found");
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(
                "https://api.audius.co/v1/tracks/" + id + "/stream?app_name=Tunebridge").openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("Accept-Encoding", "identity");
            String range = header(request, "Range");
            if (range != null) c.setRequestProperty("Range", range);
            return proxied(c);
        } catch (IOException | RuntimeException e) {
            return status(502, "Bad Gateway");
        }
    }

    /** Passes a cloud file's answer (200/206 with its length and range) on to the WebView. */
    private static WebResourceResponse proxied(java.net.HttpURLConnection c) {
        if (c == null) return status(403, "Forbidden");
        try {
            int code = c.getResponseCode();
            if (code != 200 && code != 206) {
                c.disconnect();
                return status(code == 416 ? 416 : code == 404 ? 404 : code == 403 ? 403 : 502, code == 416 ? "Range Not Satisfiable" : "Drive Error");
            }
            Map<String, String> h = new HashMap<>();
            h.put("Accept-Ranges", "bytes");
            h.put("Cache-Control", "no-store");
            String len = c.getHeaderField("Content-Length");
            if (len != null) h.put("Content-Length", len);
            String cr = c.getHeaderField("Content-Range");
            if (cr != null) h.put("Content-Range", cr);
            String mime = c.getContentType();
            if (mime == null || !(mime.startsWith("audio/") || mime.startsWith("video/"))) mime = "audio/mpeg";
            int semi = mime.indexOf(';');
            if (semi > 0) mime = mime.substring(0, semi).trim();
            return new WebResourceResponse(mime, null, code, code == 206 ? "Partial Content" : "OK", h, c.getInputStream());
        } catch (IOException | RuntimeException e) {
            c.disconnect();
            return status(502, "Bad Gateway");
        }
    }

    private WebResourceResponse serveOneDriveArt(String id) {
        if (!OneDriveAccess.ITEM_ID.matcher(id).matches()) return status(404, "Not Found");
        java.io.File f = OneDriveAccess.artFile(bridge.getContext(), id);
        if (!f.isFile()) return status(404, "Not Found");
        try {
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "max-age=86400");
            return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new java.io.FileInputStream(f));
        } catch (IOException e) {
            return status(404, "Not Found");
        }
    }

    private WebResourceResponse serveDriveArt(String fileId) {
        if (!DriveAccess.FILE_ID.matcher(fileId).matches()) return status(404, "Not Found");
        java.io.File f = DriveAccess.artFile(bridge.getContext(), fileId);
        if (!f.isFile()) return status(404, "Not Found");
        try {
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "max-age=86400");
            return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new java.io.FileInputStream(f));
        } catch (IOException e) {
            return status(404, "Not Found");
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

    /** The picture embedded in a phone song's own file, or null. */
    static byte[] songArt(android.content.Context ctx, long audioId) {
        android.media.MediaMetadataRetriever mmr = new android.media.MediaMetadataRetriever();
        try {
            mmr.setDataSource(ctx, ContentUris.withAppendedId(MediaLibraryPlugin.audioCollection(), audioId));
            return mmr.getEmbeddedPicture();
        } catch (Exception e) {
            return null;
        } finally {
            try { mmr.release(); } catch (Exception ignored) { /* already gone */ }
        }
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
