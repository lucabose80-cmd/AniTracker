"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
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
import { applyReviewOverlayChanges } from "@/lib/nativeBubble";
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

function formatOtaSizeLabel(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function getOtaVersionParts(detail: OtaReadyDetail): {
  primary: string;
  buildTag: string | null;
} {
  const appVer = detail.appVersion?.trim();
  const rawVer = detail.version.trim();
  if (appVer) {
    const prefix = `${appVer}-`;
    const suffix = rawVer.startsWith(prefix) ? rawVer.slice(prefix.length) : null;
    return {
      primary: formatApkVersionTag(appVer),
      buildTag: suffix && suffix.length <= 12 ? suffix : null,
    };
  }
  const dashIdx = rawVer.indexOf("-");
  if (dashIdx > 0) {
    const base = rawVer.slice(0, dashIdx);
    const suffix = rawVer.slice(dashIdx + 1);
    return {
      primary: formatApkVersionTag(base),
      buildTag: suffix && suffix.length <= 12 ? suffix : null,
    };
  }
  return {
    primary: formatApkVersionTag(rawVer) || rawVer,
    buildTag: null,
  };
}

let apkUpdateDismissedInSession = false;
let apkUpdateCheckDoneInSession = false;
let cachedSessionApkUpdate: ApkUpdateInfo | null = null;
let activeApkCheckPromise: Promise<ApkUpdateInfo | null> | null = null;
let otaUpdateDismissedInSession = false;
let cachedSessionOtaUpdate: OtaReadyDetail | null = null;

export function NativeAppManager() {
  const router = useRouter();
  const [readyUpdate, setReadyUpdate] = useState<OtaReadyDetail | null>(() =>
    otaUpdateDismissedInSession ? null : cachedSessionOtaUpdate
  );
  const [apkUpdate, setApkUpdate] = useState<ApkUpdateInfo | null>(() =>
    apkUpdateDismissedInSession ? null : cachedSessionApkUpdate
  );
  const [isApplying, setIsApplying] = useState(false);
  const updateDialogRef = useRef<HTMLDialogElement | null>(null);
  const updateDialogTitleId = useId();
  const updateDialogDescId = useId();
  const activeUpdateType: "apk" | "ota" | null = apkUpdate
    ? "apk"
    : readyUpdate
      ? "ota"
      : null;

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

      applyReviewOverlayChanges().catch(() => {});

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

    const handleIncomingOtaUpdate = (detail: OtaReadyDetail) => {
      if (otaUpdateDismissedInSession) return;
      cachedSessionOtaUpdate = detail;
      if (!disposed) {
        setReadyUpdate(detail);
      }
    };

    const handleOtaReadyEvent = (e: Event) => {
      const custom = e as CustomEvent<OtaReadyDetail>;
      if (custom?.detail?.bundleId) {
        handleIncomingOtaUpdate(custom.detail);
      }
    };

    // Remember what was posted before the app started, so only later posts reload it.
    applyReviewOverlayChanges().catch(() => {});
    window.addEventListener(OTA_READY_EVENT, handleOtaReadyEvent);

    initOfflineFirstOtaUpdater(handleIncomingOtaUpdate)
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
    const dialog = updateDialogRef.current;
    if (!activeUpdateType || !dialog) return;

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
  }, [activeUpdateType]);

  useEffect(() => {
    useAppStore.getState().setIsUpdateModalOpen(activeUpdateType !== null);
    return () => {
      useAppStore.getState().setIsUpdateModalOpen(false);
    };
  }, [activeUpdateType]);

  const handleDismissApkUpdate = () => {
    apkUpdateDismissedInSession = true;
    cachedSessionApkUpdate = null;
    const dialog = updateDialogRef.current;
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

  const handleDismissOtaUpdate = () => {
    if (isApplying) return;
    otaUpdateDismissedInSession = true;
    cachedSessionOtaUpdate = null;
    const dialog = updateDialogRef.current;
    if (dialog?.open) {
      try {
        dialog.returnValue = "later";
        dialog.close();
      } catch {
        // ignore close errors
      }
    }
    setReadyUpdate(null);
  };

  const handleApplyOtaUpdate = () => {
    if (!readyUpdate || isApplying) return;
    setIsApplying(true);
    applyOtaUpdateNow(readyUpdate.bundleId).catch(() => {
      setIsApplying(false);
    });
  };

  if (!activeUpdateType || typeof document === "undefined") {
    return null;
  }

  const isApkUpdate = activeUpdateType === "apk" && apkUpdate !== null;
  const currentApkLabel = isApkUpdate
    ? formatApkVersionTag(apkUpdate.currentVersion)
    : "";
  const latestApkLabel = isApkUpdate
    ? formatApkVersionTag(apkUpdate.latestVersion)
    : "";
  const otaVersion =
    !isApkUpdate && readyUpdate ? getOtaVersionParts(readyUpdate) : null;
  const otaSizeLabel =
    !isApkUpdate && readyUpdate ? formatOtaSizeLabel(readyUpdate.size) : null;

  return createPortal(
    <dialog
      ref={updateDialogRef}
      data-blocking-modal="true"
      aria-labelledby={updateDialogTitleId}
      aria-describedby={updateDialogDescId}
      {...({ closedby: "none" } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
      }}
      onClose={(e) => {
        e.currentTarget.returnValue = "";
      }}
      className="native-update-dialog fixed inset-0 m-auto w-[calc(100vw-2rem)] max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl border border-accent-border bg-surface p-0 text-foreground shadow-2xl open:animate-fade-in"
    >
      <div
        key={activeUpdateType}
        className="flex flex-col items-center p-6 text-center"
      >
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-accent-border bg-accent-soft text-accent-text shadow-accent-glow">
          {isApkUpdate ? (
            <Download size={26} />
          ) : (
            <RefreshCw size={26} className={isApplying ? "animate-spin" : ""} />
          )}
        </div>

        <h1
          id={updateDialogTitleId}
          className="mt-4 text-lg font-extrabold tracking-tight text-white"
        >
          {isApkUpdate ? "Neues App-Update verfügbar" : "Neues App-Update bereit"}
        </h1>

        <div className="mt-3 w-full rounded-2xl border border-gray-800 bg-surface-inset px-4 py-3">
          {isApkUpdate ? (
            <>
              {(currentApkLabel || latestApkLabel) && (
                <p className="text-sm font-bold text-white">
                  {currentApkLabel && latestApkLabel ? (
                    <>
                      <span className="text-gray-300">{currentApkLabel}</span>
                      <span className="mx-1.5 text-gray-500">→</span>
                      <span className="text-accent-light">
                        {latestApkLabel}
                      </span>
                    </>
                  ) : (
                    <span className="text-accent-light">
                      {latestApkLabel || currentApkLabel}
                    </span>
                  )}
                </p>
              )}
              <p className="mt-1 text-[11px] text-gray-400">
                {apkUpdate.sizeLabel
                  ? `${apkUpdate.sizeLabel} · direkt drüberinstallierbar`
                  : "Direkt drüberinstallierbar · Daten & Login bleiben erhalten"}
              </p>
            </>
          ) : (
            <>
              {otaVersion && (
                <p className="text-sm font-bold text-white">
                  <span className="text-accent-light">
                    {otaVersion.primary}
                  </span>
                  {otaVersion.buildTag && (
                    <span className="ml-1.5 text-xs font-medium text-gray-400">
                      · {otaVersion.buildTag}
                    </span>
                  )}
                </p>
              )}
              <p className="mt-1 text-[11px] text-gray-400">
                {otaSizeLabel
                  ? `${otaSizeLabel} · bereits heruntergeladen`
                  : "Bereits heruntergeladen · sofort einsatzbereit"}
              </p>
            </>
          )}
        </div>

        <p
          id={updateDialogDescId}
          className="mt-3.5 text-xs leading-relaxed text-gray-300"
        >
          {isApkUpdate
            ? "Die neue APK-Version ist nötig, um einen reibungslosen Ablauf zu gewährleisten. Lade sie im Browser über App-Hub herunter und installiere sie direkt über die bestehende App – deine Daten und dein Login bleiben erhalten."
            : "Ein neues App-Update wurde bereits im Hintergrund geladen. Lade die App kurz neu, um die neuesten Verbesserungen direkt zu nutzen – deine Daten und dein Login bleiben erhalten."}
        </p>

        <div className="mt-5 flex w-full flex-col gap-2.5">
          {isApkUpdate ? (
            <>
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
            </>
          ) : (
            <>
              <button
                type="button"
                autoFocus
                disabled={isApplying}
                onClick={handleApplyOtaUpdate}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent hover:bg-accent-hover active:scale-[0.99] px-4 py-3 text-sm font-bold text-white shadow-accent-glow transition disabled:opacity-60"
              >
                <RefreshCw
                  size={16}
                  className={isApplying ? "animate-spin" : ""}
                />
                {isApplying ? "Lädt neu..." : "Jetzt neu laden"}
              </button>
              <button
                type="button"
                disabled={isApplying}
                onClick={handleDismissOtaUpdate}
                className="w-full rounded-2xl border border-gray-800 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-semibold text-gray-300 hover:text-white transition disabled:opacity-50"
              >
                Später erinnern
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>,
    document.body
  );
}
