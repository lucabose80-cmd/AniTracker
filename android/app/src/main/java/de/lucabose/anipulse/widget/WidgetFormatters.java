package de.lucabose.anipulse.widget;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public final class WidgetFormatters {
    private WidgetFormatters() {}

    public static String normalizeMediaFilter(String raw) {
        if (raw == null) {
            return WidgetConstants.FILTER_ALL;
        }
        String trimmed = raw.trim();
        if (WidgetConstants.FILTER_ANIME.equalsIgnoreCase(trimmed)) {
            return WidgetConstants.FILTER_ANIME;
        }
        if (WidgetConstants.FILTER_MANGA.equalsIgnoreCase(trimmed)) {
            return WidgetConstants.FILTER_MANGA;
        }
        return WidgetConstants.FILTER_ALL;
    }

    public static boolean matchesMediaFilter(String itemMediaType, String filter) {
        String normFilter = normalizeMediaFilter(filter);
        if (WidgetConstants.FILTER_ALL.equals(normFilter)) {
            return true;
        }
        String normalizedType = (itemMediaType != null
            && WidgetConstants.FILTER_MANGA.equalsIgnoreCase(itemMediaType.trim()))
            ? WidgetConstants.FILTER_MANGA
            : WidgetConstants.FILTER_ANIME;
        return normFilter.equals(normalizedType);
    }

    public static String normalizeReleasesMode(String raw) {
        if (raw != null && WidgetConstants.MODE_OPEN.equalsIgnoreCase(raw.trim())) {
            return WidgetConstants.MODE_OPEN;
        }
        return WidgetConstants.MODE_RELEASES;
    }

    public static String normalizeReviewSort(String raw) {
        if (raw == null) {
            return WidgetConstants.SORT_NEWEST;
        }
        String trimmed = raw.trim();
        if (WidgetConstants.SORT_RATING.equalsIgnoreCase(trimmed)) {
            return WidgetConstants.SORT_RATING;
        }
        if (WidgetConstants.SORT_WORK.equalsIgnoreCase(trimmed)) {
            return WidgetConstants.SORT_WORK;
        }
        if (WidgetConstants.SORT_MINE.equalsIgnoreCase(trimmed)) {
            return WidgetConstants.SORT_MINE;
        }
        return WidgetConstants.SORT_NEWEST;
    }

    public static String nextReviewSort(String current) {
        String norm = normalizeReviewSort(current);
        if (WidgetConstants.SORT_NEWEST.equals(norm)) {
            return WidgetConstants.SORT_RATING;
        }
        if (WidgetConstants.SORT_RATING.equals(norm)) {
            return WidgetConstants.SORT_WORK;
        }
        if (WidgetConstants.SORT_WORK.equals(norm)) {
            return WidgetConstants.SORT_MINE;
        }
        return WidgetConstants.SORT_NEWEST;
    }

    public static String reviewSortLabel(String sortMode) {
        String norm = normalizeReviewSort(sortMode);
        if (WidgetConstants.SORT_RATING.equals(norm)) {
            return "⇅ Beste ★";
        }
        if (WidgetConstants.SORT_WORK.equals(norm)) {
            return "⇅ Werk A–Z";
        }
        if (WidgetConstants.SORT_MINE.equals(norm)) {
            return "⇅ Meine";
        }
        return "⇅ Neueste";
    }

    public static String sanitizeFileKey(String raw) {
        if (raw == null) {
            return "unknown";
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return "unknown";
        }
        String sanitized = trimmed.replaceAll("[^a-zA-Z0-9_-]", "_");
        if (sanitized.isEmpty()) {
            return "unknown";
        }
        return sanitized.length() > 64 ? sanitized.substring(0, 64) : sanitized;
    }

    public static long stableIdFromKey(String key) {
        String src = key != null ? key : "";
        long hash = 0xcbf29ce484222325L;
        for (int i = 0; i < src.length(); i++) {
            hash ^= src.charAt(i);
            hash *= 0x100000001b3L;
        }
        long positive = hash & 0x7fffffffffffffffL;
        return positive == 0L ? 1L : positive;
    }

    public static String formatReleaseTimeLabel(
        long airingAtSec,
        long nowMs,
        boolean isFlexible,
        String flexibleLabel,
        TimeZone tz
    ) {
        if (airingAtSec <= 0L) {
            return isFlexible && flexibleLabel != null && !flexibleLabel.isEmpty()
                ? flexibleLabel
                : "Demnächst";
        }

        TimeZone zone = tz != null ? tz : TimeZone.getDefault();
        long airingMs = airingAtSec * 1000L;
        long diffMs = airingMs - nowMs;

        Calendar targetCal = Calendar.getInstance(zone, Locale.GERMAN);
        targetCal.setTimeInMillis(airingMs);

        Calendar nowCal = Calendar.getInstance(zone, Locale.GERMAN);
        nowCal.setTimeInMillis(nowMs);

        boolean sameDay =
            targetCal.get(Calendar.YEAR) == nowCal.get(Calendar.YEAR) &&
            targetCal.get(Calendar.DAY_OF_YEAR) == nowCal.get(Calendar.DAY_OF_YEAR);

        if (isFlexible && flexibleLabel != null && !flexibleLabel.trim().isEmpty()) {
            if (sameDay) {
                return "Heute (" + flexibleLabel.trim() + ")";
            }
            return flexibleLabel.trim();
        }

        if (diffMs <= 0L) {
            return "Verfügbar";
        }

        long diffMinutes = Math.max(1L, diffMs / 60_000L);
        if (diffMinutes < 60L) {
            return "In " + diffMinutes + " Min";
        }

        if (diffMinutes < 180L) {
            long hours = diffMinutes / 60L;
            long mins = diffMinutes % 60L;
            if (mins >= 10L) {
                return "In " + hours + "h " + mins + "m";
            }
            return "In " + hours + " Std.";
        }

        SimpleDateFormat timeFmt = new SimpleDateFormat("HH:mm", Locale.GERMAN);
        timeFmt.setTimeZone(zone);
        String timeStr = timeFmt.format(new Date(airingMs));

        if (sameDay) {
            return "Heute " + timeStr;
        }

        Calendar tomorrowCal = (Calendar) nowCal.clone();
        tomorrowCal.add(Calendar.DAY_OF_YEAR, 1);
        boolean isTomorrow =
            targetCal.get(Calendar.YEAR) == tomorrowCal.get(Calendar.YEAR) &&
            targetCal.get(Calendar.DAY_OF_YEAR) == tomorrowCal.get(Calendar.DAY_OF_YEAR);

        if (isTomorrow) {
            return "Morgen " + timeStr;
        }

        SimpleDateFormat dayTimeFmt = new SimpleDateFormat("EE HH:mm", Locale.GERMAN);
        dayTimeFmt.setTimeZone(zone);
        return dayTimeFmt.format(new Date(airingMs)).replace(".", "");
    }

    public static String formatRelativeReviewTime(
        long timestampMs,
        long nowMs,
        TimeZone tz
    ) {
        if (timestampMs <= 0L) {
            return "";
        }
        long diffMs = Math.max(0L, nowMs - timestampMs);
        long diffMins = diffMs / 60_000L;
        if (diffMins < 1L) {
            return "gerade eben";
        }
        if (diffMins < 60L) {
            return "vor " + diffMins + " Min";
        }
        long diffHours = diffMins / 60L;
        if (diffHours < 24L) {
            return "vor " + diffHours + " Std.";
        }
        long diffDays = diffHours / 24L;
        if (diffDays < 7L) {
            return "vor " + diffDays + " T.";
        }
        TimeZone zone = tz != null ? tz : TimeZone.getDefault();
        SimpleDateFormat dateFmt = new SimpleDateFormat("dd.MM.", Locale.GERMAN);
        dateFmt.setTimeZone(zone);
        return dateFmt.format(new Date(timestampMs));
    }

    public static String formatEpisodeProgress(
        String mediaType,
        int currentEp,
        int availableEps
    ) {
        String unit = "MANGA".equalsIgnoreCase(mediaType) ? "Kap." : "Ep.";
        if (availableEps > 0) {
            return unit + " " + Math.max(0, currentEp) + "/" + availableEps;
        }
        return unit + " " + Math.max(0, currentEp);
    }

    public static boolean isSameDay(long aMs, long bMs, TimeZone tz) {
        TimeZone zone = tz != null ? tz : TimeZone.getDefault();
        Calendar calA = Calendar.getInstance(zone, Locale.GERMAN);
        calA.setTimeInMillis(aMs);
        Calendar calB = Calendar.getInstance(zone, Locale.GERMAN);
        calB.setTimeInMillis(bMs);
        return calA.get(Calendar.YEAR) == calB.get(Calendar.YEAR)
            && calA.get(Calendar.DAY_OF_YEAR) == calB.get(Calendar.DAY_OF_YEAR);
    }

    /**
     * 2 = emerald (>= 8), 1 = amber (>= 6), 0 = rose (< 6)
     */
    public static int ratingBucket(double rating) {
        if (rating >= 8.0) return 2;
        if (rating >= 6.0) return 1;
        return 0;
    }
}
