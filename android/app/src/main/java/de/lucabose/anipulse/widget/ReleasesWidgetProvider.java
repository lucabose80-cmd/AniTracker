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

import de.lucabose.anipulse.R;

public class ReleasesWidgetProvider extends AppWidgetProvider {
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

            if (WidgetConstants.ACTION_SET_RELEASES_MODE.equals(action)) {
                int appWidgetId = intent.getIntExtra(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID
                );
                String mode = intent.getStringExtra(WidgetConstants.EXTRA_RELEASES_MODE);
                if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                    WidgetStore.setReleasesMode(context, appWidgetId, mode);
                    AppWidgetManager mgr = AppWidgetManager.getInstance(context.getApplicationContext());
                    if (mgr != null) {
                        updateSingle(context, mgr, appWidgetId, mgr.getAppWidgetOptions(appWidgetId));
                    }
                }
                return;
            }

            if (WidgetConstants.ACTION_TRACKER_ITEM_CLICK.equals(action)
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
                if (WidgetConstants.ITEM_ACTION_OPEN.equals(itemAction)
                    || intent.hasExtra(WidgetConstants.EXTRA_ROUTE)) {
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
        String releasesMode = WidgetStore.getReleasesMode(appCtx, appWidgetId);
        boolean isOpenMode = WidgetConstants.MODE_OPEN.equals(releasesMode);

        JSONArray sourceArr = isOpenMode
            ? snapshot.optJSONArray("catchup")
            : snapshot.optJSONArray("releases");
        List<JSONObject> filtered = WidgetStore.filterItems(sourceArr, mediaFilter);

        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentLight = WidgetStore.getAccentLightColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);

        RemoteViews rv = new RemoteViews(appCtx.getPackageName(), R.layout.widget_releases);

        rv.setInt(R.id.widget_root, "setBackgroundResource", WidgetStore.getWidgetBgDrawable(snapshot));
        rv.setTextColor(R.id.widget_title_accent, accentText);

        if (isOpenMode) {
            int openTotal = 0;
            for (int i = 0; i < filtered.size(); i++) {
                int behind = filtered.get(i).optInt("behindCount", 0);
                if (behind > 0) {
                    openTotal += behind;
                }
            }
            if (loggedIn && openTotal > 0) {
                rv.setViewVisibility(R.id.widget_header_badge, View.VISIBLE);
                rv.setTextViewText(R.id.widget_header_badge, openTotal + " offen");
                rv.setInt(R.id.widget_header_badge, "setBackgroundResource", accentPill);
                rv.setTextColor(R.id.widget_header_badge, accentLight);
            } else if (loggedIn) {
                rv.setViewVisibility(R.id.widget_header_badge, View.VISIBLE);
                rv.setTextViewText(R.id.widget_header_badge, "Aktuell ✓");
                rv.setInt(R.id.widget_header_badge, "setBackgroundResource", R.drawable.widget_pill_neutral);
                rv.setTextColor(R.id.widget_header_badge, WidgetConstants.COLOR_TEXT_MUTED);
            } else {
                rv.setViewVisibility(R.id.widget_header_badge, View.GONE);
            }
        } else {
            int count = filtered.size();
            if (loggedIn && count > 0) {
                rv.setViewVisibility(R.id.widget_header_badge, View.VISIBLE);
                rv.setTextViewText(R.id.widget_header_badge, String.valueOf(count));
                rv.setInt(R.id.widget_header_badge, "setBackgroundResource", accentPill);
                rv.setTextColor(R.id.widget_header_badge, accentLight);
            } else {
                rv.setViewVisibility(R.id.widget_header_badge, View.GONE);
            }
        }

        bindModeToggle(appCtx, rv, snapshot, releasesMode, appWidgetId);

        WidgetStore.bindFilterBar(
            appCtx,
            rv,
            snapshot,
            ReleasesWidgetProvider.class,
            "releases",
            appWidgetId,
            10000 + appWidgetId * 8
        );

        String emptyText;
        if (!loggedIn) {
            emptyText = appCtx.getString(R.string.widget_login_prompt);
        } else if (isOpenMode) {
            if (!WidgetConstants.FILTER_ALL.equals(mediaFilter)) {
                emptyText = appCtx.getString(R.string.widget_open_empty_filtered);
            } else {
                emptyText = appCtx.getString(R.string.widget_open_empty);
            }
        } else if (WidgetConstants.FILTER_ANIME.equals(mediaFilter)) {
            emptyText = appCtx.getString(R.string.widget_releases_empty_anime);
        } else if (WidgetConstants.FILTER_MANGA.equals(mediaFilter)) {
            emptyText = appCtx.getString(R.string.widget_releases_empty_manga);
        } else {
            emptyText = appCtx.getString(R.string.widget_releases_empty);
        }
        rv.setTextViewText(R.id.widget_empty_view, emptyText);

        String headerRoute = loggedIn ? (isOpenMode ? "/library" : "/calendar") : "/login";
        rv.setOnClickPendingIntent(
            R.id.widget_header,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                headerRoute,
                1000 + appWidgetId
            )
        );
        rv.setOnClickPendingIntent(
            R.id.widget_empty_view,
            WidgetStore.buildOpenAppPendingIntent(
                appCtx,
                headerRoute,
                1050 + appWidgetId
            )
        );

        Intent templateIntent = new Intent(appCtx, ReleasesWidgetProvider.class);
        templateIntent.setAction(WidgetConstants.ACTION_TRACKER_ITEM_CLICK);
        templateIntent.setData(Uri.parse("anipulse://tracker_tpl/" + appWidgetId));
        PendingIntent templatePi = PendingIntent.getBroadcast(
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
            String prefix = isOpenMode ? "open_" : "rel_";
            for (int i = 0; i < limit; i++) {
                JSONObject item = filtered.get(i);
                String key = prefix + item.optString("workId", String.valueOf(i));
                long stableId = WidgetStore.nextUniqueStableId(key, usedIds);
                builder.addItem(stableId, buildTrackerItemViews(appCtx, snapshot, item, releasesMode));
            }
            rv.setRemoteAdapter(R.id.widget_list_view, builder.build());
            appWidgetManager.updateAppWidget(appWidgetId, rv);
        } else {
            Intent serviceIntent = new Intent(appCtx, ReleasesWidgetService.class);
            serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            serviceIntent.setData(
                Uri.parse("anipulse://adapter/releases/" + appWidgetId + "/" + releasesMode + "/" + mediaFilter)
            );
            rv.setRemoteAdapter(R.id.widget_list_view, serviceIntent);
            appWidgetManager.updateAppWidget(appWidgetId, rv);
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_list_view);
        }
    }

    private static void bindModeToggle(
        Context context,
        RemoteViews rv,
        JSONObject snapshot,
        String activeMode,
        int appWidgetId
    ) {
        int activeBg = WidgetStore.getAccentPillDrawable(snapshot);
        int activeText = WidgetStore.getAccentLightColor(snapshot);

        bindModeTab(
            context,
            rv,
            R.id.mode_releases,
            WidgetConstants.MODE_RELEASES,
            activeMode,
            activeBg,
            activeText,
            appWidgetId,
            10000 + appWidgetId * 8 + 3
        );
        bindModeTab(
            context,
            rv,
            R.id.mode_open,
            WidgetConstants.MODE_OPEN,
            activeMode,
            activeBg,
            activeText,
            appWidgetId,
            10000 + appWidgetId * 8 + 4
        );
    }

    private static void bindModeTab(
        Context context,
        RemoteViews rv,
        int viewId,
        String tabMode,
        String activeMode,
        int activeBg,
        int activeText,
        int appWidgetId,
        int requestCode
    ) {
        boolean isActive = tabMode.equals(activeMode);
        rv.setInt(
            viewId,
            "setBackgroundResource",
            isActive ? activeBg : R.drawable.widget_tab_inactive
        );
        rv.setTextColor(
            viewId,
            isActive ? activeText : WidgetConstants.COLOR_TAB_INACTIVE_TEXT
        );

        Intent intent = new Intent(context.getApplicationContext(), ReleasesWidgetProvider.class);
        intent.setAction(WidgetConstants.ACTION_SET_RELEASES_MODE);
        intent.setData(Uri.parse("anipulse://mode/releases/" + appWidgetId + "/" + tabMode));
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        intent.putExtra(WidgetConstants.EXTRA_RELEASES_MODE, tabMode);

        PendingIntent pi = PendingIntent.getBroadcast(
            context.getApplicationContext(),
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        rv.setOnClickPendingIntent(viewId, pi);
    }

    public static RemoteViews buildTrackerItemViews(
        Context context,
        JSONObject snapshot,
        JSONObject item,
        String releasesMode
    ) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_releases_item);

        String workId = item.optString("workId", "");
        String title = item.optString("title", "Werk");
        String mediaType = item.optString("mediaType", "ANIME");
        int epNum = item.optInt("episodeNumber", 0);
        int currentEp = item.optInt("currentEpisode", 0);
        int availableEps = item.optInt("availableEpisodes", 0);
        int maxAllowed = item.optInt("maxAllowedProgress", -1);
        int behind = item.optInt("behindCount", 0);
        long airingAtSec = item.optLong("airingAtSec", 0L);
        boolean isFlexible = item.optBoolean("isFlexible", false);
        String flexibleLabel = item.optString("flexibleLabel", "");
        boolean isPaused = item.optBoolean("isPaused", false);
        boolean isDub = item.optBoolean("isStaggeredDub", false);

        boolean isOpenMode = WidgetConstants.MODE_OPEN.equals(releasesMode);
        boolean isManga = WidgetConstants.FILTER_MANGA.equalsIgnoreCase(mediaType);

        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);
        int accentLight = WidgetStore.getAccentLightColor(snapshot);
        int accentBtn = WidgetStore.getAccentButtonDrawable(snapshot);

        Bitmap cover = WidgetCoverCache.getCoverBitmapSync(context, workId);
        if (cover != null) {
            rv.setImageViewBitmap(R.id.release_item_cover, cover);
        } else {
            rv.setImageViewResource(R.id.release_item_cover, R.drawable.widget_cover_placeholder);
        }

        rv.setTextViewText(R.id.release_item_title, title);

        if (isOpenMode) {
            StringBuilder sub = new StringBuilder(
                WidgetFormatters.formatEpisodeProgress(mediaType, currentEp, availableEps)
            );
            if (isPaused) {
                sub.append(" · Pause");
            }
            rv.setTextViewText(R.id.release_item_sub, sub.toString());
        } else {
            String unit = isManga ? "Kap." : "Ep.";
            StringBuilder sub = new StringBuilder();
            if (epNum > 0) {
                sub.append(unit).append(" ").append(epNum);
            } else {
                sub.append(isManga ? "Manga" : "Anime");
            }
            if (currentEp > 0 || availableEps > 0) {
                sub.append(" · Stand: ").append(Math.max(0, currentEp));
            }
            if (isPaused) {
                sub.append(" · Pause");
            }
            rv.setTextViewText(R.id.release_item_sub, sub.toString());
        }

        boolean hasSchedule = airingAtSec > 0L
            || (isFlexible && !flexibleLabel.trim().isEmpty())
            || isPaused;
        String timeLabel = WidgetFormatters.formatReleaseTimeLabel(
            airingAtSec,
            System.currentTimeMillis(),
            isFlexible,
            flexibleLabel,
            TimeZone.getDefault()
        );

        if (!isOpenMode) {
            rv.setViewVisibility(R.id.release_item_time, View.VISIBLE);
            rv.setTextViewText(R.id.release_item_time, timeLabel);
            if (isPaused) {
                rv.setInt(R.id.release_item_time, "setBackgroundResource", R.drawable.widget_pill_amber);
                rv.setTextColor(R.id.release_item_time, WidgetConstants.COLOR_AMBER_TEXT);
            } else {
                rv.setInt(R.id.release_item_time, "setBackgroundResource", accentPill);
                rv.setTextColor(R.id.release_item_time, accentLight);
            }

            if (behind > 0) {
                rv.setViewVisibility(R.id.release_item_open_badge, View.VISIBLE);
                rv.setTextViewText(R.id.release_item_open_badge, behind + " offen");
                rv.setInt(R.id.release_item_open_badge, "setBackgroundResource", R.drawable.widget_pill_neutral);
                rv.setTextColor(R.id.release_item_open_badge, WidgetConstants.COLOR_TEXT_MUTED);
            } else {
                rv.setViewVisibility(R.id.release_item_open_badge, View.GONE);
            }
        } else {
            rv.setViewVisibility(R.id.release_item_open_badge, View.VISIBLE);
            if (behind > 0) {
                rv.setTextViewText(R.id.release_item_open_badge, behind + " offen");
                rv.setInt(R.id.release_item_open_badge, "setBackgroundResource", accentPill);
                rv.setTextColor(R.id.release_item_open_badge, accentLight);
            } else {
                rv.setTextViewText(R.id.release_item_open_badge, "Aktuell");
                rv.setInt(R.id.release_item_open_badge, "setBackgroundResource", R.drawable.widget_pill_neutral);
                rv.setTextColor(R.id.release_item_open_badge, WidgetConstants.COLOR_TEXT_MUTED);
            }

            if (hasSchedule) {
                rv.setViewVisibility(R.id.release_item_time, View.VISIBLE);
                rv.setTextViewText(R.id.release_item_time, timeLabel);
                if (isPaused) {
                    rv.setInt(R.id.release_item_time, "setBackgroundResource", R.drawable.widget_pill_amber);
                    rv.setTextColor(R.id.release_item_time, WidgetConstants.COLOR_AMBER_TEXT);
                } else {
                    rv.setInt(R.id.release_item_time, "setBackgroundResource", R.drawable.widget_pill_neutral);
                    rv.setTextColor(R.id.release_item_time, WidgetConstants.COLOR_TEXT_MUTED);
                }
            } else {
                rv.setViewVisibility(R.id.release_item_time, View.GONE);
            }
        }

        rv.setViewVisibility(R.id.release_item_dub, isDub ? View.VISIBLE : View.GONE);

        String fallbackRoute = isOpenMode ? "/library" : "/calendar";
        String route = !workId.isEmpty() ? ("/work?id=" + Uri.encode(workId)) : fallbackRoute;
        Intent openFill = new Intent();
        openFill.putExtra(WidgetConstants.EXTRA_ITEM_ACTION, WidgetConstants.ITEM_ACTION_OPEN);
        openFill.putExtra(WidgetConstants.EXTRA_ROUTE, route);
        rv.setOnClickFillInIntent(R.id.release_item_info, openFill);

        boolean canIncrement = !workId.isEmpty() && (maxAllowed <= 0 || currentEp < maxAllowed);
        if (canIncrement) {
            rv.setViewVisibility(R.id.release_item_plus, View.VISIBLE);
            rv.setInt(R.id.release_item_plus, "setBackgroundResource", accentBtn);

            Intent incFill = new Intent();
            incFill.putExtra(WidgetConstants.EXTRA_ITEM_ACTION, WidgetConstants.ITEM_ACTION_INCREMENT);
            incFill.putExtra(WidgetConstants.EXTRA_WORK_ID, workId);
            rv.setOnClickFillInIntent(R.id.release_item_plus, incFill);
        } else {
            rv.setViewVisibility(R.id.release_item_plus, View.GONE);
        }

        return rv;
    }
}
