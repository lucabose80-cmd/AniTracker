package de.lucabose.anipulse.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import de.lucabose.anipulse.R;

public class CatchupWidgetProvider extends AppWidgetProvider {
    private static final int[] ROW_IDS = {
        R.id.catchup_row_0,
        R.id.catchup_row_1,
        R.id.catchup_row_2,
        R.id.catchup_row_3,
        R.id.catchup_row_4,
    };
    private static final int[] INFO_IDS = {
        R.id.catchup_info_0,
        R.id.catchup_info_1,
        R.id.catchup_info_2,
        R.id.catchup_info_3,
        R.id.catchup_info_4,
    };
    private static final int[] TITLE_IDS = {
        R.id.catchup_title_0,
        R.id.catchup_title_1,
        R.id.catchup_title_2,
        R.id.catchup_title_3,
        R.id.catchup_title_4,
    };
    private static final int[] META_IDS = {
        R.id.catchup_meta_0,
        R.id.catchup_meta_1,
        R.id.catchup_meta_2,
        R.id.catchup_meta_3,
        R.id.catchup_meta_4,
    };
    private static final int[] BADGE_IDS = {
        R.id.catchup_badge_0,
        R.id.catchup_badge_1,
        R.id.catchup_badge_2,
        R.id.catchup_badge_3,
        R.id.catchup_badge_4,
    };
    private static final int[] PLUS_IDS = {
        R.id.catchup_plus_0,
        R.id.catchup_plus_1,
        R.id.catchup_plus_2,
        R.id.catchup_plus_3,
        R.id.catchup_plus_4,
    };

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && WidgetConstants.ACTION_INCREMENT_WORK.equals(intent.getAction())) {
            String workId = intent.getStringExtra(WidgetConstants.EXTRA_WORK_ID);
            if (workId != null && !workId.isEmpty()) {
                if (WidgetStore.incrementCatchupWork(context, workId)) {
                    WidgetStore.refreshAllWidgets(context);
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

    public static void updateAll(
        Context context,
        AppWidgetManager appWidgetManager,
        int[] appWidgetIds
    ) {
        JSONObject snapshot = WidgetStore.loadSnapshot(context);
        boolean loggedIn = snapshot.optBoolean("loggedIn", false);
        JSONArray catchup = snapshot.optJSONArray("catchup");
        JSONObject stats = snapshot.optJSONObject("stats");
        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentLight = WidgetStore.getAccentLightColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);
        int accentBtn = WidgetStore.getAccentButtonDrawable(snapshot);

        int openTotal = stats != null ? stats.optInt("openEpisodes", 0) : 0;
        int rowCount = catchup != null ? Math.min(5, catchup.length()) : 0;

        for (int appWidgetId : appWidgetIds) {
            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_catchup);

            rv.setTextColor(R.id.widget_catchup_title_accent, accentText);
            if (loggedIn && openTotal > 0) {
                rv.setTextViewText(R.id.widget_catchup_open_pill, openTotal + " offen");
                rv.setInt(R.id.widget_catchup_open_pill, "setBackgroundResource", accentPill);
                rv.setTextColor(R.id.widget_catchup_open_pill, accentLight);
                rv.setViewVisibility(R.id.widget_catchup_open_pill, View.VISIBLE);
            } else if (loggedIn) {
                rv.setTextViewText(R.id.widget_catchup_open_pill, "Aktuell ✓");
                rv.setInt(R.id.widget_catchup_open_pill, "setBackgroundResource", R.drawable.widget_pill_neutral);
                rv.setTextColor(R.id.widget_catchup_open_pill, WidgetConstants.COLOR_TEXT_MUTED);
                rv.setViewVisibility(R.id.widget_catchup_open_pill, View.VISIBLE);
            } else {
                rv.setViewVisibility(R.id.widget_catchup_open_pill, View.GONE);
            }

            rv.setOnClickPendingIntent(
                R.id.widget_catchup_header,
                WidgetStore.buildOpenAppPendingIntent(
                    context,
                    loggedIn ? "/library" : "/login",
                    3000 + appWidgetId
                )
            );

            if (rowCount == 0) {
                rv.setViewVisibility(R.id.catchup_empty_view, View.VISIBLE);
                rv.setTextViewText(
                    R.id.catchup_empty_view,
                    loggedIn
                        ? context.getString(R.string.widget_catchup_empty)
                        : context.getString(R.string.widget_login_prompt)
                );
                rv.setOnClickPendingIntent(
                    R.id.catchup_empty_view,
                    WidgetStore.buildOpenAppPendingIntent(
                        context,
                        loggedIn ? "/library" : "/login",
                        3050 + appWidgetId
                    )
                );
            } else {
                rv.setViewVisibility(R.id.catchup_empty_view, View.GONE);
            }

            for (int i = 0; i < 5; i++) {
                if (i >= rowCount) {
                    rv.setViewVisibility(ROW_IDS[i], View.GONE);
                    continue;
                }
                JSONObject item = catchup.optJSONObject(i);
                if (item == null) {
                    rv.setViewVisibility(ROW_IDS[i], View.GONE);
                    continue;
                }

                rv.setViewVisibility(ROW_IDS[i], View.VISIBLE);

                String workId = item.optString("workId", "");
                String title = item.optString("title", "Werk");
                String mediaType = item.optString("mediaType", "ANIME");
                int currentEp = item.optInt("currentEpisode", 0);
                int availableEps = item.optInt("availableEpisodes", 0);
                int maxAllowed = item.optInt("maxAllowedProgress", -1);
                int behind = item.optInt("behindCount", 0);

                rv.setTextViewText(TITLE_IDS[i], title);
                rv.setTextViewText(
                    META_IDS[i],
                    WidgetFormatters.formatEpisodeProgress(mediaType, currentEp, availableEps)
                );

                if (behind > 0) {
                    rv.setTextViewText(BADGE_IDS[i], behind + " offen");
                    rv.setInt(BADGE_IDS[i], "setBackgroundResource", accentPill);
                    rv.setTextColor(BADGE_IDS[i], accentLight);
                } else {
                    rv.setTextViewText(BADGE_IDS[i], "Aktuell");
                    rv.setInt(BADGE_IDS[i], "setBackgroundResource", R.drawable.widget_pill_neutral);
                    rv.setTextColor(BADGE_IDS[i], WidgetConstants.COLOR_TEXT_MUTED);
                }

                String route = !workId.isEmpty() ? ("/work?id=" + Uri.encode(workId)) : "/library";
                rv.setOnClickPendingIntent(
                    INFO_IDS[i],
                    WidgetStore.buildOpenAppPendingIntent(
                        context,
                        route,
                        3100 + (appWidgetId * 10) + i
                    )
                );

                boolean canIncrement = !workId.isEmpty() && (maxAllowed <= 0 || currentEp < maxAllowed);
                if (canIncrement) {
                    rv.setViewVisibility(PLUS_IDS[i], View.VISIBLE);
                    rv.setInt(PLUS_IDS[i], "setBackgroundResource", accentBtn);

                    Intent incIntent = new Intent(context.getApplicationContext(), CatchupWidgetProvider.class);
                    incIntent.setAction(WidgetConstants.ACTION_INCREMENT_WORK);
                    incIntent.setData(Uri.parse("anipulse://inc/" + appWidgetId + "/" + Uri.encode(workId)));
                    incIntent.putExtra(WidgetConstants.EXTRA_WORK_ID, workId);
                    PendingIntent incPi = PendingIntent.getBroadcast(
                        context.getApplicationContext(),
                        4000 + (appWidgetId * 10) + i,
                        incIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                    );
                    rv.setOnClickPendingIntent(PLUS_IDS[i], incPi);
                } else {
                    rv.setViewVisibility(PLUS_IDS[i], View.GONE);
                }
            }

            appWidgetManager.updateAppWidget(appWidgetId, rv);
        }
    }
}
