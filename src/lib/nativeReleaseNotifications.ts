import {
  LocalNotifications,
  type LocalNotificationSchema,
  type PendingLocalNotificationSchema,
} from "@capacitor/local-notifications";
import {
  registerPlugin,
  type PermissionState,
  type PluginListenerHandle,
} from "@capacitor/core";
import { auth } from "@/lib/firebase";
import { isNativeApp, normalizeNativeRoute } from "@/lib/platform";
import {
  getNativeCachedMediaMany,
  getNativeFsSnapshotData,
} from "@/lib/nativeOffline";
import {
  collectUpcomingReleaseOccurrences,
  type CalendarOverride,
} from "@/lib/db/calendar";
import type { WorkPauseRecord } from "@/lib/db/pauses";
import { useAppStore } from "@/lib/store";
import { toast } from "@/lib/ui-feedback";
import { getAniListTitle, type AniListMedia } from "@/types/anilist";
import type { UserProfile, UserWork } from "@/types/database";

const LOCAL_RELEASE_NOTIFS_KEY = "anipulse_local_release_notifs_enabled_v1";
const CHANNEL_ID = "anipulse_default";
const TEST_NOTIF_ID = 99_001;
const RELEASE_NOTIF_ID_MIN = 100_000;
const RELEASE_NOTIF_ID_MAX = 999_999_999;

interface NativeOfflineReleaseItemInput {
  id: number;
  title: string;
  body: string;
  atMs: number;
  link: string;
  workId: string;
  episodeNumber: number;
  coverUrl: string;
  kind: "offline_release";
}

interface NativeScheduledReleaseItem {
  id: number;
  title?: string;
  body?: string;
  atMs?: number;
  link?: string;
  workId?: string;
  episodeNumber?: number;
}

interface AniPulseOfflineNotifPluginInterface {
  scheduleReleaseNotifications(options: {
    items: NativeOfflineReleaseItemInput[];
  }): Promise<{ scheduled: number; exact: boolean }>;
  scheduleTestNotification(options: {
    id: number;
    title: string;
    body: string;
    atMs: number;
    link: string;
    workId: string;
    coverUrl: string;
  }): Promise<{ scheduledAtMs: number; exact: boolean; hasCachedCover?: boolean }>;
  cancelReleaseNotifications(): Promise<{ cancelled: number }>;
  getScheduledReleaseNotifications(): Promise<{
    items?: NativeScheduledReleaseItem[];
  }>;
  addListener(
    eventName: "offlineNotificationFired",
    listenerFunc: (event: {
      id?: number;
      title?: string;
      body?: string;
      kind?: string;
      workId?: string;
    }) => void
  ): Promise<PluginListenerHandle>;
}

let cachedOfflineNotifPlugin: AniPulseOfflineNotifPluginInterface | null = null;

function getOfflineNotifPlugin(): AniPulseOfflineNotifPluginInterface | null {
  if (!isNativeApp()) return null;
  if (!cachedOfflineNotifPlugin) {
    cachedOfflineNotifPlugin =
      registerPlugin<AniPulseOfflineNotifPluginInterface>(
        "AniPulseOfflineNotif"
      );
  }
  return cachedOfflineNotifPlugin;
}

export interface SyncReleaseNotificationsInput {
  userId: string;
  userWorks: UserWork[];
  aniListDetails: Record<string, AniListMedia>;
  calendarOverrides: Record<string, CalendarOverride>;
  pausedWorksMap: Record<string, WorkPauseRecord>;
  releasesEnabled?: boolean;
  requestPermissionIfNeeded?: boolean;
}

export interface ScheduledReleasePreview {
  id: number;
  title: string;
  body: string;
  atMs: number;
  workId?: string;
  episodeNumber?: number;
}

export interface NativeReleaseNotificationStatus {
  enabled: boolean;
  permission: PermissionState | "unsupported";
  exactAlarm: PermissionState | "unsupported";
  pendingCount: number;
  nextNotification?: ScheduledReleasePreview;
}

export interface SyncReleaseNotificationsResult {
  scheduled: number;
  permission: PermissionState | "unsupported";
  permissionDenied?: boolean;
}

let syncQueue: Promise<unknown> = Promise.resolve();
let debouncedTimer: ReturnType<typeof setTimeout> | null = null;

function hashString32(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function buildNotificationId(
  workId: string,
  episodeNumber: number,
  usedIds: Set<number>
): number {
  const span = RELEASE_NOTIF_ID_MAX - RELEASE_NOTIF_ID_MIN + 1;
  let id =
    RELEASE_NOTIF_ID_MIN + (hashString32(`${workId}:${episodeNumber}`) % span);
  while (usedIds.has(id)) {
    id = id >= RELEASE_NOTIF_ID_MAX ? RELEASE_NOTIF_ID_MIN : id + 1;
  }
  usedIds.add(id);
  return id;
}

function pickCoverUrl(media?: AniListMedia): string {
  const candidates = [
    media?.coverImage?.large,
    media?.coverImage?.medium,
    media?.coverImage?.extraLarge,
  ];
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.startsWith("https://")) return trimmed;
    if (trimmed.startsWith("http://")) {
      return trimmed.replace(/^http:\/\//, "https://");
    }
  }
  return "";
}

function isLegacyReleaseNotificationItem(
  item: Pick<
    LocalNotificationSchema | PendingLocalNotificationSchema,
    "id" | "extra"
  >
): boolean {
  const extra = item?.extra as Record<string, unknown> | undefined;
  if (extra?.kind === "offline_release") return true;
  return (
    typeof item?.id === "number" &&
    item.id >= RELEASE_NOTIF_ID_MIN &&
    item.id <= RELEASE_NOTIF_ID_MAX
  );
}

function extractLegacyScheduledTimestampMs(
  item: Pick<
    LocalNotificationSchema | PendingLocalNotificationSchema,
    "schedule" | "extra"
  >
): number | null {
  const extra = item?.extra as Record<string, unknown> | undefined;
  if (typeof extra?.airingAtSec === "number" && extra.airingAtSec > 0) {
    return extra.airingAtSec * 1000;
  }
  const rawAt = item?.schedule?.at;
  if (rawAt instanceof Date) {
    const ms = rawAt.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof rawAt === "string" || typeof rawAt === "number") {
    const ms = new Date(rawAt).getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

async function ensureDefaultChannel(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: "AniPulse Benachrichtigungen",
      description: "Neue Folgen, Kapitel, Reviews und Community-Updates",
      importance: 4,
      visibility: 1,
      vibration: true,
    });
  } catch {
    // Channel creation can fail or be a no-op outside Android O+
  }
}

async function cancelLegacyCapacitorReleaseNotifications(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const nowMs = Date.now();
    let legacyItems: Array<
      LocalNotificationSchema | PendingLocalNotificationSchema
    > = [];
    try {
      const res = await LocalNotifications.getAll({ state: "SCHEDULED" });
      legacyItems = (res.notifications || []).filter((n) => {
        if (!isLegacyReleaseNotificationItem(n)) return false;
        const atMs = extractLegacyScheduledTimestampMs(n);
        return atMs === null || atMs > nowMs - 5000;
      });
    } catch {
      const pending = await LocalNotifications.getPending();
      legacyItems = (pending.notifications || []).filter((n) => {
        if (!isLegacyReleaseNotificationItem(n)) return false;
        const atMs = extractLegacyScheduledTimestampMs(n);
        return atMs === null || atMs > nowMs;
      });
    }

    const descriptors = legacyItems
      .map((n) => n.id)
      .filter((id): id is number => typeof id === "number")
      .map((id) => ({ id }));

    if (descriptors.length > 0) {
      await LocalNotifications.cancel({ notifications: descriptors });
    }
  } catch {
    // Ignore cleanup errors for legacy local notifications
  }
}

export function isLocalReleaseNotifsEnabled(): boolean {
  if (!isNativeApp() || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(LOCAL_RELEASE_NOTIFS_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setLocalReleaseNotifsEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      LOCAL_RELEASE_NOTIFS_KEY,
      enabled ? "true" : "false"
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function cancelAllNativeReleaseNotifications(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const plugin = getOfflineNotifPlugin();
    await Promise.allSettled([
      plugin ? plugin.cancelReleaseNotifications() : Promise.resolve(),
      cancelLegacyCapacitorReleaseNotifications(),
    ]);
  } catch (err) {
    console.warn("Failed to cancel native release notifications:", err);
  }
}

export async function getNativeReleaseNotificationStatus(): Promise<NativeReleaseNotificationStatus> {
  if (!isNativeApp()) {
    return {
      enabled: false,
      permission: "unsupported",
      exactAlarm: "unsupported",
      pendingCount: 0,
    };
  }

  let permission: PermissionState = "prompt";
  let exactAlarm: PermissionState = "prompt";
  try {
    const perm = await LocalNotifications.checkPermissions();
    permission = perm.display;
  } catch {
    permission = "denied";
  }
  try {
    const exact = await LocalNotifications.checkExactNotificationSetting();
    exactAlarm = exact.exact_alarm;
  } catch {
    exactAlarm = "denied";
  }

  const nowMs = Date.now();
  let previews: ScheduledReleasePreview[] = [];
  try {
    const plugin = getOfflineNotifPlugin();
    if (plugin) {
      const res = await plugin.getScheduledReleaseNotifications();
      previews = (res.items || [])
        .map((n) => {
          const atMs = typeof n.atMs === "number" ? n.atMs : 0;
          if (!n.id || atMs <= nowMs) return null;
          return {
            id: n.id,
            title: n.title || "AniPulse Release",
            body: n.body || "",
            atMs,
            workId:
              typeof n.workId === "string" && n.workId ? n.workId : undefined,
            episodeNumber:
              typeof n.episodeNumber === "number" && n.episodeNumber > 0
                ? n.episodeNumber
                : undefined,
          } as ScheduledReleasePreview;
        })
        .filter((item): item is ScheduledReleasePreview => item !== null)
        .sort((a, b) => a.atMs - b.atMs);
    }
  } catch {
    previews = [];
  }

  return {
    enabled: isLocalReleaseNotifsEnabled(),
    permission,
    exactAlarm,
    pendingCount: previews.length,
    nextNotification: previews[0],
  };
}

async function runSerializedSync(
  input: SyncReleaseNotificationsInput
): Promise<SyncReleaseNotificationsResult> {
  if (!isNativeApp()) {
    return { scheduled: 0, permission: "unsupported" };
  }

  let accountReleasesEnabled = input.releasesEnabled;
  if (accountReleasesEnabled === undefined) {
    const cachedProfile = await getNativeFsSnapshotData<UserProfile>(
      `fs:user_profile:${input.userId}`
    );
    if (cachedProfile?.notification_settings?.releases === false) {
      accountReleasesEnabled = false;
    }
  }

  if (!isLocalReleaseNotifsEnabled() || accountReleasesEnabled === false) {
    await cancelAllNativeReleaseNotifications();
    const perm = await LocalNotifications.checkPermissions().catch(() => ({
      display: "prompt" as PermissionState,
    }));
    return { scheduled: 0, permission: perm.display };
  }

  let permission: PermissionState = "prompt";
  try {
    const currentPerm = await LocalNotifications.checkPermissions();
    permission = currentPerm.display;
    if (permission !== "granted" && input.requestPermissionIfNeeded) {
      const reqPerm = await LocalNotifications.requestPermissions();
      permission = reqPerm.display;
    }
  } catch {
    permission = "denied";
  }

  if (permission !== "granted") {
    return {
      scheduled: 0,
      permission,
      permissionDenied: true,
    };
  }

  await ensureDefaultChannel();
  await cancelLegacyCapacitorReleaseNotifications();

  const occurrences = collectUpcomingReleaseOccurrences({
    userWorks: input.userWorks,
    aniListDetails: input.aniListDetails,
    calendarOverrides: input.calendarOverrides,
    pausedWorksMap: input.pausedWorksMap,
    horizonDays: 14,
    maxPerWork: 4,
    maxTotal: 48,
  });

  const plugin = getOfflineNotifPlugin();
  if (!plugin) {
    return { scheduled: 0, permission };
  }

  if (occurrences.length === 0) {
    await plugin.cancelReleaseNotifications();
    return { scheduled: 0, permission };
  }

  const usedIds = new Set<number>();
  const items: NativeOfflineReleaseItemInput[] = occurrences.map((occ) => {
    const isManga = occ.mediaType === "MANGA";
    const unitLabel = isManga ? "Kapitel" : "Episode";
    const title = isManga
      ? "Neues Kapitel verfügbar!"
      : occ.isStaggeredDubEnding
        ? "Neue Dub-Folge verfügbar!"
        : "Neue Folge verfügbar!";
    const body = occ.isFlexible
      ? `${unitLabel} ${occ.episodeNumber} von ${occ.title} ist jetzt verfügbar (Ca.-Termin).`
      : `${unitLabel} ${occ.episodeNumber} von ${occ.title} ist jetzt verfügbar.`;

    return {
      id: buildNotificationId(occ.workId, occ.episodeNumber, usedIds),
      title,
      body,
      atMs: occ.airingAtSec * 1000,
      link: `/work/${occ.workId}`,
      workId: occ.workId,
      episodeNumber: occ.episodeNumber,
      coverUrl: pickCoverUrl(input.aniListDetails[occ.workId]),
      kind: "offline_release",
    };
  });

  const res = await plugin.scheduleReleaseNotifications({ items });
  return { scheduled: res?.scheduled ?? items.length, permission };
}

export function syncNativeReleaseNotifications(
  input: SyncReleaseNotificationsInput
): Promise<SyncReleaseNotificationsResult> {
  if (!isNativeApp()) {
    return Promise.resolve({ scheduled: 0, permission: "unsupported" });
  }
  const next = syncQueue
    .catch(() => undefined)
    .then(() => runSerializedSync(input));
  syncQueue = next.catch(() => undefined);
  return next;
}

export async function rescheduleNativeReleaseNotificationsFromCache(
  userId: string,
  options?: {
    requestPermissionIfNeeded?: boolean;
    releasesEnabledOverride?: boolean;
  }
): Promise<SyncReleaseNotificationsResult> {
  if (!isNativeApp() || !userId) {
    return { scheduled: 0, permission: "unsupported" };
  }

  const [userWorks, calendarOverrides, rawPauses, profile] = await Promise.all([
    getNativeFsSnapshotData<UserWork[]>(`fs:user_works:${userId}`),
    getNativeFsSnapshotData<Record<string, CalendarOverride>>(
      "fs:calendar_overrides"
    ),
    getNativeFsSnapshotData<Record<string, WorkPauseRecord>>("fs:work_pauses"),
    getNativeFsSnapshotData<UserProfile>(`fs:user_profile:${userId}`),
  ]);

  if (!Array.isArray(userWorks)) {
    if (options?.requestPermissionIfNeeded) {
      const perm = await LocalNotifications.requestPermissions().catch(() => ({
        display: "denied" as PermissionState,
      }));
      return { scheduled: 0, permission: perm.display };
    }
    const perm = await LocalNotifications.checkPermissions().catch(() => ({
      display: "prompt" as PermissionState,
    }));
    return { scheduled: 0, permission: perm.display };
  }

  const ids = userWorks
    .filter((w) => w.status === "CURRENT")
    .map((w) => parseInt(w.work_id, 10))
    .filter((n) => !Number.isNaN(n) && n > 0);

  const cachedMedia = await getNativeCachedMediaMany(ids);
  const aniListDetails: Record<string, AniListMedia> = {};
  cachedMedia.forEach((m) => {
    aniListDetails[m.id.toString()] = m;
  });

  const nowIso = new Date().toISOString();
  const pausedWorksMap: Record<string, WorkPauseRecord> = {};
  if (rawPauses && typeof rawPauses === "object") {
    for (const [id, rec] of Object.entries(rawPauses)) {
      if (rec?.paused && rec.paused_until && rec.paused_until > nowIso) {
        pausedWorksMap[id] = rec;
      }
    }
  }

  const releasesEnabled =
    options?.releasesEnabledOverride !== undefined
      ? options.releasesEnabledOverride
      : profile?.notification_settings?.releases !== false;

  return syncNativeReleaseNotifications({
    userId,
    userWorks,
    aniListDetails,
    calendarOverrides: calendarOverrides || {},
    pausedWorksMap,
    releasesEnabled,
    requestPermissionIfNeeded: options?.requestPermissionIfNeeded,
  });
}

export function scheduleNativeReleaseNotificationsDebounced(
  userId: string
): void {
  if (!isNativeApp() || !userId || typeof window === "undefined") return;
  if (debouncedTimer) {
    clearTimeout(debouncedTimer);
  }
  debouncedTimer = setTimeout(() => {
    debouncedTimer = null;
    rescheduleNativeReleaseNotificationsFromCache(userId).catch((err) => {
      console.warn("Debounced release notification sync failed:", err);
    });
  }, 600);
}

async function resolveFallbackTestSample(): Promise<{
  workId?: string;
  title?: string;
  coverUrl?: string;
} | null> {
  try {
    const uid = auth?.currentUser?.uid;
    if (!uid) return null;
    const userWorks = await getNativeFsSnapshotData<UserWork[]>(
      `fs:user_works:${uid}`
    );
    if (!Array.isArray(userWorks) || userWorks.length === 0) return null;

    const sortedWorks = [
      ...userWorks.filter((w) => w.status === "CURRENT"),
      ...userWorks.filter((w) => w.status !== "CURRENT"),
    ];
    const ids = sortedWorks
      .slice(0, 20)
      .map((w) => parseInt(w.work_id, 10))
      .filter((n) => !Number.isNaN(n) && n > 0);
    if (ids.length === 0) return null;

    const mediaList = await getNativeCachedMediaMany(ids);
    const byId = new Map<string, AniListMedia>();
    mediaList.forEach((m) => byId.set(String(m.id), m));

    for (const w of sortedWorks) {
      const m = byId.get(String(w.work_id));
      const cover = pickCoverUrl(m);
      if (m && cover) {
        return {
          workId: String(w.work_id),
          title: getAniListTitle(m),
          coverUrl: cover,
        };
      }
    }
  } catch {
    // Ignore fallback lookup errors
  }
  return null;
}

export async function scheduleTestOfflineReleaseNotification(
  delaySeconds: number = 5,
  sample?: {
    workId?: string;
    title?: string;
    coverUrl?: string;
  }
): Promise<{ scheduledAtMs: number; exact: boolean }> {
  if (!isNativeApp()) {
    throw new Error("Nur in der Android-App verfügbar.");
  }

  let perm = await LocalNotifications.checkPermissions();
  if (perm.display !== "granted") {
    perm = await LocalNotifications.requestPermissions();
  }
  if (perm.display !== "granted") {
    throw new Error(
      "Benachrichtigungs-Berechtigung in Android nicht erteilt."
    );
  }

  await ensureDefaultChannel();

  const resolvedSample =
    sample?.workId || sample?.coverUrl
      ? sample
      : (await resolveFallbackTestSample()) || undefined;

  const scheduledAtMs = Date.now() + Math.max(2, delaySeconds) * 1000;
  const plugin = getOfflineNotifPlugin();
  if (!plugin) {
    throw new Error("Offline-Benachrichtigungs-Plugin nicht verfügbar.");
  }

  const body = resolvedSample?.title
    ? `${resolvedSample.title} · Lokale Benachrichtigung mit Cover (funktioniert auch im Flugmodus)!`
    : "Lokale Release-Benachrichtigungen funktionieren (auch im Flugmodus)!";

  const res = await plugin.scheduleTestNotification({
    id: TEST_NOTIF_ID,
    title: "AniPulse Offline-Test",
    body,
    atMs: scheduledAtMs,
    link: resolvedSample?.workId
      ? `/work/${resolvedSample.workId}`
      : "/calendar",
    workId: resolvedSample?.workId || "",
    coverUrl: resolvedSample?.coverUrl || "",
  });

  return {
    scheduledAtMs: res?.scheduledAtMs ?? scheduledAtMs,
    exact: Boolean(res?.exact),
  };
}

export function setupNativeLocalNotificationListeners(
  onNavigate: (route: string) => void
): () => void {
  if (!isNativeApp()) return () => {};

  const handles: PluginListenerHandle[] = [];
  let disposed = false;

  const plugin = getOfflineNotifPlugin();
  if (plugin) {
    plugin
      .addListener("offlineNotificationFired", (notification) => {
        useAppStore.getState().triggerReload();
        const title = notification?.title || "AniPulse";
        const body = notification?.body || "";
        toast.info(body ? `${title}: ${body}` : title);
      })
      .then((h) => {
        if (disposed) h.remove().catch(() => {});
        else handles.push(h);
      })
      .catch(() => {});
  }

  LocalNotifications.addListener(
    "localNotificationReceived",
    (notification) => {
      const extra = notification?.extra as Record<string, unknown> | undefined;
      if (
        extra?.kind === "offline_release" ||
        extra?.kind === "offline_release_test"
      ) {
        useAppStore.getState().triggerReload();
        const title = notification.title || "AniPulse";
        const body = notification.body || "";
        toast.info(body ? `${title}: ${body}` : title);
      }
    }
  )
    .then((h) => {
      if (disposed) h.remove().catch(() => {});
      else handles.push(h);
    })
    .catch(() => {});

  LocalNotifications.addListener(
    "localNotificationActionPerformed",
    (action) => {
      const extra = action?.notification?.extra as
        | Record<string, unknown>
        | undefined;
      const rawLink = typeof extra?.link === "string" ? extra.link : "/";
      onNavigate(normalizeNativeRoute(rawLink));
    }
  )
    .then((h) => {
      if (disposed) h.remove().catch(() => {});
      else handles.push(h);
    })
    .catch(() => {});

  return () => {
    disposed = true;
    handles.forEach((h) => h.remove().catch(() => {}));
  };
}
