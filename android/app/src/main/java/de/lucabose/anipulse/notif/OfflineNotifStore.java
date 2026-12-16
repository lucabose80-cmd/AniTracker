package de.lucabose.anipulse.notif;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

public final class OfflineNotifStore {
    private static final Object LOCK = new Object();

    private OfflineNotifStore() {}

    private static SharedPreferences prefs(Context context) {
        return context
            .getApplicationContext()
            .getSharedPreferences(OfflineNotifConstants.PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static JSONArray loadAll(Context context) {
        if (context == null) return new JSONArray();
        synchronized (LOCK) {
            String raw = prefs(context).getString(OfflineNotifConstants.KEY_SCHEDULED_ITEMS_JSON, null);
            if (raw == null || raw.trim().isEmpty()) {
                return new JSONArray();
            }
            try {
                return new JSONArray(raw);
            } catch (Exception ex) {
                return new JSONArray();
            }
        }
    }

    public static void saveAll(Context context, JSONArray items) {
        if (context == null) return;
        JSONArray safe = items != null ? items : new JSONArray();
        synchronized (LOCK) {
            prefs(context)
                .edit()
                .putString(OfflineNotifConstants.KEY_SCHEDULED_ITEMS_JSON, safe.toString())
                .apply();
        }
    }

    public static void upsertItem(Context context, JSONObject newItem) {
        if (context == null || newItem == null) return;
        int id = newItem.optInt("id", 0);
        if (id == 0) return;

        synchronized (LOCK) {
            JSONArray current = loadAll(context);
            JSONArray next = new JSONArray();
            for (int i = 0; i < current.length(); i++) {
                JSONObject item = current.optJSONObject(i);
                if (item != null && item.optInt("id", 0) != id) {
                    next.put(item);
                }
            }
            next.put(newItem);
            saveAll(context, next);
        }
    }

    public static void removeById(Context context, int id) {
        if (context == null || id == 0) return;
        synchronized (LOCK) {
            JSONArray current = loadAll(context);
            JSONArray next = new JSONArray();
            boolean changed = false;
            for (int i = 0; i < current.length(); i++) {
                JSONObject item = current.optJSONObject(i);
                if (item == null) {
                    changed = true;
                    continue;
                }
                if (item.optInt("id", 0) == id) {
                    changed = true;
                    continue;
                }
                next.put(item);
            }
            if (changed) {
                saveAll(context, next);
            }
        }
    }

    /**
     * Replaces all KIND_RELEASE items with newReleaseItems while preserving future
     * non-release items (such as a pending test notification).
     * Returns the previous release notification IDs so their alarms can be cancelled.
     */
    public static List<Integer> replaceReleaseItems(
        Context context,
        JSONArray newReleaseItems,
        long nowMs
    ) {
        List<Integer> previousReleaseIds = new ArrayList<>();
        if (context == null) return previousReleaseIds;

        synchronized (LOCK) {
            JSONArray current = loadAll(context);
            JSONArray next = new JSONArray();

            for (int i = 0; i < current.length(); i++) {
                JSONObject item = current.optJSONObject(i);
                if (item == null) continue;
                int itemId = item.optInt("id", 0);
                String kind = item.optString("kind", OfflineNotifConstants.KIND_RELEASE);
                if (OfflineNotifConstants.KIND_RELEASE.equals(kind)) {
                    if (itemId != 0) {
                        previousReleaseIds.add(itemId);
                    }
                } else if (item.optLong("atMs", 0L) > nowMs - 5000L) {
                    next.put(item);
                }
            }

            if (newReleaseItems != null) {
                for (int i = 0; i < newReleaseItems.length(); i++) {
                    JSONObject item = newReleaseItems.optJSONObject(i);
                    if (item != null && item.optInt("id", 0) != 0) {
                        next.put(item);
                    }
                }
            }

            saveAll(context, next);
        }
        return previousReleaseIds;
    }

    /**
     * Clears all KIND_RELEASE entries (keeping any future test items) and returns their IDs.
     */
    public static List<Integer> clearReleaseItems(Context context) {
        List<Integer> removedIds = new ArrayList<>();
        if (context == null) return removedIds;

        synchronized (LOCK) {
            long nowMs = System.currentTimeMillis();
            JSONArray current = loadAll(context);
            JSONArray next = new JSONArray();

            for (int i = 0; i < current.length(); i++) {
                JSONObject item = current.optJSONObject(i);
                if (item == null) continue;
                int itemId = item.optInt("id", 0);
                String kind = item.optString("kind", OfflineNotifConstants.KIND_RELEASE);
                if (OfflineNotifConstants.KIND_RELEASE.equals(kind)) {
                    if (itemId != 0) {
                        removedIds.add(itemId);
                    }
                } else if (item.optLong("atMs", 0L) > nowMs - 5000L) {
                    next.put(item);
                }
            }

            saveAll(context, next);
        }
        return removedIds;
    }

    /**
     * Returns future KIND_RELEASE entries sorted ascending by atMs, pruning expired rows.
     */
    public static JSONArray getFutureReleaseItems(Context context, long nowMs) {
        JSONArray sortedArr = new JSONArray();
        if (context == null) return sortedArr;

        List<JSONObject> releases = new ArrayList<>();
        synchronized (LOCK) {
            JSONArray current = loadAll(context);
            JSONArray retained = new JSONArray();
            boolean changed = false;

            for (int i = 0; i < current.length(); i++) {
                JSONObject item = current.optJSONObject(i);
                if (item == null) {
                    changed = true;
                    continue;
                }
                long atMs = item.optLong("atMs", 0L);
                if (atMs <= nowMs - 5000L) {
                    changed = true;
                    continue;
                }
                retained.put(item);
                String kind = item.optString("kind", OfflineNotifConstants.KIND_RELEASE);
                if (OfflineNotifConstants.KIND_RELEASE.equals(kind) && atMs > nowMs) {
                    releases.add(item);
                }
            }

            if (changed) {
                saveAll(context, retained);
            }
        }

        Collections.sort(releases, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                return Long.compare(a.optLong("atMs", 0L), b.optLong("atMs", 0L));
            }
        });

        for (JSONObject obj : releases) {
            sortedArr.put(obj);
        }
        return sortedArr;
    }

    public static String normalizeNativeRoute(String rawLink) {
        if (rawLink == null) {
            return "/calendar";
        }
        String trimmed = rawLink.trim();
        if (trimmed.isEmpty()) {
            return "/calendar";
        }
        if (trimmed.startsWith("/work/")) {
            String rest = trimmed.substring("/work/".length());
            int slashIdx = rest.indexOf('/');
            String id = slashIdx >= 0 ? rest.substring(0, slashIdx) : rest;
            if (!id.isEmpty()) {
                return "/work?id=" + id;
            }
            return "/calendar";
        }
        return trimmed.startsWith("/") ? trimmed : ("/" + trimmed);
    }
}
