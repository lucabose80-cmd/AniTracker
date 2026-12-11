import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { auth } from "@/lib/firebase";
import { isNativeApp } from "@/lib/platform";
import { useAppStore } from "@/lib/store";
import { toast } from "@/lib/ui-feedback";
import { getAniListTitle, type AniListMedia } from "@/types/anilist";
import type {
  ActivityFeed,
  EpisodeFeedback,
  InAppNotification,
  UserProfile,
  UserWork,
} from "@/types/database";
import {
  computeWorkReleaseInfo,
  getZonedDateParts,
  type CalendarOverride,
} from "@/lib/db/calendar";
import type { WorkPauseRecord } from "@/lib/db/pauses";
import { updateEpisodeProgress } from "@/lib/db/works";
import {
  getNativeCachedMediaMany,
  getNativeFsSnapshotData,
  getNativeOutboxJobs,
  getPendingOfflineActivities,
  getPendingOfflineFeedback,
  isOfflinePendingId,
} from "@/lib/nativeOffline";

export type AniPulseWidgetKind = "releases" | "reviews";

export interface AniPulseWidgetStatus {
  releases: number;
  reviews: number;
  total: number;
  pinSupported: boolean;
}

interface PendingWidgetIncrement {
  workId: string;
  userId?: string;
  targetEpisode: number;
  updatedAtMs?: number;
}

interface AniPulseWidgetPluginInterface {
  updateSnapshot(options: { payload: string }): Promise<{ ok: boolean }>;
  clearSnapshot(): Promise<{ ok: boolean }>;
  consumeInitialRoute(): Promise<{ route?: string }>;
  consumePendingIncrements(): Promise<{
    increments?: PendingWidgetIncrement[];
  }>;
  getWidgetStatus(): Promise<AniPulseWidgetStatus>;
  requestPinWidget(options: {
    kind: AniPulseWidgetKind;
  }): Promise<{ supported: boolean; requested: boolean }>;
  addListener(
    eventName: "widgetRoute",
    listenerFunc: (event: { route?: string }) => void
  ): Promise<PluginListenerHandle>;
}

let cachedPlugin: AniPulseWidgetPluginInterface | null = null;

function getWidgetPlugin(): AniPulseWidgetPluginInterface | null {
  if (!isNativeApp()) return null;
  if (!cachedPlugin) {
    cachedPlugin =
      registerPlugin<AniPulseWidgetPluginInterface>("AniPulseWidget");
  }
  return cachedPlugin;
}

let syncDebouncedTimer: ReturnType<typeof setTimeout> | null = null;
let syncIdleCallbackId: number | null = null;
let lastSyncPromise: Promise<boolean> = Promise.resolve(false);
let lastPushedPayloadCore: string | null = null;

export function sanitizeReviewPreview(text?: string | null): string {
  if (!text) return "";
  const cleaned = text
    .replace(/\|\|[\s\S]*?\|\|/g, " [Spoiler] ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= 140) return cleaned;
  return `${cleaned.slice(0, 137).trimEnd()}...`;
}

function formatEpisodeBadgeShort(item: {
  media_type?: "ANIME" | "MANGA";
  episode_num: number;
  episode_end?: number;
  episodes?: number[];
}): string {
  const unit = item.media_type === "MANGA" ? "Kap." : "Folge";
  if (Array.isArray(item.episodes) && item.episodes.length > 1) {
    return `${unit} ${item.episodes.join(", ")}`;
  }
  if (
    typeof item.episode_end === "number" &&
    item.episode_end > item.episode_num
  ) {
    return `${unit} ${item.episode_num}–${item.episode_end}`;
  }
  return `${unit} ${item.episode_num}`;
}

function extractRatingFromText(text?: string): {
  ratingVal: number;
  ratingText: string;
} | null {
  if (!text) return null;
  const matches = Array.from(text.matchAll(/(\d+(?:[.,]\d+)?)\s*\/\s*10/g));
  const last = matches[matches.length - 1];
  if (!last?.[1]) return null;
  const num = Number(last[1].replace(",", "."));
  if (Number.isNaN(num) || num <= 0) return null;
  const ratingText = Number.isInteger(num) ? String(num) : num.toFixed(1);
  return { ratingVal: num, ratingText };
}

function pickCoverUrl(media?: AniListMedia, fallback?: string): string {
  const candidates = [
    fallback,
    media?.coverImage?.medium,
    media?.coverImage?.large,
    media?.coverImage?.extraLarge,
  ];
  for (const raw of candidates) {
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.startsWith("https://")) {
        return trimmed;
      }
    }
  }
  return "";
}

function isSameLocalDay(aMs: number, bMs: number): boolean {
  const tz =
    (typeof Intl !== "undefined" &&
      Intl.DateTimeFormat().resolvedOptions().timeZone) ||
    "Europe/Berlin";
  const a = getZonedDateParts(aMs, tz);
  const b = getZonedDateParts(bMs, tz);
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

async function buildWidgetPayloadParts(uid: string | null): Promise<{
  payload: string;
  payloadCore: string;
}> {
  const accentTheme = useAppStore.getState().accentTheme || "emerald";
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  if (!uid) {
    const coreObj = {
      loggedIn: false,
      userId: "",
      accentTheme,
      releases: [],
      reviews: [],
      catchup: [],
      stats: {
        releasesToday: 0,
        openEpisodes: 0,
        activeWorks: 0,
        unreadNotifications: 0,
        pendingOffline: 0,
      },
    };
    return {
      payloadCore: JSON.stringify(coreObj),
      payload: JSON.stringify({ updatedAtMs: nowMs, ...coreObj }),
    };
  }

  const [
    userWorks,
    calendarOverrides,
    rawPauses,
    feed60,
    feed50,
    allProfiles,
    notifications,
    allEpisodeFeedback,
    outboxJobs,
    pendingActivities,
    pendingFeedback,
  ] = await Promise.all([
    getNativeFsSnapshotData<UserWork[]>(`fs:user_works:${uid}`),
    getNativeFsSnapshotData<Record<string, CalendarOverride>>(
      "fs:calendar_overrides"
    ),
    getNativeFsSnapshotData<Record<string, WorkPauseRecord>>("fs:work_pauses"),
    getNativeFsSnapshotData<ActivityFeed[]>("fs:global_feed:60"),
    getNativeFsSnapshotData<ActivityFeed[]>("fs:global_feed:50"),
    getNativeFsSnapshotData<UserProfile[]>("fs:all_profiles"),
    getNativeFsSnapshotData<InAppNotification[]>(`fs:notifications:${uid}`),
    getNativeFsSnapshotData<EpisodeFeedback[]>("fs:all_episode_feedback:300"),
    getNativeOutboxJobs(),
    getPendingOfflineActivities(),
    getPendingOfflineFeedback(),
  ]);

  const safeWorks = Array.isArray(userWorks) ? userWorks : [];
  const safeOverrides = calendarOverrides || {};
  const nowIso = new Date(nowMs).toISOString();
  const pausedWorksMap: Record<string, WorkPauseRecord> = {};
  if (rawPauses && typeof rawPauses === "object") {
    for (const [wid, rec] of Object.entries(rawPauses)) {
      if (rec?.paused && rec.paused_until && rec.paused_until > nowIso) {
        pausedWorksMap[wid] = rec;
      }
    }
  }

  // Merge pending offline activities + cached feed slices deduplicated by activity_id
  const mergedFeedById = new Map<string, ActivityFeed>();
  for (const act of pendingActivities) {
    if (act?.activity_id) {
      mergedFeedById.set(act.activity_id, act);
    }
  }
  if (Array.isArray(feed60)) {
    for (const act of feed60) {
      if (act?.activity_id && !mergedFeedById.has(act.activity_id)) {
        mergedFeedById.set(act.activity_id, act);
      }
    }
  }
  if (Array.isArray(feed50)) {
    for (const act of feed50) {
      if (act?.activity_id && !mergedFeedById.has(act.activity_id)) {
        mergedFeedById.set(act.activity_id, act);
      }
    }
  }

  const combinedFeed = Array.from(mergedFeedById.values()).filter(
    (act) => act.action_type === "REVIEW_LIST" || act.action_type === "RATING"
  );
  const seenFeedActivityIds = new Set(combinedFeed.map((a) => a.activity_id));

  // Deduplicate standalone episode_feedback (exclude items belonging to already-represented REVIEW_LIST activities)
  const standaloneFeedbackById = new Map<string, EpisodeFeedback>();
  for (const fb of [
    ...pendingFeedback,
    ...(Array.isArray(allEpisodeFeedback) ? allEpisodeFeedback : []),
  ]) {
    if (!fb?.feedback_id || standaloneFeedbackById.has(fb.feedback_id)) {
      continue;
    }
    if (fb.activity_id && seenFeedActivityIds.has(fb.activity_id)) {
      continue;
    }
    standaloneFeedbackById.set(fb.feedback_id, fb);
  }
  const standaloneFeedback = Array.from(standaloneFeedbackById.values());

  // Gather all media IDs referenced by user works, feed activities, and standalone feedback
  const mediaIdSet = new Set<number>();
  safeWorks.forEach((w) => {
    const id = parseInt(w.work_id, 10);
    if (!Number.isNaN(id) && id > 0) mediaIdSet.add(id);
  });
  combinedFeed.forEach((act) => {
    if (act.work_id) {
      const id = parseInt(act.work_id, 10);
      if (!Number.isNaN(id) && id > 0) mediaIdSet.add(id);
    }
    act.review_items?.forEach((it) => {
      const id = parseInt(it.work_id, 10);
      if (!Number.isNaN(id) && id > 0) mediaIdSet.add(id);
    });
  });
  standaloneFeedback.forEach((fb) => {
    if (fb.work_id) {
      const id = parseInt(fb.work_id, 10);
      if (!Number.isNaN(id) && id > 0) mediaIdSet.add(id);
    }
  });

  const cachedMediaList = await getNativeCachedMediaMany(
    Array.from(mediaIdSet)
  );
  const mediaMap: Record<string, AniListMedia> = {};
  cachedMediaList.forEach((m) => {
    mediaMap[m.id.toString()] = m;
  });

  const profileMap: Record<string, UserProfile> = {};
  if (Array.isArray(allProfiles)) {
    allProfiles.forEach((p) => {
      if (p?.uid) profileMap[p.uid] = p;
    });
  }

  // 1. Build Releases & Catchup & Stats from active works
  const maxHorizonSec = nowSec + 14 * 86400;
  const activeWorks = safeWorks.filter((w) => w.status === "CURRENT");
  const releases: Array<{
    workId: string;
    title: string;
    mediaType: "ANIME" | "MANGA";
    coverUrl: string;
    episodeNumber: number;
    currentEpisode: number;
    availableEpisodes: number;
    maxAllowedProgress: number;
    behindCount: number;
    airingAtSec: number;
    isFlexible: boolean;
    flexibleLabel: string;
    isPaused: boolean;
    isStaggeredDub: boolean;
  }> = [];

  const catchupCandidates: Array<{
    workId: string;
    title: string;
    mediaType: "ANIME" | "MANGA";
    coverUrl: string;
    episodeNumber: number;
    currentEpisode: number;
    availableEpisodes: number;
    maxAllowedProgress: number;
    behindCount: number;
    airingAtSec: number;
    isFlexible: boolean;
    flexibleLabel: string;
    isPaused: boolean;
    isStaggeredDub: boolean;
    updatedAt: number;
    priorityTier: number;
  }> = [];

  let releasesToday = 0;
  let totalOpenEpisodes = 0;

  for (const w of activeWorks) {
    const media = mediaMap[w.work_id];
    const override = safeOverrides[w.work_id];
    const pauseInfo = pausedWorksMap[w.work_id];
    const currentEp = Number(w.current_episode) || 0;
    const title = media
      ? getAniListTitle(media, `Werk #${w.work_id}`)
      : `Werk #${w.work_id}`;
    const mediaType: "ANIME" | "MANGA" =
      media?.type === "MANGA" ? "MANGA" : "ANIME";
    const coverUrl = pickCoverUrl(media);

    if (media) {
      const info = computeWorkReleaseInfo({
        media,
        override,
        pauseInfo,
        userWork: w,
        nowMs,
      });

      if (info.behindCount > 0) {
        totalOpenEpisodes += info.behindCount;
      }

      const hasUpcomingSchedule = Boolean(
        info.hasSchedule && info.airingAt && info.airingAt <= maxHorizonSec
      );
      const scheduleEpisodeNumber = hasUpcomingSchedule
        ? info.nextEpisodeNumber
        : 0;
      const scheduleAiringAtSec =
        hasUpcomingSchedule && info.airingAt ? info.airingAt : 0;
      const scheduleFlexible = hasUpcomingSchedule ? info.isFlexible : false;
      const scheduleFlexibleLabel = hasUpcomingSchedule
        ? info.flexibleRangeLabel || ""
        : "";

      if (hasUpcomingSchedule && scheduleAiringAtSec > 0) {
        if (isSameLocalDay(scheduleAiringAtSec * 1000, nowMs)) {
          releasesToday += 1;
        }
        releases.push({
          workId: w.work_id,
          title,
          mediaType,
          coverUrl,
          episodeNumber: scheduleEpisodeNumber,
          currentEpisode: currentEp,
          availableEpisodes: info.availableEpisodes,
          maxAllowedProgress: info.maxAllowedProgress ?? -1,
          behindCount: info.behindCount,
          airingAtSec: scheduleAiringAtSec,
          isFlexible: scheduleFlexible,
          flexibleLabel: scheduleFlexibleLabel,
          isPaused: info.isPaused,
          isStaggeredDub: info.isStaggeredDubEnding,
        });
      }

      catchupCandidates.push({
        workId: w.work_id,
        title,
        mediaType,
        coverUrl,
        episodeNumber: scheduleEpisodeNumber,
        currentEpisode: currentEp,
        availableEpisodes: info.availableEpisodes,
        maxAllowedProgress: info.maxAllowedProgress ?? -1,
        behindCount: info.behindCount,
        airingAtSec: scheduleAiringAtSec,
        isFlexible: scheduleFlexible,
        flexibleLabel: scheduleFlexibleLabel,
        isPaused: info.isPaused,
        isStaggeredDub: info.isStaggeredDubEnding,
        updatedAt: Number(w.updated_at) || 0,
        priorityTier: Number(w.priority_tier) || 3,
      });
    } else {
      catchupCandidates.push({
        workId: w.work_id,
        title,
        mediaType,
        coverUrl,
        episodeNumber: 0,
        currentEpisode: currentEp,
        availableEpisodes: 0,
        maxAllowedProgress:
          w.manual_max_episode != null ? Number(w.manual_max_episode) : -1,
        behindCount: 0,
        airingAtSec: 0,
        isFlexible: false,
        flexibleLabel: "",
        isPaused: Boolean(pauseInfo?.paused),
        isStaggeredDub: false,
        updatedAt: Number(w.updated_at) || 0,
        priorityTier: Number(w.priority_tier) || 3,
      });
    }
  }

  releases.sort((a, b) => {
    if (a.airingAtSec !== b.airingAtSec) {
      return a.airingAtSec - b.airingAtSec;
    }
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    return a.workId.localeCompare(b.workId);
  });
  const topReleases = releases.slice(0, 40);

  catchupCandidates.sort((a, b) => {
    if ((a.behindCount > 0) !== (b.behindCount > 0)) {
      return a.behindCount > 0 ? -1 : 1;
    }
    if (a.behindCount !== b.behindCount) {
      return b.behindCount - a.behindCount;
    }
    if (a.priorityTier !== b.priorityTier) {
      return a.priorityTier - b.priorityTier;
    }
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }
    return a.workId.localeCompare(b.workId);
  });
  const topCatchup = catchupCandidates.slice(0, 40);

  // 2. Build unified, complete, strictly chronological Reviews & Feedback entries
  const reviewEntries: Array<{
    entryId: string;
    activityId: string;
    route: string;
    authorName: string;
    isOwn: boolean;
    workId: string;
    workTitle: string;
    mediaType: "ANIME" | "MANGA";
    coverUrl: string;
    episodeLabel: string;
    ratingVal: number;
    ratingText: string;
    text: string;
    timestampMs: number;
    itemIndex: number;
    commentsCount: number;
    isPendingOffline: boolean;
  }> = [];

  for (const act of combinedFeed) {
    const profile = profileMap[act.user_id];
    const isOwn = act.user_id === uid;
    const authorName = isOwn
      ? profile?.username || "Du"
      : profile?.username || "Nutzer";
    const parsedTs = Date.parse(act.timestamp);
    const timestampMs = Number.isNaN(parsedTs) ? 0 : parsedTs;
    const isPending = isOfflinePendingId(act.activity_id);
    const commentsCount =
      typeof act.comments_count === "number" ? act.comments_count : 0;

    if (
      act.action_type === "REVIEW_LIST" &&
      Array.isArray(act.review_items) &&
      act.review_items.length > 0
    ) {
      for (let idx = 0; idx < act.review_items.length; idx++) {
        const item = act.review_items[idx];
        const media = mediaMap[item.work_id];
        const workTitle =
          item.work_title ||
          (media ? getAniListTitle(media, `Werk #${item.work_id}`) : "");
        const mediaType: "ANIME" | "MANGA" =
          item.media_type === "MANGA"
            ? "MANGA"
            : item.media_type === "ANIME"
            ? "ANIME"
            : media?.type === "MANGA"
            ? "MANGA"
            : "ANIME";
        const episodeLabel = formatEpisodeBadgeShort({
          ...item,
          media_type: mediaType,
        });
        const ratingVal =
          typeof item.rating === "number" ? item.rating : -1;
        const ratingText = ratingVal > 0 ? String(ratingVal) : "";
        const rawPreview = item.text?.trim()
          ? item.text
          : act.text || "";

        reviewEntries.push({
          entryId: `${act.activity_id}:${idx}`,
          activityId: act.activity_id,
          route: `/?activity_id=${encodeURIComponent(act.activity_id)}`,
          authorName,
          isOwn,
          workId: item.work_id || "",
          workTitle,
          mediaType,
          coverUrl: pickCoverUrl(media, item.work_cover),
          episodeLabel,
          ratingVal,
          ratingText,
          text: sanitizeReviewPreview(rawPreview),
          timestampMs,
          itemIndex: idx,
          commentsCount,
          isPendingOffline: isPending,
        });
      }
      continue;
    }

    if (act.action_type === "RATING") {
      const media = act.work_id ? mediaMap[act.work_id] : undefined;
      const workTitle = media
        ? getAniListTitle(media, `Werk #${act.work_id}`)
        : act.work_id
        ? `Werk #${act.work_id}`
        : "Bewertung";
      const mediaType: "ANIME" | "MANGA" =
        media?.type === "MANGA" ? "MANGA" : "ANIME";
      const parsedRating = extractRatingFromText(act.text);
      const previewRaw = act.details?.trim() ? act.details : act.text || "";

      reviewEntries.push({
        entryId: `${act.activity_id}:rating`,
        activityId: act.activity_id,
        route: `/?activity_id=${encodeURIComponent(act.activity_id)}`,
        authorName,
        isOwn,
        workId: act.work_id || "",
        workTitle,
        mediaType,
        coverUrl: pickCoverUrl(media),
        episodeLabel: "Bewertung",
        ratingVal: parsedRating ? parsedRating.ratingVal : -1,
        ratingText: parsedRating ? parsedRating.ratingText : "",
        text: sanitizeReviewPreview(previewRaw),
        timestampMs,
        itemIndex: 0,
        commentsCount,
        isPendingOffline: isPending,
      });
    }
  }

  for (const fb of standaloneFeedback) {
    const profile = profileMap[fb.user_id];
    const isOwn = fb.user_id === uid;
    const authorName = isOwn
      ? profile?.username || "Du"
      : profile?.username || "Nutzer";
    const parsedTs = Date.parse(fb.timestamp);
    const timestampMs = Number.isNaN(parsedTs) ? 0 : parsedTs;
    const media = fb.work_id ? mediaMap[fb.work_id] : undefined;
    const mediaType: "ANIME" | "MANGA" =
      fb.media_type === "MANGA"
        ? "MANGA"
        : media?.type === "MANGA"
        ? "MANGA"
        : "ANIME";
    const workTitle = media
      ? getAniListTitle(media, `Werk #${fb.work_id}`)
      : fb.work_id
      ? `Werk #${fb.work_id}`
      : "Feedback";
    const ratingVal = typeof fb.rating === "number" ? fb.rating : -1;
    const ratingText = ratingVal > 0 ? String(ratingVal) : "";

    reviewEntries.push({
      entryId: `fb:${fb.feedback_id}`,
      activityId: fb.activity_id || "",
      route: fb.work_id ? `/work?id=${encodeURIComponent(fb.work_id)}` : "/",
      authorName,
      isOwn,
      workId: fb.work_id || "",
      workTitle,
      mediaType,
      coverUrl: pickCoverUrl(media),
      episodeLabel: formatEpisodeBadgeShort({
        media_type: mediaType,
        episode_num: fb.episode_num,
        episode_end: fb.episode_end,
        episodes: fb.episodes,
      }),
      ratingVal,
      ratingText,
      text: sanitizeReviewPreview(fb.text || ""),
      timestampMs,
      itemIndex: 0,
      commentsCount: 0,
      isPendingOffline: isOfflinePendingId(fb.feedback_id),
    });
  }

  reviewEntries.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) {
      return b.timestampMs - a.timestampMs;
    }
    if (a.activityId && a.activityId === b.activityId) {
      if (a.itemIndex !== b.itemIndex) {
        return a.itemIndex - b.itemIndex;
      }
    }
    return a.entryId.localeCompare(b.entryId);
  });
  const topReviews = reviewEntries.slice(0, 45);

  const unreadNotifications = Array.isArray(notifications)
    ? notifications.filter((n) => !n.read && !n.deleted).length
    : 0;

  const coreObj = {
    loggedIn: true,
    userId: uid,
    accentTheme,
    releases: topReleases,
    reviews: topReviews,
    catchup: topCatchup,
    stats: {
      releasesToday,
      openEpisodes: totalOpenEpisodes,
      activeWorks: activeWorks.length,
      unreadNotifications,
      pendingOffline: outboxJobs.length,
    },
  };

  return {
    payloadCore: JSON.stringify(coreObj),
    payload: JSON.stringify({ updatedAtMs: nowMs, ...coreObj }),
  };
}

export async function syncNativeWidgetsFromCache(
  userId?: string | null,
  options?: { force?: boolean }
): Promise<boolean> {
  const plugin = getWidgetPlugin();
  if (!plugin) return false;

  const task = lastSyncPromise
    .catch(() => false)
    .then(async () => {
      try {
        const uid =
          userId !== undefined ? userId : auth?.currentUser?.uid ?? null;
        const { payload, payloadCore } = await buildWidgetPayloadParts(uid);
        if (!options?.force && payloadCore === lastPushedPayloadCore) {
          return true;
        }
        await plugin.updateSnapshot({ payload });
        lastPushedPayloadCore = payloadCore;
        return true;
      } catch (err) {
        console.warn("Widget sync failed:", err);
        return false;
      }
    });

  lastSyncPromise = task;
  return task;
}

export function syncNativeWidgetsDebounced(userId?: string | null): void {
  if (!isNativeApp() || typeof window === "undefined") return;
  if (syncDebouncedTimer) {
    clearTimeout(syncDebouncedTimer);
    syncDebouncedTimer = null;
  }
  const win = window as Window & {
    requestIdleCallback?: (
      cb: () => void,
      opts?: { timeout?: number }
    ) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (syncIdleCallbackId !== null && typeof win.cancelIdleCallback === "function") {
    win.cancelIdleCallback(syncIdleCallbackId);
    syncIdleCallbackId = null;
  }

  syncDebouncedTimer = setTimeout(() => {
    syncDebouncedTimer = null;
    const run = () => {
      syncIdleCallbackId = null;
      syncNativeWidgetsFromCache(userId).catch(() => {});
    };
    if (typeof win.requestIdleCallback === "function") {
      syncIdleCallbackId = win.requestIdleCallback(run, { timeout: 2000 });
    } else {
      run();
    }
  }, 1500);
}

export async function clearNativeWidgets(): Promise<void> {
  lastPushedPayloadCore = null;
  const plugin = getWidgetPlugin();
  if (!plugin) return;
  try {
    await plugin.clearSnapshot();
  } catch {
    // ignore widget cleanup failures
  }
}

export async function consumePendingWidgetIncrements(
  userId: string
): Promise<number> {
  const plugin = getWidgetPlugin();
  if (!plugin || !userId) return 0;

  try {
    const res = await plugin.consumePendingIncrements();
    const increments = Array.isArray(res?.increments) ? res.increments : [];
    const matching = increments.filter(
      (inc) =>
        inc &&
        typeof inc.workId === "string" &&
        inc.workId.length > 0 &&
        typeof inc.targetEpisode === "number" &&
        inc.targetEpisode >= 0 &&
        (!inc.userId || inc.userId === userId)
    );

    if (matching.length === 0) return 0;

    let applied = 0;
    for (const inc of matching) {
      try {
        await updateEpisodeProgress(userId, inc.workId, inc.targetEpisode);
        applied += 1;
      } catch (err) {
        console.warn(
          `Failed applying widget increment for work ${inc.workId}:`,
          err
        );
      }
    }

    if (applied > 0) {
      useAppStore.getState().triggerReload();
      toast.success(
        applied === 1
          ? "Widget-Fortschritt übernommen (+1)"
          : `${applied} Widget-Fortschritte übernommen`
      );
      await syncNativeWidgetsFromCache(userId, { force: true });
    }

    return applied;
  } catch (err) {
    console.warn("Failed consuming widget increments:", err);
    return 0;
  }
}

export function setupNativeWidgetRouteListener(
  onNavigate: (route: string) => void
): () => void {
  const plugin = getWidgetPlugin();
  if (!plugin) return () => {};

  let disposed = false;
  let listenerHandle: PluginListenerHandle | null = null;
  let lastRoute = "";
  let lastDispatchedAt = 0;

  const dispatchOnce = (raw?: string) => {
    const route = typeof raw === "string" ? raw.trim() : "";
    if (!route || disposed) return;
    const now = Date.now();
    if (route === lastRoute && now - lastDispatchedAt < 350) {
      return;
    }
    lastRoute = route;
    lastDispatchedAt = now;
    onNavigate(route);
  };

  plugin
    .addListener("widgetRoute", (ev) => {
      dispatchOnce(ev?.route);
    })
    .then((handle) => {
      if (disposed) handle.remove().catch(() => {});
      else listenerHandle = handle;
    })
    .catch(() => {});

  plugin
    .consumeInitialRoute()
    .then((res) => {
      dispatchOnce(res?.route);
    })
    .catch(() => {});

  return () => {
    disposed = true;
    listenerHandle?.remove().catch(() => {});
  };
}

export async function getNativeWidgetStatus(): Promise<AniPulseWidgetStatus | null> {
  const plugin = getWidgetPlugin();
  if (!plugin) return null;
  try {
    return await plugin.getWidgetStatus();
  } catch {
    return null;
  }
}

export async function pinNativeWidget(
  kind: AniPulseWidgetKind
): Promise<{ supported: boolean; requested: boolean }> {
  const plugin = getWidgetPlugin();
  if (!plugin) return { supported: false, requested: false };
  return plugin.requestPinWidget({ kind });
}
