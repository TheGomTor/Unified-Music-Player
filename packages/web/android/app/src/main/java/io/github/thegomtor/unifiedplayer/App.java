package io.github.thegomtor.unifiedplayer;

import android.app.Application;
import android.content.Intent;
import android.os.Build;
import android.os.Process;
import java.io.PrintWriter;
import java.io.StringWriter;

/**
 * Catches a crash anywhere in the app and shows it on CrashActivity (in its own process) instead of
 * Android's bare "keeps stopping" dialog, so the error text can be copied and reported.
 */
public class App extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        if (isCrashProcess()) return;
        final Thread.UncaughtExceptionHandler fallback = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try {
                StringWriter trace = new StringWriter();
                error.printStackTrace(new PrintWriter(trace));
                String report = "Tunebridge " + version() + "\n"
                    + "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + "), " + Build.MANUFACTURER + " " + Build.MODEL + "\n"
                    + "Thread: " + thread.getName() + "\n\n" + trace;
                // Kept for the app's error log, which picks it up at the next start (DiagnosticsPlugin.takeCrash).
                try (java.io.FileWriter w = new java.io.FileWriter(new java.io.File(getFilesDir(), DiagnosticsPlugin.CRASH_FILE))) {
                    w.write(System.currentTimeMillis() + "\n" + report);
                } catch (Throwable ignored) {}
                startActivity(new Intent(this, CrashActivity.class)
                    .putExtra(CrashActivity.EXTRA_REPORT, report)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                Process.killProcess(Process.myPid());
                System.exit(10);
            } catch (Throwable ignored) {
                if (fallback != null) fallback.uncaughtException(thread, error);
            }
        });
    }

    private String version() {
        try {
            android.content.pm.PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0);
            return p.versionName + " (build " + (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? p.getLongVersionCode() : p.versionCode) + ")";
        } catch (Exception e) {
            return "(unknown version)";
        }
    }

    private boolean isCrashProcess() {
        String name = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? Application.getProcessName() : null;
        return name != null && name.endsWith(":crash");
    }
}
