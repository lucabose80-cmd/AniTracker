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

import de.lucabose.anipulse.R;

public class CatchupWidgetProvider extends AppWidgetProvider {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null) {
            String action = intent.getAction();
            if (WidgetConstants.ACTION_SET_FILTER.equals(action)) {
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

            if (WidgetConstants.ACTION_CATCHUP_ITEM_CLICK.equals(action)
                || WidgetConstants.ACTION_INCREMENT_WORK.equals(action)) {
                String itemAction = intent.getStringExtra(WidgetConstants.EXTRA_ITEM_ACTION);
                if (WidgetConstants.ACTION_INCREMENT_WORK.equals(action)
                    || WidgetConstants.ITEM_ACTION_INCREMENT.equals(itemAction)) {
                    String workId = intent.getStringExtra(WidgetConstants.EXTRA_WORK_ID);
                    if (workId != null && !workId.trim().isEmpty()) {
                        if (WidgetStore.incrementCatchupWork(context, workId)) {
                            WidgetStore.refreshWidgetsForIncrement(context);
                        }
                    }
                    return;
                }
                if (WidgetConstants.ITEM_ACTION_OPEN.equals(itemAction)) {
                    String route = intent.getStringExtra(WidgetConstants.EXTRA_ROUTE);
                    try {
                        context.getApplicationContext().startActivity(
                            WidgetStore.buildOpenAppIntent(context, route)
                        );
                    } catch (Exception ignored) {
                        // ignore BAL or launcher edge cases
                    }
                    return;
                }
                return;
            }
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
        List<JSONObject> filtered = WidgetStore.filterItems(snapshot.optJSONArray("catchup"), mediaFilter);

        int openTotal = 0;
        for (int i = 0; i < filtered.size(); i++) {
            int behind = filtered.get(i).optInt("behindCount", 0);
            if (behind > 0) {
                openTotal += behind;
            }
        }

        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentLight = WidgetStore.getAccentLightColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);

        RemoteViews rv = new RemoteViews(appCtx.getPackageName(), R.layout.widget_catchup);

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

        WidgetStore.bindFilterBar(
            appCtx,
            rv,
            snapshot,
            CatchupWidgetProvider.class,
            "catchup",
            appWidgetId,
            30000 + appWidgetId * 4
        );

        String emptyText;
        if (!loggedIn) {
            emptyText = appCtx.getString(R.string.widget_login_prompt);
        } else if (!WidgetConstants.FILTER_ALL.equals(mediaFilter)) {
            emptyText = appCtx.getString(R.string.widget_catchup_empty_filtered);
        } else {
            emptyText = appCtx.getString(R.string.widget_catchup_empty);
        }
        rv.setTextViewText(R.id.catchup_empty_view, emptyText);

        rv.setOnClickPendingIntent(
            R.id.widget_catchup_header,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                loggedIn ? "/library" : "/login",
                3000 + appWidgetId
            )
        );
        rv.setOnClickPendingIntent(
            R.id.catchup_empty_view,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                loggedIn ? "/library" : "/login",
                3050 + appWidgetId
            )
        );

        Intent templateIntent = new Intent(appCtx, CatchupWidgetProvider.class);
        templateIntent.setAction(WidgetConstants.ACTION_CATCHUP_ITEM_CLICK);
        templateIntent.setData(Uri.parse("anipulse://catchup_tpl/" + appWidgetId));
        PendingIntent templatePi = PendingIntent.getBroadcast(
            appCtx,
            3100 + appWidgetId,
            templateIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
        );
        rv.setPendingIntentTemplate(R.id.widget_list_view, templatePi);
        rv.setEmptyView(R.id.widget_list_view, R.id.catchup_empty_view);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            RemoteViews.RemoteCollectionItems.Builder builder =
                new RemoteViews.RemoteCollectionItems.Builder()
                    .setHasStableIds(true)
                    .setViewTypeCount(1);
            Set<Long> usedIds = new HashSet<>();
            int limit = Math.min(WidgetConstants.MAX_COLLECTION_ITEMS, filtered.size());
            for (int i = 0; i < limit; i++) {
                JSONObject item = filtered.get(i);
                String key = "cat_" + item.optString("workId", String.valueOf(i));
                long stableId = WidgetStore.nextUniqueStableId(key, usedIds);
                builder.addItem(stableId, buildCatchupItemViews(appCtx, snapshot, item));
            }
            rv.setRemoteAdapter(R.id.widget_list_view, builder.build());
            appWidgetManager.updateAppWidget(appWidgetId, rv);
        } else {
            Intent serviceIntent = new Intent(appCtx, CatchupWidgetService.class);
            serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            serviceIntent.setData(
                Uri.parse("anipulse://adapter/catchup/" + appWidgetId + "/" + mediaFilter)
            );
            rv.setRemoteAdapter(R.id.widget_list_view, serviceIntent);
            appWidgetManager.updateAppWidget(appWidgetId, rv);
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_list_view);
        }
    }

    public static RemoteViews buildCatchupItemViews(
        Context context,
        JSONObject snapshot,
        JSONObject item
    ) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_catchup_item);

        String workId = item.optString("workId", "");
        String title = item.optString("title", "Werk");
        String mediaType = item.optString("mediaType", "ANIME");
        int currentEp = item.optInt("currentEpisode", 0);
        int availableEps = item.optInt("availableEpisodes", 0);
        int maxAllowed = item.optInt("maxAllowedProgress", -1);
        int behind = item.optInt("behindCount", 0);

        int accentLight = WidgetStore.getAccentLightColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);
        int accentBtn = WidgetStore.getAccentButtonDrawable(snapshot);

        Bitmap cover = WidgetCoverCache.getCoverBitmapSync(context, workId);
        if (cover != null) {
            rv.setImageViewBitmap(R.id.catchup_item_cover, cover);
        } else {
            rv.setImageViewResource(R.id.catchup_item_cover, R.drawable.widget_cover_placeholder);
        }

        rv.setTextViewText(R.id.catchup_item_title, title);
        rv.setTextViewText(
            R.id.catchup_item_meta,
            WidgetFormatters.formatEpisodeProgress(mediaType, currentEp, availableEps)
        );

        if (behind > 0) {
            rv.setTextViewText(R.id.catchup_item_badge, behind + " offen");
            rv.setInt(R.id.catchup_item_badge, "setBackgroundResource", accentPill);
            rv.setTextColor(R.id.catchup_item_badge, accentLight);
        } else {
            rv.setTextViewText(R.id.catchup_item_badge, "Aktuell");
            rv.setInt(R.id.catchup_item_badge, "setBackgroundResource", R.drawable.widget_pill_neutral);
            rv.setTextColor(R.id.catchup_item_badge, WidgetConstants.COLOR_TEXT_MUTED);
        }

        String route = !workId.isEmpty() ? ("/work?id=" + Uri.encode(workId)) : "/library";
        Intent openFill = new Intent();
        openFill.putExtra(WidgetConstants.EXTRA_ITEM_ACTION, WidgetConstants.ITEM_ACTION_OPEN);
        openFill.putExtra(WidgetConstants.EXTRA_ROUTE, route);
        rv.setOnClickFillInIntent(R.id.catchup_item_info, openFill);

        boolean canIncrement = !workId.isEmpty() && (maxAllowed <= 0 || currentEp < maxAllowed);
        if (canIncrement) {
            rv.setViewVisibility(R.id.catchup_item_plus, View.VISIBLE);
            rv.setInt(R.id.catchup_item_plus, "setBackgroundResource", accentBtn);

            Intent incFill = new Intent();
            incFill.putExtra(WidgetConstants.EXTRA_ITEM_ACTION, WidgetConstants.ITEM_ACTION_INCREMENT);
            incFill.putExtra(WidgetConstants.EXTRA_WORK_ID, workId);
            rv.setOnClickFillInIntent(R.id.catchup_item_plus, incFill);
        } else {
            rv.setViewVisibility(R.id.catchup_item_plus, View.GONE);
        }

        return rv;
    }
}
