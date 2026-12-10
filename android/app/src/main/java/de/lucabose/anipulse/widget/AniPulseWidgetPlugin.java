package de.lucabose.anipulse.widget;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "AniPulseWidget")
public class AniPulseWidgetPlugin extends Plugin {
    private static volatile AniPulseWidgetPlugin activeInstance;
    private static volatile String pendingInitialRoute;

    @Override
    public void load() {
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void dispatchRoute(String route) {
        if (route == null || route.trim().isEmpty()) {
            return;
        }
        String normalized = route.trim();
        AniPulseWidgetPlugin instance = activeInstance;
        if (instance != null && instance.hasListeners("widgetRoute")) {
            JSObject payload = new JSObject();
            payload.put("route", normalized);
            instance.notifyListeners("widgetRoute", payload, false);
        } else {
            pendingInitialRoute = normalized;
        }
    }

    @PluginMethod
    public void updateSnapshot(PluginCall call) {
        final String payload = call.getString("payload");
        if (payload == null || payload.trim().isEmpty()) {
            call.reject("Missing widget payload");
            return;
        }
        final Context appCtx = getContext().getApplicationContext();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);

        WidgetExecutors.WIDGET_IO.execute(() -> {
            WidgetStore.saveSnapshot(appCtx, payload);
            WidgetStore.refreshAllWidgets(appCtx);
            try {
                JSONObject snapshot = new JSONObject(payload);
                WidgetCoverCache.prefetchCoversAsync(
                    appCtx,
                    snapshot,
                    () -> WidgetStore.refreshAllWidgets(appCtx)
                );
            } catch (Exception ignored) {
                // ignore malformed JSON during cover prefetch
            }
        });
    }

    @PluginMethod
    public void clearSnapshot(PluginCall call) {
        final Context appCtx = getContext().getApplicationContext();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);

        WidgetExecutors.WIDGET_IO.execute(() -> {
            WidgetStore.clearSnapshot(appCtx);
            WidgetStore.refreshAllWidgets(appCtx);
        });
    }

    @PluginMethod
    public void consumeInitialRoute(PluginCall call) {
        String route = pendingInitialRoute;
        pendingInitialRoute = null;
        JSObject ret = new JSObject();
        if (route != null && !route.isEmpty()) {
            ret.put("route", route);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingIncrements(PluginCall call) {
        JSONArray raw = WidgetStore.consumePendingIncrements(getContext());
        JSArray items = JSArray.from(raw);
        JSObject ret = new JSObject();
        ret.put("increments", items != null ? items : new JSArray());
        call.resolve(ret);
    }

    @PluginMethod
    public void getWidgetStatus(PluginCall call) {
        Context ctx = getContext().getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int releases = 0;
        int reviews = 0;
        int catchup = 0;
        int dashboard = 0;
        boolean pinSupported = false;

        if (mgr != null) {
            releases = mgr.getAppWidgetIds(new ComponentName(ctx, ReleasesWidgetProvider.class)).length;
            reviews = mgr.getAppWidgetIds(new ComponentName(ctx, ReviewsWidgetProvider.class)).length;
            catchup = mgr.getAppWidgetIds(new ComponentName(ctx, CatchupWidgetProvider.class)).length;
            dashboard = mgr.getAppWidgetIds(new ComponentName(ctx, DashboardWidgetProvider.class)).length;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                pinSupported = mgr.isRequestPinAppWidgetSupported();
            }
        }

        JSObject ret = new JSObject();
        ret.put("releases", releases);
        ret.put("reviews", reviews);
        ret.put("catchup", catchup);
        ret.put("dashboard", dashboard);
        ret.put("total", releases + reviews + catchup + dashboard);
        ret.put("pinSupported", pinSupported);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPinWidget(PluginCall call) {
        String kind = call.getString("kind", "");
        Context ctx = getContext().getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);

        if (mgr == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            JSObject ret = new JSObject();
            ret.put("supported", false);
            ret.put("requested", false);
            call.resolve(ret);
            return;
        }

        if (!mgr.isRequestPinAppWidgetSupported()) {
            JSObject ret = new JSObject();
            ret.put("supported", false);
            ret.put("requested", false);
            call.resolve(ret);
            return;
        }

        Class<?> providerClass;
        switch (kind) {
            case "releases":
                providerClass = ReleasesWidgetProvider.class;
                break;
            case "reviews":
                providerClass = ReviewsWidgetProvider.class;
                break;
            case "catchup":
                providerClass = CatchupWidgetProvider.class;
                break;
            case "dashboard":
                providerClass = DashboardWidgetProvider.class;
                break;
            default:
                call.reject("Unknown widget kind: " + kind);
                return;
        }

        boolean requested = mgr.requestPinAppWidget(
            new ComponentName(ctx, providerClass),
            null,
            null
        );
        JSObject ret = new JSObject();
        ret.put("supported", true);
        ret.put("requested", requested);
        call.resolve(ret);
    }
}
