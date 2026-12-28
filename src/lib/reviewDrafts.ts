import type { ReviewListItem } from "@/types/database";

type EpisodeSelection = Pick<
  ReviewListItem,
  "episode_num" | "episode_end" | "episodes"
>;

interface WorkAvailability {
  work_id: string;
  current_episode: number;
  max_allowed: number | null;
  open_count: number;
  is_caught_up: boolean;
}

export interface DraftAwareAvailability {
  /** Folge/Kapitel, die als Nächstes vorgeschlagen wird. */
  next_episode: number;
  /** Letzte Folge/Kapitel des offenen Blocks ab next_episode (null = Ende unbekannt). */
  open_until: number | null;
  /** Anzahl offener Folgen/Kapitel, die schon im Entwurf stehen. */
  drafted_count: number;
}

function highestEpisode(item: EpisodeSelection): number {
  if (Array.isArray(item.episodes) && item.episodes.length > 0) {
    return Math.max(...item.episodes);
  }
  return Math.max(item.episode_num, item.episode_end ?? item.episode_num);
}

function coversEpisode(item: EpisodeSelection, episode: number): boolean {
  if (Array.isArray(item.episodes) && item.episodes.length > 0) {
    return item.episodes.includes(episode);
  }
  return episode >= item.episode_num && episode <= highestEpisode(item);
}

/**
 * Rechnet noch nicht gepostete Entwürfe in den Stand eines Werks ein, damit
 * mehrere Folgen/Kapitel direkt nacheinander eingetragen werden können.
 */
export function applyDraftsToWork<T extends WorkAvailability>(
  work: T,
  drafts: Array<EpisodeSelection & { work_id: string }>
): T & DraftAwareAvailability {
  const own = drafts.filter((d) => d.work_id === work.work_id);
  const isDrafted = (ep: number) => own.some((d) => coversEpisode(d, ep));
  const { current_episode: current, max_allowed: max } = work;
  const afterHighest = Math.max(current, ...own.map(highestEpisode)) + 1;

  if (max === null) {
    return {
      ...work,
      next_episode: afterHighest,
      open_until: null,
      drafted_count: 0,
    };
  }

  const open: number[] = [];
  for (let ep = current + 1; ep <= max; ep++) {
    if (!isDrafted(ep)) open.push(ep);
  }

  // Normalfall: hinter dem höchsten Entwurf weiterzählen. Ist dort nichts mehr
  // offen, die erste übersprungene Folge vorschlagen.
  const next = afterHighest <= max ? afterHighest : open[0] ?? Math.max(1, max);
  let until = next;
  while (until < max && !isDrafted(until + 1)) until++;

  return {
    ...work,
    open_count: open.length,
    is_caught_up: work.is_caught_up || open.length === 0,
    next_episode: next,
    open_until: until,
    drafted_count: Math.max(0, max - current) - open.length,
  };
}

/**
 * Fasst mehrere Einträge zum selben Werk zu einem Fortschritt zusammen (der
 * höchste zählt), damit parallele Schreibvorgänge sich nicht überholen.
 */
export function getProgressTargets(
  items: Array<EpisodeSelection & { work_id: string; updateProgress: boolean }>
): Array<[workId: string, episode: number]> {
  const targets = new Map<string, number>();
  for (const item of items) {
    if (!item.updateProgress) continue;
    const episode = highestEpisode(item);
    targets.set(
      item.work_id,
      Math.max(episode, targets.get(item.work_id) ?? 0)
    );
  }
  return Array.from(targets);
}
