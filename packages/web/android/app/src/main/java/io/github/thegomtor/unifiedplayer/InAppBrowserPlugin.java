package io.github.thegomtor.unifiedplayer;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens web links (guides, Wikipedia, help pages) in a browser view laid over Tunebridge's own window, instead of
 * the phone's browser app. Tunebridge stays on screen underneath, so nothing that stops when the app leaves the
 * screen (in-app Spotify, YouTube in 1.x) stops. A bar on top has Close and "Open in browser"; Back goes back in
 * the page's history, then closes it. Sign-ins still use the real browser (their redirects come back to the app).
 */
@CapacitorPlugin(name = "InAppBrowser")
public class InAppBrowserPlugin extends Plugin {

    private FrameLayout overlay;
    private WebView web;
    private TextView title;
    private OnBackPressedCallback back;

    @PluginMethod
    public void open(PluginCall call) {
        Uri u = Uri.parse(call.getString("url", ""));
        if (!"https".equals(u.getScheme()) && !"http".equals(u.getScheme())) { call.reject("Only web links open here"); return; }
        getActivity().runOnUiThread(() -> {
            try {
                show(u.toString());
                call.resolve();
            } catch (RuntimeException e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        getActivity().runOnUiThread(this::hide);
        call.resolve();
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getContext().getResources().getDisplayMetrics()));
    }

    private TextView barButton(String text, View.OnClickListener l) {
        TextView b = new TextView(getContext());
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setPadding(dp(16), dp(14), dp(16), dp(14));
        b.setOnClickListener(l);
        return b;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void show(String url) {
        if (overlay != null) { web.loadUrl(url); return; }
        AppCompatActivity act = (AppCompatActivity) getActivity();
        overlay = new FrameLayout(act);
        overlay.setBackgroundColor(Color.rgb(9, 9, 12));
        overlay.setClickable(true);

        LinearLayout column = new LinearLayout(act);
        column.setOrientation(LinearLayout.VERTICAL);

        LinearLayout bar = new LinearLayout(act);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.rgb(18, 18, 24));
        bar.addView(barButton("✕", v -> hide()));
        title = new TextView(act);
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setText(Uri.parse(url).getHost());
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(barButton("Open in browser ↗", v -> {
            String now = web.getUrl() != null ? web.getUrl() : url;
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(now)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { getContext().startActivity(i); } catch (ActivityNotFoundException ignored) { }
        }));
        column.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(act);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(true); // pages mustn't start sounds of their own over the music
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri to = req.getUrl();
                String scheme = to.getScheme();
                if ("https".equals(scheme) || "http".equals(scheme)) return false; // stays in this view
                // mailto:, tel:, market: and other apps' links open their app, but only when tapped: a page can't open apps
                // by itself (redirects, scripts). Tunebridge's own addresses (sign-in returns) never come from here.
                if (!req.hasGesture() || req.isRedirect() || scheme == null || "unifiedplayer".equalsIgnoreCase(scheme)
                        || "intent".equalsIgnoreCase(scheme) || "file".equalsIgnoreCase(scheme) || "content".equalsIgnoreCase(scheme)
                        || "javascript".equalsIgnoreCase(scheme)) return true;
                try { getContext().startActivity(new Intent(Intent.ACTION_VIEW, to).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (ActivityNotFoundException | SecurityException ignored) { }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String u) {
                String t = view.getTitle();
                if (title != null) title.setText(t != null && !t.isEmpty() && !t.startsWith("http") ? t : Uri.parse(u).getHost());
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        column.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        overlay.addView(column, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Keep the bar below the status bar and the page above the navigation bar.
        ViewCompat.setOnApplyWindowInsetsListener(overlay, (v, insets) -> {
            Insets b = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            v.setPadding(b.left, b.top, b.right, b.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewGroup root = act.findViewById(android.R.id.content);
        root.addView(overlay, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ViewCompat.requestApplyInsets(overlay);

        back = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web != null && web.canGoBack()) web.goBack(); else hide();
            }
        };
        act.getOnBackPressedDispatcher().addCallback(back);
        web.loadUrl(url);
    }

    private void hide() {
        if (overlay == null) return;
        if (back != null) { back.remove(); back = null; }
        ViewGroup parent = (ViewGroup) overlay.getParent();
        if (parent != null) parent.removeView(overlay);
        web.stopLoading();
        web.destroy();
        web = null;
        title = null;
        overlay = null;
    }

    @Override
    protected void handleOnDestroy() {
        hide();
        super.handleOnDestroy();
    }
}
