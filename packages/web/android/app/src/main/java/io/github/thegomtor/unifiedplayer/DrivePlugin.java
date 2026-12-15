package io.github.thegomtor.unifiedplayer;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Google Drive songs: tags read on the phone, covers kept in files/drive_art. Streaming is MediaWebViewClient's /_ump_drive_/. */
@CapacitorPlugin(name = "Drive")
public class DrivePlugin extends Plugin {
    private final ExecutorService pool = Executors.newFixedThreadPool(3);

    @PluginMethod
    public void readTags(PluginCall call) {
        String id = call.getString("fileId", "");
        if (!DriveAccess.FILE_ID.matcher(id).matches()) { call.reject("Not a Drive file id"); return; }
        pool.execute(() -> {
            try {
                JSONObject o = DriveAccess.readTags(getContext(), id);
                call.resolve(JSObject.fromJSONObject(o));
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Couldn't read the file" : e.getMessage());
            }
        });
    }

    /** Deletes kept covers of songs that are gone. */
    @PluginMethod
    public void keepCovers(PluginCall call) {
        JSArray keep = call.getArray("ids", new JSArray());
        Set<String> ids = new HashSet<>();
        try { for (int i = 0; i < keep.length(); i++) ids.add(keep.getString(i)); } catch (Exception ignored) {}
        File[] files = new File(getContext().getFilesDir(), "drive_art").listFiles();
        if (files != null) for (File f : files) if (!ids.contains(f.getName())) //noinspection ResultOfMethodCallIgnored
            f.delete();
        call.resolve();
    }

    /** Signing out of Drive: forget the token in memory and every kept cover. */
    @PluginMethod
    public void signOut(PluginCall call) {
        DriveAccess.forget();
        File[] files = new File(getContext().getFilesDir(), "drive_art").listFiles();
        if (files != null) for (File f : files) //noinspection ResultOfMethodCallIgnored
            f.delete();
        call.resolve();
    }
}
