"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Download, ExternalLink, X } from "lucide-react";
import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { auth } from "@/lib/firebase";
import { isNativeApp, normalizeNativeRoute } from "@/lib/platform";
import { useAppStore } from "@/lib/store";
import {
  OTA_READY_EVENT,
  OtaReadyDetail,
  applyOtaUpdateNow,
  initNativeLifecycle,
  initOfflineFirstOtaUpdater,
  setupNativePushListeners,
} from "@/lib/nativeBridge";
import {
  scheduleNativeReleaseNotificationsDebounced,
  setupNativeLocalNotificationListeners,
} from "@/lib/nativeReleaseNotifications";
import {
  isNativeOffline,
  subscribeNativeOfflineChanges,
} from "@/lib/nativeOffline";
import {
  clearNativeWidgets,
  consumePendingWidgetIncrements,
  setupNativeWidgetRouteListener,
  syncNativeWidgetsDebounced,
  syncNativeWidgetsFromCache,
} from "@/lib/nativeWidgets";
import {
  ApkUpdateInfo,
  checkForApkUpdate,
  formatApkVersionTag,
  openApkUpdateInBrowser,
} from "@/lib/apkUpdateCheck";

function getTimezoneSignature(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return `${tz}|${new Date().getTimezoneOffset()}`;
  } catch {
    return `${new Date().getTimezoneOffset()}`;
  }
}

let apkUpdateDismissedInSession = false;
let apkUpdateCheckDoneInSession = false;
let cachedSessionApkUpdate: ApkUpdateInfo | null = null;
let activeApkCheckPromise: Promise<ApkUpdateInfo | null> | null = null;

export function NativeAppManager() {
  const router = useRouter();
  const [readyUpdate, setReadyUpdate] = useState<OtaReadyDetail | null>(null);
  const [apkUpdate, setApkUpdate] = useState<ApkUpdateInfo | null>(() =>
    apkUpdateDismissedInSession ? null : cachedSessionApkUpdate
  );
  const [isApplying, setIsApplying] = useState(false);
  const apkDialogRef = useRef<HTMLDialogElement | null>(null);
  const apkDialogTitleId = useId();
  const apkDialogDescId = useId();

  useEffect(() => {
    if (!isNativeApp()) return;

    let disposed = false;
    let cleanupOta: (() => void) | null = null;
    let lastTzSignature = getTimezoneSignature();
    let lastResumeSyncAt = 0;

    const handleResumeSync = () => {
      const now = Date.now();
      if (now - lastResumeSyncAt < 1000) {
        return;
      }
      lastResumeSyncAt = now;

      const nextSignature = getTimezoneSignature();
      const uid = auth?.currentUser?.uid;
      if (nextSignature !== lastTzSignature) {
        lastTzSignature = nextSignature;
        useAppStore.getState().triggerReload();
        if (uid) {
          scheduleNativeReleaseNotificationsDebounced(uid);
        }
      }
      if (uid) {
        consumePendingWidgetIncrements(uid)
          .then((applied) => {
            if (!applied) {
              syncNativeWidgetsDebounced(uid);
            }
          })
          .catch(() => {});
      }
    };

    const handleOtaReadyEvent = (e: Event) => {
      const custom = e as CustomEvent<OtaReadyDetail>;
      if (custom?.detail?.bundleId) {
        setReadyUpdate(custom.detail);
      }
    };

    window.addEventListener(OTA_READY_EVENT, handleOtaReadyEvent);

    initOfflineFirstOtaUpdater((detail) => {
      if (!disposed) {
        setReadyUpdate(detail);
      }
    })
      .then((cleanup) => {
        if (disposed) cleanup();
        else cleanupOta = cleanup;
      })
      .catch(() => {});

    const runSessionApkCheck = () => {
      if (
        disposed ||
        apkUpdateDismissedInSession ||
        isNativeOffline() ||
        (apkUpdateCheckDoneInSession && !activeApkCheckPromise)
      ) {
        return;
      }
      if (!activeApkCheckPromise) {
        apkUpdateCheckDoneInSession = true;
        activeApkCheckPromise = checkForApkUpdate({
          force: true,
          respectDismissed: false,
        }).finally(() => {
          activeApkCheckPromise = null;
        });
      }
      activeApkCheckPromise
        .then((info) => {
          if (!apkUpdateDismissedInSession && info) {
            cachedSessionApkUpdate = info;
            if (!disposed) {
              setApkUpdate(info);
            }
          }
        })
        .catch(() => {
          apkUpdateCheckDoneInSession = false;
        });
    };

    runSessionApkCheck();

    const cleanupPush = setupNativePushListeners((route) => {
      router.push(route);
    });

    const cleanupLocalNotifs = setupNativeLocalNotificationListeners((route) => {
      router.push(route);
    });

    const cleanupWidgetRoutes = setupNativeWidgetRouteListener((route) => {
      router.push(normalizeNativeRoute(route));
    });

    const cleanupLifecycle = initNativeLifecycle();

    const unsubscribeOffline = subscribeNativeOfflineChanges(() => {
      syncNativeWidgetsDebounced(auth?.currentUser?.uid ?? null);
      runSessionApkCheck();
    });

    let prevAccentTheme = useAppStore.getState().accentTheme;
    let prevReloadTrigger = useAppStore.getState().reloadTrigger;
    const unsubscribeStore = useAppStore.subscribe((state) => {
      if (state.accentTheme !== prevAccentTheme) {
        prevAccentTheme = state.accentTheme;
        syncNativeWidgetsFromCache(auth?.currentUser?.uid ?? null, {
          force: true,
        }).catch(() => {});
      }
      if (state.reloadTrigger !== prevReloadTrigger) {
        prevReloadTrigger = state.reloadTrigger;
        syncNativeWidgetsDebounced(auth?.currentUser?.uid ?? null);
      }
    });

    const unsubscribeAuth = auth
      ? auth.onAuthStateChanged((currentUser) => {
          if (currentUser) {
            consumePendingWidgetIncrements(currentUser.uid)
              .then(() => syncNativeWidgetsFromCache(currentUser.uid))
              .catch(() => {});
          } else {
            clearNativeWidgets().catch(() => {});
          }
        })
      : () => {};

    let tzAppHandle: PluginListenerHandle | null = null;
    App.addListener("resume", handleResumeSync)
      .then((h) => {
        if (disposed) h.remove().catch(() => {});
        else tzAppHandle = h;
      })
      .catch(() => {});

    const onVisibilityChange = () => {
      if (!document.hidden) {
        handleResumeSync();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      disposed = true;
      window.removeEventListener(OTA_READY_EVENT, handleOtaReadyEvent);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      tzAppHandle?.remove().catch(() => {});
      unsubscribeAuth();
      unsubscribeStore();
      unsubscribeOffline();
      cleanupOta?.();
      cleanupPush();
      cleanupLocalNotifs();
      cleanupWidgetRoutes();
      cleanupLifecycle();
    };
  }, [router]);

  useEffect(() => {
    const dialog = apkDialogRef.current;
    if (!apkUpdate || !dialog) return;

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
  }, [apkUpdate]);

  const handleDismissApkUpdate = () => {
    apkUpdateDismissedInSession = true;
    cachedSessionApkUpdate = null;
    const dialog = apkDialogRef.current;
    if (dialog?.open) {
      try {
        dialog.returnValue = "later";
        dialog.close();
      } catch {
        // ignore close errors
      }
    }
    setApkUpdate(null);
  };

  if (apkUpdate && typeof document !== "undefined") {
    const currentLabel = formatApkVersionTag(apkUpdate.currentVersion);
    const latestLabel = formatApkVersionTag(apkUpdate.latestVersion);

    return createPortal(
      <dialog
        ref={apkDialogRef}
        data-blocking-modal="true"
        aria-labelledby={apkDialogTitleId}
        aria-describedby={apkDialogDescId}
        {...({ closedby: "none" } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
        }}
        onClose={(e) => {
          e.currentTarget.returnValue = "";
        }}
        className="apk-update-dialog fixed inset-0 m-auto w-[calc(100vw-2rem)] max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl border border-accent-border bg-surface p-0 text-foreground shadow-2xl open:animate-fade-in"
      >
        <div className="flex flex-col items-center p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-accent-border bg-accent-soft text-accent-text shadow-accent-glow">
            <Download size={26} />
          </div>

          <h1
            id={apkDialogTitleId}
            className="mt-4 text-lg font-extrabold tracking-tight text-white"
          >
            Neues App-Update verfügbar
          </h1>

          <div className="mt-3 w-full rounded-2xl border border-gray-800 bg-surface-inset px-4 py-3">
            {(currentLabel || latestLabel) && (
              <p className="text-sm font-bold text-white">
                {currentLabel && latestLabel ? (
                  <>
                    <span className="text-gray-300">{currentLabel}</span>
                    <span className="mx-1.5 text-gray-500">→</span>
                    <span className="text-accent-light">{latestLabel}</span>
                  </>
                ) : (
                  <span className="text-accent-light">
                    {latestLabel || currentLabel}
                  </span>
                )}
              </p>
            )}
            <p className="mt-1 text-[11px] text-gray-400">
              {apkUpdate.sizeLabel
                ? `${apkUpdate.sizeLabel} · direkt drüberinstallierbar`
                : "Direkt drüberinstallierbar · Daten bleiben erhalten"}
            </p>
          </div>

          <p
            id={apkDialogDescId}
            className="mt-3.5 text-xs leading-relaxed text-gray-300"
          >
            Eine neue AniPulse-APK steht auf App-Hub bereit. Lade sie im
            Browser herunter und installiere sie direkt über deine bestehende
            App.
          </p>

          <div className="mt-5 flex w-full flex-col gap-2.5">
            <button
              type="button"
              autoFocus
              onClick={() => openApkUpdateInBrowser(apkUpdate.updateUrl)}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent hover:bg-accent-hover active:scale-[0.99] px-4 py-3 text-sm font-bold text-white shadow-accent-glow transition"
            >
              <ExternalLink size={16} />
              Update im Browser laden
            </button>
            <button
              type="button"
              onClick={handleDismissApkUpdate}
              className="w-full rounded-2xl border border-gray-800 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-semibold text-gray-300 hover:text-white transition"
            >
              Später erinnern
            </button>
          </div>
        </div>
      </dialog>,
      document.body
    );
  }

  if (!readyUpdate) {
    return null;
  }

  return (
    <div
      role="status"
      className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[125] w-[calc(100vw-2rem)] max-w-sm animate-fade-in"
    >
      <div className="flex items-center gap-3 rounded-2xl border border-accent-border bg-surface/95 p-3.5 shadow-2xl backdrop-blur-md">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text border border-accent-border">
          <Download size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-white leading-tight">
            Neues App-Update bereit
          </p>
          <p className="text-[11px] text-gray-400 truncate mt-0.5">
            Version {readyUpdate.version}
          </p>
        </div>
        <button
          type="button"
          disabled={isApplying}
          onClick={() => {
            setIsApplying(true);
            applyOtaUpdateNow(readyUpdate.bundleId).catch(() => {
              setIsApplying(false);
            });
          }}
          className="shrink-0 rounded-xl bg-accent hover:bg-accent-hover px-3 py-1.5 text-xs font-bold text-white transition disabled:opacity-60"
        >
          {isApplying ? "Lädt..." : "Jetzt laden"}
        </button>
        <button
          type="button"
          onClick={() => setReadyUpdate(null)}
          className="shrink-0 p-1 text-gray-400 hover:text-white rounded-lg"
          aria-label="Update-Hinweis schließen"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
