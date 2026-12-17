package io.github.thegomtor.unifiedplayer;

import java.io.File;
import java.util.Locale;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.io.IOException;
import java.nio.file.Path;
import org.jaudiotagger.audio.AudioFile;
import org.jaudiotagger.audio.AudioFileIO;
import org.jaudiotagger.audio.exceptions.CannotReadException;
import org.jaudiotagger.audio.generic.GenericAudioHeader;
import org.jaudiotagger.audio.mp4.Mp4FileReader;
import org.jaudiotagger.tag.images.Artwork;
import org.jaudiotagger.tag.images.ArtworkFactory;
import org.jaudiotagger.tag.FieldKey;
import org.jaudiotagger.tag.Tag;
import org.jaudiotagger.tag.TagOptionSingleton;
import org.jaudiotagger.audio.wav.WavOptions;
import org.jaudiotagger.audio.wav.WavSaveOptions;

/**
 * Reads and writes a song's title/artist/album tags in a local file, leaving the audio and every
 * other tag alone. Plain Java with no Android types so it can be tested on a desktop JVM.
 * Supports MP3, FLAC, Ogg Vorbis, M4A/MP4 (any sound inside) and WAV (not Opus). Also the front cover.
 */
final class TagEditor {
    private TagEditor() {}

    static {
        Logger.getLogger("org.jaudiotagger").setLevel(Level.OFF);
        TagOptionSingleton o = TagOptionSingleton.getInstance();
        // WAV can hold an INFO chunk and an ID3 tag; read whichever has data and keep both in step.
        o.setWavOptions(WavOptions.READ_ID3_UNLESS_ONLY_INFO);
        o.setWavSaveOptions(WavSaveOptions.SAVE_BOTH_AND_SYNC);
    }

    static final String[] EXTENSIONS = { "mp3", "flac", "ogg", "oga", "m4a", "mp4", "m4b", "wav" };

    /** File extension (lower case) if TagEditor can handle it, else null. */
    static String supportedExtension(String fileName) {
        if (fileName == null) return null;
        int dot = fileName.lastIndexOf('.');
        if (dot < 0) return null;
        String ext = fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
        for (String e : EXTENSIONS) if (e.equals(ext)) return ext;
        return null;
    }

    /** { title, artist, album } as stored in the file; "" where a tag is absent. */
    static String[] read(File file) throws Exception {
        AudioFile f = open(file);
        Tag tag = f.getTag();
        if (tag == null) return new String[] { "", "", "" };
        return new String[] { get(tag, FieldKey.TITLE), get(tag, FieldKey.ARTIST), get(tag, FieldKey.ALBUM) };
    }

    /** Write the three tags into the file in place; an empty value removes that tag. */
    /** Lyrics in the file's tags (ID3 USLT, Vorbis LYRICS, MP4 ©lyr), or null. */
    static String readLyrics(File file) throws Exception {
        Tag tag = open(file).getTag();
        if (tag == null) return null;
        String s = get(tag, FieldKey.LYRICS);
        return s == null || s.trim().isEmpty() ? null : s;
    }

    static void write(File file, String title, String artist, String album) throws Exception {
        AudioFile f = open(file);
        Tag tag = f.getTagOrCreateAndSetDefault();
        set(tag, FieldKey.TITLE, title);
        set(tag, FieldKey.ARTIST, artist);
        set(tag, FieldKey.ALBUM, album);
        f.commit();
    }

    /**
     * Open a file for tag work. M4A/MP4 files whose sound isn't AAC or ALAC (Opus, AC-3, FLAC in MP4…) make
     * jaudiotagger 3.0.1 fail while reading the audio details (a null channel count: "Integer.intValue() on a null
     * object reference"). Tags don't need those details, so for these files a reader that falls back to defaults
     * is used; the tag itself is read and written as usual.
     */
    static AudioFile open(File file) throws Exception {
        String name = file.getName().toLowerCase(Locale.ROOT);
        if (name.endsWith(".m4a") || name.endsWith(".mp4") || name.endsWith(".m4b")) {
            AudioFile f = new LenientMp4Reader().read(file);
            f.setExt(name.substring(name.lastIndexOf('.') + 1)); // commit() picks the writer by this
            return f;
        }
        return AudioFileIO.read(file);
    }

    private static final class LenientMp4Reader extends Mp4FileReader {
        @Override
        protected GenericAudioHeader getEncodingInfo(Path path) throws CannotReadException, IOException {
            try {
                return super.getEncodingInfo(path);
            } catch (RuntimeException e) {
                GenericAudioHeader h = new GenericAudioHeader();
                h.setChannelNumber(2);
                h.setBitRate(128);
                h.setBitsPerSample(16);
                h.setSamplingRate(44100);
                h.setEncodingType("unknown");
                return h;
            }
        }
    }

    /** The file's first embedded picture, or null. */
    static byte[] readArt(File file) throws Exception {
        Tag tag = open(file).getTag();
        if (tag == null) return null;
        Artwork a = tag.getFirstArtwork();
        byte[] data = a == null ? null : a.getBinaryData();
        return data == null || data.length == 0 ? null : data;
    }

    /** Replace the file's pictures with one front cover (image null: no picture at all). */
    static void writeArt(File file, byte[] image, String mime, int width, int height) throws Exception {
        AudioFile f = open(file);
        Tag tag = f.getTagOrCreateAndSetDefault();
        tag.deleteArtworkField();
        if (image != null && image.length > 0) {
            Artwork a = ArtworkFactory.getNew();
            a.setBinaryData(image);
            a.setMimeType(mime == null || mime.isEmpty() ? "image/jpeg" : mime);
            a.setPictureType(3); // front cover
            a.setDescription("");
            if (width > 0) a.setWidth(width);
            if (height > 0) a.setHeight(height);
            tag.setField(a);
        }
        f.commit();
    }

    private static String get(Tag tag, FieldKey key) {
        try {
            String v = tag.getFirst(key);
            return v == null ? "" : v.trim();
        } catch (Exception e) {
            return "";
        }
    }

    private static void set(Tag tag, FieldKey key, String value) throws Exception {
        String v = value == null ? "" : value.trim();
        if (v.isEmpty()) tag.deleteField(key);
        else tag.setField(key, v);
    }
}
