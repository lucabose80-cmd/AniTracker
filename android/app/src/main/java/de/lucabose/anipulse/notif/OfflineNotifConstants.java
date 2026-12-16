package de.lucabose.anipulse.notif;

public final class OfflineNotifConstants {
    private OfflineNotifConstants() {}

    public static final String PREFS_NAME = "anipulse_offline_notifs_v1";
    public static final String KEY_SCHEDULED_ITEMS_JSON = "scheduled_items_json";
    public static final String KEY_COVER_URL_MAP = "notif_cover_url_map_v1";

    public static final String CHANNEL_ID = "anipulse_default";

    public static final String ACTION_FIRE_OFFLINE_NOTIF =
        "de.lucabose.anipulse.notif.ACTION_FIRE_OFFLINE_NOTIF";

    public static final String KIND_RELEASE = "offline_release";
    public static final String KIND_TEST = "offline_release_test";

    public static final String EXTRA_ID = "offline_notif_id";
    public static final String EXTRA_TITLE = "offline_notif_title";
    public static final String EXTRA_BODY = "offline_notif_body";
    public static final String EXTRA_LINK = "offline_notif_link";
    public static final String EXTRA_WORK_ID = "offline_notif_work_id";
    public static final String EXTRA_KIND = "offline_notif_kind";
}
