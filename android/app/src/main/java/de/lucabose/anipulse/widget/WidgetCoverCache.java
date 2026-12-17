package de.lucabose.anipulse.widget;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.util.LruCache;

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
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

public final class WidgetCoverCache {
    private static final int COVER_W = 60;
    private static final int COVER_H = 84;
    private static final float CORNER_RADIUS_PX = 10f;
    private static final int MAX_MEM_ENTRIES = 64;
    private static final int MAX_DISK_FILES = 120;
    private static final int MAX_PREFETCH_ENTRIES = 65;
    private static final int MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
    private static final String COVER_DIR_NAME = "widget_covers";

    private static final LruCache<String, Bitmap> MEM_CACHE = new LruCache<>(MAX_MEM_ENTRIES);
    private static final Object DISK_LOCK = new Object();
    private static final AtomicReference<PendingPrefetch> LATEST_PREFETCH = new AtomicReference<>();
    private static final AtomicBoolean PREFETCH_RUNNING = new AtomicBoolean(false);

    private static final class PendingPrefetch {
        final Context appContext;
        final JSONObject snapshot;
        final Runnable onAnyDownloaded;

        PendingPrefetch(Context appContext, JSONObject snapshot, Runnable onAnyDownloaded) {
            this.appContext = appContext;
            this.snapshot = snapshot;
            this.onAnyDownloaded = onAnyDownloaded;
        }
    }

    private WidgetCoverCache() {}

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
     * Purely local read from LruCache / internal disk storage. Never touches network.
     */
    public static Bitmap getCoverBitmapSync(Context context, String workId) {
        if (context == null || workId == null || workId.trim().isEmpty()) {
            return null;
        }
        String key = WidgetFormatters.sanitizeFileKey(workId);
        Bitmap cached = MEM_CACHE.get(key);
        if (cached != null && !cached.isRecycled()) {
            return cached;
        }

        Context appCtx = context.getApplicationContext();
        File file = getCoverFile(appCtx, key);
        if (!file.exists() || !file.isFile()) {
            return null;
        }

        synchronized (DISK_LOCK) {
            Bitmap recheck = MEM_CACHE.get(key);
            if (recheck != null && !recheck.isRecycled()) {
                return recheck;
            }
            if (!file.exists()) {
                return null;
            }
            try {
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inPreferredConfig = Bitmap.Config.RGB_565;
                Bitmap decoded = BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
                if (decoded != null) {
                    MEM_CACHE.put(key, decoded);
                    return decoded;
                }
            } catch (Exception ignored) {
                // ignore corrupt cache file
            }
        }
        return null;
    }

    public static void prefetchCoversAsync(
        Context context,
        JSONObject snapshot,
        Runnable onAnyDownloaded
    ) {
        if (context == null || snapshot == null) return;
        Context appCtx = context.getApplicationContext();
        LATEST_PREFETCH.set(new PendingPrefetch(appCtx, snapshot, onAnyDownloaded));
        if (!PREFETCH_RUNNING.compareAndSet(false, true)) {
            return;
        }
        WidgetExecutors.COVER_FETCH.execute(WidgetCoverCache::drainPrefetchQueue);
    }

    private static void drainPrefetchQueue() {
        try {
            while (true) {
                PendingPrefetch task = LATEST_PREFETCH.getAndSet(null);
                if (task == null) {
                    break;
                }
                boolean anyDownloaded = executePrefetch(task.appContext, task.snapshot);
                if (anyDownloaded && task.onAnyDownloaded != null) {
                    task.onAnyDownloaded.run();
                }
            }
        } finally {
            PREFETCH_RUNNING.set(false);
            if (LATEST_PREFETCH.get() != null && PREFETCH_RUNNING.compareAndSet(false, true)) {
                WidgetExecutors.COVER_FETCH.execute(WidgetCoverCache::drainPrefetchQueue);
            }
        }
    }

    private static boolean executePrefetch(Context appCtx, JSONObject snapshot) {
        LinkedHashMap<String, String> urlByKey = extractCoverUrls(snapshot);
        if (urlByKey.isEmpty()) {
            return false;
        }

        SharedPreferences sp = appCtx.getSharedPreferences(WidgetConstants.PREFS_NAME, Context.MODE_PRIVATE);
        JSONObject savedUrlMap = loadSavedUrlMap(sp);
        boolean urlMapChanged = false;
        boolean downloadedAny = false;

        for (Map.Entry<String, String> entry : urlByKey.entrySet()) {
            String key = entry.getKey();
            String url = entry.getValue();
            File outFile = getCoverFile(appCtx, key);
            String previousUrl = savedUrlMap.optString(key, "");

            if (outFile.exists() && outFile.length() > 0 && url.equals(previousUrl)) {
                continue;
            }

            Bitmap thumbnail = downloadAndRenderThumbnail(url);
            if (thumbnail == null) {
                continue;
            }

            boolean written = writeThumbnailAtomically(outFile, thumbnail);
            if (written) {
                MEM_CACHE.put(key, thumbnail);
                try {
                    savedUrlMap.put(key, url);
                    urlMapChanged = true;
                } catch (Exception ignored) {
                    // ignore JSON put error
                }
                downloadedAny = true;
            }
        }

        if (downloadedAny) {
            pruneOldCovers(appCtx);
        }
        if (urlMapChanged) {
            sp.edit().putString(WidgetConstants.KEY_COVER_URL_MAP, savedUrlMap.toString()).apply();
        }
        return downloadedAny;
    }

    private static LinkedHashMap<String, String> extractCoverUrls(JSONObject snapshot) {
        LinkedHashMap<String, String> map = new LinkedHashMap<>();
        collectFromArray(map, snapshot.optJSONArray("releases"));
        collectFromArray(map, snapshot.optJSONArray("catchup"));
        collectFromArray(map, snapshot.optJSONArray("reviews"));
        return map;
    }

    private static void collectFromArray(LinkedHashMap<String, String> map, JSONArray arr) {
        if (arr == null || map.size() >= MAX_PREFETCH_ENTRIES) return;
        for (int i = 0; i < arr.length() && map.size() < MAX_PREFETCH_ENTRIES; i++) {
            JSONObject item = arr.optJSONObject(i);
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
    }

    private static JSONObject loadSavedUrlMap(SharedPreferences sp) {
        String raw = sp.getString(WidgetConstants.KEY_COVER_URL_MAP, null);
        if (raw == null || raw.isEmpty()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(raw);
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    private static Bitmap downloadAndRenderThumbnail(String urlString) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlString);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(7000);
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

            int inSampleSize = 1;
            int halfW = boundsOpts.outWidth / 2;
            int halfH = boundsOpts.outHeight / 2;
            while ((halfH / inSampleSize) >= COVER_H && (halfW / inSampleSize) >= COVER_W) {
                inSampleSize *= 2;
            }

            BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
            decodeOpts.inSampleSize = inSampleSize;
            decodeOpts.inPreferredConfig = Bitmap.Config.RGB_565;
            Bitmap decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, decodeOpts);
            if (decoded == null) {
                return null;
            }

            Bitmap rendered = renderRoundedCenterCrop(decoded);
            if (decoded != rendered && !decoded.isRecycled()) {
                decoded.recycle();
            }
            return rendered;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static Bitmap renderRoundedCenterCrop(Bitmap source) {
        Bitmap output = Bitmap.createBitmap(COVER_W, COVER_H, Bitmap.Config.RGB_565);
        Canvas canvas = new Canvas(output);
        canvas.drawColor(WidgetConstants.COLOR_CARD_BG);

        Path clipPath = new Path();
        clipPath.addRoundRect(
            new RectF(0f, 0f, COVER_W, COVER_H),
            CORNER_RADIUS_PX,
            CORNER_RADIUS_PX,
            Path.Direction.CW
        );
        canvas.clipPath(clipPath);

        int srcW = source.getWidth();
        int srcH = source.getHeight();
        float srcAspect = (float) srcW / (float) Math.max(1, srcH);
        float dstAspect = (float) COVER_W / (float) COVER_H;

        Rect srcRect;
        if (srcAspect > dstAspect) {
            int cropW = Math.max(1, Math.round(srcH * dstAspect));
            int left = Math.max(0, (srcW - cropW) / 2);
            srcRect = new Rect(left, 0, Math.min(srcW, left + cropW), srcH);
        } else {
            int cropH = Math.max(1, Math.round(srcW / dstAspect));
            int top = Math.max(0, (srcH - cropH) / 2);
            srcRect = new Rect(0, top, srcW, Math.min(srcH, top + cropH));
        }

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        canvas.drawBitmap(source, srcRect, new RectF(0f, 0f, COVER_W, COVER_H), paint);
        return output;
    }

    private static boolean writeThumbnailAtomically(File target, Bitmap bitmap) {
        synchronized (DISK_LOCK) {
            File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 85, fos)) {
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
