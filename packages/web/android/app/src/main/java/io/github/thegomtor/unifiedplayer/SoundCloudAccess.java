package io.github.thegomtor.unifiedplayer;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * SoundCloud songs for Tunebridge 2 (personal builds only), played by our own audio element through
 * MediaWebViewClient's /_ump_sc_/<track id>: the song's current, short-lived stream address is looked up with the
 * client ID SoundCloud's own website uses (handed over by the page, or found again here when refused), then passed
 * through. Progressive MP3 keeps real Range; MP3 over HLS is joined segment by segment with an estimated length
 * (128 kbit/s) so seeking lands close to the right spot. Go+ songs and previews are never played (the page leaves them out).
 */
final class SoundCloudAccess {
    static final Pattern TRACK_ID = Pattern.compile("[0-9]{1,20}");
    private static final String API = "https://api-v2.soundcloud.com";
    private static final String SITE = "https://soundcloud.com/";
    /** Same places as core `clientIdIn`: the page's inline apiClient data, client_id:"…" / "clientId":"…", ?client_id=. */
    private static final Pattern[] CLIENT_ID = {
        Pattern.compile("\"hydratable\"\\s*:\\s*\"apiClient\"\\s*,\\s*\"data\"\\s*:\\s*\\{\\s*\"id\"\\s*:\\s*\"([A-Za-z0-9]{32})\""),
        Pattern.compile("\\bclient_?[iI]d\"?\\s*[:=]\\s*[\"']([A-Za-z0-9]{32})[\"']"),
        Pattern.compile("[?&]client_id=([A-Za-z0-9]{32})\\b"),
    };
    private static final Pattern SCRIPT = Pattern.compile("<script\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+?\\.js(?:\\?[^\"']*)?)[\"']");
    /** A desktop browser's name: with a phone's, soundcloud.com can send its mobile site, which is built differently. */
    private static final String UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    /** SoundCloud's MP3 streams are 128 kbit/s. */
    private static final long BYTES_PER_SEC = 16000;
    private static final long KEEP_MS = 8 * 60_000L;

    private static volatile String clientId;
    private static final Map<String, Resolved> cache = new HashMap<>();

    private static final class Resolved {
        final String url; final boolean hls; final long at; final long durationMs;
        Resolved(String url, boolean hls, long durationMs) { this.url = url; this.hls = hls; this.durationMs = durationMs; this.at = System.currentTimeMillis(); }
    }

    /** A song's stream list as handed to the page: the real addresses of its parts, by number. */
    private static final class Parts {
        final List<String> urls; final List<String> ranges; final long at;
        Parts(List<String> urls, List<String> ranges) { this.urls = urls; this.ranges = ranges; this.at = System.currentTimeMillis(); }
    }
    private static final Map<String, Parts> parts = new java.util.LinkedHashMap<String, Parts>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, Parts> e) { return size() > 12; }
    };

    private SoundCloudAccess() {}

    private static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences("soundcloud", Context.MODE_PRIVATE); }

    static void setClientId(Context ctx, String id) {
        if (id == null || !id.matches("[A-Za-z0-9]{32}")) return;
        clientId = id;
        prefs(ctx).edit().putString("clientId", id).apply();
    }

    private static String clientId(Context ctx) {
        if (clientId == null) clientId = prefs(ctx).getString("clientId", null);
        return clientId;
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toString("UTF-8");
    }

    private static HttpURLConnection conn(String u) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Accept-Language", "en");
        return c;
    }

    private static String getText(String u) throws IOException {
        HttpURLConnection c = conn(u);
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new HttpError(code);
            return read(c.getInputStream());
        } finally { c.disconnect(); }
    }

    static final class HttpError extends IOException {
        final int code;
        HttpError(int code) { super("HTTP " + code); this.code = code; }
    }

    private static String idIn(String text) {
        for (Pattern p : CLIENT_ID) {
            Matcher m = p.matcher(text);
            if (m.find()) return m.group(1);
        }
        return null;
    }

    /** The client ID in soundcloud.com's page, else in one of its scripts (the last ones first). */
    private static String findClientId(Context ctx) throws IOException {
        String html = getText(SITE);
        String id = idIn(html);
        if (id != null) { setClientId(ctx, id); return clientId; }
        List<String> scripts = new ArrayList<>();
        Matcher m = SCRIPT.matcher(html);
        while (m.find()) {
            try {
                URL u = new URL(new URL(SITE), m.group(1));
                String host = u.getHost();
                if ("https".equals(u.getProtocol()) && (host.endsWith("sndcdn.com") || host.endsWith("soundcloud.com"))) scripts.add(u.toString());
            } catch (IOException ignored) { /* not an address */ }
        }
        for (int i = scripts.size() - 1; i >= 0; i--) {
            try {
                id = idIn(getText(scripts.get(i)));
                if (id != null) { setClientId(ctx, id); return clientId; }
            } catch (IOException ignored) { /* the next one */ }
        }
        throw new IOException("SoundCloud's client ID wasn't found (" + scripts.size() + " scripts checked)");
    }

    /** GET on api-v2 with the client ID; a refused ID is looked up again once. */
    private static JSONObject api(Context ctx, String pathAndQuery) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            String id = attempt == 0 ? clientId(ctx) : null;
            if (id == null) id = findClientId(ctx);
            String sep = pathAndQuery.contains("?") ? "&" : "?";
            String u = (pathAndQuery.startsWith("http") ? pathAndQuery : API + pathAndQuery) + sep + "client_id=" + id;
            try {
                return new JSONObject(getText(u));
            } catch (HttpError e) {
                if (attempt == 0 && (e.code == 401 || e.code == 403)) { clientId = null; continue; }
                throw e;
            }
        }
        throw new IOException("SoundCloud refused the client ID");
    }

    /** Why a song last failed, for the error log (SoundCloudPlugin.lastError); never holds addresses or the client ID. */
    private static final Map<String, String> lastError = new java.util.LinkedHashMap<String, String>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> e) { return size() > 20; }
    };

    static void failed(String id, String reason) { synchronized (lastError) { lastError.put(id, reason); } }

    static String lastError(String id) {
        String e;
        synchronized (lastError) { e = lastError.remove(id); }
        if (e != null) return e;
        // Nothing refused on this side: say what the page was handed, so a failure in the player can be told apart.
        String n;
        synchronized (lastServed) { n = lastServed.remove(id); }
        return n == null ? null : "no refusal from SoundCloud; " + n;
    }

    /** What the phone last handed the page for a song's stream (list shape, last part), for the error log. */
    private static final Map<String, String> lastServed = new java.util.LinkedHashMap<String, String>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> e) { return size() > 20; }
    };
    static void served(String id, String note) { synchronized (lastServed) { lastServed.put(id, note); } }
    private static final Map<String, String> listShape = new java.util.HashMap<>();
    static String shape(String id) { synchronized (listShape) { String v = listShape.get(id); return v == null ? "" : v; } }

    /** An error with the step it happened at, and without any address in it. */
    static IOException step(String what, Exception e) {
        String m = e instanceof HttpError ? "SoundCloud answered " + ((HttpError) e).code
            : e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
        m = m.replaceAll("https?://\\S+", "<address>").replaceAll("[A-Za-z0-9]{32}", "<id>");
        return new IOException(what + ": " + m);
    }

    /** The formats a song comes in (protocol, type, preset; no addresses), for the error log. */
    private static String formats(JSONArray list) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject t = list.optJSONObject(i);
            if (t == null) continue;
            if (b.length() > 0) b.append(", ");
            b.append(f0(t)).append(" ").append(t.optString("preset")).append(t.optBoolean("snipped") ? " (preview)" : "");
        }
        return b.length() == 0 ? "nothing" : b.toString();
    }

    private static String f0(JSONObject t) {
        JSONObject f = t.optJSONObject("format");
        return f == null ? "?" : f.optString("protocol") + " " + f.optString("mime_type");
    }

    /** The full MP3 transcoding: progressive first, then HLS; never a snipped (preview) one. */
    private static JSONObject pick(JSONArray list) {
        JSONObject hls = null;
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject t = list.optJSONObject(i);
            if (t == null || t.optBoolean("snipped") || t.optString("url").isEmpty()) continue;
            JSONObject f = t.optJSONObject("format");
            String mime = f == null ? "" : f.optString("mime_type");
            String proto = f == null ? "" : f.optString("protocol");
            // MP3 is "audio/mpeg"; "audio/mpegurl" is an HLS playlist type (adaptive AAC), not MP3.
            boolean mp3 = mime.matches("(?i)audio/mpeg\\s*(;.*)?") || t.optString("preset").matches("(?i)(.*_)?mp3(_.*)?");
            if (!mp3) continue;
            if ("progressive".equals(proto)) return t;
            if ("hls".equals(proto) && hls == null) hls = t;
        }
        return hls;
    }

    private static Resolved resolve(Context ctx, String id, boolean fresh) throws Exception { return resolve(ctx, id, fresh, false); }

    /** The song's stream address: its MP3 (the old single-stream proxy) or, for the page's HLS player, the best HLS list. */
    private static Resolved resolve(Context ctx, String id, boolean fresh, boolean forHls) throws Exception {
        String key = forHls ? id + ":hls" : id;
        synchronized (cache) {
            Resolved r = cache.get(key);
            if (!fresh && r != null && System.currentTimeMillis() - r.at < KEEP_MS) return r;
        }
        JSONObject track;
        try { track = api(ctx, "/tracks/" + id); } catch (Exception e) { throw step("looking up the song", e); }
        if ("SNIP".equals(track.optString("policy")) || "BLOCK".equals(track.optString("policy"))) throw new IOException("Go+ or blocked song");
        JSONObject media = track.optJSONObject("media");
        JSONArray offered = media == null ? null : media.optJSONArray("transcodings");
        JSONObject t = forHls ? pickHls(offered) : pick(offered);
        if (t == null) throw new IOException("No full stream we can play; SoundCloud offers: " + formats(offered));
        String auth = track.optString("track_authorization");
        String q = t.optString("url") + (auth.isEmpty() ? "" : (t.optString("url").contains("?") ? "&" : "?") + "track_authorization=" + URLEncoder.encode(auth, "UTF-8"));
        String url;
        try { url = api(ctx, q).optString("url"); } catch (Exception e) { throw step("asking for the stream address (" + f0(t) + "; offered: " + formats(offered) + ")", e); }
        if (url.isEmpty()) throw new IOException("No stream address");
        JSONObject f = t.optJSONObject("format");
        Resolved r = new Resolved(url, f != null && "hls".equals(f.optString("protocol")), track.optLong("duration"));
        synchronized (cache) { cache.put(key, r); }
        return r;
    }

    /**
     * For the page's HLS player: SoundCloud's AAC stream (160 kbit/s first), else MP3 over HLS, else the progressive MP3;
     * never a preview or an encrypted stream.
     */
    private static JSONObject pickHls(JSONArray list) {
        JSONObject aac = null, aacBest = null, mp3Hls = null, mp3 = null;
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject t = list.optJSONObject(i);
            if (t == null || t.optBoolean("snipped") || t.optString("url").isEmpty()) continue;
            JSONObject f = t.optJSONObject("format");
            String mime = f == null ? "" : f.optString("mime_type").toLowerCase();
            String proto = f == null ? "" : f.optString("protocol");
            String preset = t.optString("preset").toLowerCase();
            boolean isMp3 = mime.matches("audio/mpeg\\s*(;.*)?") || preset.matches("(.*_)?mp3(_.*)?");
            boolean isAac = mime.startsWith("audio/mp4") && (mime.contains("mp4a") || preset.startsWith("aac"));
            if ("hls".equals(proto) && isAac) {
                if (aac == null) aac = t;
                if (aacBest == null && preset.contains("160")) aacBest = t;
            } else if ("hls".equals(proto) && isMp3 && mp3Hls == null) mp3Hls = t;
            else if ("progressive".equals(proto) && isMp3 && mp3 == null) mp3 = t;
        }
        return aacBest != null ? aacBest : aac != null ? aac : mp3Hls != null ? mp3Hls : mp3;
    }

    /**
     * The song's HLS list for the page's player, with every address (parts and the AAC header part) replaced by
     * /_ump_scseg_/<id>/<n>, so the page never sees SoundCloud's addresses and everything stays same-origin.
     */
    static String playlist(Context ctx, String id, boolean fresh) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            Resolved r = resolve(ctx, id, fresh || attempt > 0, true);
            if (!r.hls) {
                // Only a progressive MP3: one part, the old single-stream proxy.
                double secs = Math.max(1, r.durationMs / 1000.0);
                synchronized (parts) { parts.remove(id); }
                return "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-TARGETDURATION:" + (long) Math.ceil(secs)
                    + "\n#EXTINF:" + secs + ",\n" + MediaWebViewClient.SOUNDCLOUD_PREFIX + id + "\n#EXT-X-ENDLIST\n";
            }
            String text;
            try { text = getText(r.url); } catch (HttpError e) {
                if (attempt == 0 && (e.code == 401 || e.code == 403 || e.code == 404 || e.code == 410)) continue;
                throw step("reading the stream list", e);
            } catch (IOException e) { throw step("reading the stream list", e); }
            List<String> urls = new ArrayList<>();
            List<String> ranges = new ArrayList<>();
            String out = rewrite(id, r.url, text, urls, ranges);
            if (urls.isEmpty()) throw new IOException("reading the stream list: it was empty");
            synchronized (parts) { parts.put(id, new Parts(urls, ranges)); }
            boolean ranged = false;
            for (String g : ranges) if (g != null) { ranged = true; break; }
            String sh = "list of " + urls.size() + " parts" + (ranged ? " in byte ranges" : "") + (text.contains("#EXT-X-MAP") ? " with a start part" : "");
            synchronized (listShape) { listShape.put(id, sh); }
            return out;
        }
        throw new IOException("reading the stream list: refused twice");
    }

    /**
     * An HLS list with its parts' addresses (collected into urls, in order) replaced by /_ump_scseg_/<id>/<n>.
     * Byte ranges (#EXT-X-BYTERANGE, a start part's BYTERANGE) are taken out of the list and kept in ranges
     * ("bytes=a-b", else null): the phone asks SoundCloud for them itself, so the page only ever asks for whole parts.
     */
    static String rewrite(String id, String listUrl, String text, List<String> urls, List<String> ranges) throws IOException {
        URL base = new URL(listUrl);
        StringBuilder out = new StringBuilder();
        Matcher uri = Pattern.compile("URI=\"([^\"]+)\"").matcher("");
        Matcher br = Pattern.compile(",?BYTERANGE=\"([^\"]+)\"").matcher("");
        Map<String, Long> nextOffset = new java.util.HashMap<>();
        String pendingRange = null;
        for (String raw : text.split("\n")) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXT-X-KEY") && !line.contains("METHOD=NONE")) throw new IOException("the stream is encrypted");
            if (line.startsWith("#EXT-X-BYTERANGE:")) { pendingRange = line.substring(17).trim(); continue; }
            if (line.startsWith("#EXT-X-MAP")) {
                uri.reset(line);
                if (uri.find()) {
                    String u = new URL(base, uri.group(1)).toString();
                    String range = null;
                    br.reset(line);
                    if (br.find()) { range = byteRange(br.group(1), u, nextOffset); line = line.substring(0, br.start()) + line.substring(br.end()); uri.reset(line); uri.find(); }
                    urls.add(u); ranges.add(range);
                    line = line.substring(0, uri.start(1)) + MediaWebViewClient.SOUNDCLOUD_SEG_PREFIX + id + "/" + (urls.size() - 1) + line.substring(uri.end(1));
                }
            } else if (!line.startsWith("#")) {
                String u = new URL(base, line).toString();
                urls.add(u);
                ranges.add(pendingRange == null ? null : byteRange(pendingRange, u, nextOffset));
                pendingRange = null;
                line = MediaWebViewClient.SOUNDCLOUD_SEG_PREFIX + id + "/" + (urls.size() - 1);
            }
            out.append(line).append('\n');
        }
        return out.toString();
    }

    /** "n@o" or "n" (right after the previous range of the same address) as an HTTP Range value. */
    private static String byteRange(String spec, String url, Map<String, Long> nextOffset) throws IOException {
        try {
            int at = spec.indexOf('@');
            long len = Long.parseLong((at >= 0 ? spec.substring(0, at) : spec).trim());
            Long prev = nextOffset.get(url);
            long off = at >= 0 ? Long.parseLong(spec.substring(at + 1).trim()) : (prev == null ? 0 : prev);
            nextOffset.put(url, off + len);
            return "bytes=" + off + "-" + (off + len - 1);
        } catch (NumberFormatException e) {
            throw new IOException("reading the stream list: a byte range it didn't understand");
        }
    }

    /** One part of a song's HLS list (with Range passed on); an expired address gets a fresh list once. */
    static HttpURLConnection part(Context ctx, String id, int n, String range) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            Parts p;
            synchronized (parts) { p = parts.get(id); }
            if (p == null || attempt > 0) {
                playlist(ctx, id, attempt > 0);
                synchronized (parts) { p = parts.get(id); }
            }
            if (p == null || n < 0 || n >= p.urls.size()) throw new IOException("playing the stream: no part " + n);
            HttpURLConnection c = conn(p.urls.get(n));
            // Passed on byte for byte: no transparent gzip, whose length wouldn't match the body.
            c.setRequestProperty("Accept-Encoding", "identity");
            String own = p.ranges.get(n);
            if (own != null) c.setRequestProperty("Range", own);
            else if (range != null) c.setRequestProperty("Range", range);
            int code = c.getResponseCode();
            if (attempt == 0 && (code == 401 || code == 403 || code == 404 || code == 410)) { c.disconnect(); continue; }
            return c;
        }
        throw new IOException("playing the stream: refused twice");
    }

    /** A progressive MP3 connection (the caller passes it on with its own Range answer), or null for HLS. */
    static Object open(Context ctx, String id, String range) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            Resolved r = resolve(ctx, id, attempt > 0);
            if (r.hls) {
                try { return Hls.open(r.url, range); } catch (HttpError e) {
                    if (attempt == 0 && (e.code == 401 || e.code == 403 || e.code == 404 || e.code == 410)) continue;
                    throw step("reading the stream list", e);
                } catch (IOException e) { throw step("reading the stream list", e); }
            }
            HttpURLConnection c = conn(r.url);
            if (range != null) c.setRequestProperty("Range", range);
            int code = c.getResponseCode();
            if (attempt == 0 && (code == 401 || code == 403 || code == 404 || code == 410)) { c.disconnect(); continue; }
            return c;
        }
        return null;
    }

    /** MP3 over HLS as one stream: segments joined in order, from the one an asked byte offset falls in. */
    static final class Hls {
        final long length; final long start; final InputStream stream;
        private Hls(long length, long start, InputStream stream) { this.length = length; this.start = start; this.stream = stream; }

        static Hls open(String playlistUrl, String range) throws IOException {
            String text = getText(playlistUrl);
            List<String> urls = new ArrayList<>();
            List<Double> durs = new ArrayList<>();
            double pending = 0;
            URL base = new URL(playlistUrl);
            for (String line : text.split("\n")) {
                line = line.trim();
                if (line.startsWith("#EXTINF:")) {
                    String v = line.substring(8);
                    int comma = v.indexOf(',');
                    try { pending = Double.parseDouble(comma >= 0 ? v.substring(0, comma) : v); } catch (NumberFormatException e) { pending = 0; }
                } else if (!line.isEmpty() && !line.startsWith("#")) {
                    urls.add(new URL(base, line).toString());
                    durs.add(pending);
                    pending = 0;
                }
            }
            if (urls.isEmpty()) throw new IOException("Empty stream");
            double total = 0;
            for (double d : durs) total += d;
            long length = Math.max(1, Math.round(total * BYTES_PER_SEC));
            long from = 0;
            if (range != null && range.startsWith("bytes=")) {
                try {
                    String s = range.substring(6);
                    int dash = s.indexOf('-');
                    from = Long.parseLong(dash >= 0 ? s.substring(0, dash) : s);
                } catch (NumberFormatException ignored) { from = 0; }
            }
            if (from >= length) from = Math.max(0, length - 1);
            // The segment the offset falls in, by time.
            double at = from / (double) BYTES_PER_SEC, sum = 0;
            int first = 0;
            for (int i = 0; i < durs.size(); i++) {
                if (sum + durs.get(i) > at) { first = i; break; }
                sum += durs.get(i);
                first = i;
            }
            return new Hls(length, from, new Exact(new Joined(urls.subList(first, urls.size())), length - from));
        }
    }

    /** Segments one after another. */
    private static final class Joined extends InputStream {
        private final List<String> urls;
        private int next = 0;
        private InputStream cur;
        private HttpURLConnection c;
        Joined(List<String> urls) { this.urls = urls; }

        private boolean advance() throws IOException {
            close();
            if (next >= urls.size()) return false;
            c = conn(urls.get(next++));
            if (c.getResponseCode() != 200) throw new HttpError(c.getResponseCode());
            cur = c.getInputStream();
            return true;
        }

        @Override public int read() throws IOException {
            byte[] b = new byte[1];
            return read(b, 0, 1) <= 0 ? -1 : (b[0] & 0xff);
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            while (true) {
                if (cur == null && !advance()) return -1;
                int n = cur.read(b, off, len);
                if (n > 0) return n;
                cur = null;
            }
        }

        @Override public void close() {
            try { if (cur != null) cur.close(); } catch (IOException ignored) { }
            if (c != null) c.disconnect();
            cur = null; c = null;
        }
    }

    /** Exactly n bytes: cut off when there's more, zero padding (skipped by MP3 decoders) when there's less. */
    private static final class Exact extends InputStream {
        private final InputStream in;
        private long left;
        private boolean ended;
        Exact(InputStream in, long n) { this.in = in; this.left = n; }

        @Override public int read() throws IOException {
            byte[] b = new byte[1];
            return read(b, 0, 1) <= 0 ? -1 : (b[0] & 0xff);
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int want = (int) Math.min(len, left);
            int n;
            if (ended) n = -1;
            else {
                try { n = in.read(b, off, want); } catch (IOException e) { n = -1; }
            }
            if (n < 0) {
                ended = true;
                java.util.Arrays.fill(b, off, off + want, (byte) 0);
                n = want;
            }
            left -= n;
            return n;
        }

        @Override public void close() throws IOException { in.close(); }
    }
}
