import { auth } from "@/lib/firebase";
import { isNativeApp } from "@/lib/platform";
import { useAppStore } from "@/lib/store";
import { toast } from "@/lib/ui-feedback";
import {
  finishNativeOutboxJob,
  fixedForPending,
  getNativeOutboxJobs,
  isNativeOffline,
} from "@/lib/nativeOffline";
import {
  saveUserWork,
  updateEpisodeProgress,
  updateUserWorkStatus,
} from "@/lib/db/works";
import {
  addSingleEpisodeFeedback,
  createReviewList,
} from "@/lib/db/feedback";
import { scheduleNativeReleaseNotificationsDebounced } from "@/lib/nativeReleaseNotifications";

export interface SyncOutboxResult {
  synced: number;
  remaining: number;
}

let activeSyncPromise: Promise<SyncOutboxResult> | null = null;

function isLikelyNetworkError(err: unknown): boolean {
  if (isNativeOffline()) return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /network|fetch|unavailable|offline|timeout|aborted|failed to get/i.test(
    msg
  );
}

export async function syncNativeOfflineOutbox(): Promise<SyncOutboxResult> {
  if (!isNativeApp() || isNativeOffline()) {
    return { synced: 0, remaining: 0 };
  }

  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  const syncJobs = async (): Promise<SyncOutboxResult> => {
    const store = useAppStore.getState();
    const initialJobs = await getNativeOutboxJobs();
    store.setPendingOfflineCount(initialJobs.length);

    if (initialJobs.length === 0) {
      return { synced: 0, remaining: 0 };
    }

    const currentUser = auth?.currentUser;
    if (!currentUser) {
      return { synced: 0, remaining: initialJobs.length };
    }

    store.setIsSyncingOffline(true);
    let synced = 0;

    try {
      for (const job of initialJobs) {
        if (isNativeOffline()) break;
        if (job.userId !== currentUser.uid) continue;

        try {
          if (job.type === "WORK_PATCH") {
            if (
              job.kind === "progress" &&
              typeof job.patch.current_episode === "number"
            ) {
              await updateEpisodeProgress(
                job.userId,
                job.workId,
                job.patch.current_episode,
                true
              );
            } else if (job.kind === "status" && job.patch.status) {
              await updateUserWorkStatus(
                job.userId,
                job.workId,
                job.patch.status,
                true
              );
            } else {
              await saveUserWork(job.userId, job.workId, job.patch, true);
            }
          } else if (job.type === "CREATE_REVIEW_LIST") {
            await createReviewList(
              job.userId,
              job.title,
              job.items,
              fixedForPending(job)
            );
          } else if (job.type === "ADD_SINGLE_FEEDBACK") {
            await addSingleEpisodeFeedback(
              job.userId,
              job.item,
              fixedForPending(job)
            );
          }

          await finishNativeOutboxJob(job);
          synced++;
        } catch (err) {
          console.warn(`Offline outbox sync failed for job ${job.id}:`, err);
          if (isLikelyNetworkError(err)) {
            break;
          }
        }
      }
    } finally {
      store.setIsSyncingOffline(false);
      const remainingJobs = await getNativeOutboxJobs().catch(() => []);
      store.setPendingOfflineCount(remainingJobs.length);
    }

    if (synced > 0) {
      toast.success(
        synced === 1
          ? "1 Offline-Änderung synchronisiert!"
          : `${synced} Offline-Änderungen synchronisiert!`
      );
      store.triggerReload();
      scheduleNativeReleaseNotificationsDebounced(currentUser.uid);
    }

    return {
      synced,
      remaining: (await getNativeOutboxJobs().catch(() => [])).length,
    };
  };

  // One page at a time: otherwise the app and the floating review window could
  // both send the same waiting reviews when the connection returns.
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  activeSyncPromise = (async () => {
    try {
      return await (locks
        ? locks.request("anipulse-outbox-sync", syncJobs)
        : syncJobs());
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}
