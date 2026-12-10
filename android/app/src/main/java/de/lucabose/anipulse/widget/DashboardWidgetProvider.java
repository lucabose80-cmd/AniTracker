package de.lucabose.anipulse.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;

import de.lucabose.anipulse.MainActivity;
import de.lucabose.anipulse.R;

public class DashboardWidgetProvider extends AppWidgetProvider {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && WidgetConstants.ACTION_SET_FILTER.equals(intent.getAction())) {
            int appWidgetId = intent.getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID
            );
            String filter = intent.getStringExtra(WidgetConstants.EXTRA_MEDIA_FILTER);
            if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                WidgetStore.setMediaFilter(context, appWidgetId, filter);
                AppWidgetManager mgr = AppWidgetManager.getInstance(context.getApplicationContext());
                if (mgr != null) {
                    updateSingle(context, mgr, appWidgetId, mgr.getAppWidgetOptions(appWidgetId));
                }
            }
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateAll(context, appWidgetManager, appWidgetIds);
    }

    @Override
    public void onAppWidgetOptionsChanged(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId,
        Bundle newOptions
    ) {
        updateSingle(context, appWidgetManager, appWidgetId, newOptions);
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions);
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        WidgetStore.removeWidgetPrefs(context, appWidgetIds);
        super.onDeleted(context, appWidgetIds);
    }

    public static void updateAll(
        Context context,
        AppWidgetManager appWidgetManager,
        int[] appWidgetIds
    ) {
        if (context == null || appWidgetManager == null || appWidgetIds == null) return;
        for (int appWidgetId : appWidgetIds) {
            updateSingle(context, appWidgetManager, appWidgetId, appWidgetManager.getAppWidgetOptions(appWidgetId));
        }
    }

    public static void updateSingle(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId,
        Bundle options
    ) {
        Context appCtx = context.getApplicationContext();
        JSONObject snapshot = WidgetStore.loadSnapshot(appCtx);
        boolean loggedIn = snapshot.optBoolean("loggedIn", false);
        String mediaFilter = WidgetStore.getMediaFilter(appCtx, appWidgetId);
        List<JSONObject> filteredReleases = WidgetStore.filterItems(snapshot.optJSONArray("releases"), mediaFilter);
        List<JSONObject> filteredCatchup = WidgetStore.filterItems(snapshot.optJSONArray("catchup"), mediaFilter);
        JSONObject stats = snapshot.optJSONObject("stats");

        long nowMs = System.currentTimeMillis();
        TimeZone tz = TimeZone.getDefault();

        JSONObject nextRelease = null;
        int nextIndex = -1;
        int releasesToday = 0;
        for (int i = 0; i < filteredReleases.size(); i++) {
            JSONObject rel = filteredReleases.get(i);
            long airingMs = rel.optLong("airingAtSec", 0L) * 1000L;
            if (airingMs > 0L && WidgetFormatters.isSameDay(airingMs, nowMs, tz)) {
                releasesToday++;
            }
            if (nextRelease == null && airingMs >= nowMs - 3_600_000L) {
                nextRelease = rel;
                nextIndex = i;
            }
        }
        if (nextRelease == null && !filteredReleases.isEmpty()) {
            nextRelease = filteredReleases.get(0);
            nextIndex = 0;
        }

        int openEpisodes = 0;
        for (int i = 0; i < filteredCatchup.size(); i++) {
            int behind = filteredCatchup.get(i).optInt("behindCount", 0);
            if (behind > 0) {
                openEpisodes += behind;
            }
        }
        int activeWorks = filteredCatchup.size();
        int pendingOffline = stats != null ? stats.optInt("pendingOffline", 0) : 0;

        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentLight = WidgetStore.getAccentLightColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);

        RemoteViews rv = new RemoteViews(appCtx.getPackageName(), R.layout.widget_dashboard);

        rv.setTextColor(R.id.dash_brand_accent, accentText);
        rv.setTextColor(R.id.dash_next_label, accentText);

        WidgetStore.bindFilterBar(
            appCtx,
            rv,
            snapshot,
            DashboardWidgetProvider.class,
            "dashboard",
            appWidgetId,
            40000 + appWidgetId * 4
        );

        if (loggedIn && nextRelease != null) {
            String workId = nextRelease.optString("workId", "");
            String title = nextRelease.optString("title", "Release");
            String mediaType = nextRelease.optString("mediaType", "ANIME");
            int epNum = nextRelease.optInt("episodeNumber", 0);
            long airingAtSec = nextRelease.optLong("airingAtSec", 0L);
            boolean isFlexible = nextRelease.optBoolean("isFlexible", false);
            String flexibleLabel = nextRelease.optString("flexibleLabel", "");

            Bitmap cover = WidgetCoverCache.getCoverBitmapSync(appCtx, workId);
            rv.setViewVisibility(R.id.dash_next_cover, View.VISIBLE);
            if (cover != null) {
                rv.setImageViewBitmap(R.id.dash_next_cover, cover);
            } else {
                rv.setImageViewResource(R.id.dash_next_cover, R.drawable.widget_cover_placeholder);
            }

            String unit = WidgetConstants.FILTER_MANGA.equalsIgnoreCase(mediaType) ? "Kap." : "Ep.";
            String titleLine = epNum > 0 ? (title + " · " + unit + " " + epNum) : title;
            String timeLabel = WidgetFormatters.formatReleaseTimeLabel(
                airingAtSec,
                nowMs,
                isFlexible,
                flexibleLabel,
                tz
            );

            rv.setTextViewText(R.id.dash_next_title, titleLine);
            rv.setViewVisibility(R.id.dash_next_time, View.VISIBLE);
            rv.setTextViewText(R.id.dash_next_time, timeLabel);
            rv.setInt(R.id.dash_next_time, "setBackgroundResource", accentPill);
            rv.setTextColor(R.id.dash_next_time, accentLight);

            String nextRoute = !workId.isEmpty() ? ("/work?id=" + Uri.encode(workId)) : "/calendar";
            rv.setOnClickPendingIntent(
                R.id.dash_next_card,
                WidgetStore.buildOpenAppPendingIntent(appCtx, nextRoute, 5000 + appWidgetId)
            );
        } else {
            rv.setViewVisibility(R.id.dash_next_cover, View.GONE);
            String emptyReleaseMsg;
            if (!loggedIn) {
                emptyReleaseMsg = appCtx.getString(R.string.widget_login_prompt);
            } else if (!WidgetConstants.FILTER_ALL.equals(mediaFilter)) {
                emptyReleaseMsg = appCtx.getString(R.string.widget_dashboard_no_release_filtered);
            } else {
                emptyReleaseMsg = appCtx.getString(R.string.widget_dashboard_no_release);
            }
            rv.setTextViewText(R.id.dash_next_title, emptyReleaseMsg);
            rv.setViewVisibility(R.id.dash_next_time, View.GONE);
            rv.setOnClickPendingIntent(
                R.id.dash_next_card,
                WidgetStore.buildOpenAppPendingIntent(
                    appCtx,
                    loggedIn ? "/calendar" : "/login",
                    5000 + appWidgetId
                )
            );
        }

        // KPIs
        rv.setTextViewText(R.id.dash_kpi_today_val, String.valueOf(releasesToday));
        rv.setTextViewText(R.id.dash_kpi_open_val, String.valueOf(openEpisodes));
        rv.setTextColor(
            R.id.dash_kpi_open_val,
            openEpisodes > 0 ? accentLight : WidgetConstants.COLOR_TEXT_WHITE
        );

        if (pendingOffline > 0) {
            rv.setTextViewText(R.id.dash_kpi_third_val, String.valueOf(pendingOffline));
            rv.setTextColor(R.id.dash_kpi_third_val, WidgetConstants.COLOR_AMBER_TEXT);
            rv.setTextViewText(R.id.dash_kpi_third_lbl, "Sync offen");
        } else {
            rv.setTextViewText(R.id.dash_kpi_third_val, String.valueOf(activeWorks));
            rv.setTextColor(R.id.dash_kpi_third_val, WidgetConstants.COLOR_TEXT_WHITE);
            rv.setTextViewText(R.id.dash_kpi_third_lbl, "Aktiv");
        }

        rv.setOnClickPendingIntent(
            R.id.dash_kpi_today,
            WidgetStore.buildOpenAppPendingIntent(appCtx, loggedIn ? "/calendar" : "/login", 5100 + appWidgetId)
        );
        rv.setOnClickPendingIntent(
            R.id.dash_kpi_open,
            WidgetStore.buildOpenAppPendingIntent(appCtx, loggedIn ? "/library" : "/login", 5150 + appWidgetId)
        );
        rv.setOnClickPendingIntent(
            R.id.dash_kpi_third,
            WidgetStore.buildOpenAppPendingIntent(appCtx, loggedIn ? "/library" : "/login", 5200 + appWidgetId)
        );

        // Quick Actions
        rv.setOnClickPendingIntent(
            R.id.dash_act_calendar,
            WidgetStore.buildOpenAppPendingIntent(appCtx, loggedIn ? "/calendar" : "/login", 5300 + appWidgetId)
        );
        rv.setOnClickPendingIntent(
            R.id.dash_act_reviews,
            WidgetStore.buildOpenAppPendingIntent(appCtx, loggedIn ? "/" : "/login", 5350 + appWidgetId)
        );
        rv.setOnClickPendingIntent(
            R.id.dash_act_library,
            WidgetStore.buildOpenAppPendingIntent(appCtx, loggedIn ? "/library" : "/login", 5400 + appWidgetId)
        );
        rv.setOnClickPendingIntent(
            R.id.dash_act_search,
            WidgetStore.buildOpenAppPendingIntent(appCtx, loggedIn ? "/search" : "/login", 5450 + appWidgetId)
        );

        // Expanded height list (API 31+): reveal scrollable upcoming releases with covers when dragged taller
        int minHeight = options != null ? options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && minHeight >= 215
            && loggedIn
            && filteredReleases.size() > 1) {
            rv.setViewVisibility(R.id.dash_more_container, View.VISIBLE);

            Intent templateIntent = new Intent(appCtx, MainActivity.class);
            templateIntent.setAction("de.lucabose.anipulse.WIDGET_DASH_ITEM_" + appWidgetId);
            templateIntent.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK |
                Intent.FLAG_ACTIVITY_SINGLE_TOP |
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            PendingIntent templatePi = PendingIntent.getActivity(
                appCtx,
                5500 + appWidgetId,
                templateIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
            );
            rv.setPendingIntentTemplate(R.id.widget_list_view, templatePi);

            RemoteViews.RemoteCollectionItems.Builder builder =
                new RemoteViews.RemoteCollectionItems.Builder()
                    .setHasStableIds(true)
                    .setViewTypeCount(1);
            Set<Long> usedIds = new HashSet<>();
            int added = 0;
            for (int i = 0; i < filteredReleases.size() && added < 12; i++) {
                if (i == nextIndex) continue;
                JSONObject rel = filteredReleases.get(i);
                String key = "dash_rel_" + rel.optString("workId", String.valueOf(i));
                long stableId = WidgetStore.nextUniqueStableId(key, usedIds);
                builder.addItem(stableId, ReleasesWidgetProvider.buildReleaseItemViews(appCtx, snapshot, rel));
                added++;
            }
            rv.setRemoteAdapter(R.id.widget_list_view, builder.build());
        } else {
            rv.setViewVisibility(R.id.dash_more_container, View.GONE);
        }

        appWidgetManager.updateAppWidget(appWidgetId, rv);
    }
}
