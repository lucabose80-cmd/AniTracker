package de.lucabose.anipulse;

import org.junit.Test;

import de.lucabose.anipulse.notif.NotificationCoverCache;
import de.lucabose.anipulse.notif.OfflineNotifStore;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class OfflineNotifHelpersTest {
    @Test
    public void computeInSampleSizeHandlesSmallLargeAndInvalidDimensions() {
        assertEquals(1, NotificationCoverCache.computeInSampleSize(300, 450, 640, 900));
        assertEquals(1, NotificationCoverCache.computeInSampleSize(640, 900, 640, 900));

        int largeSample = NotificationCoverCache.computeInSampleSize(1500, 2200, 640, 900);
        assertEquals(4, largeSample);
        assertTrue(1500 / largeSample <= 640);
        assertTrue(2200 / largeSample <= 900);

        assertEquals(1, NotificationCoverCache.computeInSampleSize(0, 900, 640, 900));
        assertEquals(1, NotificationCoverCache.computeInSampleSize(640, -10, 640, 900));
        assertEquals(1, NotificationCoverCache.computeInSampleSize(640, 900, 0, 900));
    }

    @Test
    public void normalizeNativeRouteConvertsWorkPathsAndDefaults() {
        assertEquals("/work?id=154587", OfflineNotifStore.normalizeNativeRoute("/work/154587"));
        assertEquals("/work?id=154587", OfflineNotifStore.normalizeNativeRoute("/work/154587/extra"));
        assertEquals("/work?id=154587", OfflineNotifStore.normalizeNativeRoute("/work?id=154587"));
        assertEquals("/calendar", OfflineNotifStore.normalizeNativeRoute("/calendar"));
        assertEquals("/calendar", OfflineNotifStore.normalizeNativeRoute(null));
        assertEquals("/calendar", OfflineNotifStore.normalizeNativeRoute("   "));
        assertEquals("/calendar", OfflineNotifStore.normalizeNativeRoute("/work/"));
        assertEquals("/library", OfflineNotifStore.normalizeNativeRoute("library"));
    }
}
