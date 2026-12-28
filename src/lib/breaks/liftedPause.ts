import type { BreakSuggestionItem, StoredPauseRecord } from "./types";

export const LIFTED_SUGGESTION_PREFIX = "lifted-";

/** Turns a pause that was just lifted back into an open question */
export function buildLiftedPauseSuggestion(params: {
  workId: string;
  pause: StoredPauseRecord;
  nowMs: number;
  workTitle?: string;
  workType?: "ANIME" | "MANGA";
  coverImage?: string;
}): BreakSuggestionItem | null {
  const { workId, pause, nowMs, workTitle, workType, coverImage } = params;
  const nowIso = new Date(nowMs).toISOString();
  if (!pause.paused || !pause.paused_until || pause.paused_until <= nowIso) {
    return null;
  }
  return {
    // Answers are remembered by id, so every lift needs its own
    id: `${LIFTED_SUGGESTION_PREFIX}${workId}-${nowMs}`,
    work_id: workId,
    work_title: workTitle || `Werk #${workId}`,
    work_type: workType || "MANGA",
    ...(coverImage ? { cover_image: coverImage } : {}),
    kind: pause.paused_until.startsWith("9999") ? "hiatus" : "break",
    suggested_paused_until: pause.paused_until,
    reason: pause.reason || "Von Hand eingetragene Pause",
    source: "lifted_pause",
    source_label: pause.source_label || "Von Hand",
    source_url: pause.source_url || "",
    detected_at: nowIso,
    confidence: "high",
    status: "pending",
    lifted_pause: pause,
  };
}

/** The newest question about a work replaces an older unanswered one */
export function withLiftedPauseSuggestion(
  items: BreakSuggestionItem[],
  lifted: BreakSuggestionItem
): BreakSuggestionItem[] {
  return [
    lifted,
    ...items.filter(
      (item) =>
        !(item.source === "lifted_pause" && item.work_id === lifted.work_id)
    ),
  ];
}
