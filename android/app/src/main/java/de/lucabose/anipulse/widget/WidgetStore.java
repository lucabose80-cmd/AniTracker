package de.lucabose.anipulse.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import de.lucabose.anipulse.MainActivity;
import de.lucabose.anipulse.R;

public final class WidgetStore {
    private static final Object LOCK = new Object();

    private WidgetStore() {}

    private static SharedPreferences prefs(Context context) {
        return context
            .getApplicationContext()
            .getSharedPreferences(WidgetConstants.PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static void saveSnapshot(Context context, String payloadJson) {
        if (context == null || payloadJson == null || payloadJson.trim().isEmpty()) {
            return;
        }
        synchronized (LOCK) {
            prefs(context)
                .edit()
                .putString(WidgetConstants.KEY_PAYLOAD_JSON, payloadJson)
                .apply();
        }
    }

    public static void clearSnapshot(Context context) {
        if (context == null) return;
        synchronized (LOCK) {
            prefs(context)
                .edit()
                .remove(WidgetConstants.KEY_PAYLOAD_JSON)
                .remove(WidgetConstants.KEY_PENDING_INCREMENTS_JSON)
                .apply();
        }
    }

    public static JSONObject loadSnapshot(Context context) {
        if (context == null) return new JSONObject();
        synchronized (LOCK) {
            String raw = prefs(context).getString(WidgetConstants.KEY_PAYLOAD_JSON, null);
            if (raw == null || raw.isEmpty()) {
                return new JSONObject();
            }
            try {
                return new JSONObject(raw);
            } catch (JSONException ex) {
                return new JSONObject();
            }
        }
    }

    public static String getMediaFilter(Context context, int appWidgetId) {
        if (context == null || appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            return WidgetConstants.FILTER_ALL;
        }
        synchronized (LOCK) {
            String raw = prefs(context).getString(
                WidgetConstants.KEY_FILTER_PREFIX + appWidgetId,
                WidgetConstants.FILTER_ALL
            );
            return WidgetFormatters.normalizeMediaFilter(raw);
        }
    }

    public static void setMediaFilter(Context context, int appWidgetId, String filter) {
        if (context == null || appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            return;
        }
        String normalized = WidgetFormatters.normalizeMediaFilter(filter);
        synchronized (LOCK) {
            prefs(context)
                .edit()
                .putString(WidgetConstants.KEY_FILTER_PREFIX + appWidgetId, normalized)
                .apply();
        }
    }

    public static void removeWidgetPrefs(Context context, int[] appWidgetIds) {
        if (context == null || appWidgetIds == null || appWidgetIds.length == 0) {
            return;
        }
        synchronized (LOCK) {
            SharedPreferences.Editor editor = prefs(context).edit();
            for (int id : appWidgetIds) {
                editor.remove(WidgetConstants.KEY_FILTER_PREFIX + id);
            }
            editor.apply();
        }
    }

    public static boolean isBlueAccent(JSONObject snapshot) {
        return WidgetConstants.ACCENT_BLUE.equalsIgnoreCase(
            snapshot != null ? snapshot.optString("accentTheme", WidgetConstants.ACCENT_EMERALD) : WidgetConstants.ACCENT_EMERALD
        );
    }

    public static int getAccentTextColor(JSONObject snapshot) {
        return isBlueAccent(snapshot)
            ? WidgetConstants.COLOR_BLUE_TEXT
            : WidgetConstants.COLOR_EMERALD_TEXT;
    }

    public static int getAccentLightColor(JSONObject snapshot) {
        return isBlueAccent(snapshot)
            ? WidgetConstants.COLOR_BLUE_LIGHT
            : WidgetConstants.COLOR_EMERALD_LIGHT;
    }

    public static int getAccentPillDrawable(JSONObject snapshot) {
        return isBlueAccent(snapshot)
            ? R.drawable.widget_pill_blue
            : R.drawable.widget_pill_emerald;
    }

    public static int getAccentButtonDrawable(JSONObject snapshot) {
        return isBlueAccent(snapshot)
            ? R.drawable.widget_btn_blue
            : R.drawable.widget_btn_emerald;
    }

    public static List<JSONObject> filterItems(JSONArray source, String mediaFilter) {
        List<JSONObject> list = new ArrayList<>();
        if (source == null) {
            return list;
        }
        String normFilter = WidgetFormatters.normalizeMediaFilter(mediaFilter);
        for (int i = 0; i < source.length(); i++) {
            JSONObject obj = source.optJSONObject(i);
            if (obj == null) continue;
            String mediaType = obj.optString("mediaType", WidgetConstants.FILTER_ANIME);
            if (WidgetFormatters.matchesMediaFilter(mediaType, normFilter)) {
                list.add(obj);
            }
        }
        return list;
    }

    public static long nextUniqueStableId(String key, Set<Long> used) {
        long id = WidgetFormatters.stableIdFromKey(key);
        while (!used.add(id)) {
            id = (id == Long.MAX_VALUE) ? 1L : id + 1L;
        }
        return id;
    }

    public static void bindFilterBar(
        Context context,
        RemoteViews rv,
        JSONObject snapshot,
        Class<?> providerClass,
        String kind,
        int appWidgetId,
        int baseRequestCode
    ) {
        String activeFilter = getMediaFilter(context, appWidgetId);
        int activeBg = getAccentPillDrawable(snapshot);
        int activeText = getAccentLightColor(snapshot);

        bindFilterTab(
            context,
            rv,
            R.id.filter_all,
            WidgetConstants.FILTER_ALL,
            activeFilter,
            activeBg,
            activeText,
            providerClass,
            kind,
            appWidgetId,
            baseRequestCode
        );
        bindFilterTab(
            context,
            rv,
            R.id.filter_anime,
            WidgetConstants.FILTER_ANIME,
            activeFilter,
            activeBg,
            activeText,
            providerClass,
            kind,
            appWidgetId,
            baseRequestCode + 1
        );
        bindFilterTab(
            context,
            rv,
            R.id.filter_manga,
            WidgetConstants.FILTER_MANGA,
            activeFilter,
            activeBg,
            activeText,
            providerClass,
            kind,
            appWidgetId,
            baseRequestCode + 2
        );
    }

    private static void bindFilterTab(
        Context context,
        RemoteViews rv,
        int viewId,
        String tabFilter,
        String activeFilter,
        int activeBg,
        int activeText,
        Class<?> providerClass,
        String kind,
        int appWidgetId,
        int requestCode
    ) {
        boolean isActive = tabFilter.equals(activeFilter);
        rv.setInt(
            viewId,
            "setBackgroundResource",
            isActive ? activeBg : R.drawable.widget_tab_inactive
        );
        rv.setTextColor(
            viewId,
            isActive ? activeText : WidgetConstants.COLOR_TAB_INACTIVE_TEXT
        );

        Intent intent = new Intent(context.getApplicationContext(), providerClass);
        intent.setAction(WidgetConstants.ACTION_SET_FILTER);
        intent.setData(Uri.parse("anipulse://filter/" + kind + "/" + appWidgetId + "/" + tabFilter));
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        intent.putExtra(WidgetConstants.EXTRA_MEDIA_FILTER, tabFilter);

        PendingIntent pi = PendingIntent.getBroadcast(
            context.getApplicationContext(),
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        rv.setOnClickPendingIntent(viewId, pi);
    }

    /**
     * Optimistically increments currentEpisode for a work in the cached widget snapshot
     * and enqueues the targetEpisode so the Capacitor WebView persists it to Firestore/Outbox.
     */
    public static boolean incrementCatchupWork(Context context, String workId) {
        if (context == null || workId == null || workId.trim().isEmpty()) {
            return false;
        }
        synchronized (LOCK) {
            SharedPreferences sp = prefs(context);
            String raw = sp.getString(WidgetConstants.KEY_PAYLOAD_JSON, null);
            if (raw == null || raw.isEmpty()) {
                return false;
            }
            try {
                JSONObject snapshot = new JSONObject(raw);
                JSONArray catchup = snapshot.optJSONArray("catchup");
                if (catchup == null) {
                    return false;
                }

                String userId = snapshot.optString("userId", "");
                int targetEpisode = -1;
                int deltaOpen = 0;

                for (int i = 0; i < catchup.length(); i++) {
                    JSONObject item = catchup.optJSONObject(i);
                    if (item == null || !workId.equals(item.optString("workId", ""))) {
                        continue;
                    }
                    int currentEp = item.optInt("currentEpisode", 0);
                    int maxAllowed = item.optInt("maxAllowedProgress", -1);
                    int availableEps = item.optInt("availableEpisodes", 0);
                    int behind = item.optInt("behindCount", 0);

                    int nextEp = currentEp + 1;
                    if (maxAllowed > 0 && nextEp > maxAllowed) {
                        return false;
                    }

                    targetEpisode = nextEp;
                    item.put("currentEpisode", nextEp);
                    if (availableEps > 0) {
                        int newBehind = Math.max(0, availableEps - nextEp);
                        deltaOpen = Math.max(0, behind - newBehind);
                        item.put("behindCount", newBehind);
                    } else if (behind > 0) {
                        deltaOpen = 1;
                        item.put("behindCount", behind - 1);
                    }
                    break;
                }

                if (targetEpisode < 0) {
                    return false;
                }

                JSONArray releases = snapshot.optJSONArray("releases");
                if (releases != null) {
                    for (int i = 0; i < releases.length(); i++) {
                        JSONObject rel = releases.optJSONObject(i);
                        if (rel != null && workId.equals(rel.optString("workId", ""))) {
                            rel.put("currentEpisode", targetEpisode);
                        }
                    }
                }

                if (deltaOpen > 0) {
                    JSONObject stats = snapshot.optJSONObject("stats");
                    if (stats != null) {
                        int openEps = stats.optInt("openEpisodes", 0);
                        stats.put("openEpisodes", Math.max(0, openEps - deltaOpen));
                    }
                }

                JSONArray pending = new JSONArray();
                String rawPending = sp.getString(WidgetConstants.KEY_PENDING_INCREMENTS_JSON, null);
                if (rawPending != null && !rawPending.isEmpty()) {
                    try {
                        pending = new JSONArray(rawPending);
                    } catch (JSONException ignored) {
                        pending = new JSONArray();
                    }
                }

                JSONArray nextPending = new JSONArray();
                for (int i = 0; i < pending.length(); i++) {
                    JSONObject entry = pending.optJSONObject(i);
                    if (entry != null && !workId.equals(entry.optString("workId", ""))) {
                        nextPending.put(entry);
                    }
                }
                JSONObject newEntry = new JSONObject();
                newEntry.put("workId", workId);
                newEntry.put("userId", userId);
                newEntry.put("targetEpisode", targetEpisode);
                newEntry.put("updatedAtMs", System.currentTimeMillis());
                nextPending.put(newEntry);

                sp.edit()
                    .putString(WidgetConstants.KEY_PAYLOAD_JSON, snapshot.toString())
                    .putString(WidgetConstants.KEY_PENDING_INCREMENTS_JSON, nextPending.toString())
                    .apply();
                return true;
            } catch (JSONException ex) {
                return false;
            }
        }
    }

    public static JSONArray consumePendingIncrements(Context context) {
        if (context == null) return new JSONArray();
        synchronized (LOCK) {
            SharedPreferences sp = prefs(context);
            String raw = sp.getString(WidgetConstants.KEY_PENDING_INCREMENTS_JSON, null);
            if (raw == null || raw.isEmpty()) {
                return new JSONArray();
            }
            sp.edit().remove(WidgetConstants.KEY_PENDING_INCREMENTS_JSON).apply();
            try {
                return new JSONArray(raw);
            } catch (JSONException ex) {
                return new JSONArray();
            }
        }
    }

    public static Intent buildOpenAppIntent(Context context, String route) {
        String safeRoute = (route != null && !route.trim().isEmpty()) ? route.trim() : "/";
        Intent intent = new Intent(context.getApplicationContext(), MainActivity.class);
        intent.setAction("de.lucabose.anipulse.OPEN_ROUTE");
        intent.setData(Uri.parse("anipulse://widget?route=" + Uri.encode(safeRoute)));
        intent.putExtra(WidgetConstants.EXTRA_ROUTE, safeRoute);
        intent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        return intent;
    }

    public static PendingIntent buildOpenAppPendingIntent(
        Context context,
        String route,
        int requestCode
    ) {
        Intent intent = buildOpenAppIntent(context, route);
        return PendingIntent.getActivity(
            context.getApplicationContext(),
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static void refreshWidgetsForIncrement(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(appCtx);
        if (mgr == null) return;

        int[] catchupIds = mgr.getAppWidgetIds(new ComponentName(appCtx, CatchupWidgetProvider.class));
        if (catchupIds != null && catchupIds.length > 0) {
            CatchupWidgetProvider.updateAll(appCtx, mgr, catchupIds);
        }

        int[] dashboardIds = mgr.getAppWidgetIds(new ComponentName(appCtx, DashboardWidgetProvider.class));
        if (dashboardIds != null && dashboardIds.length > 0) {
            DashboardWidgetProvider.updateAll(appCtx, mgr, dashboardIds);
        }

        int[] releaseIds = mgr.getAppWidgetIds(new ComponentName(appCtx, ReleasesWidgetProvider.class));
        if (releaseIds != null && releaseIds.length > 0) {
            ReleasesWidgetProvider.updateAll(appCtx, mgr, releaseIds);
        }
    }

    public static void refreshAllWidgets(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(appCtx);
        if (mgr == null) return;

        int[] releaseIds = mgr.getAppWidgetIds(new ComponentName(appCtx, ReleasesWidgetProvider.class));
        if (releaseIds != null && releaseIds.length > 0) {
            ReleasesWidgetProvider.updateAll(appCtx, mgr, releaseIds);
        }

        int[] reviewIds = mgr.getAppWidgetIds(new ComponentName(appCtx, ReviewsWidgetProvider.class));
        if (reviewIds != null && reviewIds.length > 0) {
            ReviewsWidgetProvider.updateAll(appCtx, mgr, reviewIds);
        }

        int[] catchupIds = mgr.getAppWidgetIds(new ComponentName(appCtx, CatchupWidgetProvider.class));
        if (catchupIds != null && catchupIds.length > 0) {
            CatchupWidgetProvider.updateAll(appCtx, mgr, catchupIds);
        }

        int[] dashboardIds = mgr.getAppWidgetIds(new ComponentName(appCtx, DashboardWidgetProvider.class));
        if (dashboardIds != null && dashboardIds.length > 0) {
            DashboardWidgetProvider.updateAll(appCtx, mgr, dashboardIds);
        }
    }
}
