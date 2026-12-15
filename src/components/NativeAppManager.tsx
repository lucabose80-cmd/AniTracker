"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, X } from "lucide-react";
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
import { subscribeNativeOfflineChanges } from "@/lib/nativeOffline";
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
  dismissApkUpdate,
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

export function NativeAppManager() {
  const router = useRouter();
  const [readyUpdate, setReadyUpdate] = useState<OtaReadyDetail | null>(null);
  const [apkUpdate, setApkUpdate] = useState<ApkUpdateInfo | null>(null);
  const [isApplying, setIsApplying] = useState(false);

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

    checkForApkUpdate({ respectDismissed: true })
      .then((info) => {
        if (!disposed && info) {
          setApkUpdate(info);
        }
      })
      .catch(() => {});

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

  if (apkUpdate) {
    const currentLabel = formatApkVersionTag(apkUpdate.currentVersion);
    const latestLabel = formatApkVersionTag(apkUpdate.latestVersion);
    const subtitle = [
      currentLabel && latestLabel
        ? `${currentLabel} → ${latestLabel}`
        : latestLabel || currentLabel,
      apkUpdate.sizeLabel,
    ]
      .filter(Boolean)
      .join(" · ");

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
              Neues APK-Update verfügbar
            </p>
            {subtitle && (
              <p className="text-[11px] text-gray-400 truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => openApkUpdateInBrowser(apkUpdate.updateUrl)}
            className="shrink-0 rounded-xl bg-accent hover:bg-accent-hover px-3 py-1.5 text-xs font-bold text-white transition"
          >
            Herunterladen
          </button>
          <button
            type="button"
            onClick={() => {
              dismissApkUpdate(apkUpdate.latestCode);
              setApkUpdate(null);
            }}
            className="shrink-0 p-1 text-gray-400 hover:text-white rounded-lg"
            aria-label="APK-Update-Hinweis schließen"
          >
            <X size={15} />
          </button>
        </div>
      </div>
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
