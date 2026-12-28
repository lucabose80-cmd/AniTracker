/**
 * Bump when detection changes: server and app then ignore the cooldown once, so
 * running breaks show up right after an update.
 */
export const BREAK_ENGINE_VERSION = 2;

export interface ExternalLinkItem {
  site?: string | null;
  url?: string | null;
}

export type PauseSource =
  | "manual"
  | "auto_anilist_hiatus"
  | "auto_anilist_schedule"
  | "auto_magazine"
  | "auto_mangaplus"
  | "community_confirmed";

export type BreakSuggestionSource =
  | "ann_rss"
  | "comic_natalie_rss"
  | "mangaupdates_status"
  | "mangaplus"
  | "anilist_schedule";

export interface BreakSuggestionItem {
  id: string;
  work_id: string;
  work_title: string;
  work_type: "ANIME" | "MANGA";
  cover_image?: string;
  kind: "break" | "hiatus" | "delay";
  suggested_paused_until: string;
  reason: string;
  headline?: string;
  source: BreakSuggestionSource;
  source_label: string;
  source_url: string;
  detected_at: string;
  confidence: "high" | "medium";
  status: "pending" | "confirmed" | "rejected";
  resolved_by?: string;
  resolved_at?: string;
}

export interface BreakResolvedRecord {
  status: "confirmed" | "rejected";
  at: string;
  by: string;
}

export interface BreakSuggestionsDoc {
  items: BreakSuggestionItem[];
  resolved_ids?: Record<string, BreakResolvedRecord>;
  updated_at: string;
}

export interface BreakDismissalEntry {
  work_id: string;
  dismissed_at: string;
  dismissed_by: string;
}

export interface BreakDismissalsDoc {
  keys: Record<string, BreakDismissalEntry>;
  updated_at: string;
}

export interface WorkBreakMetadata {
  work_id: string;
  magazine_raw?: string | null;
  magazine_id?: string | null;
  /** Alle von MangaUpdates gemeldeten Magazine (fehlt bei älteren Cache-Einträgen) */
  publications_raw?: string[];
  mu_series_id?: number | null;
  mu_url?: string | null;
  mu_status?: string | null;
  updated_at: string;
}

export interface BreakSyncSummary {
  skipped?: boolean;
  reason?: string;
  activeWorksCount: number;
  autoPausedApplied: number;
  autoPausedCleared: number;
  suggestionsAdded: number;
  suggestionsTotal: number;
  muLookups: number;
  mangaPlusChecked: number;
  newsItemsScanned: number;
  /** Quellen, die in diesem Lauf nicht lesbar waren, z. B. "ann_rss: HTTP 403" */
  sourceErrors?: string[];
  geminiUsed: number;
  durationMs: number;
  syncedAt: string;
}
