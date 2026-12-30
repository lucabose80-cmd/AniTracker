package de.lucabose.anipulse.bubble;

import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;
import com.getcapacitor.plugin.WebView;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;

import de.lucabose.anipulse.R;

/**
 * The review window that opens above the reading app. A see-through activity in its own task,
 * so minimizing it leads straight back to the app underneath and keeps unfinished drafts.
 */
public class ReviewOverlayActivity extends BridgeActivity {
    private static final String START_PATH = "/review-overlay/index.html";

    private String loadedBundlePath;

    @Override
    public void setTheme(int resId) {
        // BridgeActivity switches to an opaque theme in onCreate, which would hide the app below.
        super.setTheme(R.style.AppTheme_ReviewOverlay);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                minimize();
            }
        });
    }

    @Override
    protected void load() {
        // Only the bubble plugin: a second live updater or widget plugin would interfere with
        // the instances of the main window (they share static state and stored settings).
        bridgeBuilder.setPlugins(new ArrayList<>(Collections.singletonList(AniPulseBubblePlugin.class)));
        config = new CapConfig.Builder(this).setStartPath(START_PATH).create();
        super.load();
        loadedBundlePath = currentBundlePath();
    }

    @Override
    public void onResume() {
        super.onResume();
        BubbleController.setOverlayVisible(true);
    }

    @Override
    public void onStart() {
        super.onStart();
        if (loadedBundlePath != null && !loadedBundlePath.equals(currentBundlePath())) {
            // The main window has loaded an update since this window was created.
            recreate();
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        BubbleController.setOverlayVisible(false);
    }

    void minimize() {
        moveTaskToBack(true);
        BubbleController.setOverlayVisible(false);
    }

    private String currentBundlePath() {
        SharedPreferences prefs = getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, MODE_PRIVATE);
        String path = prefs.getString(WebView.CAP_SERVER_PATH, null);
        return path != null && !path.isEmpty() && new File(path).exists() ? path : "";
    }
}
