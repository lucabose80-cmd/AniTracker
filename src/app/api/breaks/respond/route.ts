import { NextResponse } from "next/server";
import { corsOptionsResponse, withCors } from "@/lib/cors";
import { adminDb, verifyFirebaseIdToken } from "@/lib/firebase-admin";
import {
  buildLiftedPauseSuggestion,
  withLiftedPauseSuggestion,
} from "@/lib/breaks/liftedPause";
import type {
  BreakDismissalsDoc,
  BreakSuggestionsDoc,
  StoredPauseRecord,
} from "@/lib/breaks/types";

export const dynamic = "force-dynamic";

const DISMISSAL_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export async function OPTIONS() {
  return corsOptionsResponse();
}

function sanitizeOptionalString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    if (!token) {
      return withCors(
        NextResponse.json({ error: "Unauthorized" }, { status: 401 })
      );
    }

    let uid = "";
    try {
      const verified = await verifyFirebaseIdToken(token);
      uid = verified.uid;
    } catch {
      return withCors(
        NextResponse.json({ error: "Invalid Firebase ID token" }, { status: 401 })
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = body.action;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (action === "dismiss_auto_pause") {
      const workId = sanitizeOptionalString(body.workId, 100);
      if (!workId) {
        return withCors(
          NextResponse.json({ error: "Missing workId" }, { status: 400 })
        );
      }

      const pauseRef = adminDb.collection("work_pauses").doc(workId);
      const pauseSnap = await pauseRef.get();
      const liftedPause = pauseSnap.exists
        ? (pauseSnap.data() as StoredPauseRecord)
        : null;
      const eventKey =
        sanitizeOptionalString(body.eventKey, 160) ||
        (liftedPause?.auto ? liftedPause.event_key : undefined);

      await pauseRef.delete();

      if (eventKey) {
        const dismissalsRef = adminDb
          .collection("app_config")
          .doc("break_dismissals");
        const snap = await dismissalsRef.get();
        const raw = snap.exists
          ? (snap.data() as BreakDismissalsDoc)
          : { keys: {}, updated_at: nowIso };
        const keys = { ...(raw.keys || {}) };

        for (const [k, entry] of Object.entries(keys)) {
          const ms = entry?.dismissed_at ? Date.parse(entry.dismissed_at) : NaN;
          if (Number.isFinite(ms) && nowMs - ms > DISMISSAL_TTL_MS) {
            delete keys[k];
          }
        }

        keys[`${workId}::${eventKey}`] = {
          work_id: workId,
          dismissed_at: nowIso,
          dismissed_by: uid,
        };

        await dismissalsRef.set({
          keys,
          updated_at: nowIso,
        } satisfies BreakDismissalsDoc);
      }

      let asked = false;
      if (body.askAgain === true && liftedPause) {
        const coverImage = sanitizeOptionalString(body.coverImage, 500);
        const lifted = buildLiftedPauseSuggestion({
          workId,
          pause: liftedPause,
          nowMs,
          workTitle: sanitizeOptionalString(body.workTitle, 300),
          workType:
            body.workType === "ANIME" || body.workType === "MANGA"
              ? body.workType
              : undefined,
          coverImage: coverImage?.startsWith("https://") ? coverImage : undefined,
        });
        if (lifted) {
          const openRef = adminDb
            .collection("app_config")
            .doc("break_suggestions");
          await adminDb.runTransaction(async (tx) => {
            const openSnap = await tx.get(openRef);
            const open = openSnap.exists
              ? (openSnap.data() as BreakSuggestionsDoc)
              : null;
            tx.set(openRef, {
              items: withLiftedPauseSuggestion(open?.items || [], lifted),
              resolved_ids: open?.resolved_ids || {},
              updated_at: nowIso,
            } satisfies BreakSuggestionsDoc);
          });
          asked = true;
        }
      }

      return withCors(NextResponse.json({ ok: true, action, workId, asked }));
    }

    if (action !== "confirm" && action !== "reject") {
      return withCors(
        NextResponse.json({ error: "Invalid action" }, { status: 400 })
      );
    }

    const suggestionId = sanitizeOptionalString(body.suggestionId, 160);
    if (!suggestionId) {
      return withCors(
        NextResponse.json({ error: "Missing suggestionId" }, { status: 400 })
      );
    }

    const suggestionsRef = adminDb
      .collection("app_config")
      .doc("break_suggestions");
    const snap = await suggestionsRef.get();
    const docData: BreakSuggestionsDoc = snap.exists
      ? (snap.data() as BreakSuggestionsDoc)
      : { items: [], resolved_ids: {}, updated_at: nowIso };

    const items = Array.isArray(docData.items) ? docData.items : [];
    const target = items.find((item) => item.id === suggestionId);

    const remainingItems = items.filter((item) => item.id !== suggestionId);
    const resolvedIds = {
      ...(docData.resolved_ids || {}),
      [suggestionId]: {
        status: action === "confirm" ? ("confirmed" as const) : ("rejected" as const),
        at: nowIso,
        by: uid,
      },
    };

    if (action === "confirm") {
      const workId =
        target?.work_id || sanitizeOptionalString(body.workId, 100);
      if (!workId) {
        return withCors(
          NextResponse.json(
            { error: "Suggestion not found and missing workId" },
            { status: 404 }
          )
        );
      }

      const requestedUntil = sanitizeOptionalString(body.pausedUntilIso, 50);
      const validRequested =
        requestedUntil && !Number.isNaN(Date.parse(requestedUntil))
          ? requestedUntil
          : undefined;
      const pausedUntil =
        validRequested ||
        target?.suggested_paused_until ||
        "9999-12-31T23:59:59.999Z";

      // Unchanged answer to a lifted pause: undo the lift, so that an automatic
      // pause also ends automatically again
      const restored =
        target?.lifted_pause &&
        pausedUntil === target.lifted_pause.paused_until
          ? target.lifted_pause
          : null;
      if (restored?.event_key) {
        const dismissalsRef = adminDb
          .collection("app_config")
          .doc("break_dismissals");
        const dismissalsSnap = await dismissalsRef.get();
        const keys = {
          ...((dismissalsSnap.data() as BreakDismissalsDoc | undefined)?.keys ||
            {}),
        };
        if (keys[`${workId}::${restored.event_key}`]) {
          delete keys[`${workId}::${restored.event_key}`];
          await dismissalsRef.set({
            keys,
            updated_at: nowIso,
          } satisfies BreakDismissalsDoc);
        }
      }

      const pausePayload: Record<string, unknown> = restored ? { ...restored } : {
        work_id: workId,
        paused: true,
        paused_until: pausedUntil,
        paused_by: uid,
        reason: target?.reason || sanitizeOptionalString(body.reason, 200) || "Bestätigte Pause",
        source: "community_confirmed",
        source_label: target?.source_label || "Community",
        detected_at: target?.detected_at || nowIso,
      };
      if (!restored && target?.source_url) {
        pausePayload.source_url = target.source_url;
      }

      await adminDb.collection("work_pauses").doc(workId).set(pausePayload);
    }

    await suggestionsRef.set({
      items: remainingItems,
      resolved_ids: resolvedIds,
      updated_at: nowIso,
    } satisfies BreakSuggestionsDoc);

    return withCors(
      NextResponse.json({
        ok: true,
        action,
        suggestionId,
        remainingCount: remainingItems.length,
      })
    );
  } catch (err) {
    console.error("breaks/respond error:", err);
    return withCors(
      NextResponse.json(
        {
          error:
            err instanceof Error ? err.message : "Failed to process break response",
        },
        { status: 500 }
      )
    );
  }
}
