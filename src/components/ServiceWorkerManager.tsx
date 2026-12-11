"use client";

import { useEffect } from "react";
import { useAppStore, applyAccentThemeToDocument } from "@/lib/store";
import { auth, db } from "@/lib/firebase";
import { syncExistingPushToken, setupOnMessage } from "@/lib/fcm";
import { isNativeApp } from "@/lib/platform";
import { refreshNativeOutboxCount } from "@/lib/nativeOffline";
import { syncNativeOfflineOutbox } from "@/lib/nativeOfflineSync";
import { scheduleNativeReleaseNotificationsDebounced } from "@/lib/nativeReleaseNotifications";
import type { User } from "firebase/auth";

export function ServiceWorkerManager() {
  const setIsOnline = useAppStore((state) => state.setIsOnline);
  const accentTheme = useAppStore((state) => state.accentTheme);

  // Sync accent theme to <html data-accent="...">
  useEffect(() => {
    applyAccentThemeToDocument(accentTheme);
  }, [accentTheme]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const nativeApp = isNativeApp();

    // Register /sw.js and unregister legacy firebase-messaging-sw.js (Web only; native uses Capgo + Capacitor Push)
    if (!nativeApp && "serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then(async (registrations) => {
          let hasMainSw = false;
          for (const registration of registrations) {
            if (
              registration.active?.scriptURL.includes("firebase-messaging-sw.js")
            ) {
              await registration.unregister();
            } else if (registration.active?.scriptURL.includes("/sw.js")) {
              hasMainSw = true;
            }
          }
          if (!hasMainSw) {
            try {
              await navigator.serviceWorker.register("/sw.js", { scope: "/" });
            } catch (swErr) {
              console.warn("ServiceWorker registration failed:", swErr);
            }
          }
        })
        .catch(console.warn);
    }

    if (nativeApp) {
      refreshNativeOutboxCount().catch(() => {});
    }

    // Online/Offline Detection (Web stays unchanged; native app syncs outbox + reloads on offline -> online)
    let wasOffline = !navigator.onLine;
    const syncNativeNetworkState = (online: boolean, allowReload: boolean) => {
      setIsOnline(online);
      if (!nativeApp) return;
      if (online) {
        const shouldFallbackReload = wasOffline && allowReload;
        wasOffline = false;
        syncNativeOfflineOutbox()
          .then((res) => {
            if (res.synced === 0 && shouldFallbackReload) {
              useAppStore.getState().triggerReload();
            }
          })
          .catch(() => {
            if (shouldFallbackReload) {
              useAppStore.getState().triggerReload();
            }
          });
      } else {
        wasOffline = true;
      }
    };

    const handleOnline = () => syncNativeNetworkState(true, true);
    const handleOffline = () => syncNativeNetworkState(false, false);
    const handleVisibilityChange = () => {
      if (nativeApp && document.visibilityState === "visible") {
        syncNativeNetworkState(navigator.onLine, true);
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    if (nativeApp) {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    syncNativeNetworkState(navigator.onLine, false);

    // Foreground push handler (Web only; native foreground push handled in NativeAppManager)
    const unsubscribeForegroundFcm = !nativeApp
      ? setupOnMessage((payload) => {
          if (
            typeof Notification !== "undefined" &&
            Notification.permission === "granted" &&
            payload?.notification
          ) {
            navigator.serviceWorker.ready
              .then((reg) => {
                const notifTag =
                  payload.data?.tag ||
                  `anipulse-fg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const notifIcon =
                  payload.notification?.icon ||
                  payload.data?.icon ||
                  "/anipulse-192x192.png";
                reg.showNotification(payload.notification?.title || "AniPulse", {
                  body: payload.notification?.body || "",
                  icon: notifIcon,
                  badge: "/anipulse-badge-96.png",
                  tag: notifTag,
                  renotify: true,
                  requireInteraction: true,
                  silent: false,
                  vibrate: [200, 100, 200],
                  data: payload.data,
                } as NotificationOptions);
              })
              .catch(() => {});
          }
        })
      : () => {};

    let unsubscribeVersionListener: (() => void) | null = null;
    let unsubscribeNotifications: (() => void) | null = null;
    let unsubscribeAuth: (() => void) | null = null;
    let isDisposed = false;

    const cleanupUserListeners = () => {
      if (unsubscribeVersionListener) {
        unsubscribeVersionListener();
        unsubscribeVersionListener = null;
      }
      if (unsubscribeNotifications) {
        unsubscribeNotifications();
        unsubscribeNotifications = null;
      }
    };

    const setupVersionCheck = async (user: User) => {
      if (!user || !db || isDisposed) return;

      const { doc, onSnapshot, collection, setDoc } = await import(
        "firebase/firestore"
      );
      if (isDisposed) return;

      const versionDocRef = doc(db, "app_config", "version");

      unsubscribeVersionListener = onSnapshot(versionDocRef, async (snap) => {
        if (!snap.exists()) return;

        const remoteVersion = snap.data()?.version;
        const storedVersion = localStorage.getItem("anitracker_seen_version");

        if (remoteVersion && remoteVersion !== storedVersion) {
          localStorage.setItem("anitracker_seen_version", remoteVersion);

          if (storedVersion !== null) {
            const notifRef = doc(collection(db, "notifications"));
            await setDoc(notifRef, {
              notification_id: notifRef.id,
              user_id: user.uid,
              actor_id: "SYSTEM",
              actor_name: `System Update (v${remoteVersion})`,
              actor_avatar: "/anipulse-192x192.png",
              type: "APP_UPDATE",
              text: `Neu: v${remoteVersion} ist da! Klicke hier zum Aktualisieren.`,
              timestamp: new Date().toISOString(),
              read: false,
            }).catch(console.error);
          }
        }
      });
    };

    (async () => {
      const { onAuthStateChanged } = await import("firebase/auth");
      if (isDisposed) return;
      unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
        // Always clean up previous listeners before setting up new ones
        cleanupUserListeners();

        if (user && !isDisposed) {
          if (!nativeApp) {
            setupVersionCheck(user);
          }
          if (!nativeApp || navigator.onLine) {
            syncExistingPushToken(user.uid).catch(console.warn);
          }
          if (nativeApp && navigator.onLine) {
            syncNativeOfflineOutbox().catch(() => {});
          }
          if (nativeApp) {
            scheduleNativeReleaseNotificationsDebounced(user.uid);
          }

          const { collection, query, where, onSnapshot } = await import(
            "firebase/firestore"
          );
          if (isDisposed) return;

          const q = query(
            collection(db, "notifications"),
            where("user_id", "==", user.uid)
          );

          unsubscribeNotifications = onSnapshot(
            q,
            (snap) => {
              const unread = snap.docs.filter((d) => {
                const data = d.data();
                if (data?.deleted === true) return false;
                if (
                  data?.type === "NEW_EPISODE_THREAD" ||
                  data?.type === "COMMENT_ON_THREAD"
                ) {
                  return false;
                }
                return data?.read === false;
              }).length;
              useAppStore.getState().setUnreadNotifications(unread);
            },
            (err) => {
              console.error("Unread notifications listener error:", err);
            }
          );
        } else {
          useAppStore.getState().setUnreadNotifications(0);
        }
      });
    })();

    return () => {
      isDisposed = true;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (nativeApp) {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      if (unsubscribeForegroundFcm) unsubscribeForegroundFcm();
      cleanupUserListeners();
      if (unsubscribeAuth) unsubscribeAuth();
    };
  }, [setIsOnline]);

  return null;
}
