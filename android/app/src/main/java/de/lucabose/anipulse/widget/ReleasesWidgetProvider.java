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

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;

import de.lucabose.anipulse.MainActivity;
import de.lucabose.anipulse.R;

public class ReleasesWidgetProvider extends AppWidgetProvider {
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
        List<JSONObject> filtered = WidgetStore.filterItems(snapshot.optJSONArray("releases"), mediaFilter);
        int count = filtered.size();

        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);

        RemoteViews rv = new RemoteViews(appCtx.getPackageName(), R.layout.widget_releases);

        rv.setTextColor(R.id.widget_title_accent, accentText);
        if (count > 0) {
            rv.setViewVisibility(R.id.widget_header_badge, View.VISIBLE);
            rv.setTextViewText(R.id.widget_header_badge, String.valueOf(count));
            rv.setInt(R.id.widget_header_badge, "setBackgroundResource", accentPill);
            rv.setTextColor(R.id.widget_header_badge, WidgetStore.getAccentLightColor(snapshot));
        } else {
            rv.setViewVisibility(R.id.widget_header_badge, View.GONE);
        }

        WidgetStore.bindFilterBar(
            appCtx,
            rv,
            snapshot,
            ReleasesWidgetProvider.class,
            "releases",
            appWidgetId,
            10000 + appWidgetId * 4
        );

        String emptyText;
        if (!loggedIn) {
            emptyText = appCtx.getString(R.string.widget_login_prompt);
        } else if (WidgetConstants.FILTER_ANIME.equals(mediaFilter)) {
            emptyText = appCtx.getString(R.string.widget_releases_empty_anime);
        } else if (WidgetConstants.FILTER_MANGA.equals(mediaFilter)) {
            emptyText = appCtx.getString(R.string.widget_releases_empty_manga);
        } else {
            emptyText = appCtx.getString(R.string.widget_releases_empty);
        }
        rv.setTextViewText(R.id.widget_empty_view, emptyText);

        rv.setOnClickPendingIntent(
            R.id.widget_header,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                loggedIn ? "/calendar" : "/login",
                1000 + appWidgetId
            )
        );
        rv.setOnClickPendingIntent(
            R.id.widget_empty_view,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                loggedIn ? "/calendar" : "/login",
                1050 + appWidgetId
            )
        );

        Intent templateIntent = new Intent(appCtx, MainActivity.class);
        templateIntent.setAction("de.lucabose.anipulse.WIDGET_RELEASE_ITEM_" + appWidgetId);
        templateIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        PendingIntent templatePi = PendingIntent.getActivity(
            appCtx,
            1100 + appWidgetId,
            templateIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
        );
        rv.setPendingIntentTemplate(R.id.widget_list_view, templatePi);
        rv.setEmptyView(R.id.widget_list_view, R.id.widget_empty_view);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            RemoteViews.RemoteCollectionItems.Builder builder =
                new RemoteViews.RemoteCollectionItems.Builder()
                    .setHasStableIds(true)
                    .setViewTypeCount(1);
            Set<Long> usedIds = new HashSet<>();
            int limit = Math.min(WidgetConstants.MAX_COLLECTION_ITEMS, filtered.size());
            for (int i = 0; i < limit; i++) {
                JSONObject item = filtered.get(i);
                String key = "rel_" + item.optString("workId", String.valueOf(i));
                long stableId = WidgetStore.nextUniqueStableId(key, usedIds);
                builder.addItem(stableId, buildReleaseItemViews(appCtx, snapshot, item));
            }
            rv.setRemoteAdapter(R.id.widget_list_view, builder.build());
            appWidgetManager.updateAppWidget(appWidgetId, rv);
        } else {
            Intent serviceIntent = new Intent(appCtx, ReleasesWidgetService.class);
            serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            serviceIntent.setData(
                Uri.parse("anipulse://adapter/releases/" + appWidgetId + "/" + mediaFilter)
            );
            rv.setRemoteAdapter(R.id.widget_list_view, serviceIntent);
            appWidgetManager.updateAppWidget(appWidgetId, rv);
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_list_view);
        }
    }

    public static RemoteViews buildReleaseItemViews(
        Context context,
        JSONObject snapshot,
        JSONObject item
    ) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_releases_item);

        String workId = item.optString("workId", "");
        String title = item.optString("title", "Werk");
        String mediaType = item.optString("mediaType", "ANIME");
        int epNum = item.optInt("episodeNumber", 0);
        int currentEp = item.optInt("currentEpisode", 0);
        long airingAtSec = item.optLong("airingAtSec", 0L);
        boolean isFlexible = item.optBoolean("isFlexible", false);
        String flexibleLabel = item.optString("flexibleLabel", "");
        boolean isPaused = item.optBoolean("isPaused", false);
        boolean isDub = item.optBoolean("isStaggeredDub", false);

        Bitmap cover = WidgetCoverCache.getCoverBitmapSync(context, workId);
        if (cover != null) {
            rv.setImageViewBitmap(R.id.release_item_cover, cover);
        } else {
            rv.setImageViewResource(R.id.release_item_cover, R.drawable.widget_cover_placeholder);
        }

        boolean isManga = WidgetConstants.FILTER_MANGA.equalsIgnoreCase(mediaType);
        String unit = isManga ? "Kap." : "Ep.";
        StringBuilder sub = new StringBuilder();
        if (epNum > 0) {
            sub.append(unit).append(" ").append(epNum);
        } else {
            sub.append(isManga ? "Manga" : "Anime");
        }
        if (currentEp > 0) {
            sub.append(" · Stand: ").append(currentEp);
        }
        if (isDub) {
            sub.append(" · Dub");
        }
        if (isPaused) {
            sub.append(" · Pause");
        }

        String timeLabel = WidgetFormatters.formatReleaseTimeLabel(
            airingAtSec,
            System.currentTimeMillis(),
            isFlexible,
            flexibleLabel,
            TimeZone.getDefault()
        );

        rv.setTextViewText(R.id.release_item_title, title);
        rv.setTextViewText(R.id.release_item_sub, sub.toString());
        rv.setTextViewText(R.id.release_item_time, timeLabel);

        if (isPaused) {
            rv.setInt(R.id.release_item_time, "setBackgroundResource", R.drawable.widget_pill_amber);
            rv.setTextColor(R.id.release_item_time, WidgetConstants.COLOR_AMBER_TEXT);
        } else {
            rv.setInt(R.id.release_item_time, "setBackgroundResource", WidgetStore.getAccentPillDrawable(snapshot));
            rv.setTextColor(R.id.release_item_time, WidgetStore.getAccentLightColor(snapshot));
        }

        rv.setViewVisibility(R.id.release_item_dub, isDub ? View.VISIBLE : View.GONE);

        Intent fillInIntent = new Intent();
        String route = !workId.isEmpty() ? ("/work?id=" + Uri.encode(workId)) : "/calendar";
        fillInIntent.putExtra(WidgetConstants.EXTRA_ROUTE, route);
        rv.setOnClickFillInIntent(R.id.release_item_root, fillInIntent);

        return rv;
    }
}
