package de.lucabose.anipulse.widget;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class ReviewsWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new ReviewsFactory(getApplicationContext(), intent);
    }

    private static final class ReviewsFactory implements RemoteViewsFactory {
        private final Context context;
        private final int appWidgetId;
        private final List<JSONObject> items = new ArrayList<>();
        private final List<Long> stableIds = new ArrayList<>();

        ReviewsFactory(Context context, Intent intent) {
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
            JSONObject snapshot = WidgetStore.loadSnapshot(context);
            String mediaFilter = WidgetStore.getMediaFilter(context, appWidgetId);
            String sortMode = WidgetStore.getReviewSort(context, appWidgetId);
            List<JSONObject> byMedia = WidgetStore.filterItems(snapshot.optJSONArray("reviews"), mediaFilter);
            List<JSONObject> sorted = WidgetStore.sortAndFilterReviews(byMedia, sortMode);
            int limit = Math.min(WidgetConstants.MAX_COLLECTION_ITEMS, sorted.size());
            Set<Long> usedIds = new HashSet<>();
            for (int i = 0; i < limit; i++) {
                JSONObject item = sorted.get(i);
                items.add(item);
                String entryId = item.optString("entryId", item.optString("activityId", String.valueOf(i)));
                stableIds.add(WidgetStore.nextUniqueStableId("rev_" + sortMode + "_" + entryId, usedIds));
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
            return ReviewsWidgetProvider.buildReviewItemViews(context, items.get(position));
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
