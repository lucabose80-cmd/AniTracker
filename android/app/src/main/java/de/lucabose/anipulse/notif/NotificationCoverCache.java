package de.lucabose.anipulse.notif;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import de.lucabose.anipulse.widget.WidgetCoverCache;
import de.lucabose.anipulse.widget.WidgetFormatters;

public final class NotificationCoverCache {
    private static final int MAX_WIDTH = 640;
    private static final int MAX_HEIGHT = 900;
    private static final int MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
    private static final int MAX_DISK_FILES = 80;
    private static final int JPEG_QUALITY = 88;
    private static final String COVER_DIR_NAME = "notif_covers";

    private static final Object DISK_LOCK = new Object();
    private static final Object URL_MAP_LOCK = new Object();
    private static final ExecutorService PREFETCH_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicReference<PendingPrefetch> LATEST_PREFETCH = new AtomicReference<>();
    private static final AtomicBoolean PREFETCH_RUNNING = new AtomicBoolean(false);

    private static final class PendingPrefetch {
        final Context appContext;
        final JSONArray items;

        PendingPrefetch(Context appContext, JSONArray items) {
            this.appContext = appContext;
            this.items = items;
        }
    }

    private NotificationCoverCache() {}

    public static int computeInSampleSize(int rawWidth, int rawHeight, int maxWidth, int maxHeight) {
        if (rawWidth <= 0 || rawHeight <= 0 || maxWidth <= 0 || maxHeight <= 0) {
            return 1;
        }
        int inSampleSize = 1;
        while ((rawWidth / inSampleSize) > maxWidth || (rawHeight / inSampleSize) > maxHeight) {
            inSampleSize *= 2;
        }
        return Math.max(1, inSampleSize);
    }

    private static File getCoverDir(Context context) {
        File dir = new File(context.getFilesDir(), COVER_DIR_NAME);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private static File getCoverFile(Context context, String sanitizedKey) {
        return new File(getCoverDir(context), "cover_" + sanitizedKey + ".jpg");
    }

    /**
     * Purely local read from internal disk storage (never hits network; safe in airplane mode).
     * Falls back to WidgetCoverCache if high-res notification cover is absent.
     */
    public static Bitmap getCoverBitmapSync(Context context, String workId) {
        if (context == null || workId == null || workId.trim().isEmpty()) {
            return null;
        }
        Context appCtx = context.getApplicationContext();
        String key = WidgetFormatters.sanitizeFileKey(workId);
        File file = getCoverFile(appCtx, key);

        if (file.exists() && file.isFile() && file.length() > 0) {
            synchronized (DISK_LOCK) {
                if (file.exists() && file.isFile()) {
                    try {
                        Bitmap decoded = BitmapFactory.decodeFile(file.getAbsolutePath());
                        if (decoded != null) {
                            return decoded;
                        }
                    } catch (Exception ignored) {
                        // Fall through to widget cover fallback
                    }
                }
            }
        }

        return WidgetCoverCache.getCoverBitmapSync(appCtx, workId);
    }

    public static void prefetchCoversAsync(Context context, JSONArray items) {
        if (context == null || items == null || items.length() == 0) return;
        LATEST_PREFETCH.set(new PendingPrefetch(context.getApplicationContext(), items));
        if (!PREFETCH_RUNNING.compareAndSet(false, true)) {
            return;
        }
        PREFETCH_EXECUTOR.execute(NotificationCoverCache::drainPrefetchQueue);
    }

    /**
     * Must only be called on a background thread. Ensures the cover for workId/coverUrl
     * is cached locally on disk, attempting a quick download if not yet cached.
     */
    public static boolean ensureCoverCachedNow(Context context, String workId, String coverUrl) {
        if (context == null || workId == null || workId.trim().isEmpty()) {
            return false;
        }
        Context appCtx = context.getApplicationContext();
        String key = WidgetFormatters.sanitizeFileKey(workId);
        File outFile = getCoverFile(appCtx, key);
        String cleanUrl = coverUrl != null ? coverUrl.trim() : "";

        String prevUrl = getSavedCoverUrl(appCtx, key);

        if (outFile.exists() && outFile.length() > 0) {
            if (cleanUrl.isEmpty() || cleanUrl.equals(prevUrl)) {
                return true;
            }
        }

        if (!cleanUrl.startsWith("https://")) {
            return outFile.exists() && outFile.length() > 0;
        }

        Bitmap downloaded = downloadAndDownsample(cleanUrl, 2500, 3000);
        if (downloaded == null) {
            return getCoverBitmapSync(appCtx, workId) != null;
        }

        boolean written = writeJpegAtomically(outFile, downloaded);
        if (!downloaded.isRecycled()) {
            downloaded.recycle();
        }
        if (written) {
            saveCoverUrlMapping(appCtx, key, cleanUrl);
            pruneOldCovers(appCtx);
            return true;
        }
        return getCoverBitmapSync(appCtx, workId) != null;
    }

    private static void drainPrefetchQueue() {
        try {
            while (true) {
                PendingPrefetch task = LATEST_PREFETCH.getAndSet(null);
                if (task == null) {
                    break;
                }
                executePrefetch(task.appContext, task.items);
            }
        } finally {
            PREFETCH_RUNNING.set(false);
            if (LATEST_PREFETCH.get() != null && PREFETCH_RUNNING.compareAndSet(false, true)) {
                PREFETCH_EXECUTOR.execute(NotificationCoverCache::drainPrefetchQueue);
            }
        }
    }

    private static void executePrefetch(Context appCtx, JSONArray items) {
        LinkedHashMap<String, String> urlByKey = extractCoverUrls(items);
        if (urlByKey.isEmpty()) {
            return;
        }

        boolean downloadedAny = false;

        for (Map.Entry<String, String> entry : urlByKey.entrySet()) {
            String key = entry.getKey();
            String url = entry.getValue();
            File outFile = getCoverFile(appCtx, key);
            String previousUrl = getSavedCoverUrl(appCtx, key);

            if (outFile.exists() && outFile.length() > 0 && url.equals(previousUrl)) {
                continue;
            }

            Bitmap cover = downloadAndDownsample(url, 5000, 7000);
            if (cover == null) {
                continue;
            }

            boolean written = writeJpegAtomically(outFile, cover);
            if (!cover.isRecycled()) {
                cover.recycle();
            }
            if (written) {
                saveCoverUrlMapping(appCtx, key, url);
                downloadedAny = true;
            }
        }

        if (downloadedAny) {
            pruneOldCovers(appCtx);
        }
    }

    private static String getSavedCoverUrl(Context appCtx, String key) {
        synchronized (URL_MAP_LOCK) {
            SharedPreferences sp = appCtx.getSharedPreferences(
                OfflineNotifConstants.PREFS_NAME,
                Context.MODE_PRIVATE
            );
            return loadSavedUrlMap(sp).optString(key, "");
        }
    }

    private static void saveCoverUrlMapping(Context appCtx, String key, String url) {
        synchronized (URL_MAP_LOCK) {
            SharedPreferences sp = appCtx.getSharedPreferences(
                OfflineNotifConstants.PREFS_NAME,
                Context.MODE_PRIVATE
            );
            JSONObject map = loadSavedUrlMap(sp);
            try {
                map.put(key, url);
                sp.edit().putString(OfflineNotifConstants.KEY_COVER_URL_MAP, map.toString()).apply();
            } catch (Exception ignored) {
                // ignore JSON put error
            }
        }
    }

    private static LinkedHashMap<String, String> extractCoverUrls(JSONArray items) {
        LinkedHashMap<String, String> map = new LinkedHashMap<>();
        if (items == null) return map;
        for (int i = 0; i < items.length() && map.size() < MAX_DISK_FILES; i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String workId = item.optString("workId", "").trim();
            String coverUrl = item.optString("coverUrl", "").trim();
            if (workId.isEmpty() || !coverUrl.startsWith("https://")) {
                continue;
            }
            String key = WidgetFormatters.sanitizeFileKey(workId);
            if (!map.containsKey(key)) {
                map.put(key, coverUrl);
            }
        }
        return map;
    }

    private static JSONObject loadSavedUrlMap(SharedPreferences sp) {
        String raw = sp.getString(OfflineNotifConstants.KEY_COVER_URL_MAP, null);
        if (raw == null || raw.isEmpty()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(raw);
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    private static Bitmap downloadAndDownsample(
        String urlString,
        int connectTimeoutMs,
        int readTimeoutMs
    ) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlString);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "AniPulse-Android");
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                return null;
            }

            byte[] rawBytes;
            try (InputStream is = conn.getInputStream();
                 ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int total = 0;
                int read;
                while ((read = is.read(buf)) != -1) {
                    total += read;
                    if (total > MAX_DOWNLOAD_BYTES) {
                        return null;
                    }
                    baos.write(buf, 0, read);
                }
                rawBytes = baos.toByteArray();
            }

            if (rawBytes.length == 0) {
                return null;
            }

            BitmapFactory.Options boundsOpts = new BitmapFactory.Options();
            boundsOpts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, boundsOpts);
            if (boundsOpts.outWidth <= 0 || boundsOpts.outHeight <= 0) {
                return null;
            }

            BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
            decodeOpts.inSampleSize = computeInSampleSize(
                boundsOpts.outWidth,
                boundsOpts.outHeight,
                MAX_WIDTH,
                MAX_HEIGHT
            );
            decodeOpts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            Bitmap decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, decodeOpts);
            if (decoded == null) {
                return null;
            }

            if (decoded.getWidth() > MAX_WIDTH || decoded.getHeight() > MAX_HEIGHT) {
                float scale = Math.min(
                    (float) MAX_WIDTH / (float) Math.max(1, decoded.getWidth()),
                    (float) MAX_HEIGHT / (float) Math.max(1, decoded.getHeight())
                );
                int targetW = Math.max(1, Math.round(decoded.getWidth() * scale));
                int targetH = Math.max(1, Math.round(decoded.getHeight() * scale));
                Bitmap scaled = Bitmap.createScaledBitmap(decoded, targetW, targetH, true);
                if (scaled != decoded && !decoded.isRecycled()) {
                    decoded.recycle();
                }
                return scaled;
            }

            return decoded;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static boolean writeJpegAtomically(File target, Bitmap bitmap) {
        synchronized (DISK_LOCK) {
            File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, fos)) {
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    return false;
                }
                fos.flush();
            } catch (Exception ignored) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                return false;
            }
            if (target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
            if (!tmp.renameTo(target)) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                return false;
            }
            return true;
        }
    }

    private static void pruneOldCovers(Context appCtx) {
        synchronized (DISK_LOCK) {
            File dir = getCoverDir(appCtx);
            File[] files = dir.listFiles((d, name) -> name.startsWith("cover_") && name.endsWith(".jpg"));
            if (files == null || files.length <= MAX_DISK_FILES) {
                return;
            }
            Arrays.sort(files, Comparator.comparingLong(File::lastModified));
            int excess = files.length - MAX_DISK_FILES;
            for (int i = 0; i < excess; i++) {
                //noinspection ResultOfMethodCallIgnored
                files[i].delete();
            }
        }
    }
}
