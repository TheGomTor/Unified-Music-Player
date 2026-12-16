package io.github.thegomtor.unifiedplayer;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;

/**
 * In-app updates (Settings › About Tunebridge): downloads a newer Tunebridge APK from the public releases repo and hands it to
 * Android's installer, which asks the user. Only addresses under {@link #PREFIX} are downloaded, and only an APK of this app,
 * signed with the same key and newer than this build, is handed over.
 */
@CapacitorPlugin(name = "Updates")
public class UpdatePlugin extends Plugin {
    static final String PREFIX = "https://github.com/TheGomTor/Tunebridge-releases/releases/download/";
    private static final long MAX_BYTES = 200L * 1024 * 1024;
    private volatile boolean busy;

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(r);
    }

    /** Opens Android's "Install unknown apps" switch for Tunebridge. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't open the setting: " + e.getMessage());
        }
    }

    /** Downloads {url} (progress events) and opens Android's installer for it. */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        long build = call.getData().optLong("build", 0);
        if (url == null || !url.startsWith(PREFIX) || !url.endsWith(".apk") || url.contains("..")) { call.reject("Not a Tunebridge update address"); return; }
        if (busy) { call.reject("An update is already downloading"); return; }
        busy = true;
        new Thread(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
                    f.delete();
                File apk = new File(dir, "Tunebridge-update.apk");
                download(url, apk);
                check(apk, build);
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "The update couldn't be downloaded" : e.getMessage());
            } finally {
                busy = false;
            }
        }, "tunebridge-update").start();
    }

    private void download(String address, File to) throws Exception {
        URL url = new URL(address);
        HttpURLConnection c = null;
        for (int hop = 0; hop < 6; hop++) {
            c = (HttpURLConnection) url.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "Tunebridge");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new Exception("GitHub answered " + code + " without an address");
                url = new URL(url, loc);
                if (!"https".equals(url.getProtocol())) throw new Exception("The download left https");
                continue;
            }
            if (code != 200) { c.disconnect(); throw new Exception("GitHub answered HTTP " + code + " for the update"); }
            break;
        }
        if (c == null) throw new Exception("Too many redirects");
        long total = c.getContentLengthLong();
        if (total > MAX_BYTES) { c.disconnect(); throw new Exception("The update is unexpectedly large"); }
        long got = 0; int lastPct = -1;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                got += n;
                if (got > MAX_BYTES) throw new Exception("The update is unexpectedly large");
                int pct = total > 0 ? (int) (got * 100 / total) : -1;
                if (pct != lastPct && (pct % 5 == 0 || pct == 100)) {
                    lastPct = pct;
                    JSObject p = new JSObject();
                    p.put("received", got);
                    p.put("total", total);
                    notifyListeners("progress", p);
                }
            }
        } finally {
            c.disconnect();
        }
        if (total > 0 && got != total) throw new Exception("The download was cut off; try again");
    }

    /** Only this app, newer than this build (and the build asked for), signed with the same key. */
    private void check(File apk, long build) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo got = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        PackageInfo mine = pm.getPackageInfo(getContext().getPackageName(), flags);
        if (got == null) throw new Exception("The downloaded file isn't an app");
        if (!getContext().getPackageName().equals(got.packageName)) throw new Exception("The downloaded app isn't Tunebridge");
        long gotCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? got.getLongVersionCode() : got.versionCode;
        long myCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? mine.getLongVersionCode() : mine.versionCode;
        if (gotCode <= myCode) throw new Exception("The download isn't newer than this version");
        if (build > 0 && gotCode != build) throw new Exception("The download isn't the version that was offered");
        if (!Arrays.equals(signers(got), signers(mine)))
            throw new Exception("The update is signed with a different key, so Android won't install it over this app");
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo p) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && p.signingInfo != null) {
            return p.signingInfo.hasMultipleSigners() ? p.signingInfo.getApkContentsSigners() : p.signingInfo.getSigningCertificateHistory();
        }
        return p.signatures;
    }
}
