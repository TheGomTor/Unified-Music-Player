package io.github.thegomtor.unifiedplayer;

import java.io.File;
import java.util.Locale;
import java.util.logging.Level;
import java.util.logging.Logger;
import org.jaudiotagger.audio.AudioFile;
import org.jaudiotagger.audio.AudioFileIO;
import org.jaudiotagger.tag.FieldKey;
import org.jaudiotagger.tag.Tag;
import org.jaudiotagger.tag.TagOptionSingleton;
import org.jaudiotagger.audio.wav.WavOptions;
import org.jaudiotagger.audio.wav.WavSaveOptions;

/**
 * Reads and writes a song's title/artist/album tags in a local file, leaving the audio and every
 * other tag alone. Plain Java with no Android types so it can be tested on a desktop JVM.
 * Supports MP3, FLAC, Ogg Vorbis, M4A/MP4 and WAV (not Opus).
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
        AudioFile f = AudioFileIO.read(file);
        Tag tag = f.getTag();
        if (tag == null) return new String[] { "", "", "" };
        return new String[] { get(tag, FieldKey.TITLE), get(tag, FieldKey.ARTIST), get(tag, FieldKey.ALBUM) };
    }

    /** Write the three tags into the file in place; an empty value removes that tag. */
    /** Lyrics in the file's tags (ID3 USLT, Vorbis LYRICS, MP4 ©lyr), or null. */
    static String readLyrics(File file) throws Exception {
        Tag tag = AudioFileIO.read(file).getTag();
        if (tag == null) return null;
        String s = get(tag, FieldKey.LYRICS);
        return s == null || s.trim().isEmpty() ? null : s;
    }

    static void write(File file, String title, String artist, String album) throws Exception {
        AudioFile f = AudioFileIO.read(file);
        Tag tag = f.getTagOrCreateAndSetDefault();
        set(tag, FieldKey.TITLE, title);
        set(tag, FieldKey.ARTIST, artist);
        set(tag, FieldKey.ALBUM, album);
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
