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

public class ReleasesWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new ReleasesFactory(getApplicationContext());
    }

    private static final class ReleasesFactory implements RemoteViewsFactory {
        private final Context context;
        private final List<JSONObject> items = new ArrayList<>();
        private JSONObject snapshot = new JSONObject();

        ReleasesFactory(Context context) {
            this.context = context.getApplicationContext();
        }

        @Override
        public void onCreate() {}

        @Override
        public void onDataSetChanged() {
            items.clear();
            snapshot = WidgetStore.loadSnapshot(context);
            JSONArray arr = snapshot.optJSONArray("releases");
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

            String unit = "MANGA".equalsIgnoreCase(mediaType) ? "Kap." : "Ep.";
            StringBuilder sub = new StringBuilder();
            if (epNum > 0) {
                sub.append(unit).append(" ").append(epNum);
            } else {
                sub.append("MANGA".equalsIgnoreCase(mediaType) ? "Manga" : "Anime");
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

            if (isDub) {
                rv.setViewVisibility(R.id.release_item_dub, View.VISIBLE);
            } else {
                rv.setViewVisibility(R.id.release_item_dub, View.GONE);
            }

            Intent fillInIntent = new Intent();
            String route = !workId.isEmpty() ? ("/work?id=" + Uri.encode(workId)) : "/calendar";
            fillInIntent.putExtra(WidgetConstants.EXTRA_ROUTE, route);
            rv.setOnClickFillInIntent(R.id.release_item_root, fillInIntent);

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
