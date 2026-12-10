import { createStore, get, set, type UseStore } from "idb-keyval";
import { isNativeApp } from "@/lib/platform";
import { toast } from "@/lib/ui-feedback";
import type { AniListMedia } from "@/types/anilist";

export const NATIVE_OFFLINE_READONLY_MESSAGE =
  "Offline-Lesemodus: Änderungen sind erst wieder mit Internet möglich.";

export class NativeOfflineReadOnlyError extends Error {
  constructor(message = NATIVE_OFFLINE_READONLY_MESSAGE) {
    super(message);
    this.name = "NativeOfflineReadOnlyError";
  }
}

export function isNativeOffline(): boolean {
  return (
    isNativeApp() &&
    typeof navigator !== "undefined" &&
    navigator.onLine === false
  );
}

let lastOfflineToastAt = 0;
const OFFLINE_TOAST_COOLDOWN_MS = 2500;

export function notifyNativeOfflineReadOnly(actionLabel?: string): void {
  if (!isNativeOffline()) return;
  const now = Date.now();
  if (now - lastOfflineToastAt < OFFLINE_TOAST_COOLDOWN_MS) return;
  lastOfflineToastAt = now;

  toast.info(
    actionLabel
      ? `Offline-Lesemodus: ${actionLabel} ist erst wieder mit Internet möglich.`
      : NATIVE_OFFLINE_READONLY_MESSAGE
  );
}

export function assertNativeOnlineWrite(actionLabel?: string): void {
  if (!isNativeOffline()) return;
  notifyNativeOfflineReadOnly(actionLabel);
  throw new NativeOfflineReadOnlyError(
    actionLabel
      ? `Offline-Lesemodus: ${actionLabel} ist erst wieder mit Internet möglich.`
      : NATIVE_OFFLINE_READONLY_MESSAGE
  );
}

const MEDIA_KEY = "anilist_media_v1";
const QUERY_KEY = "anilist_queries_v1";
const FS_SNAPSHOTS_KEY = "fs_snapshots_v1";
const MAX_PERSISTED_MEDIA = 800;
const MAX_PERSISTED_QUERIES = 120;
const MAX_FS_SNAPSHOTS = 60;
const FLUSH_DEBOUNCE_MS = 400;

interface CachedMediaEntry {
  data: AniListMedia;
  timestamp: number;
}

interface CachedQueryEntry {
  data: unknown;
  timestamp: number;
}

interface CachedFsEntry {
  data: unknown;
  timestamp: number;
}

let offlineStore: UseStore | null = null;
function getOfflineStore(): UseStore | null {
  if (!isNativeApp() || typeof indexedDB === "undefined") return null;
  if (!offlineStore) {
    try {
      offlineStore = createStore("anipulse-native-offline", "kv");
    } catch {
      return null;
    }
  }
  return offlineStore;
}

const mediaMap = new Map<number, CachedMediaEntry>();
const queryMap = new Map<string, CachedQueryEntry>();
const fsMap = new Map<string, CachedFsEntry>();
let hydrationPromise: Promise<void> | null = null;
let mediaFlushTimer: ReturnType<typeof setTimeout> | null = null;
let queryFlushTimer: ReturnType<typeof setTimeout> | null = null;
let fsFlushTimer: ReturnType<typeof setTimeout> | null = null;
let lastNativeReadError: string | null = null;

export function getLastNativeReadError(): string | null {
  return lastNativeReadError;
}

function ensureHydrated(): Promise<void> {
  if (!isNativeApp()) return Promise.resolve();
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    const store = getOfflineStore();
    if (!store) return;

    try {
      const [storedMedia, storedQueries, storedFs] = await Promise.all([
        get<unknown>(MEDIA_KEY, store).catch(() => undefined),
        get<unknown>(QUERY_KEY, store).catch(() => undefined),
        get<unknown>(FS_SNAPSHOTS_KEY, store).catch(() => undefined),
      ]);

      if (Array.isArray(storedMedia)) {
        for (const entry of storedMedia) {
          if (
            Array.isArray(entry) &&
            typeof entry[0] === "number" &&
            entry[1] &&
            typeof entry[1] === "object" &&
            "data" in entry[1]
          ) {
            const val = entry[1] as CachedMediaEntry;
            if (!mediaMap.has(entry[0])) {
              mediaMap.set(entry[0], {
                data: val.data,
                timestamp: typeof val.timestamp === "number" ? val.timestamp : 0,
              });
            }
          }
        }
      }

      if (Array.isArray(storedQueries)) {
        for (const entry of storedQueries) {
          if (
            Array.isArray(entry) &&
            typeof entry[0] === "string" &&
            entry[1] &&
            typeof entry[1] === "object" &&
            "data" in entry[1]
          ) {
            const val = entry[1] as CachedQueryEntry;
            if (!queryMap.has(entry[0])) {
              queryMap.set(entry[0], {
                data: val.data,
                timestamp: typeof val.timestamp === "number" ? val.timestamp : 0,
              });
            }
          }
        }
      }

      if (Array.isArray(storedFs)) {
        for (const entry of storedFs) {
          if (
            Array.isArray(entry) &&
            typeof entry[0] === "string" &&
            entry[1] &&
            typeof entry[1] === "object" &&
            "data" in entry[1]
          ) {
            const val = entry[1] as CachedFsEntry;
            if (!fsMap.has(entry[0])) {
              fsMap.set(entry[0], {
                data: val.data,
                timestamp: typeof val.timestamp === "number" ? val.timestamp : 0,
              });
            }
          }
        }
      }
    } catch {
      // ignore corrupted/unavailable IndexedDB storage
    }
  })();

  return hydrationPromise;
}

function trimByTimestamp<K, V extends { timestamp: number }>(
  map: Map<K, V>,
  maxEntries: number
): void {
  if (map.size <= maxEntries) return;
  const excess = map.size - maxEntries;
  const sorted = Array.from(map.entries()).sort(
    (a, b) => a[1].timestamp - b[1].timestamp
  );
  for (let i = 0; i < excess; i++) {
    map.delete(sorted[i][0]);
  }
}

function scheduleMediaFlush(): void {
  if (!isNativeApp() || mediaFlushTimer) return;
  mediaFlushTimer = setTimeout(() => {
    mediaFlushTimer = null;
    const store = getOfflineStore();
    if (!store) return;
    set(MEDIA_KEY, Array.from(mediaMap.entries()), store).catch(() => {});
  }, FLUSH_DEBOUNCE_MS);
}

function scheduleQueryFlush(): void {
  if (!isNativeApp() || queryFlushTimer) return;
  queryFlushTimer = setTimeout(() => {
    queryFlushTimer = null;
    const store = getOfflineStore();
    if (!store) return;
    set(QUERY_KEY, Array.from(queryMap.entries()), store).catch(() => {});
  }, FLUSH_DEBOUNCE_MS);
}

function scheduleFsFlush(): void {
  if (!isNativeApp() || fsFlushTimer) return;
  fsFlushTimer = setTimeout(() => {
    fsFlushTimer = null;
    const store = getOfflineStore();
    if (!store) return;
    set(FS_SNAPSHOTS_KEY, Array.from(fsMap.entries()), store).catch(() => {});
  }, FLUSH_DEBOUNCE_MS);
}

function setNativeFsSnapshot(cacheKey: string, data: unknown): void {
  if (!isNativeApp() || !cacheKey || data === undefined || data === null) return;
  const now = Date.now();
  ensureHydrated()
    .then(() => {
      fsMap.set(cacheKey, { data, timestamp: now });
      trimByTimestamp(fsMap, MAX_FS_SNAPSHOTS);
      scheduleFsFlush();
    })
    .catch(() => {});
}

export async function withNativeOfflineRead<T>(
  cacheKey: string,
  fetcher: () => Promise<T>,
  emptyFallback: T
): Promise<T> {
  if (!isNativeApp()) {
    return fetcher();
  }

  if (isNativeOffline()) {
    await ensureHydrated();
    const cached = fsMap.get(cacheKey);
    return cached !== undefined ? (cached.data as T) : emptyFallback;
  }

  try {
    const result = await fetcher();
    lastNativeReadError = null;
    if (result !== null && result !== undefined) {
      setNativeFsSnapshot(cacheKey, result);
    }
    return result;
  } catch (err) {
    lastNativeReadError = err instanceof Error ? err.message : String(err);
    await ensureHydrated();
    const cached = fsMap.get(cacheKey);
    if (cached !== undefined) {
      return cached.data as T;
    }
    throw err;
  }
}

export async function getNativeCachedMedia(
  id: number
): Promise<AniListMedia | null> {
  if (!isNativeApp() || !id || Number.isNaN(id)) return null;
  await ensureHydrated();
  return mediaMap.get(id)?.data ?? null;
}

export async function getNativeCachedMediaMany(
  ids: number[]
): Promise<AniListMedia[]> {
  if (!isNativeApp() || ids.length === 0) return [];
  await ensureHydrated();
  const found: AniListMedia[] = [];
  for (const id of ids) {
    const entry = mediaMap.get(id);
    if (entry?.data) {
      found.push(entry.data);
    }
  }
  return found;
}

export function setNativeCachedMediaBatch(items: AniListMedia[]): void {
  if (!isNativeApp() || items.length === 0) return;
  const now = Date.now();
  ensureHydrated()
    .then(() => {
      for (const item of items) {
        if (item && typeof item.id === "number" && item.id > 0) {
          mediaMap.set(item.id, { data: item, timestamp: now });
        }
      }
      trimByTimestamp(mediaMap, MAX_PERSISTED_MEDIA);
      scheduleMediaFlush();
    })
    .catch(() => {});
}

export async function getNativeCachedQuery<T = unknown>(
  cacheKey: string
): Promise<T | null> {
  if (!isNativeApp() || !cacheKey) return null;
  await ensureHydrated();
  const entry = queryMap.get(cacheKey);
  return entry ? (entry.data as T) : null;
}

export function setNativeCachedQuery(cacheKey: string, data: unknown): void {
  if (!isNativeApp() || !cacheKey || data === undefined || data === null) return;
  const now = Date.now();
  ensureHydrated()
    .then(() => {
      queryMap.set(cacheKey, { data, timestamp: now });
      trimByTimestamp(queryMap, MAX_PERSISTED_QUERIES);
      scheduleQueryFlush();
    })
    .catch(() => {});
}
