package de.lucabose.anipulse.widget;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class ReleasesWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new ReleasesFactory(getApplicationContext(), intent);
    }

    private static final class ReleasesFactory implements RemoteViewsFactory {
        private final Context context;
        private final int appWidgetId;
        private final List<JSONObject> items = new ArrayList<>();
        private final List<Long> stableIds = new ArrayList<>();
        private JSONObject snapshot = new JSONObject();
        private String releasesMode = WidgetConstants.MODE_RELEASES;

        ReleasesFactory(Context context, Intent intent) {
            this.context = context.getApplicationContext();
            this.appWidgetId = intent != null
                ? intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
                : AppWidgetManager.INVALID_APPWIDGET_ID;
        }

        @Override
        public void onCreate() {}

        @Override
        public void onDataSetChanged() {
            items.clear();
            stableIds.clear();
            snapshot = WidgetStore.loadSnapshot(context);
            String mediaFilter = WidgetStore.getMediaFilter(context, appWidgetId);
            releasesMode = WidgetStore.getReleasesMode(context, appWidgetId);
            boolean isOpenMode = WidgetConstants.MODE_OPEN.equals(releasesMode);
            JSONArray sourceArr = isOpenMode
                ? snapshot.optJSONArray("catchup")
                : snapshot.optJSONArray("releases");
            List<JSONObject> filtered = WidgetStore.filterItems(sourceArr, mediaFilter);
            int limit = Math.min(WidgetConstants.MAX_COLLECTION_ITEMS, filtered.size());
            Set<Long> usedIds = new HashSet<>();
            String prefix = isOpenMode ? "open_" : "rel_";
            for (int i = 0; i < limit; i++) {
                JSONObject item = filtered.get(i);
                items.add(item);
                stableIds.add(
                    WidgetStore.nextUniqueStableId(
                        prefix + item.optString("workId", String.valueOf(i)),
                        usedIds
                    )
                );
            }
        }

        @Override
        public void onDestroy() {
            items.clear();
            stableIds.clear();
        }

        @Override
        public int getCount() {
            return items.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position < 0 || position >= items.size()) {
                return null;
            }
            return ReleasesWidgetProvider.buildTrackerItemViews(
                context,
                snapshot,
                items.get(position),
                releasesMode
            );
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            if (position < 0 || position >= stableIds.size()) {
                return position;
            }
            return stableIds.get(position);
        }

        @Override
        public boolean hasStableIds() {
            return true;
        }
    }
}
