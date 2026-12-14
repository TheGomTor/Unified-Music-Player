package io.github.thegomtor.unifiedplayer;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/** The three home-screen widget sizes; all draw the same state (WidgetRenderer). */
public abstract class WidgetProvider extends AppWidgetProvider {
    abstract WidgetRenderer.Kind kind();

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        WidgetRenderer.render(ctx, kind(), ids);
        // A widget was just added while the app runs: ask the page for the current song and position.
        WidgetPlugin p = WidgetPlugin.instance;
        if (p != null) p.requestRefresh();
    }

    public static class Small extends WidgetProvider {
        @Override WidgetRenderer.Kind kind() { return WidgetRenderer.Kind.SMALL; }
    }

    public static class Wide extends WidgetProvider {
        @Override WidgetRenderer.Kind kind() { return WidgetRenderer.Kind.WIDE; }
    }

    public static class Large extends WidgetProvider {
        @Override WidgetRenderer.Kind kind() { return WidgetRenderer.Kind.LARGE; }
    }
}
