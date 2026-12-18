package io.github.thegomtor.unifiedplayer;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/**
 * Sign in with Google for YouTube (read-only: the user's playlists and liked videos), the way Google recommends for
 * Android apps: Google Play services' AuthorizationClient shows Google's own account and permission screens. Google
 * matches this app to the OAuth client registered for its package name + signing SHA-1, so there's no client ID or
 * secret in the app. Tokens stay with Play services: JS asks for a current one (silently once allowed) and never
 * stores it.
 */
@CapacitorPlugin(name = "Google")
public class GooglePlugin extends Plugin {
    static final String YOUTUBE_READONLY = "https://www.googleapis.com/auth/youtube.readonly";

    /** Full Drive access, asked for only by shared playlists (members write into a folder someone else made). */
    private static final String DRIVE_FULL = "https://www.googleapis.com/auth/drive";

    private AuthorizationRequest request(String scope) {
        if ("drive".equals(scope)) return DriveAccess.request();
        if ("driveFull".equals(scope)) {
            return AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(DRIVE_FULL))).build();
        }
        return AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(YOUTUBE_READONLY)))
            .build();
    }

    /** Whether Google Play services is on the phone (needed for Sign in with Google). */
    @PluginMethod
    public void available(PluginCall call) {
        int code = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(getContext());
        call.resolve(new JSObject().put("available", code == ConnectionResult.SUCCESS));
    }

    /**
     * A current access token. With interactive=false it never shows anything and rejects with NEEDS_SIGN_IN when the
     * user would have to choose an account or allow access again.
     */
    @PluginMethod
    public void authorize(PluginCall call) {
        boolean interactive = call.getBoolean("interactive", false);
        String scope = call.getString("scope", "youtube");
        Activity activity = getActivity();
        if (activity == null) { call.reject("The app isn't ready yet", "NOT_READY"); return; }
        Identity.getAuthorizationClient(activity).authorize(request(scope))
            .addOnSuccessListener(result -> {
                if (result.hasResolution()) {
                    PendingIntent pi = result.getPendingIntent();
                    if (!interactive || pi == null) { call.reject("Sign in with Google again in Settings", "NEEDS_SIGN_IN"); return; }
                    Intent intent = new Intent(getContext(), WriteConsentActivity.class)
                        .putExtra(WriteConsentActivity.EXTRA_SENDER, pi.getIntentSender());
                    startActivityForResult(call, intent, "onAuthorized");
                } else {
                    resolveWith(call, result);
                }
            })
            .addOnFailureListener(e -> call.reject(describe(e), codeOf(e)));
    }

    @ActivityCallback
    private void onAuthorized(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getData() == null) {
            // No answer from Google at all. Usually the person closed the screen, but Google also closes it this way
            // after the account picker when the app isn't registered in a Google Cloud project yet.
            call.reject(result.getResultCode() == Activity.RESULT_OK ? "Google didn't answer. Please try again." : CLOSED, "CANCELLED");
            return;
        }
        // Google puts its reason in the answer even when the screen closed without success: read it.
        try {
            AuthorizationResult r = Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(result.getData());
            resolveWith(call, r);
        } catch (ApiException e) {
            call.reject(describe(e), codeOf(e));
        }
    }

    private void resolveWith(PluginCall call, AuthorizationResult r) {
        String token = r.getAccessToken();
        String scope = call.getString("scope", "youtube");
        boolean drive = "drive".equals(scope) || "driveFull".equals(scope);
        if (token == null) { call.reject("Google didn't give access to " + (drive ? "Google Drive" : "YouTube") + ". Try again and tap Allow.", "NO_ACCESS"); return; }
        // Only the music folders' read-only token is handed to the native Drive streaming; shared playlists keep theirs in the page.
        if ("drive".equals(scope)) DriveAccess.remember(token);
        call.resolve(new JSObject().put("token", token));
    }

    private static String codeOf(Exception e) {
        return e instanceof ApiException ? "GOOGLE_" + ((ApiException) e).getStatusCode() : "GOOGLE_ERROR";
    }

    private static final String CLOSED = "Google's sign-in screen closed without signing in. If you didn't close it "
        + "yourself, the app isn't set up in Google Cloud yet or your Google account isn't on its list of test users: "
        + "see Part 4 of the YouTube guide.";

    /** Plain words for the errors people actually hit. */
    private static String describe(Exception e) {
        if (!(e instanceof ApiException)) return "Google sign-in failed: " + e.getMessage();
        int code = ((ApiException) e).getStatusCode();
        switch (code) {
            case CommonStatusCodes.INTERNAL_ERROR:
                return "Google had a problem signing you in. Try again in a moment. (code 8)";
            case CommonStatusCodes.DEVELOPER_ERROR:
                return "Google doesn't recognise this app yet. The app's owner has to finish the Google Cloud setup "
                    + "(Android OAuth client with this app's package name and SHA-1). (code 10)";
            case CommonStatusCodes.NETWORK_ERROR:
                return "Couldn't reach Google. Check your connection. (code 7)";
            case CommonStatusCodes.CANCELED:
                return CLOSED;
            case CommonStatusCodes.SIGN_IN_REQUIRED:
                return "Sign in with Google again in Settings";
            default:
                return "Google sign-in failed (code " + code + ")";
        }
    }
}
