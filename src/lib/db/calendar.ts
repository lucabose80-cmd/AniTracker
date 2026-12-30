import { db, getDocsOnline } from "@/lib/firebase";
import {
  collection,
  doc,
  setDoc,
  getDoc,
  deleteDoc,
  deleteField,
  FieldValue,
} from "firebase/firestore";
import { AniListDate, AniListMedia, getAniListTitle } from "@/types/anilist";
import type { UserWork } from "@/types/database";
import type { WorkPauseRecord } from "@/lib/db/pauses";
import { isNativeApp } from "@/lib/platform";
import {
  assertNativeOnlineWrite,
  getNativeFsSnapshotTimestamp,
  isNativeOffline,
  withNativeOfflineRead,
} from "@/lib/nativeOffline";

export interface CalendarOverride {
  work_id: string;
  airingAt?: number; // Unix timestamp in seconds
  weeklyDay?: number; // 0-6 (0 = Sunday, 1 = Monday, etc.)
  weeklyTime?: string; // "HH:MM"
  releaseFrequency?: number; // 1..52 (weeks)
  manualMaxEpisode?: number; // Global override for missing episode counts
  manualAvailableEps?: number; // Global override for currently released chapters/episodes
  lastIncrementedAt?: number; // Unix timestamp
  previousIncrementedAt?: number; // Unix timestamp of the release before that
  startDate?: string; // YYYY-MM-DD or ISO date string
  rhythmType?: "strict" | "flexible"; // strict = exact weekday, flexible = range
  flexibleDayRange?: {
    minDay: number; // e.g. 4 (Thursday)
    maxDay: number; // e.g. 0 (Sunday)
  };
}

/**
 * Parses a "YYYY-MM-DD" date string in the user's LOCAL timezone (avoids UTC midnight shift).
 */
export function parseLocalDate(dateStr?: string | null): Date | null {
  if (!dateStr) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (dateOnly) {
    const year = parseInt(dateOnly[1], 10);
    const month = parseInt(dateOnly[2], 10) - 1;
    const day = parseInt(dateOnly[3], 10);
    const d = new Date(year, month, day, 0, 0, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function getCalendarOverrides(): Promise<
  Record<string, CalendarOverride>
> {
  if (!db) return {};
  const firestore = db;

  try {
    return await withNativeOfflineRead(
      "fs:calendar_overrides",
      async () => {
        const overridesRef = collection(firestore, "calendar_overrides");
        const snapshot = await getDocsOnline(overridesRef);

        const overrides: Record<string, CalendarOverride> = {};
        snapshot.forEach((docSnap) => {
          const data = (docSnap.data() || {}) as CalendarOverride;
          overrides[data.work_id || docSnap.id] = {
            ...data,
            work_id: data.work_id || docSnap.id,
          };
        });

        return overrides;
      },
      {}
    );
  } catch (error) {
    console.error("Error fetching calendar overrides:", error);
    return {};
  }
}

export async function getCalendarOverrideForWork(
  work_id: string
): Promise<CalendarOverride | null> {
  if (!db || !work_id?.trim()) return null;
  const firestore = db;
  const cleanId = work_id.trim();

  try {
    return await withNativeOfflineRead(
      `fs:calendar_override:${cleanId}`,
      async () => {
        const overrideRef = doc(firestore, "calendar_overrides", cleanId);
        const snap = await getDoc(overrideRef);
        if (!snap.exists()) return null;

        const data = (snap.data() || {}) as CalendarOverride;
        return {
          ...data,
          work_id: data.work_id || snap.id,
        };
      },
      null
    );
  } catch (error) {
    console.error(`Error fetching calendar override for work ${work_id}:`, error);
    return null;
  }
}

export async function setCalendarOverride(
  work_id: string,
  airingAt?: number | null,
  weeklyDay?: number | null,
  weeklyTime?: string | null,
  manualMaxEpisode?: number | null,
  releaseFrequency?: number | null,
  manualAvailableEps?: number | null,
  lastIncrementedAt?: number | null,
  startDate?: string | null,
  rhythmType?: "strict" | "flexible" | null,
  flexibleDayRange?: { minDay: number; maxDay: number } | null
): Promise<void> {
  assertNativeOnlineWrite("Kalender-Änderung");
  if (!db || !work_id?.trim()) return;

  const cleanId = work_id.trim();
  const overrideRef = doc(db, "calendar_overrides", cleanId);
  const data: Record<
    string,
    string | number | { minDay: number; maxDay: number } | FieldValue
  > = { work_id: cleanId };

  if (airingAt !== undefined) {
    data.airingAt = airingAt === null ? deleteField() : airingAt;
  }

  if (weeklyDay !== undefined) {
    if (weeklyDay === null) {
      data.weeklyDay = deleteField();
      data.weeklyTime = deleteField();
      data.releaseFrequency = deleteField();
      data.lastIncrementedAt = deleteField();
    } else {
      data.weeklyDay = weeklyDay;
    }
  }

  if (weeklyTime !== undefined) {
    data.weeklyTime = weeklyTime === null ? deleteField() : weeklyTime;
  }

  if (releaseFrequency !== undefined) {
    data.releaseFrequency =
      releaseFrequency === null ? deleteField() : releaseFrequency;
  }

  if (manualMaxEpisode !== undefined) {
    data.manualMaxEpisode =
      manualMaxEpisode === null ? deleteField() : manualMaxEpisode;
  }

  if (manualAvailableEps !== undefined) {
    data.manualAvailableEps =
      manualAvailableEps === null ? deleteField() : manualAvailableEps;
  }

  if (lastIncrementedAt !== undefined) {
    data.lastIncrementedAt =
      lastIncrementedAt === null ? deleteField() : lastIncrementedAt;
  }

  if (startDate !== undefined) {
    data.startDate = startDate === null ? deleteField() : startDate;
  }

  if (rhythmType !== undefined) {
    data.rhythmType = rhythmType === null ? deleteField() : rhythmType;
  }

  if (flexibleDayRange !== undefined) {
    data.flexibleDayRange =
      flexibleDayRange === null ? deleteField() : flexibleDayRange;
  }

  try {
    await setDoc(overrideRef, data, { merge: true });
  } catch (error) {
    console.error(`Error setting calendar override for work ${work_id}:`, error);
  }
}

export async function clearManualMaxEpisode(work_id: string): Promise<void> {
  assertNativeOnlineWrite("Kalender-Änderung");
  if (!db || !work_id?.trim()) return;
  try {
    const cleanId = work_id.trim();
    const overrideRef = doc(db, "calendar_overrides", cleanId);
    // Always include work_id so Firestore rules pass even if the document does not exist yet
    await setDoc(
      overrideRef,
      { work_id: cleanId, manualMaxEpisode: deleteField() },
      { merge: true }
    );
  } catch (error) {
    console.error(`Error clearing manual max episode for work ${work_id}:`, error);
  }
}

export async function deleteCalendarOverride(work_id: string): Promise<void> {
  assertNativeOnlineWrite("Kalender-Änderung");
  if (!db || !work_id?.trim()) return;
  try {
    const cleanId = work_id.trim();
    const overrideRef = doc(db, "calendar_overrides", cleanId);
    await deleteDoc(overrideRef);
  } catch (error) {
    console.error(`Error deleting calendar override for work ${work_id}:`, error);
  }
}

/**
 * Resets only the release schedule override fields while preserving
 * manualMaxEpisode and manualAvailableEps if set.
 */
export async function resetScheduleOverride(work_id: string): Promise<void> {
  assertNativeOnlineWrite("Kalender-Reset");
  if (!db || !work_id?.trim()) return;
  try {
    const cleanId = work_id.trim();
    const overrideRef = doc(db, "calendar_overrides", cleanId);
    await setDoc(
      overrideRef,
      {
        work_id: cleanId,
        airingAt: deleteField(),
        weeklyDay: deleteField(),
        weeklyTime: deleteField(),
        releaseFrequency: deleteField(),
        lastIncrementedAt: deleteField(),
        startDate: deleteField(),
        rhythmType: deleteField(),
        flexibleDayRange: deleteField(),
      },
      { merge: true }
    );
  } catch (error) {
    console.error(`Error resetting schedule override for work ${work_id}:`, error);
  }
}

export const WEEKDAY_SHORT_NAMES: Record<number, string> = {
  1: "Mo",
  2: "Di",
  3: "Mi",
  4: "Do",
  5: "Fr",
  6: "Sa",
  0: "So",
};

export interface ComputedWorkReleaseInfo {
  hasSchedule: boolean;
  airingAt?: number; // Unix seconds of next expected release
  nextEpisodeNumber: number;
  availableEpisodes: number;
  maxAllowedProgress: number | null;
  behindCount: number;
  isPaused: boolean;
  isIndefinitePause: boolean;
  isAniListHiatus?: boolean;
  pausedUntil?: string;
  pauseLabel?: string;
  pauseReason?: string;
  pauseSourceLabel?: string;
  pauseSourceUrl?: string;
  isFlexible: boolean;
  flexibleRangeLabel?: string; // e.g. "Ca. Do – So"
  frequencyWeeks: number;
  isStaggeredDubEnding: boolean;
  dubRemainingEpisodes: number;
  source: "EXACT_TIMER" | "RECURRING_CUSTOM" | "ANILIST" | "NONE";
}

export const CANONICAL_SCHEDULE_TIMEZONE = "Europe/Berlin";

const WEEKDAY_NAME_TO_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

export function getZonedDateParts(
  utcMs: number,
  timeZone: string = CANONICAL_SCHEDULE_TIMEZONE
): ZonedDateParts {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(utcMs));

    const map: Record<string, string> = {};
    parts.forEach((p) => {
      map[p.type] = p.value;
    });

    const d = new Date(utcMs);
    return {
      year: Number(map.year) || d.getUTCFullYear(),
      month: Number(map.month) || d.getUTCMonth() + 1,
      day: Number(map.day) || d.getUTCDate(),
      weekday: WEEKDAY_NAME_TO_INDEX[map.weekday] ?? d.getUTCDay(),
      hour: (Number(map.hour) || 0) % 24,
      minute: Number(map.minute) || 0,
    };
  } catch {
    const d = new Date(utcMs);
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      weekday: d.getDay(),
      hour: d.getHours(),
      minute: d.getMinutes(),
    };
  }
}

function getTimezoneOffsetMinutesAt(utcMs: number, timeZone: string): number {
  const parts = getZonedDateParts(utcMs, timeZone);
  const zonedAsUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    0,
    0
  );
  const utcMinuteMs = Math.floor(utcMs / 60000) * 60000;
  return Math.round((zonedAsUtcMs - utcMinuteMs) / 60000);
}

export function zonedWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string = CANONICAL_SCHEDULE_TIMEZONE
): number {
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const offset1 = getTimezoneOffsetMinutesAt(naiveUtcMs, timeZone);
  const guess1 = naiveUtcMs - offset1 * 60000;
  const offset2 = getTimezoneOffsetMinutesAt(guess1, timeZone);
  return naiveUtcMs - offset2 * 60000;
}

function getUtcMondayEpochDay(year: number, month: number, day: number): number {
  const utcMs = Date.UTC(year, month - 1, day);
  const dow = new Date(utcMs).getUTCDay();
  const diffToMon = dow === 0 ? 6 : dow - 1;
  return Math.floor(utcMs / 86400000) - diffToMon;
}

function addDaysToCalendarYmd(
  year: number,
  month: number,
  day: number,
  deltaDays: number
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function parseClockTime(timeStr?: string): { hours: number; minutes: number } {
  const [rawH, rawM] = (timeStr || "18:00").split(":").map(Number);
  return {
    hours: Number.isNaN(rawH) ? 18 : rawH,
    minutes: Number.isNaN(rawM) ? 0 : rawM,
  };
}

function computeNextBerlinRecurringSlotSec(params: {
  targetDay: number;
  timeStr?: string;
  freqWeeks: number;
  startDate?: string;
  lastIncrementedAt?: number;
  syncOffsetSec: number;
  fromMs: number;
}): number {
  const {
    targetDay,
    timeStr,
    freqWeeks,
    startDate,
    lastIncrementedAt,
    syncOffsetSec,
    fromMs,
  } = params;
  const { hours, minutes } = parseClockTime(timeStr);
  const shiftedFromMs = fromMs - syncOffsetSec * 1000;
  const shiftedFromSec = Math.floor(shiftedFromMs / 1000);
  const fromParts = getZonedDateParts(shiftedFromMs, CANONICAL_SCHEDULE_TIMEZONE);

  let diffDays = targetDay - fromParts.weekday;
  if (diffDays < 0) diffDays += 7;
  const initYmd = addDaysToCalendarYmd(
    fromParts.year,
    fromParts.month,
    fromParts.day,
    diffDays
  );
  let candidateSec = Math.floor(
    zonedWallTimeToUtcMs(
      initYmd.year,
      initYmd.month,
      initYmd.day,
      hours,
      minutes,
      CANONICAL_SCHEDULE_TIMEZONE
    ) / 1000
  );
  if (candidateSec < shiftedFromSec) {
    const nextYmd = addDaysToCalendarYmd(initYmd.year, initYmd.month, initYmd.day, 7);
    candidateSec = Math.floor(
      zonedWallTimeToUtcMs(
        nextYmd.year,
        nextYmd.month,
        nextYmd.day,
        hours,
        minutes,
        CANONICAL_SCHEDULE_TIMEZONE
      ) / 1000
    );
  }

  let anchorParts: { year: number; month: number; day: number } | null = null;
  let startAnchorSec = 0;

  const trimmedStart = startDate?.trim();
  const dateOnlyMatch = trimmedStart
    ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedStart)
    : null;
  if (dateOnlyMatch) {
    anchorParts = {
      year: parseInt(dateOnlyMatch[1], 10),
      month: parseInt(dateOnlyMatch[2], 10),
      day: parseInt(dateOnlyMatch[3], 10),
    };
    startAnchorSec = Math.floor(
      zonedWallTimeToUtcMs(
        anchorParts.year,
        anchorParts.month,
        anchorParts.day,
        0,
        0,
        CANONICAL_SCHEDULE_TIMEZONE
      ) / 1000
    );
  } else {
    const parsedStart = parseLocalDate(startDate);
    if (parsedStart) {
      startAnchorSec = Math.floor(parsedStart.getTime() / 1000);
      anchorParts = getZonedDateParts(
        parsedStart.getTime(),
        CANONICAL_SCHEDULE_TIMEZONE
      );
    } else if (lastIncrementedAt && lastIncrementedAt > 0) {
      startAnchorSec = lastIncrementedAt;
      anchorParts = getZonedDateParts(
        lastIncrementedAt * 1000,
        CANONICAL_SCHEDULE_TIMEZONE
      );
    }
  }

  if (anchorParts && startAnchorSec > 0 && !Number.isNaN(startAnchorSec)) {
    if (freqWeeks > 1) {
      const startMonday = getUtcMondayEpochDay(
        anchorParts.year,
        anchorParts.month,
        anchorParts.day
      );
      const candParts = getZonedDateParts(
        candidateSec * 1000,
        CANONICAL_SCHEDULE_TIMEZONE
      );
      const candMonday = getUtcMondayEpochDay(
        candParts.year,
        candParts.month,
        candParts.day
      );
      const diffWeeks = Math.round((candMonday - startMonday) / 7);
      let weeksToAdd = 0;
      if (diffWeeks < 0) {
        weeksToAdd = Math.abs(diffWeeks);
      } else {
        const rem = diffWeeks % freqWeeks;
        if (rem !== 0) weeksToAdd = freqWeeks - rem;
      }
      if (weeksToAdd > 0) {
        const shiftedYmd = addDaysToCalendarYmd(
          candParts.year,
          candParts.month,
          candParts.day,
          weeksToAdd * 7
        );
        candidateSec = Math.floor(
          zonedWallTimeToUtcMs(
            shiftedYmd.year,
            shiftedYmd.month,
            shiftedYmd.day,
            hours,
            minutes,
            CANONICAL_SCHEDULE_TIMEZONE
          ) / 1000
        );
      }
    } else if (startAnchorSec > candidateSec) {
      let safety = 0;
      while (candidateSec < startAnchorSec && safety < 260) {
        const cp = getZonedDateParts(
          candidateSec * 1000,
          CANONICAL_SCHEDULE_TIMEZONE
        );
        const nextYmd = addDaysToCalendarYmd(cp.year, cp.month, cp.day, 7);
        candidateSec = Math.floor(
          zonedWallTimeToUtcMs(
            nextYmd.year,
            nextYmd.month,
            nextYmd.day,
            hours,
            minutes,
            CANONICAL_SCHEDULE_TIMEZONE
          ) / 1000
        );
        safety++;
      }
    }
  }

  let finalSec = candidateSec + syncOffsetSec;
  const fromSec = Math.floor(fromMs / 1000);
  if (syncOffsetSec !== 0 && finalSec < fromSec) {
    let safety = 0;
    while (finalSec < fromSec && safety < 260) {
      const baseParts = getZonedDateParts(
        (finalSec - syncOffsetSec) * 1000,
        CANONICAL_SCHEDULE_TIMEZONE
      );
      const steppedYmd = addDaysToCalendarYmd(
        baseParts.year,
        baseParts.month,
        baseParts.day,
        freqWeeks * 7
      );
      finalSec =
        Math.floor(
          zonedWallTimeToUtcMs(
            steppedYmd.year,
            steppedYmd.month,
            steppedYmd.day,
            hours,
            minutes,
            CANONICAL_SCHEDULE_TIMEZONE
          ) / 1000
        ) + syncOffsetSec;
      safety++;
    }
  }

  return finalSec;
}

export interface DeviceTimezoneInfo {
  timeZone: string;
  offsetMinutes: number;
  offsetLabel: string;
  berlinOffsetMinutes: number;
  differsFromBerlin: boolean;
}

export function getDeviceTimezoneInfo(
  nowMs: number = Date.now()
): DeviceTimezoneInfo {
  let timeZone = CANONICAL_SCHEDULE_TIMEZONE;
  try {
    timeZone =
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      CANONICAL_SCHEDULE_TIMEZONE;
  } catch {
    timeZone = CANONICAL_SCHEDULE_TIMEZONE;
  }

  const offsetMinutes = -new Date(nowMs).getTimezoneOffset();
  const berlinOffsetMinutes = getTimezoneOffsetMinutesAt(
    nowMs,
    CANONICAL_SCHEDULE_TIMEZONE
  );
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absMins = Math.abs(offsetMinutes);
  const hrs = Math.floor(absMins / 60);
  const mins = absMins % 60;
  const offsetLabel =
    mins === 0
      ? `UTC${sign}${hrs}`
      : `UTC${sign}${hrs}:${String(mins).padStart(2, "0")}`;

  return {
    timeZone,
    offsetMinutes,
    offsetLabel,
    berlinOffsetMinutes,
    differsFromBerlin: offsetMinutes !== berlinOffsetMinutes,
  };
}

function countOfflineElapsedCustomSlots(params: {
  override: CalendarOverride;
  snapshotAtMs: number;
  nowSec: number;
  intervalSec: number;
  freqWeeks: number;
  syncOffsetSec: number;
  effectiveTargetDay?: number;
  effectiveTimeStr: string;
}): number {
  const {
    override,
    snapshotAtMs,
    nowSec,
    intervalSec,
    freqWeeks,
    syncOffsetSec,
    effectiveTargetDay,
    effectiveTimeStr,
  } = params;

  const snapshotSec = Math.floor(snapshotAtMs / 1000);
  const anchorAfterSec = Math.max(
    snapshotSec,
    Number(override.lastIncrementedAt) || 0
  );
  if (anchorAfterSec >= nowSec) return 0;

  let elapsed = 0;

  if (typeof override.airingAt === "number" && override.airingAt > 0) {
    let slot = override.airingAt + syncOffsetSec;
    const isRecurring =
      (effectiveTargetDay !== undefined && effectiveTargetDay >= 0) ||
      Boolean(override.releaseFrequency && override.releaseFrequency >= 1);

    if (isRecurring) {
      let safety = 0;
      while (slot <= anchorAfterSec && safety < 520) {
        slot += intervalSec;
        safety++;
      }
      while (slot <= nowSec && elapsed < 52) {
        elapsed++;
        slot += intervalSec;
      }
      return elapsed;
    }

    if (slot > anchorAfterSec && slot <= nowSec) {
      return 1;
    }
    return 0;
  }

  if (
    effectiveTargetDay !== undefined &&
    effectiveTargetDay >= 0 &&
    effectiveTargetDay <= 6
  ) {
    let cursorMs = (anchorAfterSec + 1) * 1000;
    while (elapsed < 52) {
      const slotSec = computeNextBerlinRecurringSlotSec({
        targetDay: effectiveTargetDay,
        timeStr: effectiveTimeStr,
        freqWeeks,
        startDate: override.startDate,
        lastIncrementedAt: override.lastIncrementedAt,
        syncOffsetSec,
        fromMs: cursorMs,
      });
      if (slotSec > nowSec) break;
      elapsed++;
      cursorMs = (slotSec + 60) * 1000;
    }
  }

  return elapsed;
}

function getMondayStartOfWeekMs(timestampMs: number): number {
  const d = new Date(timestampMs);
  const day = d.getDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? 6 : day - 1;
  d.setDate(d.getDate() - diffToMonday);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function getAniListEndAnchorSec(
  endDate?: AniListDate | null,
  weeklyTimeStr?: string,
  syncOffsetSec: number = 0
): number | null {
  if (!endDate?.year) return null;
  const { hours, minutes } = parseClockTime(weeklyTimeStr);
  if (isNativeApp()) {
    const utcMs = zonedWallTimeToUtcMs(
      endDate.year,
      endDate.month || 1,
      endDate.day || 1,
      hours,
      minutes,
      CANONICAL_SCHEDULE_TIMEZONE
    );
    if (Number.isNaN(utcMs)) return null;
    return Math.floor(utcMs / 1000) + syncOffsetSec;
  }
  const d = new Date(
    endDate.year,
    (endDate.month || 1) - 1,
    endDate.day || 1,
    hours,
    minutes,
    0,
    0
  );
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor(d.getTime() / 1000) + syncOffsetSec;
}

export function formatPauseStatusLabel(pausedUntilIso?: string): string {
  if (!pausedUntilIso) return "Pausiert";
  if (pausedUntilIso.startsWith("9999")) return "Pausiert (Auf unbestimmte Zeit)";
  try {
    const d = new Date(pausedUntilIso);
    const dayStr = d.toLocaleDateString("de-DE", {
      day: "2-digit",
      month: "2-digit",
    });
    return `Pausiert bis ${dayStr}`;
  } catch {
    return "Pausiert";
  }
}

/**
 * Unified release schedule calculator across Home, Calendar, Library, Review Feed, and Work Detail.
 * Supports:
 * - Weekly & multi-week intervals (1..52 weeks) with startDate or lastIncrementedAt anchor
 * - Exact timer / date (airingAt) with automatic roll-forward if recurring is also set
 * - Approximate / flexible Manga windows (rhythmType === 'flexible', flexibleDayRange)
 * - Active pause suspension (pushes next release beyond paused_until without hiding already-aired eps)
 * - Personal Dub offset (synchro_offset_episodes + sync_offset_days), including staggered Dub endings
 *   after a show finishes Sub airing on AniList and Dub break weeks ("Aussetzen")
 */
export function computeWorkReleaseInfo(params: {
  media?: AniListMedia | null;
  override?: CalendarOverride;
  pauseInfo?: {
    paused: boolean;
    paused_until: string;
    reason?: string;
    source_label?: string;
    source_url?: string;
  } | null;
  userWork?: {
    current_episode?: number;
    status?: string;
    synchro_offset_episodes?: number;
    sync_offset_days?: number;
    manual_max_episode?: number;
    manual_available_eps?: number | null;
  } | null;
  nowMs?: number;
  offlineSnapshotAtMs?: number | null;
}): ComputedWorkReleaseInfo {
  const { media, override, pauseInfo, userWork } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const nowIso = new Date(nowMs).toISOString();
  const isNative = isNativeApp();
  const nativeOffline = isNativeOffline();

  const isAnime = media?.type !== "MANGA";
  const currentEp = Number(userWork?.current_episode) || 0;
  const offset = isAnime
    ? Math.max(0, Number(userWork?.synchro_offset_episodes) || 0)
    : 0;
  const syncOffsetDays = isAnime ? Number(userWork?.sync_offset_days) || 0 : 0;
  const syncOffsetSec = Math.round(syncOffsetDays * 86400);
  const freqWeeks = Math.max(1, Number(override?.releaseFrequency) || 1);
  const intervalSec = freqWeeks * 7 * 86400;

  const isGlobalPaused = Boolean(
    pauseInfo?.paused && pauseInfo.paused_until && pauseInfo.paused_until > nowIso
  );
  const isUserPaused = userWork?.status === "PAUSED";
  const isAniListHiatus = media?.status === "HIATUS";
  const isPaused = isGlobalPaused || isUserPaused || isAniListHiatus;
  const isIndefinitePause =
    (isGlobalPaused && Boolean(pauseInfo?.paused_until?.startsWith("9999"))) ||
    (!isGlobalPaused && (isUserPaused || isAniListHiatus));

  const pauseLabel = isGlobalPaused
    ? formatPauseStatusLabel(pauseInfo?.paused_until)
    : isUserPaused
    ? "Pausiert (Dein Status)"
    : isAniListHiatus
    ? "Hiatus (AniList)"
    : undefined;

  const isFlexible = override?.rhythmType === "flexible";
  let flexibleRangeLabel: string | undefined = undefined;
  if (isFlexible && override?.flexibleDayRange) {
    const minShort = WEEKDAY_SHORT_NAMES[override.flexibleDayRange.minDay] || "Do";
    const maxShort = WEEKDAY_SHORT_NAMES[override.flexibleDayRange.maxDay] || "So";
    flexibleRangeLabel =
      minShort === maxShort ? `Ca. ${minShort}` : `Ca. ${minShort} – ${maxShort}`;
  } else if (isFlexible) {
    flexibleRangeLabel = "Ungefährer Zeitraum";
  }

  const effectiveTargetDay =
    isFlexible && override?.flexibleDayRange?.minDay !== undefined
      ? override.flexibleDayRange.minDay
      : override?.weeklyDay;
  const effectiveTimeStr = override?.weeklyTime || "18:00";

  // 1. Compute total limit (max episodes / chapters)
  let totalLimit: number | null = null;
  if (override?.manualMaxEpisode != null && Number(override.manualMaxEpisode) > 0) {
    totalLimit = Number(override.manualMaxEpisode);
  } else if (
    userWork?.manual_max_episode != null &&
    Number(userWork.manual_max_episode) > 0
  ) {
    totalLimit = Number(userWork.manual_max_episode);
  } else if (media && media.type === "MANGA" && Number(media.chapters) > 0) {
    totalLimit = Number(media.chapters);
  } else if (media && media.type !== "MANGA" && Number(media.episodes) > 0) {
    totalLimit = Number(media.episodes);
  }

  // 2. Compute currently available episodes & staggered Dub state
  let availableEpisodes = 0;
  let isManualAvail = false;
  let hasKnownAvailableLimit = false;
  let isStaggeredDubEnding = false;
  let dubRemainingEpisodes = 0;
  let staggeredDubNextAiringAt: number | undefined = undefined;
  let aniListShiftedNextAiringAt: number | undefined = undefined;
  let aniListNextEpForUser: number | undefined = undefined;

  const computeStaggeredFinishedDub = (finishedTotal: number) => {
    const endAnchorSec =
      getAniListEndAnchorSec(media?.endDate, override?.weeklyTime, syncOffsetSec) ??
      (override?.lastIncrementedAt
        ? override.lastIncrementedAt + syncOffsetSec
        : null);

    if (endAnchorSec !== null) {
      const elapsedSec = nowSec - endAnchorSec;
      const weeksSinceEnd =
        elapsedSec >= 0 ? Math.floor(elapsedSec / intervalSec) : 0;
      const remainingLag = Math.max(0, offset - weeksSinceEnd);
      availableEpisodes = Math.max(0, finishedTotal - remainingLag);
      dubRemainingEpisodes = remainingLag;
      if (remainingLag > 0) {
        isStaggeredDubEnding = true;
        const nextStep = elapsedSec < 0 ? 0 : weeksSinceEnd + 1;
        staggeredDubNextAiringAt = endAnchorSec + nextStep * intervalSec;
      }
    } else {
      // No endDate available on AniList: do not trap user permanently below total
      availableEpisodes = finishedTotal;
    }
    hasKnownAvailableLimit = true;
  };

  if (override?.manualAvailableEps != null) {
    let rawManual = Math.max(0, Number(override.manualAvailableEps));
    if (
      nativeOffline &&
      !isGlobalPaused &&
      !isUserPaused &&
      !isAniListHiatus &&
      media?.status !== "FINISHED" &&
      media?.status !== "CANCELLED" &&
      media?.status !== "NOT_YET_RELEASED"
    ) {
      let snapshotAtMs = params.offlineSnapshotAtMs ?? null;
      if (snapshotAtMs == null && override.work_id) {
        const singleTs = getNativeFsSnapshotTimestamp(
          `fs:calendar_override:${override.work_id}`
        );
        const batchTs = getNativeFsSnapshotTimestamp("fs:calendar_overrides");
        if (singleTs != null && batchTs != null) {
          snapshotAtMs = Math.max(singleTs, batchTs);
        } else {
          snapshotAtMs = singleTs ?? batchTs;
        }
      }
      if (snapshotAtMs != null && snapshotAtMs < nowMs) {
        rawManual += countOfflineElapsedCustomSlots({
          override,
          snapshotAtMs,
          nowSec,
          intervalSec,
          freqWeeks,
          syncOffsetSec: isAnime ? syncOffsetSec : 0,
          effectiveTargetDay,
          effectiveTimeStr,
        });
      }
    }

    isManualAvail = true;
    hasKnownAvailableLimit = true;
    if (
      isAnime &&
      offset > 0 &&
      media?.status === "FINISHED" &&
      totalLimit != null &&
      rawManual >= totalLimit
    ) {
      computeStaggeredFinishedDub(totalLimit);
    } else if (isAnime && offset > 0) {
      availableEpisodes = Math.max(0, rawManual - offset);
    } else {
      availableEpisodes = rawManual;
    }
  } else if (userWork?.manual_available_eps != null) {
    availableEpisodes = Math.max(0, Number(userWork.manual_available_eps));
    isManualAvail = true;
    hasKnownAvailableLimit = true;
  } else if (media?.status === "NOT_YET_RELEASED") {
    availableEpisodes = 0;
    hasKnownAvailableLimit = true;
  } else if (media?.type === "MANGA") {
    if (totalLimit != null) {
      availableEpisodes = totalLimit;
      hasKnownAvailableLimit = true;
    } else {
      availableEpisodes = currentEp;
      hasKnownAvailableLimit = false;
    }
  } else if (media?.status === "RELEASING" && media?.nextAiringEpisode?.episode) {
    const nextEpNum = Number(media.nextAiringEpisode.episode);
    const rawNextAiringAt = Number(media.nextAiringEpisode.airingAt);
    const shiftedNext =
      !Number.isNaN(rawNextAiringAt) && rawNextAiringAt > 0
        ? rawNextAiringAt + syncOffsetSec
        : 0;

    if (shiftedNext > 0) {
      if (shiftedNext <= nowSec) {
        // Stale AniList cache: the shifted episode has already aired
        if (isNative && !isGlobalPaused && !isUserPaused && media.status === "RELEASING") {
          const extraIntervals = Math.min(
            52,
            Math.floor((nowSec - shiftedNext) / intervalSec)
          );
          const subAvailable = nextEpNum + extraIntervals;
          availableEpisodes = Math.max(0, subAvailable - offset);
          aniListNextEpForUser = Math.max(
            1,
            nextEpNum + extraIntervals + 1 - offset
          );
          aniListShiftedNextAiringAt =
            shiftedNext + (extraIntervals + 1) * intervalSec;
        } else {
          const subAvailable = nextEpNum;
          availableEpisodes = Math.max(0, subAvailable - offset);
          aniListNextEpForUser = Math.max(1, nextEpNum + 1 - offset);
          let rolled = shiftedNext;
          while (rolled <= nowSec) rolled += intervalSec;
          aniListShiftedNextAiringAt = rolled;
        }
      } else {
        // If syncOffsetDays pushes the airing date forward across a week boundary,
        // account for any still-pending Dub episode from the previous Sub week
        const pendingIntervals = Math.floor((shiftedNext - nowSec) / intervalSec);
        const subAvailable = Math.max(0, nextEpNum - 1 - pendingIntervals);
        availableEpisodes = Math.max(0, subAvailable - offset);
        aniListNextEpForUser = Math.max(1, nextEpNum - pendingIntervals - offset);
        aniListShiftedNextAiringAt = shiftedNext - pendingIntervals * intervalSec;
      }
    } else {
      availableEpisodes = Math.max(0, nextEpNum - 1 - offset);
      aniListNextEpForUser = Math.max(1, nextEpNum - offset);
    }
    hasKnownAvailableLimit = true;
  } else if (media?.status === "RELEASING") {
    availableEpisodes =
      totalLimit != null ? Math.min(currentEp, totalLimit) : currentEp;
    hasKnownAvailableLimit = totalLimit != null;
  } else if (media?.status === "FINISHED") {
    if (totalLimit != null) {
      if (isAnime && offset > 0) {
        computeStaggeredFinishedDub(totalLimit);
      } else {
        availableEpisodes = totalLimit;
        hasKnownAvailableLimit = true;
      }
    } else {
      availableEpisodes = 0;
      hasKnownAvailableLimit = false;
    }
  }

  if (totalLimit != null && hasKnownAvailableLimit) {
    availableEpisodes = Math.min(availableEpisodes, totalLimit);
  }

  const maxAllowedProgress: number | null = hasKnownAvailableLimit
    ? availableEpisodes
    : totalLimit;

  let nextEpisodeNumber = availableEpisodes + 1;
  if (isStaggeredDubEnding) {
    nextEpisodeNumber = availableEpisodes + 1;
  } else if (!isManualAvail && aniListNextEpForUser !== undefined) {
    nextEpisodeNumber = aniListNextEpForUser;
  }

  // Pausing stops future releases, but should NOT hide already-aired unwatched episodes
  const behindCount =
    userWork?.status === "COMPLETED" || userWork?.status === "DROPPED"
      ? 0
      : Math.max(0, availableEpisodes - currentEp);

  // 3. Compute next airing timestamp (Unix seconds)
  let computedAiringAt: number | undefined = undefined;
  let source: ComputedWorkReleaseInfo["source"] = "NONE";

  // Priority A: Exact custom timer (airingAt)
  if (typeof override?.airingAt === "number" && override.airingAt > 0) {
    const baseAiringAt = override.airingAt + (isAnime ? syncOffsetSec : 0);
    if (baseAiringAt >= nowSec) {
      computedAiringAt = baseAiringAt;
      source = "EXACT_TIMER";
    } else if (effectiveTargetDay !== undefined && effectiveTargetDay >= 0) {
      let rolled = baseAiringAt;
      while (rolled < nowSec) {
        rolled += intervalSec;
      }
      computedAiringAt = rolled;
      source = "RECURRING_CUSTOM";
    } else if (override.releaseFrequency && override.releaseFrequency >= 1) {
      let rolled = baseAiringAt;
      while (rolled < nowSec) {
        rolled += intervalSec;
      }
      computedAiringAt = rolled;
      source = "EXACT_TIMER";
    }
  }

  // Priority B: Recurring weekday / flexible window
  if (
    computedAiringAt === undefined &&
    effectiveTargetDay !== undefined &&
    effectiveTargetDay >= 0 &&
    effectiveTargetDay <= 6
  ) {
    if (isNative) {
      computedAiringAt = computeNextBerlinRecurringSlotSec({
        targetDay: effectiveTargetDay,
        timeStr: effectiveTimeStr,
        freqWeeks,
        startDate: override?.startDate,
        lastIncrementedAt: override?.lastIncrementedAt,
        syncOffsetSec: isAnime ? syncOffsetSec : 0,
        fromMs: nowMs,
      });
      source = "RECURRING_CUSTOM";
    } else {
      const [rawH, rawM] = effectiveTimeStr.split(":").map(Number);
      const hours = Number.isNaN(rawH) ? 18 : rawH;
      const minutes = Number.isNaN(rawM) ? 0 : rawM;

      const candidate = new Date(nowMs);
      candidate.setHours(hours, minutes, 0, 0);
      const currentDay = candidate.getDay();

      let diffDays = effectiveTargetDay - currentDay;
      if (diffDays < 0) diffDays += 7;
      if (diffDays === 0 && candidate.getTime() < nowMs) {
        diffDays += 7;
      }

      candidate.setDate(candidate.getDate() + diffDays);
      let candidateSec = Math.floor(candidate.getTime() / 1000);

      // Anchor calculation for multi-week intervals or future startDate (timezone-safe!)
      const parsedStart = parseLocalDate(override?.startDate);
      const startAnchorSec = parsedStart
        ? Math.floor(parsedStart.getTime() / 1000)
        : override?.lastIncrementedAt || 0;

      if (startAnchorSec > 0 && !Number.isNaN(startAnchorSec)) {
        if (freqWeeks > 1) {
          const startMondayMs = getMondayStartOfWeekMs(startAnchorSec * 1000);
          const compMondayMs = getMondayStartOfWeekMs(candidateSec * 1000);
          const diffWeeks = Math.round(
            (compMondayMs - startMondayMs) / (7 * 24 * 3600 * 1000)
          );

          let weeksToAdd = 0;
          if (diffWeeks < 0) {
            weeksToAdd = Math.abs(diffWeeks);
          } else {
            const remainder = diffWeeks % freqWeeks;
            if (remainder !== 0) {
              weeksToAdd = freqWeeks - remainder;
            }
          }
          candidateSec += weeksToAdd * 7 * 24 * 3600;
        } else if (startAnchorSec > candidateSec) {
          while (candidateSec < startAnchorSec) {
            candidateSec += 7 * 24 * 3600;
          }
        }
      }

      if (isAnime && syncOffsetSec !== 0) {
        candidateSec += syncOffsetSec;
        while (candidateSec < nowSec) {
          candidateSec += intervalSec;
        }
      }

      computedAiringAt = candidateSec;
      source = "RECURRING_CUSTOM";
    }
  }

  // Priority C: AniList nextAiringEpisode fallback (shifted by personal sync_offset_days)
  if (computedAiringAt === undefined && aniListShiftedNextAiringAt !== undefined) {
    computedAiringAt = aniListShiftedNextAiringAt;
    source = "ANILIST";
  } else if (
    computedAiringAt === undefined &&
    typeof media?.nextAiringEpisode?.airingAt === "number"
  ) {
    computedAiringAt = media.nextAiringEpisode.airingAt + (isAnime ? syncOffsetSec : 0);
    source = "ANILIST";
  }

  // Priority D: Staggered Dub ending schedule (after AniList marks Sub FINISHED)
  if (computedAiringAt === undefined && staggeredDubNextAiringAt !== undefined) {
    computedAiringAt = staggeredDubNextAiringAt;
    source = "ANILIST";
  }

  // 4. If paused until a specific date (not indefinite), push the next airing date past paused_until
  if (
    computedAiringAt !== undefined &&
    isGlobalPaused &&
    !isIndefinitePause &&
    pauseInfo?.paused_until
  ) {
    const pauseUntilSec = Math.floor(
      new Date(pauseInfo.paused_until).getTime() / 1000
    );
    if (!Number.isNaN(pauseUntilSec) && pauseUntilSec > computedAiringAt) {
      while (computedAiringAt <= pauseUntilSec) {
        computedAiringAt += intervalSec;
      }
    }
  }

  const isReleaseComplete =
    media?.status === "CANCELLED" ||
    (totalLimit != null && hasKnownAvailableLimit && availableEpisodes >= totalLimit) ||
    (media?.status === "FINISHED" &&
      !isStaggeredDubEnding &&
      (totalLimit == null ||
        (hasKnownAvailableLimit && availableEpisodes >= totalLimit)));

  const hasSchedule = Boolean(
    !isReleaseComplete && computedAiringAt !== undefined && !isIndefinitePause
  );

  return {
    hasSchedule,
    airingAt: hasSchedule ? computedAiringAt : undefined,
    nextEpisodeNumber:
      totalLimit != null
        ? Math.min(nextEpisodeNumber, totalLimit)
        : nextEpisodeNumber,
    availableEpisodes,
    maxAllowedProgress,
    behindCount,
    isPaused,
    isIndefinitePause,
    isAniListHiatus,
    pausedUntil: pauseInfo?.paused_until,
    pauseLabel,
    pauseReason: pauseInfo?.reason,
    pauseSourceLabel: pauseInfo?.source_label,
    pauseSourceUrl: pauseInfo?.source_url,
    isFlexible,
    flexibleRangeLabel,
    frequencyWeeks: freqWeeks,
    isStaggeredDubEnding,
    dubRemainingEpisodes,
    source: hasSchedule ? source : "NONE",
  };
}

/**
 * Pause that skips the next `releases` releases of a work and ends the day before the
 * one after them. Null when no rhythm is known.
 */
export function computeRhythmPause(params: {
  media?: AniListMedia | null;
  override?: CalendarOverride;
  releases: number;
  nowMs?: number;
}): { untilIso: string; resumesAt: number } | null {
  const { media, override, nowMs } = params;
  const releases = Math.max(1, Math.trunc(params.releases));
  const next = computeWorkReleaseInfo({ media, override, nowMs });
  if (!next.hasSchedule || !next.airingAt) return null;

  const until = new Date(next.airingAt * 1000);
  until.setDate(until.getDate() + releases * next.frequencyWeeks * 7 - 1);
  until.setHours(23, 59, 59, 999);
  const untilIso = until.toISOString();

  const after = computeWorkReleaseInfo({
    media,
    override,
    nowMs,
    pauseInfo: { paused: true, paused_until: untilIso },
  });
  return after.airingAt ? { untilIso, resumesAt: after.airingAt } : null;
}

export interface UpcomingReleaseOccurrence {
  workId: string;
  title: string;
  mediaType: "ANIME" | "MANGA";
  episodeNumber: number;
  airingAtSec: number;
  isFlexible: boolean;
  isStaggeredDubEnding: boolean;
}

export function collectUpcomingReleaseOccurrences(params: {
  userWorks: UserWork[];
  aniListDetails: Record<string, AniListMedia>;
  calendarOverrides: Record<string, CalendarOverride>;
  pausedWorksMap: Record<string, WorkPauseRecord>;
  nowMs?: number;
  horizonDays?: number;
  maxPerWork?: number;
  maxTotal?: number;
}): UpcomingReleaseOccurrence[] {
  const {
    userWorks,
    aniListDetails,
    calendarOverrides,
    pausedWorksMap,
    horizonDays = 14,
    maxPerWork = 4,
    maxTotal = 48,
  } = params;

  const nowMs = params.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const minTriggerSec = nowSec + 15;
  const horizonEndSec = nowSec + horizonDays * 86400;
  const results: UpcomingReleaseOccurrence[] = [];

  for (const uWork of userWorks) {
    if (uWork.status !== "CURRENT") continue;
    const media = aniListDetails[uWork.work_id];
    if (!media) continue;

    const override = calendarOverrides[uWork.work_id];
    const pauseInfo = pausedWorksMap[uWork.work_id];
    const first = computeWorkReleaseInfo({
      media,
      override,
      pauseInfo,
      userWork: uWork,
      nowMs,
    });

    if (!first.hasSchedule || !first.airingAt || first.isIndefinitePause) {
      continue;
    }

    let totalLimit: number | null = null;
    if (override?.manualMaxEpisode != null && Number(override.manualMaxEpisode) > 0) {
      totalLimit = Number(override.manualMaxEpisode);
    } else if (
      uWork.manual_max_episode != null &&
      Number(uWork.manual_max_episode) > 0
    ) {
      totalLimit = Number(uWork.manual_max_episode);
    } else if (media.type === "MANGA" && Number(media.chapters) > 0) {
      totalLimit = Number(media.chapters);
    } else if (media.type !== "MANGA" && Number(media.episodes) > 0) {
      totalLimit = Number(media.episodes);
    }

    const mediaType: "ANIME" | "MANGA" =
      media.type === "MANGA" ? "MANGA" : "ANIME";
    const title = getAniListTitle(media, `Werk #${uWork.work_id}`);
    const currentEp = Number(uWork.current_episode) || 0;
    const intervalSec = first.frequencyWeeks * 7 * 86400;

    const hasExplicitRepeat =
      override?.weeklyDay !== undefined ||
      (override?.rhythmType === "flexible" &&
        override?.flexibleDayRange?.minDay !== undefined) ||
      (override?.releaseFrequency !== undefined &&
        Number(override.releaseFrequency) >= 1);
    const canRepeat =
      first.source === "RECURRING_CUSTOM" ||
      first.source === "ANILIST" ||
      (first.source === "EXACT_TIMER" && hasExplicitRepeat);
    const hasRecurringBerlinDay =
      first.source === "RECURRING_CUSTOM" &&
      (override?.weeklyDay !== undefined ||
        override?.flexibleDayRange?.minDay !== undefined);

    const pauseUntilSec =
      pauseInfo?.paused && pauseInfo.paused_until
        ? Math.floor(new Date(pauseInfo.paused_until).getTime() / 1000)
        : null;

    let slotSec = first.airingAt;
    for (let step = 0; step < maxPerWork; step++) {
      if (step > 0) {
        if (!canRepeat) break;
        if (hasRecurringBerlinDay) {
          const nextInfo = computeWorkReleaseInfo({
            media,
            override,
            pauseInfo,
            userWork: uWork,
            nowMs: (slotSec + 60) * 1000,
          });
          if (!nextInfo.hasSchedule || !nextInfo.airingAt) break;
          slotSec = nextInfo.airingAt;
        } else {
          slotSec += intervalSec;
          if (pauseUntilSec != null && !Number.isNaN(pauseUntilSec)) {
            while (slotSec <= pauseUntilSec) {
              slotSec += intervalSec;
            }
          }
        }
      }

      if (slotSec > horizonEndSec) break;
      if (first.isStaggeredDubEnding && step >= first.dubRemainingEpisodes) {
        break;
      }

      const episodeNumber = first.nextEpisodeNumber + step;
      if (totalLimit != null && episodeNumber > totalLimit) break;

      if (slotSec < minTriggerSec) {
        if (!canRepeat) break;
        continue;
      }

      if (
        pauseInfo?.paused &&
        pauseInfo.paused_until &&
        new Date(slotSec * 1000).toISOString() <= pauseInfo.paused_until
      ) {
        if (!canRepeat) break;
        continue;
      }

      if (episodeNumber > currentEp) {
        results.push({
          workId: uWork.work_id,
          title,
          mediaType,
          episodeNumber,
          airingAtSec: slotSec,
          isFlexible: first.isFlexible,
          isStaggeredDubEnding: first.isStaggeredDubEnding,
        });
      }

      if (!canRepeat) break;
    }
  }

  results.sort((a, b) => a.airingAtSec - b.airingAtSec);
  return results.slice(0, maxTotal);
}
