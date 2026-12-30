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

/**
 * Die abgeschlossene Vorwoche (Montag bis Sonntag, deutsche Zeit). So bleibt für
 * Kapitel, die erst am Sonntag erscheinen, eine ganze Woche zum Bewerten.
 */
export function getPreviousWeek(nowMs: number): WeekRange {
  const today = getZonedDateParts(nowMs);
  const mondayDay = today.day - ((today.weekday + 6) % 7);
  const startOfDaySec = (day: number) => {
    const date = new Date(Date.UTC(today.year, today.month - 1, day));
    return Math.floor(
      zonedWallTimeToUtcMs(
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        0,
        0
      ) / 1000
    );
  };
  return {
    startSec: startOfDaySec(mondayDay - 7),
    endSec: startOfDaySec(mondayDay) - 1,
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
  const available = Number(over.manualAvailableEps);
  const intervalSec =
    Math.max(1, Number(over.releaseFrequency) || 1) * 7 * DAY_SEC;

  const lastIncrementSec = Number(over.lastIncrementedAt) || 0;
  if (lastIncrementSec > 0) {
    // Der Zähler läuft bis zu 4 Stunden nach: Sonntagabend gehört noch zur alten Woche
    const targetDay = over.flexibleDayRange?.minDay ?? over.weeklyDay;
    const toReleaseSec = (incrementSec: number) => {
      const parts = getZonedDateParts(incrementSec * 1000);
      return targetDay === 0 && parts.weekday === 1 && parts.hour < 4
        ? incrementSec - 4 * 3600
        : incrementSec;
    };
    const last = { episode: available, at: toReleaseSec(lastIncrementSec) };
    const previousIncrementSec = Number(over.previousIncrementedAt) || 0;
    // Ohne gespeicherten Termin davor (ältere Einträge) aus dem Rhythmus schätzen
    const previousSec =
      previousIncrementSec > 0 && previousIncrementSec < lastIncrementSec
        ? toReleaseSec(previousIncrementSec)
        : last.at - intervalSec;
    return [
      last,
      ...[0, 1, 2].map((back) => ({
        episode: available - 1 - back,
        at: previousSec - back * intervalSec,
      })),
    ];
  }

  // Rhythmus frisch eingestellt, noch nie hochgezählt: Termine zurückrechnen
  if (!hasCustomSchedule(over)) return [];
  const next = computeWorkReleaseInfo({ media, override: over, nowMs });
  if (!next.airingAt) return [];
  const nextSec = next.airingAt;
  const startMs = parseLocalDate(over.startDate)?.getTime() ?? 0;
  return [1, 2, 3, 4]
    .map((back) => ({
      episode: next.availableEpisodes + 1 - back,
      at: nextSec - back * intervalSec,
    }))
    .filter((release) => release.at * 1000 >= startMs);
}

/** Folgen, die laut Kalenderberechnung in der Woche dazugekommen sind. */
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
  const after = availableAt(week.endSec);
  const episodes: number[] = [];
  for (let ep = Math.max(before, after - 10) + 1; ep <= after; ep++) {
    episodes.push(ep);
  }
  return episodes;
}

export async function loadWeeklyRanking(
  feedback: EpisodeFeedback[],
  overrides: Record<string, CalendarOverride>,
  nowMs: number = Date.now()
): Promise<WeeklyRankingData> {
  const week = getPreviousWeek(nowMs);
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
    week.endSec + AIRING_PADDING_SEC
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
