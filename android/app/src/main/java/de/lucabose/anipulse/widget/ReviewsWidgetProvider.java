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

public class ReviewsWidgetProvider extends AppWidgetProvider {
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
        List<JSONObject> filtered = WidgetStore.filterItems(snapshot.optJSONArray("reviews"), mediaFilter);
        int count = filtered.size();

        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentBtn = WidgetStore.getAccentButtonDrawable(snapshot);

        RemoteViews rv = new RemoteViews(appCtx.getPackageName(), R.layout.widget_reviews);

        rv.setTextColor(R.id.widget_reviews_title_accent, accentText);
        rv.setInt(R.id.widget_reviews_compose_btn, "setBackgroundResource", accentBtn);

        if (count > 0) {
            rv.setViewVisibility(R.id.widget_reviews_count, View.VISIBLE);
            rv.setTextViewText(R.id.widget_reviews_count, String.valueOf(count));
            rv.setInt(R.id.widget_reviews_count, "setBackgroundResource", WidgetStore.getAccentPillDrawable(snapshot));
            rv.setTextColor(R.id.widget_reviews_count, WidgetStore.getAccentLightColor(snapshot));
        } else {
            rv.setViewVisibility(R.id.widget_reviews_count, View.GONE);
        }

        WidgetStore.bindFilterBar(
            appCtx,
            rv,
            snapshot,
            ReviewsWidgetProvider.class,
            "reviews",
            appWidgetId,
            20000 + appWidgetId * 4
        );

        String emptyText;
        if (!loggedIn) {
            emptyText = appCtx.getString(R.string.widget_login_prompt);
        } else if (!WidgetConstants.FILTER_ALL.equals(mediaFilter)) {
            emptyText = appCtx.getString(R.string.widget_reviews_empty_filtered);
        } else {
            emptyText = appCtx.getString(R.string.widget_reviews_empty);
        }
        rv.setTextViewText(R.id.widget_reviews_empty, emptyText);

        rv.setOnClickPendingIntent(
            R.id.widget_reviews_header,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                loggedIn ? "/" : "/login",
                2000 + appWidgetId
            )
        );
        rv.setOnClickPendingIntent(
            R.id.widget_reviews_compose_btn,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                loggedIn ? "/" : "/login",
                2050 + appWidgetId
            )
        );
        rv.setOnClickPendingIntent(
            R.id.widget_reviews_empty,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                loggedIn ? "/" : "/login",
                2080 + appWidgetId
            )
        );

        Intent templateIntent = new Intent(appCtx, MainActivity.class);
        templateIntent.setAction("de.lucabose.anipulse.WIDGET_REVIEW_ITEM_" + appWidgetId);
        templateIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        PendingIntent templatePi = PendingIntent.getActivity(
            appCtx,
            2100 + appWidgetId,
            templateIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
        );
        rv.setPendingIntentTemplate(R.id.widget_list_view, templatePi);
        rv.setEmptyView(R.id.widget_list_view, R.id.widget_reviews_empty);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            RemoteViews.RemoteCollectionItems.Builder builder =
                new RemoteViews.RemoteCollectionItems.Builder()
                    .setHasStableIds(true)
                    .setViewTypeCount(1);
            Set<Long> usedIds = new HashSet<>();
            int limit = Math.min(WidgetConstants.MAX_COLLECTION_ITEMS, filtered.size());
            for (int i = 0; i < limit; i++) {
                JSONObject item = filtered.get(i);
                String entryId = item.optString("entryId", item.optString("activityId", String.valueOf(i)));
                long stableId = WidgetStore.nextUniqueStableId("rev_" + entryId, usedIds);
                builder.addItem(stableId, buildReviewItemViews(appCtx, item));
            }
            rv.setRemoteAdapter(R.id.widget_list_view, builder.build());
            appWidgetManager.updateAppWidget(appWidgetId, rv);
        } else {
            Intent serviceIntent = new Intent(appCtx, ReviewsWidgetService.class);
            serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            serviceIntent.setData(
                Uri.parse("anipulse://adapter/reviews/" + appWidgetId + "/" + mediaFilter)
            );
            rv.setRemoteAdapter(R.id.widget_list_view, serviceIntent);
            appWidgetManager.updateAppWidget(appWidgetId, rv);
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_list_view);
        }
    }

    public static RemoteViews buildReviewItemViews(Context context, JSONObject item) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_reviews_item);

        String activityId = item.optString("activityId", "");
        String workId = item.optString("workId", "");
        String explicitRoute = item.optString("route", "");
        String authorName = item.optString("authorName", "Nutzer");
        String workTitle = item.optString("workTitle", "");
        String episodeLabel = item.optString("episodeLabel", "");
        double ratingVal = item.optDouble("ratingVal", -1.0);
        String ratingText = item.optString("ratingText", "");
        String text = item.optString("text", "");
        long timestampMs = item.optLong("timestampMs", 0L);
        int extraItemsCount = item.optInt("extraItemsCount", 0);
        int commentsCount = item.optInt("commentsCount", 0);
        boolean isPendingOffline = item.optBoolean("isPendingOffline", false);

        Bitmap cover = WidgetCoverCache.getCoverBitmapSync(context, workId);
        if (cover != null) {
            rv.setImageViewBitmap(R.id.review_item_cover, cover);
        } else {
            rv.setImageViewResource(R.id.review_item_cover, R.drawable.widget_cover_placeholder);
        }

        String timeLabel = WidgetFormatters.formatRelativeReviewTime(
            timestampMs,
            System.currentTimeMillis(),
            TimeZone.getDefault()
        );
        String authorLine = isPendingOffline ? (authorName + " · Offline") : authorName;

        rv.setTextViewText(R.id.review_item_author, authorLine);
        rv.setTextViewText(R.id.review_item_time, timeLabel);

        StringBuilder workMeta = new StringBuilder();
        if (!workTitle.isEmpty()) {
            workMeta.append(workTitle);
        }
        if (!episodeLabel.isEmpty()) {
            if (workMeta.length() > 0) workMeta.append(" · ");
            workMeta.append(episodeLabel);
        }
        if (extraItemsCount > 0) {
            workMeta.append(" (+").append(extraItemsCount).append(")");
        }
        if (commentsCount > 0) {
            workMeta.append(" · ").append(commentsCount).append(" Komm.");
        }
        rv.setTextViewText(R.id.review_item_work, workMeta.toString());

        if (ratingVal > 0 && !ratingText.isEmpty()) {
            rv.setViewVisibility(R.id.review_item_rating, View.VISIBLE);
            rv.setTextViewText(R.id.review_item_rating, "★ " + ratingText + "/10");
            int bucket = WidgetFormatters.ratingBucket(ratingVal);
            if (bucket == 2) {
                rv.setInt(R.id.review_item_rating, "setBackgroundResource", R.drawable.widget_pill_emerald);
                rv.setTextColor(R.id.review_item_rating, WidgetConstants.COLOR_EMERALD_TEXT);
            } else if (bucket == 1) {
                rv.setInt(R.id.review_item_rating, "setBackgroundResource", R.drawable.widget_pill_amber);
                rv.setTextColor(R.id.review_item_rating, WidgetConstants.COLOR_AMBER_TEXT);
            } else {
                rv.setInt(R.id.review_item_rating, "setBackgroundResource", R.drawable.widget_pill_rose);
                rv.setTextColor(R.id.review_item_rating, WidgetConstants.COLOR_ROSE_TEXT);
            }
        } else {
            rv.setViewVisibility(R.id.review_item_rating, View.GONE);
        }

        if (!text.isEmpty()) {
            rv.setViewVisibility(R.id.review_item_text, View.VISIBLE);
            rv.setTextViewText(R.id.review_item_text, text);
        } else {
            rv.setViewVisibility(R.id.review_item_text, View.GONE);
        }

        String route;
        if (!explicitRoute.isEmpty()) {
            route = explicitRoute;
        } else if (!activityId.isEmpty()) {
            route = "/?activity_id=" + Uri.encode(activityId);
        } else if (!workId.isEmpty()) {
            route = "/work?id=" + Uri.encode(workId);
        } else {
            route = "/";
        }

        Intent fillInIntent = new Intent();
        fillInIntent.putExtra(WidgetConstants.EXTRA_ROUTE, route);
        rv.setOnClickFillInIntent(R.id.review_item_root, fillInIntent);

        return rv;
    }
}
