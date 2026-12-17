import { NextResponse } from "next/server";
import { corsOptionsResponse, withCors } from "@/lib/cors";
import { adminDb, verifyFirebaseIdToken } from "@/lib/firebase-admin";
import { checkGeminiBreakRefiner, runBreakSync } from "@/lib/breaks/serverSync";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsOptionsResponse();
}

async function authorizeSyncRequest(req: Request): Promise<{
  authorized: boolean;
  isAdmin: boolean;
}> {
  const authHeader = req.headers.get("authorization") || "";
  if (
    authHeader === "Bearer anitracker123" ||
    (process.env.CRON_SECRET && authHeader === `Bearer ${process.env.CRON_SECRET}`)
  ) {
    return { authorized: true, isAdmin: true };
  }

  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (!token) {
    return { authorized: false, isAdmin: false };
  }

  try {
    await verifyFirebaseIdToken(token);
    return { authorized: true, isAdmin: false };
  } catch {
    return { authorized: false, isAdmin: false };
  }
}

async function handleSyncRequest(req: Request) {
  try {
    const auth = await authorizeSyncRequest(req);
    if (!auth.authorized) {
      return withCors(
        NextResponse.json({ error: "Unauthorized" }, { status: 401 })
      );
    }

    const url = new URL(req.url);
    if (auth.isAdmin && url.searchParams.get("checkGemini") === "1") {
      const result = await checkGeminiBreakRefiner();
      return withCors(NextResponse.json(result, { status: result.ok ? 200 : 502 }));
    }

    const force = auth.isAdmin && url.searchParams.get("force") === "1";

    const summary = await runBreakSync(adminDb, { force });
    return withCors(NextResponse.json({ ok: true, ...summary }));
  } catch (err) {
    console.error("sync-breaks route error:", err);
    return withCors(
      NextResponse.json(
        {
          error:
            err instanceof Error ? err.message : "Break sync failed",
        },
        { status: 500 }
      )
    );
  }
}

export async function GET(req: Request) {
  return handleSyncRequest(req);
}

export async function POST(req: Request) {
  return handleSyncRequest(req);
}
