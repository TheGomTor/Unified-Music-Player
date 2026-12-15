package io.github.thegomtor.unifiedplayer;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import android.webkit.WebResourceResponse;

/**
 * Internet radio through the app: the station's stream is fetched here with "Icy-MetaData: 1", so stations that
 * send the song on air (SHOUTcast/Icecast "StreamTitle") report it. The metadata blocks are taken out of the audio
 * before the WebView gets it, and each new title goes to the page through RadioPlugin. One connection per play.
 */
final class RadioStream {
    private RadioStream() {}

    private static final Pattern TITLE = Pattern.compile("StreamTitle='(.*?)';", Pattern.DOTALL);

    static WebResourceResponse serve(String id, String address) {
        if (address == null || !(address.startsWith("http://") || address.startsWith("https://"))) return null;
        try {
            HttpURLConnection c = open(address);
            int code = c.getResponseCode();
            if (code != 200) { c.disconnect(); RadioPlugin.failed(id, "the station answered " + code); return error(code == 404 ? 404 : 502); }
            int metaint = 0;
            try { String m = c.getHeaderField("icy-metaint"); if (m != null) metaint = Integer.parseInt(m.trim()); } catch (NumberFormatException ignored) { }
            String sent = c.getContentType();
            String mime = playableType(sent);
            String name = c.getHeaderField("icy-name");
            RadioPlugin.started(id, name, sent);
            InputStream in = c.getInputStream();
            if (metaint > 0 && metaint < 1_000_000) in = new IcyInputStream(in, metaint, id);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            return new WebResourceResponse(mime, null, 200, "OK", h, in);
        } catch (IOException | RuntimeException e) {
            RadioPlugin.failed(id, e.getClass().getSimpleName() + (e.getMessage() != null ? ": " + e.getMessage() : ""));
            return error(502);
        }
    }

    /**
     * The audio type under a name the WebView's player knows: stations often send SHOUTcast-era names
     * ("audio/aacp", "audio/x-aac", "audio/x-mpeg"), which it refuses as "format not supported".
     */
    static String playableType(String sent) {
        String t = sent == null ? "" : sent.toLowerCase(java.util.Locale.ROOT);
        int semi = t.indexOf(';');
        if (semi >= 0) t = t.substring(0, semi);
        t = t.trim();
        if (t.contains("aac") || t.equals("audio/mp4") || t.equals("audio/x-m4a")) return "audio/aac";
        if (t.contains("ogg") || t.contains("opus") || t.contains("vorbis")) return "audio/ogg";
        if (t.contains("flac")) return "audio/flac";
        if (t.contains("wav")) return "audio/wav";
        if (t.contains("webm")) return "audio/webm";
        return "audio/mpeg";
    }

    /** Follows up to 5 redirects, also between http and https (HttpURLConnection won't switch protocols itself). */
    private static HttpURLConnection open(String address) throws IOException {
        String url = address;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(10_000);
            c.setReadTimeout(20_000);
            c.setRequestProperty("Icy-MetaData", "1");
            c.setRequestProperty("User-Agent", "Tunebridge");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new IOException("Redirect without an address");
                url = new URL(new URL(url), loc).toString();
                continue;
            }
            return c;
        }
        throw new IOException("Too many redirects");
    }

    private static WebResourceResponse error(int code) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "UTF-8", code, code == 404 ? "Not Found" : "Bad Gateway", h,
            new java.io.ByteArrayInputStream(new byte[0]));
    }

    /** "StreamTitle='Artist - Song';" → "Artist - Song" (null when the block has no title). */
    static String titleOf(byte[] block, int len) {
        String s = new String(block, 0, len, StandardCharsets.UTF_8);
        if (s.indexOf('�') >= 0) s = new String(block, 0, len, StandardCharsets.ISO_8859_1);
        Matcher m = TITLE.matcher(s);
        return m.find() ? m.group(1).trim() : null;
    }

    /** Audio with ICY metadata: every `metaint` bytes come a length byte (×16) and that many bytes of metadata. */
    static final class IcyInputStream extends FilterInputStream {
        private final int metaint;
        private final String id;
        private int untilMeta;
        private String last;

        IcyInputStream(InputStream in, int metaint, String id) {
            super(in);
            this.metaint = metaint;
            this.untilMeta = metaint;
            this.id = id;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            int n = read(one, 0, 1);
            return n <= 0 ? -1 : one[0] & 0xff;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (len == 0) return 0;
            if (untilMeta == 0) readMeta();
            int n = super.read(b, off, Math.min(len, untilMeta));
            if (n > 0) untilMeta -= n;
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            byte[] buf = new byte[(int) Math.min(n, 8192)];
            int r = read(buf, 0, buf.length);
            return Math.max(r, 0);
        }

        @Override
        public int available() throws IOException { return Math.min(super.available(), untilMeta); }

        @Override
        public boolean markSupported() { return false; }

        private void readMeta() throws IOException {
            int lenByte = in.read();
            if (lenByte < 0) throw new IOException("Stream ended");
            int size = lenByte * 16;
            if (size > 0) {
                byte[] meta = new byte[size];
                int got = 0;
                while (got < size) {
                    int r = in.read(meta, got, size - got);
                    if (r < 0) throw new IOException("Stream ended");
                    got += r;
                }
                int end = size;
                while (end > 0 && meta[end - 1] == 0) end--;
                String title = titleOf(meta, end);
                if (title != null && !title.equals(last)) {
                    last = title;
                    RadioPlugin.title(id, title);
                }
            }
            untilMeta = metaint;
        }
    }
}
