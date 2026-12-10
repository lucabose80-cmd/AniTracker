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

public class ReleasesWidgetProvider extends AppWidgetProvider {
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
        JSONArray releases = snapshot.optJSONArray("releases");
        int count = releases != null ? releases.length() : 0;
        int accentText = WidgetStore.getAccentTextColor(snapshot);
        int accentPill = WidgetStore.getAccentPillDrawable(snapshot);

        for (int appWidgetId : appWidgetIds) {
            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_releases);

            rv.setTextColor(R.id.widget_title_accent, accentText);
            if (count > 0) {
                rv.setViewVisibility(R.id.widget_header_badge, View.VISIBLE);
                rv.setTextViewText(R.id.widget_header_badge, String.valueOf(count));
                rv.setInt(R.id.widget_header_badge, "setBackgroundResource", accentPill);
                rv.setTextColor(R.id.widget_header_badge, WidgetStore.getAccentLightColor(snapshot));
            } else {
                rv.setViewVisibility(R.id.widget_header_badge, View.GONE);
            }

            rv.setTextViewText(
                R.id.widget_empty_view,
                loggedIn
                    ? context.getString(R.string.widget_releases_empty)
                    : context.getString(R.string.widget_login_prompt)
            );

            rv.setOnClickPendingIntent(
                R.id.widget_header,
                WidgetStore.buildOpenAppPendingIntent(
                    context,
                    loggedIn ? "/calendar" : "/login",
                    1000 + appWidgetId
                )
            );
            rv.setOnClickPendingIntent(
                R.id.widget_empty_view,
                WidgetStore.buildOpenAppPendingIntent(
                    context,
                    loggedIn ? "/calendar" : "/login",
                    1050 + appWidgetId
                )
            );

            Intent serviceIntent = new Intent(context.getApplicationContext(), ReleasesWidgetService.class);
            serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
            rv.setRemoteAdapter(R.id.widget_list_view, serviceIntent);
            rv.setEmptyView(R.id.widget_list_view, R.id.widget_empty_view);

            Intent templateIntent = new Intent(context.getApplicationContext(), MainActivity.class);
            templateIntent.setAction("de.lucabose.anipulse.WIDGET_RELEASE_ITEM_" + appWidgetId);
            templateIntent.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK |
                Intent.FLAG_ACTIVITY_SINGLE_TOP |
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            PendingIntent templatePi = PendingIntent.getActivity(
                context.getApplicationContext(),
                1100 + appWidgetId,
                templateIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
            );
            rv.setPendingIntentTemplate(R.id.widget_list_view, templatePi);

            appWidgetManager.updateAppWidget(appWidgetId, rv);
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_list_view);
        }
    }
}
