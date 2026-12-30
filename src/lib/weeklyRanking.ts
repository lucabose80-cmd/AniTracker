import type { EpisodeFeedback } from "@/types/database";

type RatedFeedback = Pick<
  EpisodeFeedback,
  | "user_id"
  | "work_id"
  | "episode_num"
  | "episode_end"
  | "episodes"
  | "rating"
  | "timestamp"
>;

/** Ein Release: Folge/Kapitel und Zeitpunkt (Unix-Sekunden). */
export interface ReleaseEvent {
  episode: number;
  at: number;
}

/** Persönlicher Dub-Versatz; ohne Versatz gilt der normale Release. */
export interface ReleaseShift {
  episodes: number;
  days: number;
}

export interface WeekRange {
  startSec: number;
  nowSec: number;
}

export interface RankingEntry {
  work_id: string;
  episode: number;
  /** Echter Durchschnitt aller Bewertungen. */
  average: number;
  /** Anzahl der Personen, die bewertet haben. */
  count: number;
  /** Wert, nach dem sortiert wird: wenige Bewertungen zählen schwächer. */
  score: number;
}

/**
 * Jede Folge startet mit einer gedachten Bewertung in der Mitte der Skala (1–10).
 * Eine einzelne 10 landet so knapp hinter zwei 9ern.
 */
const NEUTRAL_RATING = 5.5;
const NEUTRAL_WEIGHT = 1;

export function getRankingScore(sum: number, count: number): number {
  return (
    (sum + NEUTRAL_RATING * NEUTRAL_WEIGHT) / (count + NEUTRAL_WEIGHT)
  );
}

export function isValidRating(rating: unknown): rating is number {
  return typeof rating === "number" && rating >= 1 && rating <= 10;
}

/** Gilt die Bewertung (auch als Bereich oder Mehrfachauswahl) für diese Folge? */
export function coversEpisode(
  fb: Pick<EpisodeFeedback, "episode_num" | "episode_end" | "episodes">,
  episode: number
): boolean {
  if (Array.isArray(fb.episodes) && fb.episodes.length > 0) {
    return fb.episodes.includes(episode);
  }
  return (
    episode >= fb.episode_num &&
    episode <= Math.max(fb.episode_num, fb.episode_end ?? fb.episode_num)
  );
}

export function getEpisodesReleasedInWeek(
  releases: ReleaseEvent[],
  week: WeekRange,
  shift: ReleaseShift = { episodes: 0, days: 0 }
): number[] {
  const episodes = new Set<number>();
  for (const release of releases) {
    const at = release.at + shift.days * 86400;
    const episode = release.episode - shift.episodes;
    if (episode > 0 && at >= week.startSec && at <= week.nowSec) {
      episodes.add(episode);
    }
  }
  return [...episodes];
}

/**
 * Rangliste je Folge/Kapitel. `getEpisodes` liefert die Folgen eines Werks, die für
 * diese Person in der aktuellen Woche erschienen sind. Pro Person zählt nur die
 * neueste Bewertung einer Folge.
 */
export function buildWeeklyRanking(
  feedback: RatedFeedback[],
  getEpisodes: (workId: string, userId: string) => number[]
): RankingEntry[] {
  const latest = new Map<
    string,
    { work_id: string; episode: number; byUser: Map<string, RatedFeedback> }
  >();

  for (const fb of feedback) {
    if (!isValidRating(fb.rating)) continue;
    for (const episode of getEpisodes(fb.work_id, fb.user_id)) {
      if (!coversEpisode(fb, episode)) continue;
      const key = `${fb.work_id}_${episode}`;
      const group = latest.get(key) ?? {
        work_id: fb.work_id,
        episode,
        byUser: new Map<string, RatedFeedback>(),
      };
      const previous = group.byUser.get(fb.user_id);
      if (!previous || fb.timestamp > previous.timestamp) {
        group.byUser.set(fb.user_id, fb);
      }
      latest.set(key, group);
    }
  }

  return [...latest.values()]
    .map(({ work_id, episode, byUser }) => {
      const count = byUser.size;
      const sum = [...byUser.values()].reduce(
        (total, fb) => total + (fb.rating as number),
        0
      );
      return {
        work_id,
        episode,
        average: sum / count,
        count,
        score: getRankingScore(sum, count),
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.count - a.count ||
        a.work_id.localeCompare(b.work_id) ||
        a.episode - b.episode
    );
}
