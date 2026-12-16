package de.lucabose.anipulse.notif;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class OfflineNotifReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) {
            return;
        }
        if (!OfflineNotifConstants.ACTION_FIRE_OFFLINE_NOTIF.equals(intent.getAction())) {
            return;
        }

        int id = intent.getIntExtra(OfflineNotifConstants.EXTRA_ID, 0);
        String title = intent.getStringExtra(OfflineNotifConstants.EXTRA_TITLE);
        String body = intent.getStringExtra(OfflineNotifConstants.EXTRA_BODY);
        String link = intent.getStringExtra(OfflineNotifConstants.EXTRA_LINK);
        String workId = intent.getStringExtra(OfflineNotifConstants.EXTRA_WORK_ID);
        String kind = intent.getStringExtra(OfflineNotifConstants.EXTRA_KIND);

        OfflineNotifManager.showNotification(context, id, title, body, link, workId, kind);
    }
}
