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

import de.lucabose.anipulse.MainActivity;
import de.lucabose.anipulse.R;

public class ReviewsWidgetProvider extends AppWidgetProvider {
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
        JSONArray reviews = snapshot.optJSONArray("reviews");
        int count = reviews != null ? reviews.length() : 0;
        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentBtn = WidgetStore.getAccentButtonDrawable(snapshot);

        for (int appWidgetId : appWidgetIds) {
            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_reviews);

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

            rv.setTextViewText(
                R.id.widget_reviews_empty,
                loggedIn
                    ? context.getString(R.string.widget_reviews_empty)
                    : context.getString(R.string.widget_login_prompt)
            );

            rv.setOnClickPendingIntent(
                R.id.widget_reviews_header,
                WidgetStore.buildOpenAppPendingIntent(
                    context,
                    loggedIn ? "/" : "/login",
                    2000 + appWidgetId
                )
            );
            rv.setOnClickPendingIntent(
                R.id.widget_reviews_compose_btn,
                WidgetStore.buildOpenAppPendingIntent(
                    context,
                    loggedIn ? "/" : "/login",
                    2050 + appWidgetId
                )
            );
            rv.setOnClickPendingIntent(
                R.id.widget_reviews_empty,
                WidgetStore.buildOpenAppPendingIntent(
                    context,
                    loggedIn ? "/" : "/login",
                    2080 + appWidgetId
                )
            );

            Intent serviceIntent = new Intent(context.getApplicationContext(), ReviewsWidgetService.class);
            serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
            rv.setRemoteAdapter(R.id.widget_list_view, serviceIntent);
            rv.setEmptyView(R.id.widget_list_view, R.id.widget_reviews_empty);

            Intent templateIntent = new Intent(context.getApplicationContext(), MainActivity.class);
            templateIntent.setAction("de.lucabose.anipulse.WIDGET_REVIEW_ITEM_" + appWidgetId);
            templateIntent.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK |
                Intent.FLAG_ACTIVITY_SINGLE_TOP |
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            PendingIntent templatePi = PendingIntent.getActivity(
                context.getApplicationContext(),
                2100 + appWidgetId,
                templateIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
            );
            rv.setPendingIntentTemplate(R.id.widget_list_view, templatePi);

            appWidgetManager.updateAppWidget(appWidgetId, rv);
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_list_view);
        }
    }
}
