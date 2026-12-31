"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, WifiOff } from "lucide-react";
import WhatsAppReviewFeed from "@/components/ui/WhatsAppReviewFeed";
import { fetchAniListBatch } from "@/lib/anilist";
import { auth } from "@/lib/firebase";
import { getCalendarOverrides, type CalendarOverride } from "@/lib/db/calendar";
import { getPausedWorksMap, type WorkPauseRecord } from "@/lib/db/pauses";
import { getAllUserWorks } from "@/lib/db/works";
import {
  markReviewOverlayChanged,
  minimizeWindow,
  openMainApp,
  turnOffFromReviewWindow,
} from "@/lib/nativeBubble";
import { mergeStoredNativeSnapshots } from "@/lib/nativeOffline";
import { syncNativeOfflineOutbox } from "@/lib/nativeOfflineSync";
import { useAppStore } from "@/lib/store";
import type { AniListMedia } from "@/types/anilist";
import type { UserWork } from "@/types/database";

const DRAFT_KEY = "anipulse_review_overlay_draft";
const REFRESH_AFTER_MS = 60 * 1000;

interface ReviewData {
  works: UserWork[];
  media: Record<string, AniListMedia>;
  overrides: Record<string, CalendarOverride>;
  pauses: Record<string, WorkPauseRecord>;
}

async function loadReviewData(uid: string): Promise<ReviewData> {
  await mergeStoredNativeSnapshots();
  const [works, overrides, pauses] = await Promise.all([
    getAllUserWorks(uid),
    getCalendarOverrides(),
    getPausedWorksMap().catch(() => ({})),
  ]);
  const ids = works.map((w) => parseInt(w.work_id, 10)).filter((id) => id > 0);
  const mediaList = ids.length > 0 ? await fetchAniListBatch(ids) : [];
  return {
    works,
    overrides,
    pauses,
    media: Object.fromEntries(mediaList.map((m) => [String(m.id), m])),
  };
}

export function ReviewOverlayClient() {
  const isOnline = useAppStore((s) => s.isOnline);
  const reloadTrigger = useAppStore((s) => s.reloadTrigger);
  // undefined = login state not known yet
  const [uid, setUid] = useState<string | null | undefined>(undefined);
  const [data, setData] = useState<ReviewData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const lastLoadAt = useRef(0);

  const load = useCallback(async (userId: string) => {
    lastLoadAt.current = Date.now();
    try {
      const next = await loadReviewData(userId);
      setData(next);
      setLoadFailed(false);
    } catch (err) {
      console.error("Failed to load review window data:", err);
      lastLoadAt.current = 0;
      setLoadFailed(true);
    }
  }, []);

  useEffect(
    () =>
      auth.onAuthStateChanged((user) => {
        setUid(user?.uid ?? null);
        setData(null);
        if (user) load(user.uid);
      }),
    [load]
  );

  useEffect(() => {
    if (reloadTrigger <= 0 || !uid) return;
    const timer = window.setTimeout(() => load(uid), 0);
    return () => window.clearTimeout(timer);
  }, [reloadTrigger, uid, load]);

  useEffect(() => {
    const refresh = () => {
      useAppStore.getState().setIsOnline(navigator.onLine);
      if (document.hidden) return;
      if (navigator.onLine) syncNativeOfflineOutbox().catch(() => {});
      if (uid && Date.now() - lastLoadAt.current > REFRESH_AFTER_MS) load(uid);
    };
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [uid, load]);

  const handleProgressUpdated = (workId: string, episode: number) => {
    setData(
      (prev) =>
        prev && {
          ...prev,
          works: prev.works.map((w) =>
            w.work_id === workId ? { ...w, current_episode: episode } : w
          ),
        }
    );
  };

  return (
    <div className="review-overlay fixed inset-0 flex flex-col">
      <button
        type="button"
        onClick={minimizeWindow}
        aria-label="Minimieren und weiterlesen"
        className="w-full shrink-0"
        style={{ height: "calc(var(--safe-area-inset-top, 0px) + 3rem)" }}
      />
      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col rounded-t-3xl border-t border-white/10 bg-app shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-gray-800 px-4 py-3">
          <h1 className="text-sm font-bold text-white">Bewerten</h1>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={turnOffFromReviewWindow}
              aria-label="Schwebenden Button ausschalten"
              className="px-3 py-2 text-xs font-medium text-gray-400 hover:text-white transition-colors"
            >
              Ausschalten
            </button>
            <button
              type="button"
              onClick={minimizeWindow}
              className="flex items-center gap-1.5 rounded-xl bg-white/5 hover:bg-white/10 px-3 py-2 text-xs font-semibold text-gray-200 transition-colors"
            >
              <ChevronDown size={15} />
              Weiterlesen
            </button>
          </div>
        </div>

        <div
          className="flex-1 overflow-y-auto overscroll-contain px-4 pt-4"
          style={{ paddingBottom: "calc(var(--safe-area-inset-bottom, 0px) + 1rem)" }}
        >
          {!isOnline && (
            <p className="mb-3 flex items-center gap-2 rounded-xl border border-orange-500/40 bg-orange-500/10 px-3 py-2 text-xs text-orange-200">
              <WifiOff size={14} className="shrink-0" />
              Offline: Reviews werden gespeichert und später gesendet.
            </p>
          )}

          {uid === null ? (
            <div className="py-10 text-center text-sm text-gray-400">
              <p>Melde dich zuerst in AniPulse an.</p>
              <button
                type="button"
                onClick={openMainApp}
                className="mt-4 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2.5 text-sm font-bold text-white transition-colors"
              >
                AniPulse öffnen
              </button>
            </div>
          ) : uid && data ? (
            <WhatsAppReviewFeed
              currentUserUid={uid}
              userWorks={data.works}
              userAniListDetails={data.media}
              calendarOverrides={data.overrides}
              pausedWorksMap={data.pauses}
              onProgressUpdated={handleProgressUpdated}
              composerOnly={{
                draftStorageKey: `${DRAFT_KEY}_${uid}`,
                onPosted: markReviewOverlayChanged,
              }}
            />
          ) : uid && loadFailed ? (
            <div className="py-10 text-center text-sm text-gray-400">
              <p>Deine Werke konnten nicht geladen werden.</p>
              <button
                type="button"
                onClick={() => {
                  setLoadFailed(false);
                  load(uid);
                }}
                className="mt-4 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2.5 text-sm font-bold text-white transition-colors"
              >
                Noch einmal versuchen
              </button>
            </div>
          ) : (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-accent-text" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
