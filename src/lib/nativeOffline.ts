import { createStore, get, set, type UseStore } from "idb-keyval";
import { isNativeApp } from "@/lib/platform";
import { useAppStore } from "@/lib/store";
import { toast } from "@/lib/ui-feedback";
import type { AniListMedia } from "@/types/anilist";
import type {
  ActivityFeed,
  EpisodeFeedback,
  ReviewListItem,
  UserProfile,
  UserWork,
} from "@/types/database";

export const NATIVE_OFFLINE_READONLY_MESSAGE =
  "Offline-Lesemodus: Änderungen sind erst wieder mit Internet möglich.";

export const OFFLINE_PENDING_PREFIX = "offline_pending_";

export function isOfflinePendingId(id?: string | null): boolean {
  return Boolean(id && id.startsWith(OFFLINE_PENDING_PREFIX));
}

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

export type NativeWorkPatchKind = "progress" | "status" | "save";

export type NativeOutboxJob =
  | {
      id: string;
      type: "WORK_PATCH";
      userId: string;
      workId: string;
      kind: NativeWorkPatchKind;
      patch: Partial<UserWork>;
      updatedAt: number;
    }
  | {
      id: string;
      type: "CREATE_REVIEW_LIST";
      userId: string;
      title: string;
      items: ReviewListItem[];
      createdAt: string;
    }
  | {
      id: string;
      type: "ADD_SINGLE_FEEDBACK";
      userId: string;
      item: ReviewListItem;
      createdAt: string;
    };

const MEDIA_KEY = "anilist_media_v1";
const QUERY_KEY = "anilist_queries_v1";
const FS_SNAPSHOTS_KEY = "fs_snapshots_v1";
const OUTBOX_KEY = "offline_outbox_v1";
const MAX_PERSISTED_MEDIA = 800;
const MAX_PERSISTED_QUERIES = 120;
const MAX_FS_SNAPSHOTS = 60;
// Copies for a single work or post. All others are needed to open the app offline.
const DETAIL_SNAPSHOT_PREFIXES = [
  "fs:user_work:",
  "fs:calendar_override:",
  "fs:work_episode_feedback:",
  "fs:activity_comments:",
];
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
let outboxJobs: NativeOutboxJob[] = [];
let hydrationPromise: Promise<void> | null = null;
let mediaFlushTimer: ReturnType<typeof setTimeout> | null = null;
let queryFlushTimer: ReturnType<typeof setTimeout> | null = null;
let fsFlushTimer: ReturnType<typeof setTimeout> | null = null;
let lastNativeReadError: string | null = null;

export function getLastNativeReadError(): string | null {
  return lastNativeReadError;
}

const offlineChangeListeners = new Set<() => void>();

export function subscribeNativeOfflineChanges(
  listener: () => void
): () => void {
  if (!isNativeApp()) return () => {};
  offlineChangeListeners.add(listener);
  return () => {
    offlineChangeListeners.delete(listener);
  };
}

function notifyNativeOfflineChanges(): void {
  if (!isNativeApp() || offlineChangeListeners.size === 0) return;
  offlineChangeListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  });
}

function syncPendingCountToStore(): void {
  if (!isNativeApp()) return;
  try {
    useAppStore.getState().setPendingOfflineCount(outboxJobs.length);
  } catch {
    // ignore store init edge cases
  }
}

function ensureHydrated(): Promise<void> {
  if (!isNativeApp()) return Promise.resolve();
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    const store = getOfflineStore();
    if (!store) return;

    try {
      const [storedMedia, storedQueries, storedFs, storedOutbox] =
        await Promise.all([
          get<unknown>(MEDIA_KEY, store).catch(() => undefined),
          get<unknown>(QUERY_KEY, store).catch(() => undefined),
          get<unknown>(FS_SNAPSHOTS_KEY, store).catch(() => undefined),
          get<unknown>(OUTBOX_KEY, store).catch(() => undefined),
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

      if (Array.isArray(storedOutbox)) {
        const loadedJobs: NativeOutboxJob[] = [];
        for (const rawJob of storedOutbox) {
          if (
            rawJob &&
            typeof rawJob === "object" &&
            "id" in rawJob &&
            "type" in rawJob &&
            "userId" in rawJob
          ) {
            loadedJobs.push(rawJob as NativeOutboxJob);
          }
        }
        // Merge safely in case a job was enqueued concurrently before hydration resolved
        const existingIds = new Set(outboxJobs.map((j) => j.id));
        const merged = [
          ...loadedJobs.filter((j) => !existingIds.has(j.id)),
          ...outboxJobs,
        ];
        outboxJobs = merged;
        syncPendingCountToStore();
      }
    } catch {
      // ignore corrupted/unavailable IndexedDB storage
    }
  })();

  return hydrationPromise;
}

function trimByTimestamp<K, V extends { timestamp: number }>(
  map: Map<K, V>,
  maxEntries: number,
  canRemove: (key: K) => boolean = () => true
): void {
  if (map.size <= maxEntries) return;
  const excess = map.size - maxEntries;
  const sorted = Array.from(map.entries())
    .filter(([key]) => canRemove(key))
    .sort((a, b) => a[1].timestamp - b[1].timestamp);
  for (let i = 0; i < Math.min(excess, sorted.length); i++) {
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
      trimByTimestamp(fsMap, MAX_FS_SNAPSHOTS, (key) =>
        DETAIL_SNAPSHOT_PREFIXES.some((prefix) => key.startsWith(prefix))
      );
      scheduleFsFlush();
      notifyNativeOfflineChanges();
    })
    .catch(() => {});
}

/**
 * Re-reads the outbox before using it: the app and the floating review window are
 * two pages with the same storage, so the copy in memory may be outdated.
 */
async function reloadOutbox(): Promise<void> {
  await ensureHydrated();
  const store = getOfflineStore();
  if (!store) return;
  try {
    const stored = await get<unknown>(OUTBOX_KEY, store);
    if (Array.isArray(stored)) outboxJobs = stored as NativeOutboxJob[];
  } catch {
    // keep the copy in memory
  }
}

let localOutboxQueue: Promise<unknown> = Promise.resolve();

/** Runs outbox changes one after another, also across both pages. */
function withOutboxLock<T>(change: () => Promise<T>): Promise<T> {
  const run = async () => {
    await reloadOutbox();
    return change();
  };
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("anipulse-outbox", run) as Promise<T>;
  }
  const next = localOutboxQueue.then(run, run);
  localOutboxQueue = next.catch(() => {});
  return next;
}

/** Takes over newer offline copies that the other page has stored meanwhile. */
export async function mergeStoredNativeSnapshots(): Promise<void> {
  if (!isNativeApp()) return;
  await reloadOutbox();
  syncPendingCountToStore();
  const store = getOfflineStore();
  if (!store) return;
  try {
    const stored = await get<Array<[string, CachedFsEntry]>>(
      FS_SNAPSHOTS_KEY,
      store
    );
    if (!Array.isArray(stored)) return;
    for (const [key, entry] of stored) {
      if ((entry?.timestamp ?? 0) > (fsMap.get(key)?.timestamp ?? -1)) {
        fsMap.set(key, entry);
      }
    }
  } catch {
    // keep the copies in memory
  }
}

async function persistOutboxNow(): Promise<void> {
  syncPendingCountToStore();
  if (!isNativeApp()) return;
  const store = getOfflineStore();
  if (!store) return;
  try {
    await set(OUTBOX_KEY, outboxJobs, store);
  } catch {
    // ignore storage errors
  } finally {
    notifyNativeOfflineChanges();
  }
}

export function patchNativeCachedUserWork(
  userId: string,
  workId: string,
  patch: Partial<UserWork>
): void {
  if (!isNativeApp() || !userId || !workId) return;
  const now = Date.now();
  ensureHydrated()
    .then(() => {
      const listKey = `fs:user_works:${userId}`;
      const listEntry = fsMap.get(listKey);
      if (listEntry && Array.isArray(listEntry.data)) {
        const works = listEntry.data as UserWork[];
        let found = false;
        const updatedList = works.map((w) => {
          if (w.work_id === workId) {
            found = true;
            return { ...w, ...patch, updated_at: patch.updated_at ?? now };
          }
          return w;
        });
        if (found) {
          fsMap.set(listKey, { data: updatedList, timestamp: now });
        }
      }

      const itemKey = `fs:user_work:${userId}:${workId}`;
      const itemEntry = fsMap.get(itemKey);
      if (itemEntry && itemEntry.data && typeof itemEntry.data === "object") {
        fsMap.set(itemKey, {
          data: {
            ...(itemEntry.data as UserWork),
            ...patch,
            updated_at: patch.updated_at ?? now,
          },
          timestamp: now,
        });
      }

      scheduleFsFlush();
      notifyNativeOfflineChanges();
    })
    .catch(() => {});
}

export function patchNativeCachedUserProfile(
  uid: string,
  patch: Partial<UserProfile>
): void {
  if (!isNativeApp() || !uid) return;
  const now = Date.now();
  ensureHydrated()
    .then(() => {
      const key = `fs:user_profile:${uid}`;
      const existing = fsMap.get(key);
      if (existing && existing.data && typeof existing.data === "object") {
        fsMap.set(key, {
          data: {
            ...(existing.data as UserProfile),
            ...patch,
          },
          timestamp: now,
        });
        scheduleFsFlush();
        notifyNativeOfflineChanges();
      }
    })
    .catch(() => {});
}

export function getNativeFsSnapshotTimestamp(cacheKey: string): number | null {
  if (!isNativeApp() || !cacheKey) return null;
  const entry = fsMap.get(cacheKey);
  return entry && typeof entry.timestamp === "number" ? entry.timestamp : null;
}

export async function getNativeFsSnapshotData<T>(
  cacheKey: string
): Promise<T | null> {
  if (!isNativeApp() || !cacheKey) return null;
  await ensureHydrated();
  const entry = fsMap.get(cacheKey);
  return entry !== undefined ? (entry.data as T) : null;
}

export async function refreshNativeOutboxCount(): Promise<number> {
  if (!isNativeApp()) return 0;
  await ensureHydrated();
  syncPendingCountToStore();
  return outboxJobs.length;
}

export async function getNativeOutboxJobs(): Promise<NativeOutboxJob[]> {
  if (!isNativeApp()) return [];
  await reloadOutbox();
  return [...outboxJobs];
}

export async function removeNativeOutboxJob(jobId: string): Promise<boolean> {
  if (!isNativeApp() || !jobId) return false;
  return withOutboxLock(async () => {
    const prevLen = outboxJobs.length;
    outboxJobs = outboxJobs.filter((j) => j.id !== jobId);
    if (outboxJobs.length === prevLen) return false;
    await persistOutboxNow();
    return true;
  });
}

/** Removes a sent entry, unless it was changed again while it was being sent. */
export async function finishNativeOutboxJob(sent: NativeOutboxJob): Promise<void> {
  await withOutboxLock(async () => {
    outboxJobs = outboxJobs.filter(
      (job) =>
        job.id !== sent.id ||
        (job.type === "WORK_PATCH" &&
          sent.type === "WORK_PATCH" &&
          job.updatedAt !== sent.updatedAt)
    );
    await persistOutboxNow();
  });
}

/** Id and time on the server for a waiting review, the same on every attempt. */
export function fixedForPending(job: { id: string; createdAt: string }): {
  id: string;
  timestamp: string;
} {
  return {
    id: job.id.replace(OFFLINE_PENDING_PREFIX, ""),
    timestamp: job.createdAt,
  };
}

export async function enqueueOfflineWorkPatch(
  userId: string,
  workId: string,
  patch: Partial<UserWork>,
  kind: NativeWorkPatchKind
): Promise<void> {
  if (!isNativeApp() || !userId || !workId) return;
  const now = Date.now();
  const jobId = `work_patch:${userId}_${workId}`;
  await withOutboxLock(async () => {
    const existingIdx = outboxJobs.findIndex((j) => j.id === jobId);

    if (existingIdx >= 0 && outboxJobs[existingIdx].type === "WORK_PATCH") {
      const existing = outboxJobs[existingIdx] as Extract<
        NativeOutboxJob,
        { type: "WORK_PATCH" }
      >;
      outboxJobs[existingIdx] = {
        id: jobId,
        type: "WORK_PATCH",
        userId,
        workId,
        kind: existing.kind === kind ? kind : "save",
        patch: { ...existing.patch, ...patch },
        updatedAt: now,
      };
    } else {
      outboxJobs.push({
        id: jobId,
        type: "WORK_PATCH",
        userId,
        workId,
        kind,
        patch: { ...patch },
        updatedAt: now,
      });
    }

    await persistOutboxNow();
  });
  patchNativeCachedUserWork(userId, workId, { ...patch, updated_at: now });
}

function buildPendingActivityFromJob(
  job: Extract<NativeOutboxJob, { type: "CREATE_REVIEW_LIST" }>
): ActivityFeed {
  return {
    activity_id: job.id,
    user_id: job.userId,
    action_type: "REVIEW_LIST",
    text: job.title,
    review_items: job.items,
    work_ids: Array.from(new Set(job.items.map((i) => i.work_id))),
    reactions: {},
    timestamp: job.createdAt,
  };
}

function buildPendingFeedbackFromJob(
  job: Extract<NativeOutboxJob, { type: "ADD_SINGLE_FEEDBACK" }>
): EpisodeFeedback {
  const result: EpisodeFeedback = {
    feedback_id: job.id,
    user_id: job.userId,
    work_id: job.item.work_id,
    episode_num: job.item.episode_num,
    media_type: job.item.media_type,
    text: job.item.text,
    timestamp: job.createdAt,
    reactions: {},
  };
  if (typeof job.item.episode_end === "number") {
    result.episode_end = job.item.episode_end;
  }
  if (Array.isArray(job.item.episodes) && job.item.episodes.length > 0) {
    result.episodes = job.item.episodes;
  }
  if (typeof job.item.rating === "number") {
    result.rating = job.item.rating;
  }
  return result;
}

export async function enqueueOfflineReviewList(
  userId: string,
  title: string,
  items: ReviewListItem[]
): Promise<ActivityFeed> {
  const createdAt = new Date().toISOString();
  const jobId = `${OFFLINE_PENDING_PREFIX}rl_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  const job: Extract<NativeOutboxJob, { type: "CREATE_REVIEW_LIST" }> = {
    id: jobId,
    type: "CREATE_REVIEW_LIST",
    userId,
    title,
    items,
    createdAt,
  };

  if (isNativeApp()) {
    await withOutboxLock(async () => {
      outboxJobs.push(job);
      await persistOutboxNow();
    });
  }

  return buildPendingActivityFromJob(job);
}

export async function enqueueOfflineSingleFeedback(
  userId: string,
  item: ReviewListItem
): Promise<EpisodeFeedback> {
  const createdAt = new Date().toISOString();
  const jobId = `${OFFLINE_PENDING_PREFIX}fb_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  const job: Extract<NativeOutboxJob, { type: "ADD_SINGLE_FEEDBACK" }> = {
    id: jobId,
    type: "ADD_SINGLE_FEEDBACK",
    userId,
    item,
    createdAt,
  };

  if (isNativeApp()) {
    await withOutboxLock(async () => {
      outboxJobs.push(job);
      await persistOutboxNow();
    });
  }

  return buildPendingFeedbackFromJob(job);
}

export async function getPendingOfflineActivities(): Promise<ActivityFeed[]> {
  if (!isNativeApp()) return [];
  await ensureHydrated();
  return outboxJobs
    .filter(
      (j): j is Extract<NativeOutboxJob, { type: "CREATE_REVIEW_LIST" }> =>
        j.type === "CREATE_REVIEW_LIST"
    )
    .map(buildPendingActivityFromJob)
    .reverse();
}

export async function getPendingOfflineFeedback(
  workId?: string
): Promise<EpisodeFeedback[]> {
  if (!isNativeApp()) return [];
  await ensureHydrated();
  const items: EpisodeFeedback[] = [];

  for (let i = outboxJobs.length - 1; i >= 0; i--) {
    const job = outboxJobs[i];
    if (job.type === "ADD_SINGLE_FEEDBACK") {
      if (!workId || job.item.work_id === workId) {
        items.push(buildPendingFeedbackFromJob(job));
      }
    } else if (job.type === "CREATE_REVIEW_LIST") {
      job.items.forEach((revItem, idx) => {
        if (!workId || revItem.work_id === workId) {
          const entry: EpisodeFeedback = {
            feedback_id: `${job.id}_item_${idx}`,
            user_id: job.userId,
            work_id: revItem.work_id,
            episode_num: revItem.episode_num,
            media_type: revItem.media_type,
            text: revItem.text,
            activity_id: job.id,
            timestamp: job.createdAt,
            reactions: {},
          };
          if (typeof revItem.episode_end === "number") {
            entry.episode_end = revItem.episode_end;
          }
          if (Array.isArray(revItem.episodes) && revItem.episodes.length > 0) {
            entry.episodes = revItem.episodes;
          }
          if (typeof revItem.rating === "number") {
            entry.rating = revItem.rating;
          }
          items.push(entry);
        }
      });
    }
  }

  return items;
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
      notifyNativeOfflineChanges();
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
