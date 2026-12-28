import crypto from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import type {
  BreakDismissalEntry,
  BreakDismissalsDoc,
  BreakResolvedRecord,
  BreakSuggestionItem,
  BreakSuggestionsDoc,
  BreakSyncSummary,
  ExternalLinkItem,
  PauseSource,
  StoredPauseRecord,
  WorkBreakMetadata,
} from "./types";
import { BREAK_ENGINE_VERSION } from "./types";
import {
  getActiveMagazineBreak,
  resolveMagazineFromPublicationName,
} from "./magazines";
import {
  type AiringSlot,
  detectAiringGapBreak,
  detectOverdueRelease,
  extractBreakSignalFromArticle,
  matchArticleToWork,
  normalizeTitleForMatch,
  parseRssItems,
} from "./parsers";

const INDEFINITE_PAUSE_UNTIL = "9999-12-31T23:59:59.999Z";
const DEFAULT_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MU_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
/** MangaUpdates is asked one work at a time; what does not fit moves to the next run */
const MU_TIME_BUDGET_MS = 75 * 1000;
const BACKLOG_MIN_INTERVAL_MS = 10 * 60 * 1000;
const RELEASE_RECHECK_MS = 20 * 60 * 60 * 1000;
const LOCK_MS = 180 * 1000;
const MAX_PAST_AIRING_CALLS_PER_RUN = 8;
const MAX_GEMINI_CALLS_PER_RUN = 5;
const NEWS_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const NEWS_SOURCES = [
  "ann_rss",
  "myanimelist_rss",
  "crunchyroll_rss",
  "anime_corner_rss",
] as const;
const SUGGESTION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RESOLVED_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

interface ActiveAniListMedia {
  id: number;
  type?: "ANIME" | "MANGA";
  status?: string;
  episodes?: number | null;
  chapters?: number | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  };
  synonyms?: string[] | null;
  coverImage?: {
    large?: string | null;
    medium?: string | null;
  } | null;
  nextAiringEpisode?: {
    episode: number;
    airingAt: number;
  } | null;
  airingSchedule?: {
    nodes?: Array<{
      episode?: number | null;
      airingAt?: number | null;
    }> | null;
  } | null;
  externalLinks?: ExternalLinkItem[] | null;
}

type StoredWorkPause = StoredPauseRecord;

const GET_ACTIVE_MEDIA_BATCH = `
  query($ids: [Int]) {
    Page(page: 1, perPage: 50) {
      media(id_in: $ids) {
        id
        type
        status
        episodes
        chapters
        title {
          romaji
          english
          native
        }
        synonyms
        coverImage {
          large
          medium
        }
        nextAiringEpisode {
          episode
          airingAt
        }
        airingSchedule(notYetAired: true, perPage: 3) {
          nodes {
            episode
            airingAt
          }
        }
        externalLinks {
          site
          url
        }
      }
    }
  }
`;

function stripUndefinedFields<T extends object>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    if (val !== undefined) {
      clean[key] = val;
    }
  }
  return clean as T;
}

function getPreferredTitle(media: ActiveAniListMedia): string {
  return (
    media.title?.english ||
    media.title?.romaji ||
    media.title?.native ||
    `Werk #${media.id}`
  );
}

function collectCandidateTitles(media: ActiveAniListMedia): string[] {
  const raw = [
    media.title?.english,
    media.title?.romaji,
    ...(Array.isArray(media.synonyms) ? media.synonyms : []),
  ];
  const dedup = new Set<string>();
  for (const entry of raw) {
    if (typeof entry === "string" && entry.trim()) {
      dedup.add(entry.trim());
    }
  }
  return [...dedup];
}

function formatDayMonthDe(date: Date): string {
  return date.toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

function buildDismissLookupKey(workId: string, eventKey: string): string {
  return `${workId}::${eventKey}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchAniListMediaForSync(
  ids: number[]
): Promise<Record<string, ActiveAniListMedia>> {
  const result: Record<string, ActiveAniListMedia> = {};
  const uniqueIds = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];

  for (let i = 0; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    try {
      const res = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          query: GET_ACTIVE_MEDIA_BATCH,
          variables: { ids: chunk },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        console.warn("BreakSync AniList batch status:", res.status);
        continue;
      }
      const json = await res.json();
      const mediaList = (json?.data?.Page?.media || []) as ActiveAniListMedia[];
      for (const m of mediaList) {
        if (m?.id) {
          result[String(m.id)] = m;
        }
      }
    } catch (err) {
      console.warn("BreakSync AniList batch error:", err);
    }
  }
  return result;
}

const GET_PAST_AIRINGS = `
  query($ids: [Int], $from: Int, $to: Int) {
    Page(page: 1, perPage: 50) {
      airingSchedules(
        mediaId_in: $ids
        airingAt_greater: $from
        airingAt_lesser: $to
        sort: TIME_DESC
      ) {
        mediaId
        episode
        airingAt
      }
    }
  }
`;

/** Aired episodes of the last 5 weeks per work; 10 weekly shows fill one page of 50 */
async function fetchPastAirings(
  ids: number[],
  nowSec: number
): Promise<Record<string, AiringSlot[]>> {
  const result: Record<string, AiringSlot[]> = {};
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += 10) chunks.push(ids.slice(i, i + 10));

  for (const chunk of chunks.slice(0, MAX_PAST_AIRING_CALLS_PER_RUN)) {
    try {
      const res = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          query: GET_PAST_AIRINGS,
          variables: { ids: chunk, from: nowSec - 35 * 86400, to: nowSec },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        console.warn("BreakSync AniList past airings status:", res.status);
        continue;
      }
      const json = await res.json();
      const rows = (json?.data?.Page?.airingSchedules || []) as Array<
        AiringSlot & { mediaId: number }
      >;
      for (const row of rows) {
        (result[String(row.mediaId)] ||= []).push({
          episode: row.episode,
          airingAt: row.airingAt,
        });
      }
    } catch (err) {
      console.warn("BreakSync AniList past airings error:", err);
    }
  }
  return result;
}

interface MuSearchRecord {
  series_id?: number;
  title?: string;
  year?: string;
  type?: string;
}

interface MuPublicationEntry {
  publication_name?: string;
  publisher_name?: string;
}

interface MuSeriesDetail {
  series_id?: number;
  title?: string;
  url?: string;
  status?: string;
  publications?: MuPublicationEntry[];
}

async function lookupMangaUpdatesMetadata(
  media: ActiveAniListMedia
): Promise<WorkBreakMetadata | null> {
  const searchTitles = [
    ...new Set(
      [media.title?.romaji, media.title?.english]
        .map((title) => title?.trim())
        .filter((title): title is string => Boolean(title))
    ),
  ];
  if (searchTitles.length === 0) return null;

  const candidateNorms = new Set(
    collectCandidateTitles(media)
      .map((t) => normalizeTitleForMatch(t))
      .filter((t) => t.length >= 2)
  );
  if (media.title?.native) {
    candidateNorms.add(media.title.native.trim().toLowerCase());
  }

  const isTitleMatch = (title?: string): boolean => {
    const norm = normalizeTitleForMatch(title || "");
    return norm.length > 0 && candidateNorms.has(norm);
  };

  let best: MuSearchRecord | null = null;
  for (const [index, searchTitle] of searchTitles.entries()) {
    if (index > 0) await sleep(650);
    const searchRes = await fetch("https://api.mangaupdates.com/v1/series/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        search: searchTitle,
        perpage: 5,
        stype: "title",
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!searchRes.ok) return null;

    const searchJson = (await searchRes.json()) as {
      results?: Array<{ record?: MuSearchRecord; hit_title?: string }>;
    };
    // Only an exact title counts: a similar series would bring wrong pauses
    const matches = (searchJson.results || [])
      .filter((r) => isTitleMatch(r.record?.title) || isTitleMatch(r.hit_title))
      .map((r) => r.record)
      .filter((rec): rec is MuSearchRecord => Boolean(rec?.series_id))
      .filter((rec) => !/novel|doujinshi/i.test(rec.type || ""));
    if (matches.length > 0) {
      best = matches[0];
      break;
    }
  }

  if (!best?.series_id) {
    return {
      work_id: String(media.id),
      title_matched: false,
      magazine_raw: null,
      magazine_id: null,
      publications_raw: [],
      mu_series_id: null,
      mu_url: null,
      mu_status: null,
      updated_at: new Date().toISOString(),
    };
  }

  const detailRes = await fetch(
    `https://api.mangaupdates.com/v1/series/${best.series_id}`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
    }
  );

  if (!detailRes.ok) {
    return null;
  }

  const detail = (await detailRes.json()) as MuSeriesDetail;
  const pubs = Array.isArray(detail.publications) ? detail.publications : [];

  let resolvedMagId: string | null = null;
  let magazineRaw: string | null = pubs[0]?.publication_name?.trim() || null;

  for (const pub of pubs) {
    const pubName = pub?.publication_name?.trim();
    if (!pubName) continue;
    const resolved = resolveMagazineFromPublicationName(pubName);
    if (resolved) {
      resolvedMagId = resolved.id;
      magazineRaw = pubName;
      break;
    }
  }

  return {
    work_id: String(media.id),
    magazine_raw: magazineRaw,
    magazine_id: resolvedMagId,
    title_matched: true,
    publications_raw: pubs
      .map((pub) => pub?.publication_name?.trim())
      .filter((name): name is string => Boolean(name)),
    mu_series_id: detail.series_id ?? best.series_id,
    mu_url:
      detail.url ||
      `https://www.mangaupdates.com/series.html?id=${best.series_id}`,
    mu_status: typeof detail.status === "string" ? detail.status.trim() : null,
    updated_at: new Date().toISOString(),
  };
}

async function fetchMangaUpdatesReleaseDates(seriesId: number): Promise<string[] | null> {
  const res = await fetch("https://api.mangaupdates.com/v1/releases/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      search: String(seriesId),
      search_type: "series",
      perpage: 25,
      orderby: "date",
    }),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    results?: Array<{ record?: { release_date?: string } }>;
  };
  const dates = (json.results || [])
    .map((entry) => entry.record?.release_date)
    .filter((date): date is string => /^\d{4}-\d{2}-\d{2}$/.test(date || ""));
  return [...new Set(dates)];
}

/** Resolves from the stored names, so improved aliases also apply to cached works */
function resolveCachedMagazineId(meta?: WorkBreakMetadata): string | null {
  if (!meta) return null;
  for (const name of [...(meta.publications_raw || []), meta.magazine_raw]) {
    const resolved = resolveMagazineFromPublicationName(name);
    if (resolved) return resolved.id;
  }
  return meta.magazine_id || null;
}

const GEMINI_MODEL = "gemini-3.5-flash-lite";

interface GeminiBreakRefinement {
  isPauseForThisWork: boolean;
  kind?: "break" | "hiatus" | "delay";
  returnDateIso?: string | null;
  indefinite?: boolean;
  reasonDe?: string;
}

export interface GeminiCheckResult {
  ok: boolean;
  configured: boolean;
  model: string;
  httpStatus: number | null;
  sample: GeminiBreakRefinement | null;
  error?: string;
}

async function callGeminiBreakRefiner(params: {
  apiKey: string;
  workTitle: string;
  workType: "ANIME" | "MANGA";
  articleTitle: string;
  articleDesc: string;
  pubIso: string;
}): Promise<{
  parsed: GeminiBreakRefinement | null;
  httpStatus: number | null;
  error?: string;
}> {
  const prompt = [
    `Analyze whether this anime/manga news item announces a NEW pause, hiatus, illness break, or broadcast delay for the specific ${params.workType} work "${params.workTitle}".`,
    `Ignore resumption notices ("resumes", "returns from hiatus") unless they announce a new break. Ignore unrelated spin-offs or wrong media types.`,
    `Article date: ${params.pubIso}`,
    `Title: ${params.articleTitle}`,
    `Excerpt: ${params.articleDesc.slice(0, 400)}`,
    `Respond ONLY with compact JSON: {"isPauseForThisWork": boolean, "kind": "break"|"hiatus"|"delay", "returnDateIso": "YYYY-MM-DD" or null, "indefinite": boolean, "reasonDe": "short German summary max 90 chars"}`,
  ].join("\n");

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": params.apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens: 512,
          },
        }),
        signal: AbortSignal.timeout(8000),
      }
    );

    if (!res.ok) {
      let errMessage = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as {
          error?: { message?: unknown };
        };
        if (
          typeof errJson?.error?.message === "string" &&
          errJson.error.message.trim()
        ) {
          errMessage = errJson.error.message.trim().slice(0, 180);
        }
      } catch {
        // ignore JSON parse error on error response
      }
      return { parsed: null, httpStatus: res.status, error: errMessage };
    }

    const json = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ thought?: boolean; text?: unknown }>;
        };
      }>;
    };

    const parts = json?.candidates?.[0]?.content?.parts || [];
    const selectedPart =
      parts.find(
        (p) =>
          !p?.thought && typeof p?.text === "string" && p.text.trim().length > 0
      ) ||
      parts.find((p) => typeof p?.text === "string" && p.text.trim().length > 0);

    const rawText =
      typeof selectedPart?.text === "string" ? selectedPart.text.trim() : "";
    if (!rawText) {
      return {
        parsed: null,
        httpStatus: res.status,
        error: "Empty response from Gemini",
      };
    }

    const stripped = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(stripped) as GeminiBreakRefinement;
    if (typeof parsed?.isPauseForThisWork !== "boolean") {
      return {
        parsed: null,
        httpStatus: res.status,
        error: "Invalid JSON schema from Gemini",
      };
    }
    return { parsed, httpStatus: res.status };
  } catch (err) {
    return {
      parsed: null,
      httpStatus: null,
      error:
        err instanceof Error
          ? err.message.slice(0, 180)
          : "Gemini request failed",
    };
  }
}

async function refineWithGemini(params: {
  apiKey: string;
  workTitle: string;
  workType: "ANIME" | "MANGA";
  articleTitle: string;
  articleDesc: string;
  pubIso: string;
}): Promise<GeminiBreakRefinement | null> {
  const result = await callGeminiBreakRefiner(params);
  if (!result.parsed && result.error) {
    console.warn(
      `Gemini refiner (${GEMINI_MODEL}) failed:`,
      result.httpStatus,
      result.error
    );
  }
  return result.parsed;
}

export async function checkGeminiBreakRefiner(): Promise<GeminiCheckResult> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      model: GEMINI_MODEL,
      httpStatus: null,
      sample: null,
      error: "GEMINI_API_KEY is not configured",
    };
  }

  const nowIso = new Date().toISOString();
  const result = await callGeminiBreakRefiner({
    apiKey,
    workTitle: "One Piece",
    workType: "MANGA",
    articleTitle: "One Piece Manga Goes on 1-Week Break in Weekly Shonen Jump",
    articleDesc:
      "Eiichiro Oda's One Piece manga will go on a one-week break and resume in the next issue.",
    pubIso: nowIso,
  });

  return {
    ok: Boolean(result.parsed),
    configured: true,
    model: GEMINI_MODEL,
    httpStatus: result.httpStatus,
    sample: result.parsed,
    ...(result.error ? { error: result.error } : {}),
  };
}

export async function runBreakSync(
  adminDb: Firestore,
  options?: { force?: boolean; minIntervalMs?: number }
): Promise<BreakSyncSummary> {
  const startedMs = Date.now();
  const nowIso = new Date(startedMs).toISOString();
  const nowSec = Math.floor(startedMs / 1000);
  const minIntervalMs = options?.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;

  const syncStateRef = adminDb.collection("app_config").doc("break_sync_state");
  const baseSummary: BreakSyncSummary = {
    activeWorksCount: 0,
    autoPausedApplied: 0,
    autoPausedCleared: 0,
    suggestionsAdded: 0,
    suggestionsTotal: 0,
    muLookups: 0,
    muBacklog: 0,
    releaseChecks: 0,
    newsItemsScanned: 0,
    geminiUsed: 0,
    durationMs: 0,
    syncedAt: nowIso,
  };

  try {
    const stateSnap = await syncStateRef.get();
    const stateData = stateSnap.exists ? stateSnap.data() || {} : {};
    if (!options?.force) {
      const runningUntil = Number(stateData.running_until) || 0;
      if (runningUntil > startedMs) {
        return {
          ...baseSummary,
          skipped: true,
          reason: "sync_in_progress",
          durationMs: Date.now() - startedMs,
        };
      }
      const lastRunMs =
        typeof stateData.last_run_at === "string"
          ? Date.parse(stateData.last_run_at)
          : Number(stateData.last_run_ms) || 0;
      const effectiveIntervalMs =
        Number(stateData.last_summary?.muBacklog) > 0
          ? Math.min(minIntervalMs, BACKLOG_MIN_INTERVAL_MS)
          : minIntervalMs;
      const sameEngine = stateData.engine_version === BREAK_ENGINE_VERSION;
      if (sameEngine && Number.isFinite(lastRunMs) && lastRunMs > 0 && startedMs - lastRunMs < effectiveIntervalMs) {
        return {
          ...baseSummary,
          skipped: true,
          reason: "cooldown",
          durationMs: Date.now() - startedMs,
        };
      }
    }

    await syncStateRef.set(
      {
        running_until: startedMs + LOCK_MS,
        last_attempt_at: nowIso,
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("BreakSync lock check error:", err);
  }

  const sourceErrors = new Set<string>();
  const noteSourceError = (source: string, detail: string) => {
    const entry = `${source}: ${detail}`;
    if (sourceErrors.has(entry)) return;
    sourceErrors.add(entry);
    baseSummary.sourceErrors = [...sourceErrors];
    console.warn(`BreakSync source unavailable: ${entry}`);
  };

  let acquiredLock = true;
  try {
    // 1. Collect ONLY works with >= 1 active follower (CURRENT or REPEATING)
    const activeWorksSnap = await adminDb
      .collection("user_works")
      .where("status", "in", ["CURRENT", "REPEATING"])
      .get();

    const activeWorkIds = new Set<number>();
    for (const docSnap of activeWorksSnap.docs) {
      const d = docSnap.data();
      let rawId = typeof d?.work_id === "string" ? d.work_id : "";
      if (!rawId && docSnap.id.includes("_")) {
        rawId = docSnap.id.slice(docSnap.id.indexOf("_") + 1);
      }
      const numId = Number.parseInt(rawId, 10);
      if (Number.isInteger(numId) && numId > 0) {
        activeWorkIds.add(numId);
      }
    }

    const activeIdList = [...activeWorkIds];
    baseSummary.activeWorksCount = activeIdList.length;

    if (activeIdList.length === 0) {
      baseSummary.durationMs = Date.now() - startedMs;
      await syncStateRef.set(
        {
          running_until: 0,
          last_run_at: nowIso,
          engine_version: BREAK_ENGINE_VERSION,
          last_run_ms: startedMs,
          last_summary: baseSummary,
        },
        { merge: true }
      );
      acquiredLock = false;
      return baseSummary;
    }

    // 2. Load AniList media metadata + Firestore state in parallel
    const suggestionsRef = adminDb
      .collection("app_config")
      .doc("break_suggestions");
    const dismissalsRef = adminDb
      .collection("app_config")
      .doc("break_dismissals");

    const [mediaMap, pausesSnap, suggestionsSnap, dismissalsSnap, metaSnap] =
      await Promise.all([
        fetchAniListMediaForSync(activeIdList),
        adminDb.collection("work_pauses").get(),
        suggestionsRef.get(),
        dismissalsRef.get(),
        adminDb.collection("work_metadata").get(),
      ]);

    if (Object.keys(mediaMap).length === 0) {
      // Do not count this as a finished run, otherwise the cooldown hides the outage
      console.warn("BreakSync aborted: AniList returned no media");
      return {
        ...baseSummary,
        skipped: true,
        reason: "anilist_unavailable",
        durationMs: Date.now() - startedMs,
      };
    }

    const existingPauses: Record<string, StoredWorkPause> = {};
    for (const pDoc of pausesSnap.docs) {
      existingPauses[pDoc.id] = (pDoc.data() || {}) as StoredWorkPause;
    }

    const rawSuggestionsDoc = suggestionsSnap.exists
      ? (suggestionsSnap.data() as BreakSuggestionsDoc)
      : { items: [], resolved_ids: {}, updated_at: nowIso };
    const existingItems: BreakSuggestionItem[] = Array.isArray(
      rawSuggestionsDoc.items
    )
      ? rawSuggestionsDoc.items
      : [];
    const resolvedIds: Record<string, BreakResolvedRecord> = {
      ...(rawSuggestionsDoc.resolved_ids || {}),
    };

    const rawDismissalsDoc = dismissalsSnap.exists
      ? (dismissalsSnap.data() as BreakDismissalsDoc)
      : { keys: {}, updated_at: nowIso };
    const dismissalKeys: Record<string, BreakDismissalEntry> = {
      ...(rawDismissalsDoc.keys || {}),
    };

    const metadataByWork: Record<string, WorkBreakMetadata> = {};
    for (const mDoc of metaSnap.docs) {
      metadataByWork[mDoc.id] = mDoc.data() as WorkBreakMetadata;
    }

    const canAutoApplyPause = (
      workId: string,
      eventKey: string,
      nextSource: PauseSource
    ): boolean => {
      if (
        dismissalKeys[buildDismissLookupKey(workId, eventKey)] ||
        dismissalKeys[eventKey]
      ) {
        return false;
      }

      const existing = existingPauses[workId];
      if (
        existing?.paused &&
        typeof existing.paused_until === "string" &&
        existing.paused_until > nowIso
      ) {
        const existingSource = existing.source || "manual";
        if (
          existingSource === "manual" ||
          existingSource === "community_confirmed"
        ) {
          return false;
        }
        // Preserve indefinite AniList Hiatus over shorter periodic breaks
        if (
          existingSource === "auto_anilist_hiatus" &&
          nextSource !== "auto_anilist_hiatus"
        ) {
          return false;
        }
      }
      return true;
    };

    const upsertAutoPause = async (payload: {
      workId: string;
      pausedUntilIso: string;
      pausedBy: string;
      reason: string;
      source: PauseSource;
      sourceLabel: string;
      sourceUrl: string;
      eventKey: string;
    }) => {
      const existing = existingPauses[payload.workId];
      if (
        existing?.paused &&
        existing.paused_until === payload.pausedUntilIso &&
        existing.event_key === payload.eventKey &&
        existing.source === payload.source
      ) {
        return;
      }
      const record: StoredWorkPause = stripUndefinedFields({
        work_id: payload.workId,
        paused: true,
        paused_until: payload.pausedUntilIso,
        paused_by: payload.pausedBy,
        reason: payload.reason,
        source: payload.source,
        source_label: payload.sourceLabel,
        source_url: payload.sourceUrl,
        auto: true,
        event_key: payload.eventKey,
        detected_at: nowIso,
      });
      await adminDb.collection("work_pauses").doc(payload.workId).set(record);
      existingPauses[payload.workId] = record;
      baseSummary.autoPausedApplied++;
    };

    const getNextAiring = (media: ActiveAniListMedia): AiringSlot | null => {
      const slot =
        media.nextAiringEpisode ||
        (media.airingSchedule?.nodes || []).find(
          (n) => typeof n?.airingAt === "number" && n.airingAt > nowSec
        );
      return typeof slot?.airingAt === "number" &&
        typeof slot.episode === "number"
        ? { episode: slot.episode, airingAt: slot.airingAt }
        : null;
    };

    // Only episodes less than 10 days away need the past schedule to reveal a gap
    const pastAirings = await fetchPastAirings(
      Object.values(mediaMap)
        .filter((m) => {
          if (m.type !== "ANIME" || m.status !== "RELEASING") return false;
          const next = getNextAiring(m);
          const days = next ? (next.airingAt - nowSec) / 86400 : 0;
          return days > 1 && days <= 10;
        })
        .map((m) => m.id),
      nowSec
    );

    // Pass 1: AniList HIATUS + Anime >10d airing gap
    for (const media of Object.values(mediaMap)) {
      const workId = String(media.id);
      const anilistUrl = `https://anilist.co/${
        media.type === "MANGA" ? "manga" : "anime"
      }/${media.id}`;

      if (media.status === "HIATUS") {
        if (canAutoApplyPause(workId, "anilist-hiatus", "auto_anilist_hiatus")) {
          await upsertAutoPause({
            workId,
            pausedUntilIso: INDEFINITE_PAUSE_UNTIL,
            pausedBy: "system:anilist",
            reason: "AniList Status: Hiatus (unbestimmte Pause)",
            source: "auto_anilist_hiatus",
            sourceLabel: "AniList",
            sourceUrl: anilistUrl,
            eventKey: "anilist-hiatus",
          });
        }
        continue;
      }

      if (
        existingPauses[workId]?.source === "auto_anilist_hiatus" &&
        media.status === "RELEASING"
      ) {
        await adminDb.collection("work_pauses").doc(workId).delete().catch(() => {});
        delete existingPauses[workId];
        baseSummary.autoPausedCleared++;
      }

      if (media.type === "ANIME" && media.status === "RELEASING") {
        const nextEp = getNextAiring(media);
        const gap = nextEp
          ? detectAiringGapBreak(nextEp, pastAirings[workId] || [], nowSec)
          : null;
        if (
          nextEp &&
          gap &&
          canAutoApplyPause(workId, gap.eventKey, "auto_anilist_schedule")
        ) {
          await upsertAutoPause({
            workId,
            pausedUntilIso: gap.pausedUntilIso,
            pausedBy: "system:anilist",
            reason: `Sende-Pause · Folge ${nextEp.episode} am ${formatDayMonthDe(
              gap.airDate
            )}`,
            source: "auto_anilist_schedule",
            sourceLabel: "AniList Sendeplan",
            sourceUrl: anilistUrl,
            eventKey: gap.eventKey,
          });
        }
      }
    }

    // Track pending suggestion map by id and (work_id + source) deduplication
    const suggestionsMap = new Map<string, BreakSuggestionItem>();
    for (const item of existingItems) {
      if (!item?.id || !item?.work_id) continue;
      if (item.status !== "pending") continue;
      if (resolvedIds[item.id]) continue;
      const detectedMs = Date.parse(item.detected_at);
      if (Number.isFinite(detectedMs) && startedMs - detectedMs > SUGGESTION_MAX_AGE_MS) {
        continue;
      }
      if (
        typeof item.suggested_paused_until === "string" &&
        item.suggested_paused_until <= nowIso
      ) {
        continue;
      }
      suggestionsMap.set(item.id, item);
    }

    const addPendingSuggestion = (candidate: BreakSuggestionItem) => {
      if (resolvedIds[candidate.id]) return;
      if (suggestionsMap.has(candidate.id)) return;
      // Avoid duplicate pending suggestions for same work + identical source_url
      for (const existing of suggestionsMap.values()) {
        if (
          existing.work_id === candidate.work_id &&
          existing.source_url === candidate.source_url
        ) {
          return;
        }
      }
      suggestionsMap.set(candidate.id, stripUndefinedFields(candidate));
      baseSummary.suggestionsAdded++;
    };

    // Pass 2: MangaUpdates API v1 + Weekly Magazine Holiday Calendar
    try {
      const activeManga = Object.values(mediaMap).filter(
        (m) => m.type === "MANGA" && m.status !== "FINISHED" && m.status !== "CANCELLED"
      );

      const needsLookup = (workId: string): boolean => {
        const meta = metadataByWork[workId];
        if (!meta) return true;
        const ageMs = startedMs - Date.parse(meta.updated_at);
        // Older cache entries may point to a merely similar series; look them up once more
        const isIncomplete = meta.title_matched === undefined;
        return isIncomplete || !Number.isFinite(ageMs) || ageMs > MU_CACHE_TTL_MS;
      };
      const needsReleases = (workId: string): boolean => {
        const meta = metadataByWork[workId];
        if (!meta?.mu_series_id || !meta.title_matched) return false;
        if (!meta.releases_checked_at) return true;
        const ageMs = startedMs - Date.parse(meta.releases_checked_at);
        if (!Number.isFinite(ageMs)) return true;
        if (ageMs < RELEASE_RECHECK_MS) return false;
        // Ask again only once the known history looks overdue, otherwise weekly
        return (
          ageMs > 7 * 24 * 60 * 60 * 1000 ||
          detectOverdueRelease(meta.release_dates || [], startedMs) !== null
        );
      };
      const isPausedNow = (workId: string): boolean =>
        Boolean(existingPauses[workId]?.paused) &&
        (existingPauses[workId]?.paused_until || "") > nowIso;

      // Works that were never looked up come first, so a new title is not stuck
      // behind refreshes of old ones
      activeManga.sort(
        (a, b) =>
          Number(Boolean(metadataByWork[String(a.id)])) -
          Number(Boolean(metadataByWork[String(b.id)]))
      );

      for (const media of activeManga) {
        const workId = String(media.id);
        let meta = metadataByWork[workId];

        const outOfTime = Date.now() - startedMs > MU_TIME_BUDGET_MS;
        if (needsLookup(workId)) {
          if (outOfTime) {
            baseSummary.muBacklog++;
          } else {
            baseSummary.muLookups++;
            try {
              const fetched = await lookupMangaUpdatesMetadata(media);
              if (fetched) {
                const cleanMeta = stripUndefinedFields({
                  ...fetched,
                  release_dates: meta?.release_dates,
                  releases_checked_at: meta?.releases_checked_at,
                });
                await adminDb
                  .collection("work_metadata")
                  .doc(workId)
                  .set(cleanMeta);
                metadataByWork[workId] = cleanMeta;
                meta = cleanMeta;
              }
            } catch (muErr) {
              console.warn(`MangaUpdates lookup failed for ${workId}:`, muErr);
            }
            await sleep(650);
          }
        }

        const magazineId = resolveCachedMagazineId(meta);
        if (magazineId && media.status === "RELEASING") {
          const activeBreak = getActiveMagazineBreak(magazineId, new Date(startedMs));
          const existing = existingPauses[workId];
          if (
            existing?.source === "auto_magazine" &&
            existing.event_key !== activeBreak?.eventKey
          ) {
            // The calendar no longer backs this pause
            await adminDb.collection("work_pauses").doc(workId).delete();
            delete existingPauses[workId];
            baseSummary.autoPausedCleared++;
          }
          if (
            activeBreak &&
            canAutoApplyPause(workId, activeBreak.eventKey, "auto_magazine")
          ) {
            await upsertAutoPause({
              workId,
              pausedUntilIso: activeBreak.pausedUntilIso,
              pausedBy: "system:magazine",
              reason: activeBreak.reason,
              source: "auto_magazine",
              sourceLabel: activeBreak.sourceLabel,
              sourceUrl: activeBreak.sourceUrl,
              eventKey: activeBreak.eventKey,
            });
          }
        }
      }

      // Second round, so that slow history requests never delay magazine breaks
      for (const media of activeManga) {
        const workId = String(media.id);
        if (media.status !== "RELEASING") continue;
        if (needsReleases(workId)) {
          if (Date.now() - startedMs > MU_TIME_BUDGET_MS) {
            baseSummary.muBacklog++;
            continue;
          }
          baseSummary.releaseChecks++;
          const seriesId = metadataByWork[workId].mu_series_id as number;
          const dates = await fetchMangaUpdatesReleaseDates(seriesId).catch(() => null);
          if (dates) {
            const patch = { release_dates: dates, releases_checked_at: nowIso };
            await adminDb
              .collection("work_metadata")
              .doc(workId)
              .set(patch, { merge: true });
            metadataByWork[workId] = { ...metadataByWork[workId], ...patch };
          } else {
            noteSourceError("mangaupdates_releases", "nicht lesbar");
          }
          await sleep(650);
        }

        const meta = metadataByWork[workId];
        const lastRelease = meta?.release_dates?.[0];
        if (
          meta?.title_matched &&
          meta.mu_status &&
          /hiatus/i.test(meta.mu_status) &&
          !isPausedNow(workId)
        ) {
          addPendingSuggestion({
            id: `mu-hiatus-${workId}`,
            work_id: workId,
            work_title: getPreferredTitle(media),
            work_type: "MANGA",
            cover_image:
              media.coverImage?.large || media.coverImage?.medium || undefined,
            kind: "hiatus",
            suggested_paused_until: INDEFINITE_PAUSE_UNTIL,
            // Shows a series that has quietly resumed before it is paused for good
            reason: lastRelease
              ? `MangaUpdates meldet Hiatus · letztes Kapitel am ${formatDayMonthDe(new Date(lastRelease))}`
              : "MangaUpdates meldet Hiatus",
            source: "mangaupdates_status",
            source_label: "MangaUpdates",
            source_url:
              meta.mu_url || "https://www.mangaupdates.com/",
            detected_at: nowIso,
            confidence: "high",
            status: "pending",
          });
        }

        const overdue = detectOverdueRelease(meta?.release_dates || [], startedMs);
        const suggestionId = overdue
          ? `mu-overdue-${workId}-${overdue.lastReleaseDate}`
          : null;
        // A new chapter or a known pause answers the question
        for (const [id, item] of suggestionsMap) {
          if (
            item.work_id === workId &&
            item.source === "mangaupdates_releases" &&
            (id !== suggestionId || isPausedNow(workId))
          ) {
            suggestionsMap.delete(id);
          }
        }
        if (!overdue || !suggestionId || isPausedNow(workId)) continue;
        if ([...suggestionsMap.values()].some((item) => item.work_id === workId)) continue;

        const until = new Date(startedMs + Math.max(7, overdue.usualGapDays) * 86400000);
        until.setUTCHours(23, 59, 59, 999);
        addPendingSuggestion({
          id: suggestionId,
          work_id: workId,
          work_title: getPreferredTitle(media),
          work_type: "MANGA",
          cover_image:
            media.coverImage?.large || media.coverImage?.medium || undefined,
          kind: "break",
          suggested_paused_until: until.toISOString(),
          reason: `Seit ${overdue.daysSince} Tagen kein neues Kapitel, sonst etwa alle ${overdue.usualGapDays} Tage`,
          source: "mangaupdates_releases",
          source_label: "MangaUpdates",
          source_url: meta.mu_url || "https://www.mangaupdates.com/",
          detected_at: nowIso,
          confidence: "medium",
          status: "pending",
        });
      }
    } catch (err) {
      console.warn("BreakSync Pass 2 (MangaUpdates/Magazine) error:", err);
    }

    // Pass 3: News Scanner (RSS feeds + optional GEMINI_API_KEY)
    try {
      const feedDefs: Array<{
        url: string;
        source: (typeof NEWS_SOURCES)[number];
        sourceLabel: string;
      }> = [
        {
          url: "https://www.animenewsnetwork.com/all/rss.xml",
          source: "ann_rss",
          sourceLabel: "Anime News Network",
        },
        {
          url: "https://myanimelist.net/rss/news.xml",
          source: "myanimelist_rss",
          sourceLabel: "MyAnimeList",
        },
        {
          url: "https://cr-news-api-service.prd.crunchyrollsvc.com/v1/en-US/rss",
          source: "crunchyroll_rss",
          sourceLabel: "Crunchyroll News",
        },
        {
          url: "https://animecorner.me/feed/",
          source: "anime_corner_rss",
          sourceLabel: "Anime Corner",
        },
      ];

      const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
      let geminiUsed = 0;

      const workMatchDescriptors = Object.values(mediaMap).map((m) => ({
        media: m,
        matcher: {
          id: String(m.id),
          type: (m.type === "MANGA" ? "MANGA" : "ANIME") as "ANIME" | "MANGA",
          titles: collectCandidateTitles(m),
          nativeTitle: m.title?.native || null,
        },
      }));

      // Several feeds report the same break; ask only once per work
      const hasRecentNews = (workId: string): boolean => {
        if (existingPauses[workId]?.paused_until === INDEFINITE_PAUSE_UNTIL) return true;
        const isPending = [...suggestionsMap.values()].some(
          (item) =>
            item.work_id === workId &&
            NEWS_SOURCES.some((source) => source === item.source)
        );
        return (
          isPending ||
          Object.entries(resolvedIds).some(
            ([id, rec]) =>
              NEWS_SOURCES.some((source) => id.startsWith(`${source}-${workId}-`)) &&
              startedMs - Date.parse(rec.at) < NEWS_MAX_AGE_MS
          )
        );
      };

      for (const feed of feedDefs) {
        try {
          const res = await fetch(feed.url, {
            headers: {
              Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
              "User-Agent": "AniPulse/2.0",
            },
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            noteSourceError(feed.source, `HTTP ${res.status}`);
            continue;
          }
          const xml = await res.text();
          const items = parseRssItems(xml);
          if (items.length === 0) {
            noteSourceError(feed.source, "keine Einträge lesbar");
          }

          for (const item of items) {
            if (
              item.pubDateMs !== null &&
              startedMs - item.pubDateMs > NEWS_MAX_AGE_MS
            ) {
              continue;
            }
            baseSummary.newsItemsScanned++;

            const signal = extractBreakSignalFromArticle(item, "en");
            if (!signal) continue;

            for (const { media, matcher } of workMatchDescriptors) {
              if (!matchArticleToWork(item.title, matcher)) continue;

              const workId = String(media.id);
              if (hasRecentNews(workId)) continue;
              const guidHash = crypto
                .createHash("sha1")
                .update(`${feed.source}:${workId}:${item.guid || item.link || item.title}`)
                .digest("hex")
                .slice(0, 12);
              const suggestionId = `${feed.source}-${workId}-${guidHash}`;

              if (resolvedIds[suggestionId] || suggestionsMap.has(suggestionId)) {
                continue;
              }

              // Skip if exact same work already has an active pause from same day/manual
              let finalKind = signal.kind;
              let finalReason = signal.reasonDe;
              let finalUntil = signal.suggestedPausedUntil;

              if (geminiKey && geminiUsed < MAX_GEMINI_CALLS_PER_RUN) {
                geminiUsed++;
                baseSummary.geminiUsed++;
                const refined = await refineWithGemini({
                  apiKey: geminiKey,
                  workTitle: getPreferredTitle(media),
                  workType: matcher.type,
                  articleTitle: item.title,
                  articleDesc: item.description,
                  pubIso: item.pubDateMs
                    ? new Date(item.pubDateMs).toISOString()
                    : nowIso,
                });
                if (refined) {
                  if (!refined.isPauseForThisWork) {
                    continue;
                  }
                  if (
                    refined.kind === "break" ||
                    refined.kind === "hiatus" ||
                    refined.kind === "delay"
                  ) {
                    finalKind = refined.kind;
                  }
                  if (
                    typeof refined.reasonDe === "string" &&
                    refined.reasonDe.trim().length >= 6
                  ) {
                    finalReason = refined.reasonDe.trim().slice(0, 110);
                  }
                  if (refined.indefinite) {
                    finalUntil = INDEFINITE_PAUSE_UNTIL;
                  } else if (
                    typeof refined.returnDateIso === "string" &&
                    /^\d{4}-\d{2}-\d{2}$/.test(refined.returnDateIso)
                  ) {
                    const retDate = new Date(`${refined.returnDateIso}T00:00:00.000Z`);
                    if (!Number.isNaN(retDate.getTime()) && retDate.getTime() > startedMs) {
                      retDate.setUTCDate(retDate.getUTCDate() - 1);
                      retDate.setUTCHours(23, 59, 59, 999);
                      finalUntil = retDate.toISOString();
                    }
                  }
                }
              }

              const sourceUrl =
                item.link && /^https?:\/\//i.test(item.link)
                  ? item.link
                  : new URL(feed.url).origin;

              addPendingSuggestion({
                id: suggestionId,
                work_id: workId,
                work_title: getPreferredTitle(media),
                work_type: matcher.type,
                cover_image:
                  media.coverImage?.large || media.coverImage?.medium || undefined,
                kind: finalKind,
                suggested_paused_until: finalUntil,
                reason: finalReason,
                headline: item.title.slice(0, 160),
                source: feed.source,
                source_label: feed.sourceLabel,
                source_url: sourceUrl,
                detected_at: item.pubDateMs
                  ? new Date(item.pubDateMs).toISOString()
                  : nowIso,
                confidence: signal.confidence,
                status: "pending",
              });
            }
          }
        } catch (feedErr) {
          console.warn(`Feed scan failed for ${feed.source}:`, feedErr);
          noteSourceError(feed.source, "nicht erreichbar");
        }
      }
    } catch (err) {
      console.warn("BreakSync Pass 3 (News Scanner) error:", err);
    }

    // A run takes over a minute: keep answers and lifted pauses saved meanwhile
    const latestSnap = await suggestionsRef.get();
    if (latestSnap.exists) {
      const latest = latestSnap.data() as BreakSuggestionsDoc;
      Object.assign(resolvedIds, latest.resolved_ids || {});
      for (const item of latest.items || []) {
        if (item.source !== "lifted_pause") continue;
        for (const [id, known] of suggestionsMap) {
          if (known.source === "lifted_pause" && known.work_id === item.work_id) {
            suggestionsMap.delete(id);
          }
        }
        suggestionsMap.set(item.id, item);
      }
      for (const id of suggestionsMap.keys()) {
        if (resolvedIds[id]) suggestionsMap.delete(id);
      }
    }

    // Prune resolved_ids older than 90 days
    for (const [id, rec] of Object.entries(resolvedIds)) {
      const recMs = rec?.at ? Date.parse(rec.at) : NaN;
      if (Number.isFinite(recMs) && startedMs - recMs > RESOLVED_TTL_MS) {
        delete resolvedIds[id];
      }
    }

    const finalItems = [...suggestionsMap.values()].sort((a, b) =>
      b.detected_at.localeCompare(a.detected_at)
    );
    baseSummary.suggestionsTotal = finalItems.length;
    baseSummary.durationMs = Date.now() - startedMs;

    await suggestionsRef.set({
      items: finalItems,
      resolved_ids: resolvedIds,
      updated_at: nowIso,
    } satisfies BreakSuggestionsDoc);

    await syncStateRef.set(
      {
        running_until: 0,
        last_run_at: nowIso,
        engine_version: BREAK_ENGINE_VERSION,
        last_run_ms: startedMs,
        last_summary: baseSummary,
      },
      { merge: true }
    );
    acquiredLock = false;

    const sourceCounts: Record<string, number> = {};
    for (const pause of Object.values(existingPauses)) {
      if (!pause.auto || (pause.paused_until || "") <= nowIso) continue;
      const source = pause.source || "unbekannt";
      sourceCounts[source] = (sourceCounts[source] || 0) + 1;
    }
    for (const item of finalItems) {
      const source = `frage_${item.source}`;
      sourceCounts[source] = (sourceCounts[source] || 0) + 1;
    }
    console.log("BreakSync done:", JSON.stringify({ ...baseSummary, sourceCounts }));

    return baseSummary;
  } finally {
    if (acquiredLock) {
      await syncStateRef
        .set({ running_until: 0 }, { merge: true })
        .catch(() => {});
    }
  }
}

export async function runBreakSyncIfDue(
  adminDb: Firestore,
  minIntervalMs: number = DEFAULT_MIN_INTERVAL_MS
): Promise<BreakSyncSummary> {
  return runBreakSync(adminDb, { force: false, minIntervalMs });
}
