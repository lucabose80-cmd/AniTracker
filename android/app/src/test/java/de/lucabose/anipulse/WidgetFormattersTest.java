package de.lucabose.anipulse;

import org.junit.Test;

import java.util.TimeZone;

import de.lucabose.anipulse.widget.WidgetFormatters;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

public class WidgetFormattersTest {
    private static final TimeZone BERLIN = TimeZone.getTimeZone("Europe/Berlin");

    @Test
    public void releaseTimeFormatsAvailableWhenPast() {
        long nowMs = 1_796_900_000_000L;
        long pastSec = (nowMs / 1000L) - 60L;
        assertEquals(
            "Verfügbar",
            WidgetFormatters.formatReleaseTimeLabel(pastSec, nowMs, false, "", BERLIN)
        );
    }

    @Test
    public void releaseTimeFormatsMinutesAndHours() {
        long nowMs = 1_796_900_000_000L;
        long in45MinSec = (nowMs / 1000L) + 45L * 60L;
        assertEquals(
            "In 45 Min",
            WidgetFormatters.formatReleaseTimeLabel(in45MinSec, nowMs, false, "", BERLIN)
        );

        long in2Hours15Sec = (nowMs / 1000L) + 135L * 60L;
        assertEquals(
            "In 2h 15m",
            WidgetFormatters.formatReleaseTimeLabel(in2Hours15Sec, nowMs, false, "", BERLIN)
        );
    }

    @Test
    public void releaseTimeUsesFlexibleLabelWhenFlexible() {
        long nowMs = 1_796_900_000_000L;
        long futureSec = (nowMs / 1000L) + 3L * 24L * 3600L;
        assertEquals(
            "Do–So",
            WidgetFormatters.formatReleaseTimeLabel(futureSec, nowMs, true, "Do–So", BERLIN)
        );
    }

    @Test
    public void reviewRelativeTimeFormatsCorrectly() {
        long nowMs = 1_796_900_000_000L;
        assertEquals(
            "gerade eben",
            WidgetFormatters.formatRelativeReviewTime(nowMs - 10_000L, nowMs, BERLIN)
        );
        assertEquals(
            "vor 15 Min",
            WidgetFormatters.formatRelativeReviewTime(nowMs - 15L * 60_000L, nowMs, BERLIN)
        );
        assertEquals(
            "vor 3 Std.",
            WidgetFormatters.formatRelativeReviewTime(nowMs - 3L * 3600_000L, nowMs, BERLIN)
        );
        assertEquals(
            "vor 2 T.",
            WidgetFormatters.formatRelativeReviewTime(nowMs - 2L * 86_400_000L, nowMs, BERLIN)
        );
    }

    @Test
    public void episodeProgressFormatsUnitAndBounds() {
        assertEquals("Ep. 9/11", WidgetFormatters.formatEpisodeProgress("ANIME", 9, 11));
        assertEquals("Kap. 45", WidgetFormatters.formatEpisodeProgress("MANGA", 45, 0));
    }

    @Test
    public void ratingBucketsMatchAppColors() {
        assertEquals(2, WidgetFormatters.ratingBucket(8.0));
        assertEquals(2, WidgetFormatters.ratingBucket(9.5));
        assertEquals(1, WidgetFormatters.ratingBucket(6.0));
        assertEquals(1, WidgetFormatters.ratingBucket(7.9));
        assertEquals(0, WidgetFormatters.ratingBucket(5.9));
    }

    @Test
    public void sameDayRespectsTimezone() {
        long baseMs = 1_796_900_000_000L;
        assertTrue(WidgetFormatters.isSameDay(baseMs, baseMs + 60_000L, BERLIN));
        assertFalse(WidgetFormatters.isSameDay(baseMs, baseMs + 86_400_000L, BERLIN));
    }

    @Test
    public void normalizeMediaFilterHandlesVariants() {
        assertEquals("ALL", WidgetFormatters.normalizeMediaFilter(null));
        assertEquals("ALL", WidgetFormatters.normalizeMediaFilter(""));
        assertEquals("ALL", WidgetFormatters.normalizeMediaFilter("unknown"));
        assertEquals("ANIME", WidgetFormatters.normalizeMediaFilter("anime"));
        assertEquals("MANGA", WidgetFormatters.normalizeMediaFilter(" MANGA "));
    }

    @Test
    public void matchesMediaFilterFiltersCleanly() {
        assertTrue(WidgetFormatters.matchesMediaFilter("ANIME", "ALL"));
        assertTrue(WidgetFormatters.matchesMediaFilter("MANGA", "ALL"));
        assertTrue(WidgetFormatters.matchesMediaFilter("ANIME", "ANIME"));
        assertTrue(WidgetFormatters.matchesMediaFilter(null, "ANIME"));
        assertFalse(WidgetFormatters.matchesMediaFilter("MANGA", "ANIME"));
        assertFalse(WidgetFormatters.matchesMediaFilter(null, "MANGA"));
        assertTrue(WidgetFormatters.matchesMediaFilter("manga", "MANGA"));
    }

    @Test
    public void sanitizeFileKeyStripsUnsafeChars() {
        assertEquals("16498", WidgetFormatters.sanitizeFileKey("16498"));
        assertEquals("___foo_bar", WidgetFormatters.sanitizeFileKey("../foo/bar"));
        assertEquals("unknown", WidgetFormatters.sanitizeFileKey(null));
        assertEquals("unknown", WidgetFormatters.sanitizeFileKey("   "));
    }

    @Test
    public void stableIdFromKeyIsDeterministicAndPositive() {
        long id1 = WidgetFormatters.stableIdFromKey("rev_abc_0");
        long id2 = WidgetFormatters.stableIdFromKey("rev_abc_0");
        long id3 = WidgetFormatters.stableIdFromKey("rev_abc_1");
        assertTrue(id1 > 0L);
        assertEquals(id1, id2);
        assertNotEquals(id1, id3);
    }

    @Test
    public void normalizeReleasesModeHandlesVariants() {
        assertEquals("RELEASES", WidgetFormatters.normalizeReleasesMode(null));
        assertEquals("RELEASES", WidgetFormatters.normalizeReleasesMode(""));
        assertEquals("RELEASES", WidgetFormatters.normalizeReleasesMode("other"));
        assertEquals("OPEN", WidgetFormatters.normalizeReleasesMode("open"));
        assertEquals("OPEN", WidgetFormatters.normalizeReleasesMode(" OPEN "));
    }

    @Test
    public void reviewSortHelpersCycleAndFormatCleanly() {
        assertEquals("NEWEST", WidgetFormatters.normalizeReviewSort(null));
        assertEquals("NEWEST", WidgetFormatters.normalizeReviewSort("bogus"));
        assertEquals("RATING", WidgetFormatters.normalizeReviewSort("rating"));
        assertEquals("WORK", WidgetFormatters.normalizeReviewSort(" WORK "));
        assertEquals("MINE", WidgetFormatters.normalizeReviewSort("mine"));

        assertEquals("RATING", WidgetFormatters.nextReviewSort("NEWEST"));
        assertEquals("WORK", WidgetFormatters.nextReviewSort("RATING"));
        assertEquals("MINE", WidgetFormatters.nextReviewSort("WORK"));
        assertEquals("NEWEST", WidgetFormatters.nextReviewSort("MINE"));

        assertEquals("⇅ Neueste", WidgetFormatters.reviewSortLabel("NEWEST"));
        assertEquals("⇅ Beste ★", WidgetFormatters.reviewSortLabel("RATING"));
        assertEquals("⇅ Werk A–Z", WidgetFormatters.reviewSortLabel("WORK"));
        assertEquals("⇅ Meine", WidgetFormatters.reviewSortLabel("MINE"));
    }
}
