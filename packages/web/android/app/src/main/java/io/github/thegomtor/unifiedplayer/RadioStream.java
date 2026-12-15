package io.github.thegomtor.unifiedplayer;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads the song a radio station says is on air. Stations still play straight from their address in the WebView;
 * this opens its own short connection with "Icy-MetaData: 1", skips the audio up to the first metadata block
 * (SHOUTcast/Icecast send the current "StreamTitle" there, usually after 8–32 KB), reads it and hangs up.
 */
final class RadioStream {
    private RadioStream() {}

    private static final Pattern TITLE = Pattern.compile("StreamTitle='(.*?)';", Pattern.DOTALL);
    /** Never read more than this much audio looking for the metadata. */
    private static final int MAX_METAINT = 256 * 1024;

    /** What one look at the station found. */
    static final class Result {
        final boolean sendsTitles;
        final String title;
        Result(boolean sendsTitles, String title) { this.sendsTitles = sendsTitles; this.title = title; }
    }

    /** One look: null title when the block was empty; sendsTitles false when the station has no metadata at all. */
    static Result look(String address) throws IOException {
        HttpURLConnection c = open(address);
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new IOException("the station answered " + code);
            int metaint = 0;
            try { String m = c.getHeaderField("icy-metaint"); if (m != null) metaint = Integer.parseInt(m.trim()); } catch (NumberFormatException ignored) { }
            if (metaint <= 0 || metaint > MAX_METAINT) return new Result(false, null);
            InputStream in = c.getInputStream();
            skipFully(in, metaint);
            int lenByte = in.read();
            if (lenByte < 0) throw new IOException("the stream ended");
            int size = lenByte * 16;
            if (size == 0) return new Result(true, null);
            byte[] meta = new byte[size];
            int got = 0;
            while (got < size) {
                int r = in.read(meta, got, size - got);
                if (r < 0) throw new IOException("the stream ended");
                got += r;
            }
            int end = size;
            while (end > 0 && meta[end - 1] == 0) end--;
            return new Result(true, titleOf(meta, end));
        } finally {
            c.disconnect();
        }
    }

    private static void skipFully(InputStream in, int n) throws IOException {
        byte[] buf = new byte[8192];
        int left = n;
        while (left > 0) {
            int r = in.read(buf, 0, Math.min(buf.length, left));
            if (r < 0) throw new IOException("the stream ended");
            left -= r;
        }
    }

    /** Follows up to 5 redirects, also between http and https (HttpURLConnection won't switch protocols itself). */
    static HttpURLConnection open(String address) throws IOException {
        String url = address;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(10_000);
            c.setReadTimeout(15_000);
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

    /** "StreamTitle='Artist - Song';" → "Artist - Song" (null when the block has no title). */
    static String titleOf(byte[] block, int len) {
        String s = new String(block, 0, len, StandardCharsets.UTF_8);
        if (s.indexOf('�') >= 0) s = new String(block, 0, len, StandardCharsets.ISO_8859_1);
        Matcher m = TITLE.matcher(s);
        return m.find() ? m.group(1).trim() : null;
    }
}
