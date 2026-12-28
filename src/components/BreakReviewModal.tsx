"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  ExternalLink,
  PauseCircle,
  Sparkles,
  XCircle,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { useAppStore } from "@/lib/store";
import { getAllUserWorks } from "@/lib/db/works";
import {
  getEndOfWeeksFromNow,
  getPausedWorksMap,
  INDEFINITE_PAUSE_UNTIL,
  WorkPauseRecord,
} from "@/lib/db/pauses";
import {
  computeRhythmPause,
  formatPauseStatusLabel,
  getCalendarOverrides,
  type CalendarOverride,
} from "@/lib/db/calendar";
import {
  buildAutoPauseSeenKey,
  dismissAutoPauseGlobally,
  getBreakSuggestionsDoc,
  getSeenAutoPauseKeys,
  markAutoPauseSeen,
  OPEN_BREAK_REVIEW_EVENT,
  openExternalSourceUrl,
  respondToBreakSuggestion,
  triggerBreakSyncIfStale,
} from "@/lib/db/breaks";
import { fetchAniListBatch } from "@/lib/anilist";
import { getAniListTitle } from "@/types/anilist";
import type { BreakSuggestionItem } from "@/lib/breaks/types";
import { isNativeApp } from "@/lib/platform";
import { isNativeOffline } from "@/lib/nativeOffline";
import { scheduleNativeReleaseNotificationsDebounced } from "@/lib/nativeReleaseNotifications";
import { syncNativeWidgetsDebounced } from "@/lib/nativeWidgets";
import { toast } from "@/lib/ui-feedback";

type BreakReviewEntry =
  | {
      entryKind: "suggestion";
      key: string;
      work_id: string;
      work_title: string;
      work_type: "ANIME" | "MANGA";
      cover_image?: string;
      reason: string;
      headline?: string;
      paused_until: string;
      source_label: string;
      source_url: string;
      suggestion: BreakSuggestionItem;
      /** End of a pause that skips one or two releases, if the rhythm is known */
      rhythmUntil?: { one: string; two: string };
    }
  | {
      entryKind: "auto_notice";
      key: string;
      seenKey: string;
      work_id: string;
      work_title: string;
      work_type: "ANIME" | "MANGA";
      cover_image?: string;
      reason: string;
      paused_until: string;
      source_label: string;
      source_url?: string;
      event_key?: string;
      pause: WorkPauseRecord;
    };

let breakModalDismissedInSession = false;
let cachedBreakQueue: BreakReviewEntry[] = [];
let cachedQueueUid: string | null = null;
let staleSyncTriggeredInSession = false;
let breakModalDismissedAtMs = 0;
let lastQueueLoadMs = 0;

const RESUME_RELOAD_INTERVAL_MS = 10 * 60 * 1000;
const DISMISSED_REMINDER_MS = 12 * 60 * 60 * 1000;

export function BreakReviewModal() {
  const isUpdateModalOpen = useAppStore((s) => s.isUpdateModalOpen);
  const [queue, setQueue] = useState<BreakReviewEntry[]>(() =>
    breakModalDismissedInSession ? [] : cachedBreakQueue
  );
  const [hiddenForSession, setHiddenForSession] = useState<boolean>(
    () => breakModalDismissedInSession
  );
  const [selectedUntilByKey, setSelectedUntilByKey] = useState<
    Record<string, string>
  >({});
  const [durationChoiceByKey, setDurationChoiceByKey] = useState<
    Record<string, "suggested" | "1w" | "2w" | "indef">
  >({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const disposedRef = useRef(false);

  const loadQueueForUser = useCallback(
    async (uid: string, forceShow: boolean = false, focusWorkId?: string) => {
      if (isNativeOffline()) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return;
      }

      lastQueueLoadMs = Date.now();
      try {
        const nowIso = new Date().toISOString();
        const [userWorks, suggestionsDoc, pausedMap] = await Promise.all([
          getAllUserWorks(uid),
          getBreakSuggestionsDoc().catch(() => ({
            items: [],
            updated_at: "",
          })),
          getPausedWorksMap().catch(
            (): Record<string, WorkPauseRecord> => ({})
          ),
        ]);

        if (disposedRef.current) return;

        const followedSet = new Set(
          userWorks
            .filter((w) => w.status === "CURRENT")
            .map((w) => w.work_id)
        );
        const typeByWorkId: Record<string, "ANIME" | "MANGA"> = {};
        userWorks.forEach((w) => {
          typeByWorkId[w.work_id] = "ANIME";
        });

        const buildEntries = async (
          rawSuggestions: BreakSuggestionItem[],
          pauses: Record<string, WorkPauseRecord>
        ): Promise<BreakReviewEntry[]> => {
          const entries: BreakReviewEntry[] = [];
          const seenKeys = getSeenAutoPauseKeys();

          const pendingForUser = rawSuggestions.filter(
            (item) =>
              item.status === "pending" &&
              (followedSet.has(item.work_id) || item.work_id === focusWorkId) &&
              item.suggested_paused_until > nowIso
          );
          if (focusWorkId) {
            pendingForUser.sort(
              (a, b) =>
                Number(b.work_id === focusWorkId) -
                Number(a.work_id === focusWorkId)
            );
          }

          const [suggestedMedia, overrides] =
            pendingForUser.length > 0
              ? await Promise.all([
                  fetchAniListBatch(
                    pendingForUser.map((item) => Number(item.work_id))
                  ).catch(() => []),
                  getCalendarOverrides(),
                ])
              : [[], {} as Record<string, CalendarOverride>];
          const getRhythmUntil = (workId: string) => {
            const base = {
              media: suggestedMedia.find((m) => String(m.id) === workId),
              override: overrides[workId],
            };
            const one = computeRhythmPause({ ...base, releases: 1 });
            const two = computeRhythmPause({ ...base, releases: 2 });
            return one && two
              ? { one: one.untilIso, two: two.untilIso }
              : undefined;
          };

          for (const item of pendingForUser) {
            entries.push({
              entryKind: "suggestion",
              key: `sug:${item.id}`,
              work_id: item.work_id,
              work_title: item.work_title,
              work_type: item.work_type,
              cover_image: item.cover_image,
              reason: item.reason,
              headline: item.headline,
              paused_until: item.suggested_paused_until,
              source_label: item.source_label,
              source_url: item.source_url,
              suggestion: item,
              rhythmUntil: getRhythmUntil(item.work_id),
            });
          }

          const unseenAutoPauses = Object.values(pauses).filter((p) => {
            if (!p.auto || !p.paused || p.paused_until <= nowIso) return false;
            if (!followedSet.has(p.work_id)) return false;
            const seenKey = buildAutoPauseSeenKey(p);
            return !seenKeys.has(seenKey);
          });

          let mediaById: Record<
            string,
            { title: string; type: "ANIME" | "MANGA"; cover?: string }
          > = {};
          if (unseenAutoPauses.length > 0) {
            const numericIds = unseenAutoPauses
              .map((p) => Number.parseInt(p.work_id, 10))
              .filter((n) => Number.isInteger(n) && n > 0);
            if (numericIds.length > 0) {
              const mediaList = await fetchAniListBatch(numericIds).catch(
                () => []
              );
              const nextMedia: typeof mediaById = {};
              for (const m of mediaList) {
                nextMedia[String(m.id)] = {
                  title: getAniListTitle(m),
                  type: m.type === "MANGA" ? "MANGA" : "ANIME",
                  cover:
                    m.coverImage?.large || m.coverImage?.medium || undefined,
                };
              }
              mediaById = nextMedia;
            }
          }

          for (const p of unseenAutoPauses) {
            const info = mediaById[p.work_id];
            const seenKey = buildAutoPauseSeenKey(p);
            entries.push({
              entryKind: "auto_notice",
              key: `auto:${seenKey}`,
              seenKey,
              work_id: p.work_id,
              work_title: info?.title || `Werk #${p.work_id}`,
              work_type: info?.type || typeByWorkId[p.work_id] || "MANGA",
              cover_image: info?.cover,
              reason:
                p.reason ||
                formatPauseStatusLabel(p.paused_until),
              paused_until: p.paused_until,
              source_label: p.source_label || "Automatische Erkennung",
              source_url: p.source_url,
              event_key: p.event_key,
              pause: p,
            });
          }

          return entries;
        };

        const initialEntries = await buildEntries(
          suggestionsDoc.items || [],
          pausedMap
        );
        if (disposedRef.current) return;

        cachedQueueUid = uid;
        cachedBreakQueue = initialEntries;
        if (forceShow) {
          breakModalDismissedInSession = false;
          setHiddenForSession(false);
        }
        if (forceShow || !breakModalDismissedInSession) {
          setQueue(initialEntries);
        }

        // Background stale sync (at most once per 12h globally, once per session check)
        if (!staleSyncTriggeredInSession && followedSet.size > 0) {
          staleSyncTriggeredInSession = true;
          const ranSync = await triggerBreakSyncIfStale();
          if (ranSync && !disposedRef.current) {
            const [freshSugs, freshPauses] = await Promise.all([
              getBreakSuggestionsDoc().catch(() => ({
                items: [],
                updated_at: "",
              })),
              getPausedWorksMap().catch(
                (): Record<string, WorkPauseRecord> => ({})
              ),
            ]);
            if (disposedRef.current) return;
            const freshEntries = await buildEntries(
              freshSugs.items || [],
              freshPauses
            );
            if (disposedRef.current) return;
            cachedBreakQueue = freshEntries;
            if (!breakModalDismissedInSession || forceShow) {
              setQueue(freshEntries);
            }
          }
        }
      } catch (err) {
        console.warn("BreakReviewModal load failed:", err);
      }
    },
    []
  );

  useEffect(() => {
    disposedRef.current = false;
    if (!auth) return;

    const unsubscribe = auth.onAuthStateChanged((currentUser) => {
      if (!currentUser) {
        cachedBreakQueue = [];
        cachedQueueUid = null;
        setQueue([]);
        return;
      }
      if (
        cachedQueueUid === currentUser.uid &&
        cachedBreakQueue.length > 0 &&
        !breakModalDismissedInSession
      ) {
        setQueue(cachedBreakQueue);
        return;
      }
      loadQueueForUser(currentUser.uid, false).catch(() => {});
    });

    const onOpenManual = (e: Event) => {
      const focusWorkId = (e as CustomEvent<{ workId?: string }>).detail?.workId;
      breakModalDismissedInSession = false;
      setHiddenForSession(false);
      const user = auth?.currentUser;
      if (user) {
        loadQueueForUser(user.uid, true, focusWorkId).catch(() => {});
      }
    };

    // An installed app often stays alive for days and is only resumed, so checking
    // once at startup would miss every break found since then.
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      const user = auth?.currentUser;
      if (!user) return;
      const nowMs = Date.now();
      if (nowMs - lastQueueLoadMs < RESUME_RELOAD_INTERVAL_MS) return;
      if (breakModalDismissedInSession) {
        if (nowMs - breakModalDismissedAtMs < DISMISSED_REMINDER_MS) return;
        breakModalDismissedInSession = false;
        setHiddenForSession(false);
      } else if (cachedBreakQueue.length > 0) {
        return; // the dialog is already open
      }
      staleSyncTriggeredInSession = false;
      loadQueueForUser(user.uid, false).catch(() => {});
    };

    window.addEventListener(OPEN_BREAK_REVIEW_EVENT, onOpenManual);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      disposedRef.current = true;
      window.removeEventListener(OPEN_BREAK_REVIEW_EVENT, onOpenManual);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribe();
    };
  }, [loadQueueForUser]);

  const currentItem =
    !isUpdateModalOpen && !hiddenForSession && queue.length > 0
      ? queue[0]
      : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!currentItem || !dialog) return;

    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
    }

    return () => {
      if (dialog.open) {
        try {
          dialog.close();
        } catch {
          // ignore close errors on unmount
        }
      }
    };
  }, [currentItem]);

  const removeCurrentFromQueue = (key: string) => {
    setQueue((prev) => {
      const next = prev.filter((item) => item.key !== key);
      cachedBreakQueue = next;
      if (next.length === 0) {
        const dialog = dialogRef.current;
        if (dialog?.open) {
          try {
            dialog.returnValue = "done";
            dialog.close();
          } catch {
            // ignore
          }
        }
      }
      return next;
    });
  };

  const syncAfterPauseChange = (workUid?: string) => {
    useAppStore.getState().triggerReload();
    if (workUid && isNativeApp()) {
      scheduleNativeReleaseNotificationsDebounced(workUid);
      syncNativeWidgetsDebounced(workUid);
    }
  };

  const handleConfirmSuggestion = async (
    entry: Extract<BreakReviewEntry, { entryKind: "suggestion" }>
  ) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    const chosenUntil = selectedUntilByKey[entry.key] || entry.paused_until;
    try {
      await respondToBreakSuggestion({
        action: "confirm",
        suggestionId: entry.suggestion.id,
        workId: entry.work_id,
        pausedUntilIso: chosenUntil,
        reason: entry.reason,
      });
      const restored = entry.suggestion.lifted_pause;
      if (restored?.auto && restored.paused_until === chosenUntil) {
        // Already answered here, so do not announce it as a new automatic pause
        markAutoPauseSeen(
          buildAutoPauseSeenKey({
            work_id: entry.work_id,
            event_key: restored.event_key,
            paused_until: restored.paused_until,
          })
        );
      }
      toast.success(`Pause für "${entry.work_title}" eingetragen.`);
      removeCurrentFromQueue(entry.key);
      syncAfterPauseChange(auth?.currentUser?.uid);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Pause konnte nicht gespeichert werden."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectSuggestion = async (
    entry: Extract<BreakReviewEntry, { entryKind: "suggestion" }>
  ) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await respondToBreakSuggestion({
        action: "reject",
        suggestionId: entry.suggestion.id,
      });
      toast.info(
        entry.suggestion.source === "lifted_pause"
          ? `"${entry.work_title}" läuft normal weiter.`
          : `Hinweis für "${entry.work_title}" verworfen.`
      );
      removeCurrentFromQueue(entry.key);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Aktion fehlgeschlagen."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAcknowledgeAutoPause = (
    entry: Extract<BreakReviewEntry, { entryKind: "auto_notice" }>
  ) => {
    if (isSubmitting) return;
    markAutoPauseSeen(entry.seenKey);
    removeCurrentFromQueue(entry.key);
  };

  const handleDismissAutoPause = async (
    entry: Extract<BreakReviewEntry, { entryKind: "auto_notice" }>
  ) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await dismissAutoPauseGlobally(entry.work_id, entry.event_key);
      markAutoPauseSeen(entry.seenKey);
      toast.success(`Pause für "${entry.work_title}" aufgehoben.`);
      removeCurrentFromQueue(entry.key);
      syncAfterPauseChange(auth?.currentUser?.uid);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Pause konnte nicht aufgehoben werden."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemindLater = () => {
    if (isSubmitting) return;
    breakModalDismissedInSession = true;
    breakModalDismissedAtMs = Date.now();
    setHiddenForSession(true);
    const dialog = dialogRef.current;
    if (dialog?.open) {
      try {
        dialog.returnValue = "later";
        dialog.close();
      } catch {
        // ignore close errors
      }
    }
  };

  if (!currentItem || typeof document === "undefined") {
    return null;
  }

  const activeChoice = durationChoiceByKey[currentItem.key] || "suggested";
  const isLiftedPause =
    currentItem.entryKind === "suggestion" &&
    currentItem.suggestion.source === "lifted_pause";
  const rhythmUntil =
    currentItem.entryKind === "suggestion" ? currentItem.rhythmUntil : undefined;
  const isMangaItem = currentItem.work_type === "MANGA";
  const effectiveUntil =
    selectedUntilByKey[currentItem.key] || currentItem.paused_until;

  return createPortal(
    <dialog
      ref={dialogRef}
      data-blocking-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      {...({ closedby: "none" } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
      }}
      onClose={(e) => {
        e.currentTarget.returnValue = "";
      }}
      className="native-update-dialog fixed inset-0 m-auto w-[calc(100vw-2rem)] max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl border border-amber-500/40 bg-surface p-0 text-foreground shadow-2xl open:animate-fade-in"
    >
      <div
        key={currentItem.key}
        className="flex flex-col items-center p-5 text-center"
      >
        <div className="flex w-full items-center justify-between text-[11px] font-bold">
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-amber-300">
            {currentItem.entryKind === "suggestion" ? (
              <Sparkles size={11} />
            ) : (
              <PauseCircle size={11} />
            )}
            {isLiftedPause
              ? "Pause aufgehoben · Stimmt das?"
              : currentItem.entryKind === "suggestion"
              ? "Vermutete Pause · Prüfen"
              : "Automatisch pausiert"}
          </span>
          <span className="text-gray-400">
            1 von {queue.length}
          </span>
        </div>

        <div className="mt-4 flex w-full items-center gap-3 text-left">
          {currentItem.cover_image ? (
            <img
              src={currentItem.cover_image}
              alt={currentItem.work_title}
              className="h-16 w-12 shrink-0 rounded-xl border border-gray-800 object-cover shadow"
            />
          ) : (
            <div className="flex h-16 w-12 shrink-0 items-center justify-center rounded-xl border border-gray-800 bg-surface-inset text-amber-300">
              <PauseCircle size={22} />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <span className="inline-block rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gray-400">
              {currentItem.work_type === "MANGA" ? "Manga" : "Anime"}
            </span>
            <h1
              id={titleId}
              className="mt-1 text-base font-extrabold leading-snug text-white line-clamp-2"
            >
              {currentItem.work_title}
            </h1>
          </div>
        </div>

        <div className="mt-3.5 w-full rounded-2xl border border-gray-800 bg-surface-inset px-3.5 py-3 text-left">
          <p className="text-xs font-bold text-amber-300">
            {formatPauseStatusLabel(effectiveUntil)}
          </p>
          <p className="mt-1 text-xs font-semibold text-white">
            {currentItem.reason}
          </p>
          {currentItem.entryKind === "suggestion" && currentItem.headline && (
            <p className="mt-1.5 text-[11px] italic text-gray-400 line-clamp-2">
              „{currentItem.headline}“
            </p>
          )}
          {currentItem.source_url && (
            <button
              type="button"
              onClick={() => openExternalSourceUrl(currentItem.source_url)}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-2.5 py-1 text-[11px] font-bold text-accent-light hover:bg-accent-soft-hover transition"
            >
              <ExternalLink size={12} />
              Quelle prüfen ({currentItem.source_label})
            </button>
          )}
        </div>

        {currentItem.entryKind === "suggestion" && (
          <div className="mt-3 w-full">
            <p className="text-left text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
              Pausendauer wählen
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  {
                    id: "suggested",
                    label: isLiftedPause ? "Wie vorher" : "Vorschlag",
                  },
                  {
                    id: "1w",
                    label: !rhythmUntil
                      ? "1 Woche"
                      : isMangaItem
                        ? "1 Kapitel"
                        : "1 Folge",
                  },
                  {
                    id: "2w",
                    label: !rhythmUntil
                      ? "2 Wochen"
                      : isMangaItem
                        ? "2 Kapitel"
                        : "2 Folgen",
                  },
                  { id: "indef", label: "Hiatus" },
                ] as const
              ).map((opt) => {
                const isSelected = activeChoice === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      let nextUntil = currentItem.paused_until;
                      if (opt.id === "1w")
                        nextUntil = rhythmUntil?.one || getEndOfWeeksFromNow(1);
                      else if (opt.id === "2w")
                        nextUntil = rhythmUntil?.two || getEndOfWeeksFromNow(2);
                      else if (opt.id === "indef")
                        nextUntil = INDEFINITE_PAUSE_UNTIL;
                      setDurationChoiceByKey((prev) => ({
                        ...prev,
                        [currentItem.key]: opt.id,
                      }));
                      setSelectedUntilByKey((prev) => ({
                        ...prev,
                        [currentItem.key]: nextUntil,
                      }));
                    }}
                    className={`rounded-xl px-2 py-1.5 text-[11px] font-bold border transition ${
                      isSelected
                        ? "border-accent-border-strong bg-accent-soft text-accent-light"
                        : "border-gray-800 bg-white/5 text-gray-300 hover:bg-white/10"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p
          id={descId}
          className="mt-3 text-[11px] leading-relaxed text-gray-400"
        >
          {isLiftedPause
            ? "Diese Pause wurde aufgehoben. War das ein Versehen, trägst du sie hier für alle Nutzer wieder ein."
            : currentItem.entryKind === "suggestion"
            ? "Eine Bestätigung trägt die Pause global für alle Nutzer ein (Kalender, Widgets & Benachrichtigungen passen sich automatisch an)."
            : "Diese Pause wurde automatisch erkannt und für deine Release-Pläne eingetragen."}
        </p>

        <div className="mt-4 flex w-full flex-col gap-2">
          {currentItem.entryKind === "suggestion" ? (
            <>
              <button
                type="button"
                autoFocus
                disabled={isSubmitting}
                onClick={() => handleConfirmSuggestion(currentItem)}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent hover:bg-accent-hover active:scale-[0.99] px-4 py-2.5 text-sm font-bold text-white shadow-accent-glow transition disabled:opacity-60"
              >
                <CheckCircle2 size={16} />
                {isSubmitting
                  ? "Speichert..."
                  : isLiftedPause
                    ? "Pause wieder eintragen"
                    : "Ja, Pause für alle eintragen"}
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleRejectSuggestion(currentItem)}
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-xs font-bold text-rose-200 transition disabled:opacity-50"
              >
                <XCircle size={14} />
                {isLiftedPause
                  ? "Passt so, keine Pause"
                  : "Stimmt nicht (Ignorieren)"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                autoFocus
                disabled={isSubmitting}
                onClick={() => handleAcknowledgeAutoPause(currentItem)}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent hover:bg-accent-hover active:scale-[0.99] px-4 py-2.5 text-sm font-bold text-white shadow-accent-glow transition disabled:opacity-60"
              >
                <CheckCircle2 size={16} />
                Verstanden / OK
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleDismissAutoPause(currentItem)}
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-xs font-bold text-rose-200 transition disabled:opacity-50"
              >
                <XCircle size={14} />
                Stimmt nicht – Pause aufheben
              </button>
            </>
          )}
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleRemindLater}
            className="mt-0.5 w-full rounded-xl py-1.5 text-[11px] font-semibold text-gray-400 hover:text-white transition disabled:opacity-50"
          >
            Später ansehen
          </button>
        </div>
      </div>
    </dialog>,
    document.body
  );
}
