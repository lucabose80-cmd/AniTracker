package de.lucabose.anipulse;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.lang.reflect.Method;
import java.util.List;

import de.lucabose.anipulse.bubble.AniPulseBubblePlugin;
import de.lucabose.anipulse.bubble.BubbleController;
import de.lucabose.anipulse.notif.AniPulseOfflineNotifPlugin;
import de.lucabose.anipulse.widget.AniPulseWidgetPlugin;
import de.lucabose.anipulse.widget.WidgetConstants;

public class MainActivity extends BridgeActivity {
    private static final String NOTIFICATION_CHANNEL_ID = "anipulse_default";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        ensureFirebaseAppInitialized();
        registerPlugin(AniPulseWidgetPlugin.class);
        registerPlugin(AniPulseOfflineNotifPlugin.class);
        registerPlugin(AniPulseBubblePlugin.class);
        super.onCreate(savedInstanceState);

        int bgColor = Color.parseColor("#0f1115");
        Window window = getWindow();
        if (window != null) {
            window.setStatusBarColor(bgColor);
            window.setNavigationBarColor(bgColor);
            View decorView = window.getDecorView();
            decorView.setBackgroundColor(bgColor);
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, decorView);
            if (controller != null) {
                controller.setAppearanceLightStatusBars(false);
                controller.setAppearanceLightNavigationBars(false);
            }
        }

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(bgColor);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets sysBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                view.setPadding(sysBars.left, sysBars.top, sysBars.right, sysBars.bottom);
                return windowInsets;
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        createDefaultNotificationChannel();
        handleWidgetIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWidgetIntent(intent);
    }

    private void handleWidgetIntent(Intent intent) {
        if (intent == null) return;
        String route = intent.getStringExtra(WidgetConstants.EXTRA_ROUTE);
        if (route != null && !route.trim().isEmpty()) {
            AniPulseWidgetPlugin.dispatchRoute(route);
            intent.removeExtra(WidgetConstants.EXTRA_ROUTE);
        }
    }

    /**
     * Prevents @capacitor-firebase/authentication from throwing IllegalStateException on launch
     * when google-services.json was not yet included in an APK build. When google-services.json
     * is present, FirebaseInitProvider has already populated FirebaseApp.getApps(context).
     */
    private void ensureFirebaseAppInitialized() {
        try {
            Context appCtx = getApplicationContext();
            Class<?> firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp");
            Method getAppsMethod = firebaseAppClass.getMethod("getApps", Context.class);
            List<?> apps = (List<?>) getAppsMethod.invoke(null, appCtx);
            if (apps != null && !apps.isEmpty()) {
                return;
            }

            Class<?> builderClass = Class.forName("com.google.firebase.FirebaseOptions$Builder");
            Object builder = builderClass.getConstructor().newInstance();
            builderClass.getMethod("setProjectId", String.class).invoke(builder, "anitracker-e6364");
            builderClass.getMethod("setApplicationId", String.class).invoke(
                builder,
                "1:848563417624:android:0000000000000000000000"
            );
            builderClass.getMethod("setApiKey", String.class).invoke(
                builder,
                "AIzaSyD9J0wKxGWQGCx0jrjAiKa5rSM36iKu3gs"
            );
            builderClass.getMethod("setGcmSenderId", String.class).invoke(builder, "848563417624");
            Object options = builderClass.getMethod("build").invoke(builder);

            Class<?> optionsClass = Class.forName("com.google.firebase.FirebaseOptions");
            firebaseAppClass.getMethod("initializeApp", Context.class, optionsClass).invoke(
                null,
                appCtx,
                options
            );
        } catch (Throwable ignored) {
            // Best-effort guard; Google Login & FCM will prompt for google-services.json if missing
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        BubbleController.setMainVisible(this, true);
        if (getBridge() != null) {
            WebView webView = getBridge().getWebView();
            if (webView != null) {
                webView.onResume();
                webView.resumeTimers();
                webView.requestFocus();
            }
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        // onStop can follow seconds later while the next app is still starting.
        BubbleController.setMainVisible(this, false);
    }

    @Override
    public void onStop() {
        super.onStop();
        BubbleController.setMainVisible(this, false);
    }

    private void createDefaultNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                    NOTIFICATION_CHANNEL_ID,
                    "AniPulse Benachrichtigungen",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Neue Folgen, Kapitel, Reviews und Community-Updates");
                channel.enableVibration(true);
                manager.createNotificationChannel(channel);
            }
        }
    }
}
