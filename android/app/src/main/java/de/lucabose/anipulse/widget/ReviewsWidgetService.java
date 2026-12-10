package de.lucabose.anipulse.widget;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

import de.lucabose.anipulse.R;

public class ReviewsWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new ReviewsFactory(getApplicationContext());
    }

    private static final class ReviewsFactory implements RemoteViewsFactory {
        private final Context context;
        private final List<JSONObject> items = new ArrayList<>();

        ReviewsFactory(Context context) {
            this.context = context.getApplicationContext();
        }

        @Override
        public void onCreate() {}

        @Override
        public void onDataSetChanged() {
            items.clear();
            JSONObject snapshot = WidgetStore.loadSnapshot(context);
            JSONArray arr = snapshot.optJSONArray("reviews");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject obj = arr.optJSONObject(i);
                    if (obj != null) {
                        items.add(obj);
                    }
                }
            }
        }

        @Override
        public void onDestroy() {
            items.clear();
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
            JSONObject item = items.get(position);
            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_reviews_item);

            String activityId = item.optString("activityId", "");
            String authorName = item.optString("authorName", "Nutzer");
            String workTitle = item.optString("workTitle", "");
            String episodeLabel = item.optString("episodeLabel", "");
            double ratingVal = item.optDouble("ratingVal", -1.0);
            String ratingText = item.optString("ratingText", "");
            String text = item.optString("text", "");
            long timestampMs = item.optLong("timestampMs", 0L);
            int extraItemsCount = item.optInt("extraItemsCount", 0);
            boolean isPendingOffline = item.optBoolean("isPendingOffline", false);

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

            Intent fillInIntent = new Intent();
            String route = !activityId.isEmpty()
                ? ("/?activity_id=" + Uri.encode(activityId))
                : "/";
            fillInIntent.putExtra(WidgetConstants.EXTRA_ROUTE, route);
            rv.setOnClickFillInIntent(R.id.review_item_root, fillInIntent);

            return rv;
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
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
