import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { apiFetch } from "@/lib/platform";
import {
  assertNativeOnlineWrite,
  isNativeOffline,
  withNativeOfflineRead,
} from "@/lib/nativeOffline";
import { unpauseWork, WorkPauseRecord } from "@/lib/db/pauses";
import { AniListMedia, getAniListTitle } from "@/types/anilist";
import {
  BREAK_ENGINE_VERSION,
  type BreakSuggestionsDoc,
} from "@/lib/breaks/types";

export const OPEN_BREAK_REVIEW_EVENT = "anipulse:open-break-review";
const SEEN_AUTO_PAUSES_KEY = "anipulse_seen_auto_pauses_v1";
const CLIENT_SYNC_THROTTLE_KEY = `anipulse_last_client_break_sync_ms_v${BREAK_ENGINE_VERSION}`;
const SYNC_POLL_INTERVAL_MS = 8000;
const SYNC_POLL_ATTEMPTS = 23;

/** With a workId, the question about that work comes first */
export function openBreakReviewModal(workId?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(OPEN_BREAK_REVIEW_EVENT, { detail: { workId } })
  );
}

export function sanitizeExternalSourceUrl(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return null;
}

export function openExternalSourceUrl(url?: string | null): void {
  if (typeof window === "undefined") return;
  const safeUrl = sanitizeExternalSourceUrl(url);
  if (!safeUrl) return;
  try {
    const opened = window.open(safeUrl, "_blank", "noopener,noreferrer");
    if (!opened) {
      window.location.href = safeUrl;
    }
  } catch {
    window.location.href = safeUrl;
  }
}

export async function getBreakSuggestionsDoc(): Promise<BreakSuggestionsDoc> {
  if (!db) {
    return { items: [], resolved_ids: {}, updated_at: "" };
  }
  const firestore = db;

  return withNativeOfflineRead<BreakSuggestionsDoc>(
    "fs:break_suggestions",
    async () => {
      const ref = doc(firestore, "app_config", "break_suggestions");
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        return { items: [], resolved_ids: {}, updated_at: "" };
      }
      const data = (snap.data() || {}) as Partial<BreakSuggestionsDoc>;
      return {
        items: Array.isArray(data.items) ? data.items : [],
        resolved_ids: data.resolved_ids || {},
        updated_at: typeof data.updated_at === "string" ? data.updated_at : "",
      };
    },
    { items: [], resolved_ids: {}, updated_at: "" }
  );
}

export async function respondToBreakSuggestion(payload: {
  action: "confirm" | "reject";
  suggestionId: string;
  workId?: string;
  pausedUntilIso?: string;
  reason?: string;
}): Promise<{ ok: boolean; remainingCount?: number }> {
  assertNativeOnlineWrite("Pausen-Bestätigung");
  const user = auth?.currentUser;
  if (!user) {
    throw new Error("Bitte zuerst einloggen.");
  }

  const idToken = await user.getIdToken();
  const res = await apiFetch("/api/breaks/respond", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP ${res.status}`);
  }

  return (await res.json()) as { ok: boolean; remainingCount?: number };
}

/** Lifts a pause for everyone. Resolves to true when the question is open again. */
export async function dismissAutoPauseGlobally(
  workId: string,
  eventKey?: string,
  askAgain?: {
    workTitle?: string;
    workType?: string;
    coverImage?: string | null;
  }
): Promise<boolean> {
  assertNativeOnlineWrite("Pause aufheben");
  const user = auth?.currentUser;
  if (!user || isNativeOffline()) {
    await unpauseWork(workId);
    return false;
  }

  try {
    const idToken = await user.getIdToken();
    const res = await apiFetch("/api/breaks/respond", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        action: "dismiss_auto_pause",
        workId,
        ...(eventKey ? { eventKey } : {}),
        ...(askAgain ? { ...askAgain, askAgain: true } : {}),
      }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json().catch(() => ({}))) as { asked?: boolean };
    return json.asked === true;
  } catch {
    await unpauseWork(workId);
    return false;
  }
}

/**
 * For every "Pause aufheben" button: lifts the pause and turns it back into an open
 * question, so that a lift by mistake is undone with one tap. Show it with
 * `openBreakReviewModal(workId)` when this resolves to true.
 */
export async function liftPauseAndAskAgain(
  workId: string,
  media?: {
    title?: AniListMedia["title"];
    type?: string;
    coverImage?: { large?: string | null; medium?: string | null } | null;
  } | null
): Promise<boolean> {
  return dismissAutoPauseGlobally(workId, undefined, {
    workTitle: getAniListTitle(media as AniListMedia, `Werk #${workId}`),
    workType: media?.type,
    coverImage: media?.coverImage?.large || media?.coverImage?.medium,
  });
}

/** Waits until a run newer than `previousRunMs` has been stored by the server */
async function waitForBreakSync(previousRunMs: number): Promise<boolean> {
  if (!db) return false;
  for (let i = 0; i < SYNC_POLL_ATTEMPTS; i++) {
    await new Promise((resolve) => setTimeout(resolve, SYNC_POLL_INTERVAL_MS));
    try {
      const snap = await getDoc(doc(db, "app_config", "break_sync_state"));
      const data = snap.exists() ? snap.data() || {} : {};
      if ((Number(data.last_run_ms) || 0) > previousRunMs) return true;
      // Nobody is working on it any more
      if (!((Number(data.running_until) || 0) > Date.now())) return false;
    } catch {
      return false;
    }
  }
  return false;
}

export async function triggerBreakSyncIfStale(
  minAgeMs: number = 12 * 60 * 60 * 1000
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!db || !auth?.currentUser || isNativeOffline()) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;

  try {
    const lastAttempt = Number(
      window.localStorage.getItem(CLIENT_SYNC_THROTTLE_KEY) || "0"
    );
    if (Number.isFinite(lastAttempt) && Date.now() - lastAttempt < 15 * 60 * 1000) {
      return false;
    }

    const syncStateSnap = await getDoc(doc(db, "app_config", "break_sync_state"));
    const data = syncStateSnap.exists() ? syncStateSnap.data() || {} : {};
    const lastRunMs =
      typeof data.last_run_at === "string"
        ? Date.parse(data.last_run_at)
        : Number(data.last_run_ms) || 0;

    const sameEngine = data.engine_version === BREAK_ENGINE_VERSION;
    const hasBacklog = Number(data.last_summary?.muBacklog) > 0;
    if (sameEngine && !hasBacklog && Number.isFinite(lastRunMs) && lastRunMs > 0 && Date.now() - lastRunMs < minAgeMs) {
      window.localStorage.setItem(CLIENT_SYNC_THROTTLE_KEY, String(Date.now()));
      return false;
    }

    window.localStorage.setItem(CLIENT_SYNC_THROTTLE_KEY, String(Date.now()));
    const idToken = await auth.currentUser.getIdToken();
    // The Android app gives up after 20s while the server keeps going, and another
    // device may already be syncing. In both cases wait for the stored result.
    const previousRunMs = Number(data.last_run_ms) || 0;
    let res: Response;
    try {
      res = await apiFetch("/api/cron/sync-breaks", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
    } catch {
      return await waitForBreakSync(previousRunMs);
    }
    if (!res.ok) return false;
    const json = (await res.json().catch(() => ({}))) as {
      skipped?: boolean;
      reason?: string;
    };
    if (json.reason === "sync_in_progress") {
      return await waitForBreakSync(previousRunMs);
    }
    return json.skipped !== true;
  } catch {
    return false;
  }
}

export function buildAutoPauseSeenKey(rec: Pick<WorkPauseRecord, "work_id" | "event_key" | "paused_until">): string {
  return `${rec.work_id}::${rec.event_key || rec.paused_until}`;
}

export function getSeenAutoPauseKeys(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(SEEN_AUTO_PAUSES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((x): x is string => typeof x === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

export function markAutoPauseSeen(key: string): void {
  if (typeof window === "undefined" || !key) return;
  try {
    const current = [...getSeenAutoPauseKeys()];
    if (current.includes(key)) return;
    current.push(key);
    const trimmed = current.slice(-200);
    window.localStorage.setItem(SEEN_AUTO_PAUSES_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}
