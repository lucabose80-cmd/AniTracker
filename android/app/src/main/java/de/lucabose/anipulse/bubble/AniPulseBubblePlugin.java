package de.lucabose.anipulse.bubble;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import de.lucabose.anipulse.MainActivity;

@CapacitorPlugin(name = "AniPulseBubble")
public class AniPulseBubblePlugin extends Plugin {

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            BubbleController.setEnabled(getContext(), enabled);
            call.resolve(status());
        });
    }

    @PluginMethod
    public void openPermissionSettings(PluginCall call) {
        openSettings(call, Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
    }

    @PluginMethod
    public void openAppInfo(PluginCall call) {
        openSettings(call, Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
    }

    /** Minimizes whichever window called it: the app itself or the review window. */
    @PluginMethod
    public void minimize(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (getActivity() instanceof ReviewOverlayActivity) {
                ((ReviewOverlayActivity) getActivity()).minimize();
            } else {
                getActivity().moveTaskToBack(true);
                BubbleController.setMainVisible(getContext(), false);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            activity.startActivity(
                new Intent(activity, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            );
            call.resolve();
        });
    }

    private JSObject status() {
        JSObject ret = new JSObject();
        ret.put("permission", BubbleController.hasPermission(getContext()));
        ret.put("enabled", BubbleController.isEnabled(getContext()));
        return ret;
    }

    private void openSettings(PluginCall call, String action) {
        Uri self = Uri.parse("package:" + getContext().getPackageName());
        try {
            getActivity().startActivity(new Intent(action, self));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Settings page is not available on this device", e);
        }
    }
}
