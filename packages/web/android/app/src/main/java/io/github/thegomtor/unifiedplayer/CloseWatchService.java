package io.github.thegomtor.unifiedplayer;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;

/**
 * Does nothing except notice the app being swiped away in recent apps (onTaskRemoved, which only
 * services get), so AppClose can stop the music. Started with the activity; not a foreground service.
 */
public class CloseWatchService extends Service {
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        AppClose.stopAll(this);
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
