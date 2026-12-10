package de.lucabose.anipulse.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.TimeZone;

import de.lucabose.anipulse.R;

public class DashboardWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateAll(context, appWidgetManager, appWidgetIds);
    }

    public static void updateAll(
        Context context,
        AppWidgetManager appWidgetManager,
        int[] appWidgetIds
    ) {
        JSONObject snapshot = WidgetStore.loadSnapshot(context);
        boolean loggedIn = snapshot.optBoolean("loggedIn", false);
        JSONArray releases = snapshot.optJSONArray("releases");
        JSONObject stats = snapshot.optJSONObject("stats");

        long nowMs = System.currentTimeMillis();
        TimeZone tz = TimeZone.getDefault();

        JSONObject nextRelease = null;
        int releasesToday = stats != null ? stats.optInt("releasesToday", 0) : 0;
        if (releases != null && releases.length() > 0) {
            int dynamicToday = 0;
            for (int i = 0; i < releases.length(); i++) {
                JSONObject rel = releases.optJSONObject(i);
                if (rel == null) continue;
                long airingMs = rel.optLong("airingAtSec", 0L) * 1000L;
                if (airingMs > 0L && WidgetFormatters.isSameDay(airingMs, nowMs, tz)) {
                    dynamicToday++;
                }
                if (nextRelease == null && airingMs >= nowMs - 3_600_000L) {
                    nextRelease = rel;
                }
            }
            if (nextRelease == null) {
                nextRelease = releases.optJSONObject(0);
            }
            releasesToday = dynamicToday;
        }

        int openEpisodes = stats != null ? stats.optInt("openEpisodes", 0) : 0;
        int activeWorks = stats != null ? stats.optInt("activeWorks", 0) : 0;
        int pendingOffline = stats != null ? stats.optInt("pendingOffline", 0) : 0;

        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentLight = WidgetStore.getAccentLightColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);

        for (int appWidgetId : appWidgetIds) {
            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_dashboard);

            rv.setTextColor(R.id.dash_brand_accent, accentText);
            rv.setTextColor(R.id.dash_next_label, accentText);

            if (loggedIn && nextRelease != null) {
                String workId = nextRelease.optString("workId", "");
                String title = nextRelease.optString("title", "Release");
                String mediaType = nextRelease.optString("mediaType", "ANIME");
                int epNum = nextRelease.optInt("episodeNumber", 0);
                long airingAtSec = nextRelease.optLong("airingAtSec", 0L);
                boolean isFlexible = nextRelease.optBoolean("isFlexible", false);
                String flexibleLabel = nextRelease.optString("flexibleLabel", "");

                String unit = "MANGA".equalsIgnoreCase(mediaType) ? "Kap." : "Ep.";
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
                    WidgetStore.buildOpenAppPendingIntent(context, nextRoute, 5000 + appWidgetId)
                );
            } else {
                rv.setTextViewText(
                    R.id.dash_next_title,
                    loggedIn
                        ? context.getString(R.string.widget_dashboard_no_release)
                        : context.getString(R.string.widget_login_prompt)
                );
                rv.setViewVisibility(R.id.dash_next_time, View.GONE);
                rv.setOnClickPendingIntent(
                    R.id.dash_next_card,
                    WidgetStore.buildOpenAppPendingIntent(
                        context,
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
                WidgetStore.buildOpenAppPendingIntent(context, loggedIn ? "/calendar" : "/login", 5100 + appWidgetId)
            );
            rv.setOnClickPendingIntent(
                R.id.dash_kpi_open,
                WidgetStore.buildOpenAppPendingIntent(context, loggedIn ? "/library" : "/login", 5150 + appWidgetId)
            );
            rv.setOnClickPendingIntent(
                R.id.dash_kpi_third,
                WidgetStore.buildOpenAppPendingIntent(context, loggedIn ? "/library" : "/login", 5200 + appWidgetId)
            );

            // Quick Actions
            rv.setOnClickPendingIntent(
                R.id.dash_act_calendar,
                WidgetStore.buildOpenAppPendingIntent(context, loggedIn ? "/calendar" : "/login", 5300 + appWidgetId)
            );
            rv.setOnClickPendingIntent(
                R.id.dash_act_reviews,
                WidgetStore.buildOpenAppPendingIntent(context, loggedIn ? "/" : "/login", 5350 + appWidgetId)
            );
            rv.setOnClickPendingIntent(
                R.id.dash_act_library,
                WidgetStore.buildOpenAppPendingIntent(context, loggedIn ? "/library" : "/login", 5400 + appWidgetId)
            );
            rv.setOnClickPendingIntent(
                R.id.dash_act_search,
                WidgetStore.buildOpenAppPendingIntent(context, loggedIn ? "/search" : "/login", 5450 + appWidgetId)
            );

            appWidgetManager.updateAppWidget(appWidgetId, rv);
        }
    }
}
