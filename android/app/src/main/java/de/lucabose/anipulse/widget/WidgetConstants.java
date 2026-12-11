package de.lucabose.anipulse.widget;

public final class WidgetConstants {
    private WidgetConstants() {}

    public static final String PREFS_NAME = "anipulse_widgets_v1";
    public static final String KEY_PAYLOAD_JSON = "widget_payload_json";
    public static final String KEY_PENDING_INCREMENTS_JSON = "pending_increments_json";
    public static final String KEY_FILTER_PREFIX = "widget_filter_";
    public static final String KEY_RELEASES_MODE_PREFIX = "widget_releases_mode_";
    public static final String KEY_REVIEW_SORT_PREFIX = "widget_review_sort_";
    public static final String KEY_COVER_URL_MAP = "widget_cover_urls_v1";

    public static final String FILTER_ALL = "ALL";
    public static final String FILTER_ANIME = "ANIME";
    public static final String FILTER_MANGA = "MANGA";

    public static final String MODE_RELEASES = "RELEASES";
    public static final String MODE_OPEN = "OPEN";

    public static final String SORT_NEWEST = "NEWEST";
    public static final String SORT_RATING = "RATING";
    public static final String SORT_WORK = "WORK";
    public static final String SORT_MINE = "MINE";

    public static final String EXTRA_ROUTE = "anipulse_route";
    public static final String EXTRA_WORK_ID = "anipulse_work_id";
    public static final String EXTRA_MEDIA_FILTER = "anipulse_media_filter";
    public static final String EXTRA_RELEASES_MODE = "anipulse_releases_mode";
    public static final String EXTRA_ITEM_ACTION = "anipulse_item_action";

    public static final String ITEM_ACTION_OPEN = "OPEN";
    public static final String ITEM_ACTION_INCREMENT = "INCREMENT";

    public static final String ACTION_INCREMENT_WORK =
        "de.lucabose.anipulse.widget.ACTION_INCREMENT_WORK";
    public static final String ACTION_REFRESH_WIDGETS =
        "de.lucabose.anipulse.widget.ACTION_REFRESH_WIDGETS";
    public static final String ACTION_SET_FILTER =
        "de.lucabose.anipulse.widget.ACTION_SET_FILTER";
    public static final String ACTION_SET_RELEASES_MODE =
        "de.lucabose.anipulse.widget.ACTION_SET_RELEASES_MODE";
    public static final String ACTION_CYCLE_REVIEW_SORT =
        "de.lucabose.anipulse.widget.ACTION_CYCLE_REVIEW_SORT";
    public static final String ACTION_TRACKER_ITEM_CLICK =
        "de.lucabose.anipulse.widget.ACTION_TRACKER_ITEM_CLICK";

    public static final int MAX_COLLECTION_ITEMS = 25;

    public static final String ACCENT_EMERALD = "emerald";
    public static final String ACCENT_BLUE = "blue";

    // Colors matching src/app/globals.css and widget_card_bg.xml
    public static final int COLOR_EMERALD_TEXT = 0xFF34D399;
    public static final int COLOR_EMERALD_LIGHT = 0xFF6EE7B7;
    public static final int COLOR_BLUE_TEXT = 0xFF60A5FA;
    public static final int COLOR_BLUE_LIGHT = 0xFF93C5FD;
    public static final int COLOR_AMBER_TEXT = 0xFFFCD34D;
    public static final int COLOR_ROSE_TEXT = 0xFFFDA4AF;
    public static final int COLOR_TEXT_MUTED = 0xFF9CA3AF;
    public static final int COLOR_TEXT_WHITE = 0xFFFFFFFF;
    public static final int COLOR_CARD_BG = 0xFF1A1E28;
    public static final int COLOR_TAB_INACTIVE_TEXT = 0xFF9CA3AF;
}
