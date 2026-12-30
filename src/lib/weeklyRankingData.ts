import { fetchAniListAirings, fetchAniListBatch } from "@/lib/anilist";
import {
  CalendarOverride,
  computeWorkReleaseInfo,
  getZonedDateParts,
  parseLocalDate,
  zonedWallTimeToUtcMs,
} from "@/lib/db/calendar";
import { getUserWork } from "@/lib/db/works";
import { isNativeOffline } from "@/lib/nativeOffline";
import {
  buildWeeklyRanking,
  coversEpisode,
  getEpisodesReleasedInWeek,
  isValidRating,
  RankingEntry,
  ReleaseEvent,
  WeekRange,
} from "@/lib/weeklyRanking";
import { AniListMedia } from "@/types/anilist";
import type { EpisodeFeedback, UserWork } from "@/types/database";

const DAY_SEC = 86400;
/** Puffer für Dub-Versatz in Tagen beim Abfragen der Sendetermine. */
const AIRING_PADDING_SEC = 14 * DAY_SEC;

export interface WeeklyRankingItem extends RankingEntry {
  media: AniListMedia;
}

export interface WeeklyRankingData {
  week: WeekRange;
  anime: WeeklyRankingItem[];
  manga: WeeklyRankingItem[];
}

/** Aktuelle Woche ab Montag 0 Uhr deutscher Zeit. */
export function getCurrentWeek(nowMs: number): WeekRange {
  const today = getZonedDateParts(nowMs);
  const monday = new Date(
    Date.UTC(today.year, today.month - 1, today.day - ((today.weekday + 6) % 7))
  );
  return {
    startSec: Math.floor(
      zonedWallTimeToUtcMs(
        monday.getUTCFullYear(),
        monday.getUTCMonth() + 1,
        monday.getUTCDate(),
        0,
        0
      ) / 1000
    ),
    nowSec: Math.floor(nowMs / 1000),
  };
}

function hasCustomSchedule(over?: CalendarOverride): boolean {
  return Boolean(
    over &&
      (over.airingAt !== undefined ||
        over.weeklyDay !== undefined ||
        over.flexibleDayRange !== undefined)
  );
}

/** Releases aus dem eigenen Rhythmus im Kalender, der den Stand automatisch hochzählt. */
function getCustomReleases(
  media: AniListMedia,
  over: CalendarOverride | undefined,
  nowMs: number
): ReleaseEvent[] {
  if (!over || over.manualAvailableEps == null) return [];
  let available = Number(over.manualAvailableEps);
  const intervalSec =
    Math.max(1, Number(over.releaseFrequency) || 1) * 7 * DAY_SEC;

  let lastReleaseSec = Number(over.lastIncrementedAt) || 0;
  if (lastReleaseSec > 0) {
    // Der Zähler läuft bis zu 4 Stunden nach: Sonntagabend gehört noch zur alten Woche
    const parts = getZonedDateParts(lastReleaseSec * 1000);
    const targetDay = over.flexibleDayRange?.minDay ?? over.weeklyDay;
    if (targetDay === 0 && parts.weekday === 1 && parts.hour < 4) {
      lastReleaseSec -= 4 * 3600;
    }
  } else if (hasCustomSchedule(over)) {
    // Rhythmus frisch eingestellt, noch nie hochgezählt: letzter Termin davor
    const next = computeWorkReleaseInfo({ media, override: over, nowMs });
    const start = parseLocalDate(over.startDate);
    const previousSec = (next.airingAt ?? 0) - intervalSec;
    if (previousSec * 1000 >= (start?.getTime() ?? 0)) {
      lastReleaseSec = previousSec;
      available = next.availableEpisodes;
    }
  }
  if (lastReleaseSec <= 0) return [];

  return [0, 1, 2].map((back) => ({
    episode: available - back,
    at: lastReleaseSec - back * intervalSec,
  }));
}

/** Folgen, die laut Kalenderberechnung seit Wochenbeginn dazugekommen sind. */
function getComputedEpisodes(
  media: AniListMedia,
  override: CalendarOverride | undefined,
  userWork: UserWork | null,
  week: WeekRange
): number[] {
  const availableAt = (sec: number) =>
    computeWorkReleaseInfo({
      media,
      override,
      userWork: userWork
        ? {
            synchro_offset_episodes: userWork.synchro_offset_episodes,
            sync_offset_days: userWork.sync_offset_days,
          }
        : null,
      nowMs: sec * 1000,
    }).availableEpisodes;
  const before = availableAt(week.startSec - 1);
  const now = availableAt(week.nowSec);
  const episodes: number[] = [];
  for (let ep = Math.max(before, now - 10) + 1; ep <= now; ep++) {
    episodes.push(ep);
  }
  return episodes;
}

export async function loadWeeklyRanking(
  feedback: EpisodeFeedback[],
  overrides: Record<string, CalendarOverride>,
  nowMs: number = Date.now()
): Promise<WeeklyRankingData> {
  const week = getCurrentWeek(nowMs);
  const rated = feedback.filter((fb) => isValidRating(fb.rating));
  const ids = [...new Set(rated.map((fb) => parseInt(fb.work_id, 10)))];
  const mediaById = new Map<string, AniListMedia>();
  (await fetchAniListBatch(ids)).forEach((m) =>
    mediaById.set(m.id.toString(), m)
  );

  // 1. Releases je Werk: eigener Rhythmus zuerst, sonst Sendetermine von AniList
  const releasesByWork = new Map<string, ReleaseEvent[]>();
  const airingIds: number[] = [];
  for (const [workId, media] of mediaById) {
    const over = overrides[workId];
    const custom = getCustomReleases(media, over, nowMs);
    releasesByWork.set(workId, custom);
    if (media.type === "ANIME" && custom.length === 0) {
      airingIds.push(media.id);
    }
  }
  const airings = await fetchAniListAirings(
    airingIds,
    week.startSec - AIRING_PADDING_SEC,
    week.startSec + 7 * DAY_SEC + AIRING_PADDING_SEC
  );
  airings?.forEach((airing) => {
    releasesByWork
      .get(airing.mediaId.toString())
      ?.push({ episode: airing.episode, at: airing.airingAt });
  });
  // Ohne Antwort von AniList oder offline mit veralteten Terminen: selbst berechnen
  const offline = isNativeOffline();
  const computedWorks = new Set(
    airingIds
      .filter(
        (id) =>
          !airings ||
          (offline &&
            !airings.some(
              (a) => a.mediaId === id && a.airingAt >= week.startSec
            ))
      )
      .map(String)
  );
  if (offline) {
    // Eigene Rhythmen zählt offline nur die Kalenderberechnung weiter
    for (const [workId] of mediaById) {
      if (overrides[workId]?.manualAvailableEps != null) {
        computedWorks.add(workId);
      }
    }
  }

  const getSubEpisodes = (workId: string): number[] => {
    const media = mediaById.get(workId);
    if (!media) return [];
    return [
      ...getEpisodesReleasedInWeek(releasesByWork.get(workId) ?? [], week),
      ...(computedWorks.has(workId)
        ? getComputedEpisodes(media, overrides[workId], null, week)
        : []),
    ];
  };

  // 2. Wer eine andere Anime-Folge bewertet hat, schaut vielleicht mit Dub-Versatz
  const weekStartIso = new Date(week.startSec * 1000).toISOString();
  const shiftedKeys = new Set<string>();
  for (const fb of rated) {
    if (
      fb.timestamp >= weekStartIso &&
      mediaById.get(fb.work_id)?.type === "ANIME" &&
      !getSubEpisodes(fb.work_id).some((ep) => coversEpisode(fb, ep))
    ) {
      shiftedKeys.add(`${fb.user_id}|${fb.work_id}`);
    }
  }
  const shiftedEpisodes = new Map<string, number[]>();
  await Promise.all(
    [...shiftedKeys].map(async (key) => {
      const [userId, workId] = key.split("|");
      const media = mediaById.get(workId);
      const userWork = await getUserWork(userId, workId).catch(() => null);
      const shift = {
        episodes: Math.max(0, Number(userWork?.synchro_offset_episodes) || 0),
        days: Number(userWork?.sync_offset_days) || 0,
      };
      if (!media || !userWork || (!shift.episodes && !shift.days)) return;
      const useComputed =
        computedWorks.has(workId) ||
        (media.status === "FINISHED" && shift.episodes > 0);
      shiftedEpisodes.set(key, [
        ...getEpisodesReleasedInWeek(
          releasesByWork.get(workId) ?? [],
          week,
          shift
        ),
        ...(useComputed
          ? getComputedEpisodes(media, overrides[workId], userWork, week)
          : []),
      ]);
    })
  );

  const items = buildWeeklyRanking(rated, (workId, userId) => [
    ...new Set([
      ...getSubEpisodes(workId),
      ...(shiftedEpisodes.get(`${userId}|${workId}`) ?? []),
    ]),
  ]).map((entry) => ({
    ...entry,
    media: mediaById.get(entry.work_id) as AniListMedia,
  }));

  return {
    week,
    anime: items.filter((item) => item.media.type !== "MANGA"),
    manga: items.filter((item) => item.media.type === "MANGA"),
  };
}
