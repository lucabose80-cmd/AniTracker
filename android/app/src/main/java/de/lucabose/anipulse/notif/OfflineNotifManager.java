package de.lucabose.anipulse.notif;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import de.lucabose.anipulse.R;
import de.lucabose.anipulse.widget.WidgetStore;

public final class OfflineNotifManager {
    private static final int COLOR_EMERALD = 0xFF10B981;
    private static final int COLOR_BLUE = 0xFF3B82F6;

    private OfflineNotifManager() {}

    public static void ensureChannel(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context
            .getApplicationContext()
            .getSystemService(NotificationManager.class);
        if (manager != null) {
            NotificationChannel channel = new NotificationChannel(
                OfflineNotifConstants.CHANNEL_ID,
                "AniPulse Benachrichtigungen",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Neue Folgen, Kapitel, Reviews und Community-Updates");
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
    }

    public static boolean canScheduleExactAlarms(Context context) {
        if (context == null) return false;
        AlarmManager alarmManager = (AlarmManager) context
            .getApplicationContext()
            .getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return true;
        }
        return alarmManager.canScheduleExactAlarms();
    }

    private static Intent buildAlarmIntent(Context appCtx, int id) {
        Intent intent = new Intent(appCtx, OfflineNotifReceiver.class);
        intent.setAction(OfflineNotifConstants.ACTION_FIRE_OFFLINE_NOTIF);
        intent.setData(Uri.parse("anipulse://offline_notif/" + id));
        return intent;
    }

    /**
     * Schedules an alarm for the given offline notification JSON item.
     * Returns true if scheduled as an exact alarm, false if inexact fallback was used.
     */
    @SuppressLint("MissingPermission")
    public static boolean scheduleAlarm(Context context, JSONObject item) {
        if (context == null || item == null) return false;
        Context appCtx = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) appCtx.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;

        int id = item.optInt("id", 0);
        long atMs = item.optLong("atMs", 0L);
        if (id == 0 || atMs <= 0L) return false;

        long triggerAtMs = Math.max(System.currentTimeMillis() + 500L, atMs);
        String title = item.optString("title", "AniPulse Release");
        String body = item.optString("body", "");
        String link = item.optString("link", "/calendar");
        String workId = item.optString("workId", "");
        String kind = item.optString("kind", OfflineNotifConstants.KIND_RELEASE);

        Intent intent = buildAlarmIntent(appCtx, id);
        intent.putExtra(OfflineNotifConstants.EXTRA_ID, id);
        intent.putExtra(OfflineNotifConstants.EXTRA_TITLE, title);
        intent.putExtra(OfflineNotifConstants.EXTRA_BODY, body);
        intent.putExtra(OfflineNotifConstants.EXTRA_LINK, link);
        intent.putExtra(OfflineNotifConstants.EXTRA_WORK_ID, workId);
        intent.putExtra(OfflineNotifConstants.EXTRA_KIND, kind);

        PendingIntent pi = PendingIntent.getBroadcast(
            appCtx,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms();
        if (canExact) {
            try {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                return true;
            } catch (SecurityException ignored) {
                // Fall back to inexact allow-while-idle alarm
            }
        }

        try {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        } catch (Exception ignored) {
            // Ignore unexpected AlarmManager failures
        }
        return false;
    }

    public static void cancelAlarm(Context context, int id) {
        if (context == null || id == 0) return;
        Context appCtx = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) appCtx.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;

        Intent intent = buildAlarmIntent(appCtx, id);
        PendingIntent pi = PendingIntent.getBroadcast(
            appCtx,
            id,
            intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pi != null) {
            alarmManager.cancel(pi);
            pi.cancel();
        }
    }

    public static void rescheduleAllFromStore(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        ensureChannel(appCtx);

        long nowMs = System.currentTimeMillis();
        JSONArray all = OfflineNotifStore.loadAll(appCtx);
        JSONArray retained = new JSONArray();
        boolean pruned = false;

        for (int i = 0; i < all.length(); i++) {
            JSONObject item = all.optJSONObject(i);
            if (item == null) {
                pruned = true;
                continue;
            }
            long atMs = item.optLong("atMs", 0L);
            if (atMs <= nowMs - 5000L) {
                pruned = true;
                continue;
            }
            retained.put(item);
            scheduleAlarm(appCtx, item);
        }

        if (pruned) {
            OfflineNotifStore.saveAll(appCtx, retained);
        }
    }

    public static void showNotification(
        Context context,
        int id,
        String title,
        String body,
        String link,
        String workId,
        String kind
    ) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        ensureChannel(appCtx);

        NotificationManagerCompat nmCompat = NotificationManagerCompat.from(appCtx);
        if (!nmCompat.areNotificationsEnabled()) {
            OfflineNotifStore.removeById(appCtx, id);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(appCtx, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            OfflineNotifStore.removeById(appCtx, id);
            return;
        }

        String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "AniPulse";
        String safeBody = body != null ? body.trim() : "";
        String safeKind = (kind != null && !kind.isEmpty()) ? kind : OfflineNotifConstants.KIND_RELEASE;
        String safeWorkId = workId != null ? workId.trim() : "";
        int notifId = id != 0 ? id : (int) (System.currentTimeMillis() & 0x7fffffff);

        Bitmap cover = !safeWorkId.isEmpty()
            ? NotificationCoverCache.getCoverBitmapSync(appCtx, safeWorkId)
            : null;

        int accentColor = WidgetStore.isBlueAccent(WidgetStore.loadSnapshot(appCtx))
            ? COLOR_BLUE
            : COLOR_EMERALD;

        String route = OfflineNotifStore.normalizeNativeRoute(link);
        Intent tapIntent = WidgetStore.buildOpenAppIntent(appCtx, route);
        int tapRequestCode = 500000 + Math.abs(notifId % 100000);
        PendingIntent tapPi = PendingIntent.getActivity(
            appCtx,
            tapRequestCode,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(appCtx, OfflineNotifConstants.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_anipulse)
            .setColor(accentColor)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(Notification.DEFAULT_ALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(tapPi);

        if (cover != null) {
            builder.setLargeIcon(cover);
            builder.setStyle(
                new NotificationCompat.BigPictureStyle()
                    .bigPicture(cover)
                    .bigLargeIcon((Bitmap) null)
                    .setBigContentTitle(safeTitle)
                    .setSummaryText(safeBody)
            );
        } else if (!safeBody.isEmpty()) {
            builder.setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody));
        }

        nmCompat.notify(notifId, builder.build());
        OfflineNotifStore.removeById(appCtx, id);
        AniPulseOfflineNotifPlugin.notifyFired(notifId, safeTitle, safeBody, safeKind, safeWorkId);
    }
}
