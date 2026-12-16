package io.github.thegomtor.unifiedplayer;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.provider.MediaStore;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * A tiny music server on the home Wi-Fi while casting, so the Chromecast can fetch the phone's own songs and covers.
 * Only paths under a random token are answered (/<token>/m/<audio id>, /<token>/a/<album id>), only MediaStore audio
 * and album covers, and only while a cast session is on (started and stopped by CastPlugin). HTTP Range is supported
 * so the Chromecast can seek.
 */
final class CastServer {
    private static final Pattern REQUEST = Pattern.compile("^(GET|HEAD) /([0-9a-f]{32})/([ma])/(\\d{1,19}|d[0-9a-f]{16}) HTTP/1\\.[01]$");
    private static final Pattern RANGE = Pattern.compile("^bytes=(\\d*)-(\\d*)$");

    private final ContentResolver resolver;
    private final Context ctx;
    private final String token;
    private final String base;
    private final ServerSocket socket;
    /** At most a few requests at once (a Chromecast uses one or two), so another device on the Wi-Fi can't tie the phone up. */
    private static final int MAX_CONNECTIONS = 8;
    private static final int MAX_LINE = 4096, MAX_HEADERS = 64;
    private final java.util.concurrent.Semaphore slots = new java.util.concurrent.Semaphore(MAX_CONNECTIONS);
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private volatile boolean running = true;

    private CastServer(Context ctx, InetAddress ip) throws IOException {
        this.ctx = ctx.getApplicationContext();
        resolver = ctx.getContentResolver();
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        StringBuilder t = new StringBuilder();
        for (byte x : b) t.append(String.format(Locale.ROOT, "%02x", x));
        token = t.toString();
        socket = new ServerSocket(0, 16, ip);
        base = "http://" + ip.getHostAddress() + ":" + socket.getLocalPort() + "/" + token;
        Thread accept = new Thread(this::acceptLoop, "tunebridge-cast-server");
        accept.setDaemon(true);
        accept.start();
    }

    /** Starts on the phone's Wi-Fi (or Ethernet) address; null when the phone isn't on one. */
    static CastServer start(Context ctx) {
        InetAddress ip = lanAddress(ctx);
        if (ip == null) return null;
        try {
            return new CastServer(ctx, ip);
        } catch (IOException e) {
            return null;
        }
    }

    /** The address a song or cover the page knows as /_ump_media_/{id} or /_ump_art_/{id} has on this server. */
    String rewrite(String url) {
        if (url == null) return null;
        String path = url.replaceFirst("^https?://localhost", "");
        if (path.startsWith(MediaWebViewClient.MEDIA_PREFIX)) return base + "/m/" + path.substring(MediaWebViewClient.MEDIA_PREFIX.length());
        if (path.startsWith(MediaWebViewClient.ART_PREFIX)) return base + "/a/" + path.substring(MediaWebViewClient.ART_PREFIX.length());
        return url;
    }

    /** The MIME type of a phone song (for the Chromecast), or null. */
    String mimeOf(String url) {
        String path = url == null ? "" : url.replaceFirst("^https?://localhost", "");
        if (!path.startsWith(MediaWebViewClient.MEDIA_PREFIX)) return null;
        try {
            Uri uri = MediaWebViewClient.audioUri(ctx, path.substring(MediaWebViewClient.MEDIA_PREFIX.length()));
            String mime = uri == null ? null : resolver.getType(uri);
            return mime != null && mime.startsWith("audio/") ? mime : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    void stop() {
        running = false;
        try { socket.close(); } catch (IOException ignored) { }
        pool.shutdownNow();
    }

    private void acceptLoop() {
        while (running) {
            try {
                Socket s = socket.accept();
                if (!slots.tryAcquire()) { try { s.close(); } catch (IOException ignored) { } continue; }
                pool.execute(() -> { try { handle(s); } finally { slots.release(); } });
            } catch (IOException e) {
                if (!running) return;
            }
        }
    }

    private void handle(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(15000);
            InputStream in = sock.getInputStream();
            String line = readLine(in);
            String range = null;
            int headers = 0;
            for (String h = readLine(in); h != null && !h.isEmpty(); h = readLine(in)) {
                if (++headers > MAX_HEADERS) return;
                int c = h.indexOf(':');
                if (c > 0 && h.substring(0, c).trim().equalsIgnoreCase("range")) range = h.substring(c + 1).trim();
            }
            OutputStream out = sock.getOutputStream();
            Matcher m = line == null ? null : REQUEST.matcher(line);
            if (m == null || !m.matches() || !java.security.MessageDigest.isEqual(m.group(2).getBytes(StandardCharsets.US_ASCII), token.getBytes(StandardCharsets.US_ASCII))) { head(out, 404, "Not Found", "text/plain", 0, null); return; }
            boolean headOnly = m.group(1).equals("HEAD");
            String id = m.group(4);
            if (m.group(3).equals("a")) art(out, id, headOnly); else audio(out, id, range, headOnly);
        } catch (IOException | RuntimeException ignored) {
            // The Chromecast hung up (seeking, next song): nothing to do.
        }
    }

    /** One request line, at most MAX_LINE bytes (a longer one ends the request); null at the end of the stream. */
    private static String readLine(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c = in.read(); c != -1; c = in.read()) {
            if (c == '\n') return b.length() > 0 && b.charAt(b.length() - 1) == '\r' ? b.substring(0, b.length() - 1) : b.toString();
            if (b.length() >= MAX_LINE) throw new IOException("request line too long");
            b.append((char) c);
        }
        return b.length() > 0 ? b.toString() : null;
    }

    private void art(OutputStream out, String albumId, boolean headOnly) throws IOException {
        byte[] data = MediaWebViewClient.artFor(ctx, albumId);
        if (data == null) { head(out, 404, "Not Found", "text/plain", 0, null); return; }
        head(out, 200, "OK", "image/jpeg", data.length, null);
        if (!headOnly) out.write(data);
        out.flush();
    }

    private void audio(OutputStream out, String id, String range, boolean headOnly) throws IOException {
        Uri uri = MediaWebViewClient.audioUri(ctx, id);
        AssetFileDescriptor afd;
        try {
            afd = uri == null ? null : resolver.openAssetFileDescriptor(uri, "r");
        } catch (Exception e) {
            afd = null;
        }
        if (afd == null) { head(out, 404, "Not Found", "text/plain", 0, null); return; }
        try (AssetFileDescriptor f = afd) {
            long size = f.getLength() >= 0 ? f.getLength() : f.getParcelFileDescriptor().getStatSize();
            String mime = resolver.getType(uri);
            if (mime == null || !mime.startsWith("audio/")) mime = "audio/mpeg";
            long start = 0, end = size - 1;
            boolean partial = false;
            if (range != null) {
                Matcher r = RANGE.matcher(range);
                if (r.matches()) {
                    if (!r.group(1).isEmpty()) {
                        start = Long.parseLong(r.group(1));
                        if (!r.group(2).isEmpty()) end = Math.min(Long.parseLong(r.group(2)), size - 1);
                    } else if (!r.group(2).isEmpty()) {
                        start = Math.max(0, size - Long.parseLong(r.group(2)));
                    }
                    partial = true;
                }
            }
            if (start > end || start >= size) {
                head(out, 416, "Range Not Satisfiable", "text/plain", 0, "bytes */" + size);
                return;
            }
            long length = end - start + 1;
            head(out, partial ? 206 : 200, partial ? "Partial Content" : "OK", mime, length,
                partial ? "bytes " + start + "-" + end + "/" + size : null);
            if (headOnly) { out.flush(); return; }
            try (InputStream data = f.createInputStream()) {
                long skip = start;
                while (skip > 0) {
                    long n = data.skip(skip);
                    if (n <= 0) break;
                    skip -= n;
                }
                byte[] buf = new byte[64 * 1024];
                long left = length;
                while (left > 0) {
                    int n = data.read(buf, 0, (int) Math.min(buf.length, left));
                    if (n < 0) break;
                    out.write(buf, 0, n);
                    left -= n;
                }
                out.flush();
            }
        }
    }

    private static void head(OutputStream out, int code, String reason, String type, long length, String contentRange) throws IOException {
        StringBuilder h = new StringBuilder();
        h.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
        h.append("Content-Type: ").append(type).append("\r\n");
        h.append("Content-Length: ").append(length).append("\r\n");
        h.append("Accept-Ranges: bytes\r\n");
        h.append("Access-Control-Allow-Origin: *\r\n");
        if (contentRange != null) h.append("Content-Range: ").append(contentRange).append("\r\n");
        h.append("Connection: close\r\n\r\n");
        out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
    }

    private static InetAddress lanAddress(Context ctx) {
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return null;
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(n);
            if (caps == null || !(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) continue;
            LinkProperties lp = cm.getLinkProperties(n);
            if (lp == null) continue;
            for (LinkAddress la : lp.getLinkAddresses()) {
                InetAddress a = la.getAddress();
                if (a instanceof Inet4Address && !a.isLoopbackAddress()) return a;
            }
        }
        return null;
    }
}
