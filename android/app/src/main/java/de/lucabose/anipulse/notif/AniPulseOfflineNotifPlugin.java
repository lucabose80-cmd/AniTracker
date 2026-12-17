package de.lucabose.anipulse.notif;

import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AniPulseOfflineNotif")
public class AniPulseOfflineNotifPlugin extends Plugin {
    private static volatile AniPulseOfflineNotifPlugin activeInstance;
    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        activeInstance = this;
        OfflineNotifManager.ensureChannel(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void notifyFired(
        int id,
        String title,
        String body,
        String kind,
        String workId
    ) {
        AniPulseOfflineNotifPlugin instance = activeInstance;
        if (instance == null || !instance.hasListeners("offlineNotificationFired")) {
            return;
        }
        JSObject payload = new JSObject();
        payload.put("id", id);
        payload.put("title", title != null ? title : "");
        payload.put("body", body != null ? body : "");
        payload.put("kind", kind != null ? kind : OfflineNotifConstants.KIND_RELEASE);
        payload.put("workId", workId != null ? workId : "");
        instance.notifyListeners("offlineNotificationFired", payload, false);
    }

    @PluginMethod
    public void scheduleReleaseNotifications(PluginCall call) {
        final JSArray rawItems = call.getArray("items", new JSArray());
        final Context appCtx = getContext().getApplicationContext();

        IO_EXECUTOR.execute(() -> {
            OfflineNotifManager.ensureChannel(appCtx);

            long nowMs = System.currentTimeMillis();
            JSONArray futureReleases = new JSONArray();
            if (rawItems != null) {
                for (int i = 0; i < rawItems.length(); i++) {
                    JSONObject item = rawItems.optJSONObject(i);
                    if (item == null) continue;
                    int id = item.optInt("id", 0);
                    long atMs = item.optLong("atMs", 0L);
                    if (id == 0 || atMs <= nowMs - 5000L) continue;
                    try {
                        item.put("kind", OfflineNotifConstants.KIND_RELEASE);
                    } catch (Exception ignored) {
                        // ignore JSON put error
                    }
                    futureReleases.put(item);
                }
            }

            List<Integer> prevIds = OfflineNotifStore.replaceReleaseItems(appCtx, futureReleases, nowMs);
            for (int prevId : prevIds) {
                OfflineNotifManager.cancelAlarm(appCtx, prevId);
            }

            int scheduled = 0;
            for (int i = 0; i < futureReleases.length(); i++) {
                JSONObject item = futureReleases.optJSONObject(i);
                if (item == null) continue;
                OfflineNotifManager.scheduleAlarm(appCtx, item);
                scheduled++;
            }

            NotificationCoverCache.prefetchCoversAsync(appCtx, futureReleases);

            JSObject ret = new JSObject();
            ret.put("scheduled", scheduled);
            ret.put("exact", OfflineNotifManager.canScheduleExactAlarms(appCtx));
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void scheduleTestNotification(PluginCall call) {
        final int id = call.getInt("id", 99001);
        final String title = call.getString("title", "AniPulse Offline-Test");
        final String body = call.getString(
            "body",
            "Lokale Release-Benachrichtigungen funktionieren (auch im Flugmodus)!"
        );
        final Long rawAtMs = call.getData().has("atMs") ? call.getData().optLong("atMs") : null;
        final long scheduledAtMs = (rawAtMs != null && rawAtMs > 0L)
            ? rawAtMs
            : (System.currentTimeMillis() + 5000L);
        final String link = call.getString("link", "/calendar");
        final String workId = call.getString("workId", "");
        final String coverUrl = call.getString("coverUrl", "");
        final Context appCtx = getContext().getApplicationContext();

        IO_EXECUTOR.execute(() -> {
            OfflineNotifManager.ensureChannel(appCtx);
            boolean hasCachedCover = false;
            if (workId != null && !workId.trim().isEmpty()) {
                hasCachedCover = NotificationCoverCache.ensureCoverCachedNow(appCtx, workId, coverUrl);
            }

            JSONObject item = new JSONObject();
            try {
                item.put("id", id);
                item.put("title", title != null ? title : "AniPulse Offline-Test");
                item.put("body", body != null ? body : "");
                item.put("atMs", scheduledAtMs);
                item.put("link", link != null ? link : "/calendar");
                item.put("workId", workId != null ? workId : "");
                item.put("coverUrl", coverUrl != null ? coverUrl : "");
                item.put("kind", OfflineNotifConstants.KIND_TEST);
            } catch (Exception ignored) {
                // ignore JSON build error
            }

            OfflineNotifStore.upsertItem(appCtx, item);
            OfflineNotifManager.cancelAlarm(appCtx, id);
            boolean exact = OfflineNotifManager.scheduleAlarm(appCtx, item);

            JSObject ret = new JSObject();
            ret.put("scheduledAtMs", scheduledAtMs);
            ret.put("exact", exact);
            ret.put("hasCachedCover", hasCachedCover);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void cancelReleaseNotifications(PluginCall call) {
        final Context appCtx = getContext().getApplicationContext();
        IO_EXECUTOR.execute(() -> {
            List<Integer> removedIds = OfflineNotifStore.clearReleaseItems(appCtx);
            for (int id : removedIds) {
                OfflineNotifManager.cancelAlarm(appCtx, id);
            }
            JSObject ret = new JSObject();
            ret.put("cancelled", removedIds.size());
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getScheduledReleaseNotifications(PluginCall call) {
        final Context appCtx = getContext().getApplicationContext();
        IO_EXECUTOR.execute(() -> {
            JSONArray future = OfflineNotifStore.getFutureReleaseItems(appCtx, System.currentTimeMillis());
            JSArray jsItems = JSArray.from(future);
            JSObject ret = new JSObject();
            ret.put("items", jsItems != null ? jsItems : new JSArray());
            call.resolve(ret);
        });
    }
}
