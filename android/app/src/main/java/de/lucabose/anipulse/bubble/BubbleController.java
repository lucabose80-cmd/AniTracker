package de.lucabose.anipulse.bubble;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

/**
 * Decides when the floating review button is on screen: only while neither the app itself
 * nor the review window is visible. All methods run on the main thread.
 */
public final class BubbleController {
    private static final String PREFS = "anipulse_bubble";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_X = "x";
    private static final String KEY_Y = "y";

    private static boolean mainVisible;
    private static boolean overlayVisible;

    private BubbleController() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean hasPermission(Context ctx) {
        return Settings.canDrawOverlays(ctx);
    }

    static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, false);
    }

    static void setEnabled(Context ctx, boolean enabled) {
        prefs(ctx).edit().putBoolean(KEY_ENABLED, enabled).apply();
        if (enabled) {
            startIfAllowed(ctx);
        } else {
            ctx.stopService(new Intent(ctx, BubbleService.class));
        }
    }

    /** Returns {x, y} of the last position, or null before the button was ever moved. */
    static int[] loadPosition(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (!p.contains(KEY_X)) return null;
        return new int[] { p.getInt(KEY_X, 0), p.getInt(KEY_Y, 0) };
    }

    static void savePosition(Context ctx, int x, int y) {
        prefs(ctx).edit().putInt(KEY_X, x).putInt(KEY_Y, y).apply();
    }

    static boolean shouldShow() {
        return !mainVisible && !overlayVisible;
    }

    public static void setMainVisible(Context ctx, boolean visible) {
        mainVisible = visible;
        if (visible) {
            // Android only allows starting the service while the app is in the foreground,
            // so it is started here and shows the button once the app is minimized.
            startIfAllowed(ctx);
        }
        BubbleService.refreshVisibility();
    }

    static void setOverlayVisible(boolean visible) {
        overlayVisible = visible;
        BubbleService.refreshVisibility();
    }

    private static void startIfAllowed(Context ctx) {
        if (!isEnabled(ctx) || !hasPermission(ctx) || BubbleService.isRunning()) return;
        try {
            ContextCompat.startForegroundService(ctx, new Intent(ctx, BubbleService.class));
        } catch (RuntimeException ignored) {
            // Some devices forbid the start; the next time the app is opened it is tried again.
        }
    }
}
