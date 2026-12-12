package io.github.thegomtor.unifiedplayer;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;
import android.os.Bundle;

/**
 * Invisible screen that shows Android's "Allow Unified Player to modify this audio file?" prompt
 * (an IntentSender from MediaStore) and hands the answer back to MediaLibraryPlugin.
 * It exists so the plugin can use Capacitor's own startActivityForResult instead of registering an
 * activity-result launcher while the app starts up.
 */
public class WriteConsentActivity extends Activity {
    static final String EXTRA_SENDER = "sender";
    private static final int REQUEST = 1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState != null) return; // prompt already showing after a rotation
        IntentSender sender = getIntent().getParcelableExtra(EXTRA_SENDER);
        if (sender == null) { finishWith(RESULT_CANCELED); return; }
        try {
            startIntentSenderForResult(sender, REQUEST, null, 0, 0, 0);
        } catch (IntentSender.SendIntentException e) {
            finishWith(RESULT_CANCELED);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST) finishWith(resultCode);
    }

    private void finishWith(int code) {
        setResult(code);
        finish();
    }
}
