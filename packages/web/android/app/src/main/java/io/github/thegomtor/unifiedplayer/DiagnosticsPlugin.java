package io.github.thegomtor.unifiedplayer;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Backs Settings › Error log: app/phone details, the last crash report, and sharing the log as a .txt file. */
@CapacitorPlugin(name = "Diagnostics")
public class DiagnosticsPlugin extends Plugin {
    static final String CRASH_FILE = "last_crash.txt";

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        String version = "?";
        try {
            android.content.pm.PackageInfo p = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            version = p.versionName + " (build " + (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? p.getLongVersionCode() : p.versionCode) + ")";
        } catch (Exception ignored) {}
        r.put("app", version);
        r.put("android", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
        r.put("device", Build.MANUFACTURER + " " + Build.MODEL);
        call.resolve(r);
    }

    /** The report of a crash since the last start (then forgotten), or null. */
    @PluginMethod
    public void takeCrash(PluginCall call) {
        File f = new File(getContext().getFilesDir(), CRASH_FILE);
        JSObject r = new JSObject();
        if (f.exists()) {
            try {
                String text = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
                int nl = text.indexOf('\n');
                r.put("at", nl > 0 ? Long.parseLong(text.substring(0, nl).trim()) : 0);
                r.put("report", nl > 0 ? text.substring(nl + 1) : text);
            } catch (Exception ignored) {}
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
        call.resolve(r);
    }

    /** Opens Android's share sheet with the text as a file (default .txt; also backups and playlists): email, messaging apps, Drive… */
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text", "");
        String name = call.getString("fileName", "tunebridge-log.txt").replaceAll("[^A-Za-z0-9._-]", "_");
        try {
            File dir = new File(getContext().getCacheDir(), "logs");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            File f = new File(dir, name);
            try (OutputStreamWriter w = new OutputStreamWriter(new FileOutputStream(f), StandardCharsets.UTF_8)) { w.write(text); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType(call.getString("mimeType", "text/plain"))
                .putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_SUBJECT, call.getString("title", "Tunebridge error log"))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, call.getString("title", "Share error log"));
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't share the file: " + e.getMessage());
        }
    }

    /** Shares a line of text (a shared playlist's invite link) through Android's share sheet. */
    @PluginMethod
    public void shareLink(PluginCall call) {
        try {
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, call.getString("text", ""))
                .putExtra(Intent.EXTRA_SUBJECT, call.getString("title", "Tunebridge"));
            Intent chooser = Intent.createChooser(send, call.getString("title", "Share"));
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't share the link: " + e.getMessage());
        }
    }
}
