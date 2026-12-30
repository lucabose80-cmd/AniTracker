import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  arrayUnion,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import {
  PRODUCTION_BASE_URL,
  apiFetch,
  isNativeApp,
  normalizeNativeRoute,
} from "@/lib/platform";
import { CURRENT_APP_VERSION } from "@/lib/version";
import { toast } from "@/lib/ui-feedback";
import { getLastNativeReadError, isNativeOffline } from "@/lib/nativeOffline";

const OTA_MANIFEST_URL = `${PRODUCTION_BASE_URL.replace(/\/+$/, "")}/ota-manifest.json`;
const OTA_PENDING_VERSION_KEY = "anipulse_ota_pending_version";
const OTA_PENDING_BUNDLE_KEY = "anipulse_ota_pending_bundle_id";
const OTA_APPLIED_VERSION_KEY = "anipulse_ota_applied_version";

export const OTA_READY_EVENT = "anipulse:ota-ready";

export interface OtaReadyDetail {
  version: string;
  bundleId: string;
  appVersion?: string;
  size?: number;
}

export interface OtaCheckResult {
  status: "updated" | "up-to-date" | "error" | "not-native";
  version?: string;
  bundleId?: string;
  message: string;
}

interface OtaManifest {
  version?: string;
  appVersion?: string;
  url?: string;
  checksum?: string;
  size?: number;
  commitSha?: string;
}

let lastAutoCheckAt = 0;
let activeCheckPromise: Promise<OtaCheckResult> | null = null;

function dispatchOtaReady(detail: OtaReadyDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OtaReadyDetail>(OTA_READY_EVENT, { detail }));
}

export function recoverStuckTouchState(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  window.requestAnimationFrame(() => {
    try {
      if (document.body.style.pointerEvents === "none") {
        document.body.style.pointerEvents = "";
      }
      if (document.documentElement.style.pointerEvents === "none") {
        document.documentElement.style.pointerEvents = "";
      }
      const hasOpenOverlay = Boolean(
        document.querySelector('[role="dialog"], .fixed.inset-0, dialog[open]')
      );
      if (!hasOpenOverlay) {
        document
          .querySelectorAll<HTMLElement>("[inert], [aria-hidden='true']")
          .forEach((el) => {
            if (el.tagName === "MAIN" || el.id === "__next" || el === document.body) {
              el.removeAttribute("inert");
              el.removeAttribute("aria-hidden");
            }
          });
      }
    } catch {
      // ignore DOM recovery errors
    }
  });
}

export async function getInstalledOtaInfo(): Promise<{
  appVersion: string;
  bundleVersion: string;
  nativeVersion: string;
}> {
  if (!isNativeApp()) {
    return {
      appVersion: CURRENT_APP_VERSION,
      bundleVersion: "web",
      nativeVersion: "web",
    };
  }
  try {
    const current = await CapacitorUpdater.current();
    return {
      appVersion: CURRENT_APP_VERSION,
      bundleVersion: current.bundle?.version || current.bundle?.id || "builtin",
      nativeVersion: current.native || CURRENT_APP_VERSION,
    };
  } catch {
    return {
      appVersion: CURRENT_APP_VERSION,
      bundleVersion: "builtin",
      nativeVersion: CURRENT_APP_VERSION,
    };
  }
}

export async function checkOtaUpdate(options?: {
  silent?: boolean;
  onUpdateReady?: (detail: OtaReadyDetail) => void;
}): Promise<OtaCheckResult> {
  if (!isNativeApp()) {
    return {
      status: "not-native",
      message: "OTA-Updates sind nur in der Android-App verfügbar.",
    };
  }

  // A test APK would otherwise replace its own new features with the live version.
  if (process.env.NEXT_PUBLIC_PREVIEW_BUILD === "true") {
    return {
      status: "up-to-date",
      message: "Testversion: Updates kommen erst wieder mit der nächsten normalen APK.",
    };
  }

  if (isNativeOffline()) {
    return {
      status: "error",
      message: "Kein Internet – Update-Prüfung erst wieder online möglich.",
    };
  }

  if (activeCheckPromise) {
    return activeCheckPromise;
  }

  activeCheckPromise = (async (): Promise<OtaCheckResult> => {
    try {
      const current = await CapacitorUpdater.current();
      const activeBundleId = current.bundle?.id || "builtin";
      const activeBundleVersion = current.bundle?.version || "builtin";

      // Clear stale pending markers once the pending bundle is now active
      const storedPendingVersion = localStorage.getItem(OTA_PENDING_VERSION_KEY);
      if (storedPendingVersion && activeBundleVersion === storedPendingVersion) {
        localStorage.removeItem(OTA_PENDING_VERSION_KEY);
        localStorage.removeItem(OTA_PENDING_BUNDLE_KEY);
        localStorage.setItem(OTA_APPLIED_VERSION_KEY, storedPendingVersion);
      }

      const res = await apiFetch(`${OTA_MANIFEST_URL}?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        if (res.status === 404) {
          return {
            status: "error",
            message:
              "Noch kein OTA-Update auf dem Live-Server (erst aktiv, sobald PR #1 auf main gemergt ist).",
          };
        }
        throw new Error(`Manifest-Abruf fehlgeschlagen (HTTP ${res.status})`);
      }

      const manifest = (await res.json()) as OtaManifest;
      if (!manifest?.version || !manifest?.url || !manifest?.checksum) {
        throw new Error("Ungültiges OTA-Manifest vom Server.");
      }

      const manifestAppVersion =
        typeof manifest.appVersion === "string" && manifest.appVersion.trim()
          ? manifest.appVersion.trim()
          : undefined;
      const manifestSize =
        typeof manifest.size === "number" &&
        Number.isFinite(manifest.size) &&
        manifest.size > 0
          ? manifest.size
          : undefined;

      // Already running this exact OTA bundle
      if (activeBundleVersion === manifest.version) {
        return {
          status: "up-to-date",
          version: manifest.version,
          message: `App ist aktuell (${manifest.version}).`,
        };
      }

      // Built-in APK already ships this exact commit
      const builtinShortSha = (process.env.NEXT_PUBLIC_BUILD_SHA || "").slice(0, 7);
      if (
        activeBundleId === "builtin" &&
        manifest.commitSha &&
        builtinShortSha &&
        manifest.commitSha === builtinShortSha &&
        manifest.version.startsWith(`${CURRENT_APP_VERSION}-`)
      ) {
        return {
          status: "up-to-date",
          version: manifest.version,
          message: `App ist aktuell (${manifest.version}).`,
        };
      }

      // Check if we already downloaded and queued this exact version
      const pendingVersion = localStorage.getItem(OTA_PENDING_VERSION_KEY);
      const pendingBundleId = localStorage.getItem(OTA_PENDING_BUNDLE_KEY);
      if (pendingVersion === manifest.version && pendingBundleId) {
        const nextBundle = await CapacitorUpdater.getNextBundle().catch(() => null);
        if (nextBundle?.id === pendingBundleId) {
          const readyDetail: OtaReadyDetail = {
            version: manifest.version,
            bundleId: pendingBundleId,
            appVersion: manifestAppVersion,
            size: manifestSize,
          };
          options?.onUpdateReady?.(readyDetail);
          dispatchOtaReady(readyDetail);
          return {
            status: "updated",
            version: manifest.version,
            bundleId: pendingBundleId,
            message: `Update ${manifest.version} liegt bereits zum Laden bereit.`,
          };
        }
      }

      const downloaded = await CapacitorUpdater.download({
        url: manifest.url,
        version: manifest.version,
        checksum: manifest.checksum,
      });

      // Always queue for next cold start immediately so dismissing the banner never discards it
      await CapacitorUpdater.next({ id: downloaded.id });
      // Prevent Capgo from reloading while paused in Android background (avoids frozen touch state)
      await CapacitorUpdater.setMultiDelay({
        delayConditions: [{ kind: "kill" }],
      });

      localStorage.setItem(OTA_PENDING_VERSION_KEY, manifest.version);
      localStorage.setItem(OTA_PENDING_BUNDLE_KEY, downloaded.id);

      const detail: OtaReadyDetail = {
        version: manifest.version,
        bundleId: downloaded.id,
        appVersion: manifestAppVersion,
        size: manifestSize,
      };
      options?.onUpdateReady?.(detail);
      dispatchOtaReady(detail);

      return {
        status: "updated",
        version: manifest.version,
        bundleId: downloaded.id,
        message: `Update ${manifest.version} heruntergeladen und bereit.`,
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Update-Prüfung fehlgeschlagen.";
      if (!options?.silent) {
        console.warn("OTA update check failed:", err);
      }
      return {
        status: "error",
        message: msg,
      };
    } finally {
      activeCheckPromise = null;
    }
  })();

  return activeCheckPromise;
}

export async function applyOtaUpdateNow(bundleId: string): Promise<void> {
  if (!isNativeApp() || !bundleId) return;
  const pendingVersion = localStorage.getItem(OTA_PENDING_VERSION_KEY);
  if (pendingVersion) {
    localStorage.setItem(OTA_APPLIED_VERSION_KEY, pendingVersion);
  }
  await CapacitorUpdater.set({ id: bundleId });
}

export async function initOfflineFirstOtaUpdater(
  onUpdateReady: (detail: OtaReadyDetail) => void
): Promise<() => void> {
  if (!isNativeApp()) return () => {};

  // 1. CRITICAL: Call notifyAppReady immediately BEFORE network calls so Capgo never rolls back
  try {
    await CapacitorUpdater.notifyAppReady();
  } catch (err) {
    console.warn("CapacitorUpdater.notifyAppReady error:", err);
  }

  // 2. Ensure no stale Workbox/Serwist Service Worker runs inside the native WebView
  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if (typeof window !== "undefined" && "caches" in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // ignore SW cleanup errors
  }

  lastAutoCheckAt = Date.now();
  checkOtaUpdate({ silent: true, onUpdateReady }).catch(() => {});

  let appStateHandle: PluginListenerHandle | null = null;
  App.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) return;
    recoverStuckTouchState();
    const now = Date.now();
    if (now - lastAutoCheckAt >= 5 * 60 * 1000) {
      lastAutoCheckAt = now;
      checkOtaUpdate({ silent: true, onUpdateReady }).catch(() => {});
    }
  })
    .then((handle) => {
      appStateHandle = handle;
    })
    .catch(() => {});

  return () => {
    appStateHandle?.remove().catch(() => {});
  };
}

export function hasNativeGoogleServicesConfig(): boolean {
  return process.env.NEXT_PUBLIC_HAS_NATIVE_GOOGLE_SERVICES !== "false";
}

function isNativeAuthCancelError(msg: string): boolean {
  return /cancel|12501|abgebrochen|interrupted/i.test(msg);
}

function isNativeAuthConfigError(msg: string): boolean {
  return /(?:WILL_BE_OVERRIDDEN|default_web_client_id|DEVELOPER_ERROR|ApiException:\s*10\b|status(?:Code)?[=:\s]+10\b|not enabled|provider is not enabled|Default FirebaseApp)/i.test(
    msg
  );
}

export async function getNativeGoogleIdToken(): Promise<string> {
  if (!isNativeApp()) {
    throw new Error("Nativer Google Login ist nur in der Android-App verfügbar.");
  }
  if (isNativeOffline()) {
    throw new Error("Keine Internetverbindung. Google Login ist nur online möglich.");
  }
  if (!hasNativeGoogleServicesConfig()) {
    throw new Error(
      "Google Login ist in dieser APK noch nicht aktiv: Bitte zuerst google-services.json im GitHub Secret ANDROID_GOOGLE_SERVICES_JSON_BASE64 hinterlegen und eine neue APK bauen."
    );
  }

  const { FirebaseAuthentication } = await import(
    "@capacitor-firebase/authentication"
  );

  try {
    let result;
    try {
      result = await FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: true,
        useCredentialManager: true,
      });
    } catch (firstErr) {
      const firstMsg =
        firstErr instanceof Error ? firstErr.message : String(firstErr ?? "");
      if (isNativeAuthCancelError(firstMsg) || isNativeAuthConfigError(firstMsg)) {
        throw firstErr;
      }
      result = await FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: true,
        useCredentialManager: false,
      });
    }

    const idToken = result?.credential?.idToken;
    if (!idToken) {
      throw new Error("Google Login hat kein gültiges ID-Token geliefert.");
    }
    return idToken;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    if (isNativeAuthCancelError(msg)) {
      const cancelErr = new Error("Anmeldung wurde abgebrochen.") as Error & {
        code?: string;
      };
      cancelErr.code = "auth/popup-closed-by-user";
      throw cancelErr;
    }
    if (/WILL_BE_OVERRIDDEN|default_web_client_id|Default FirebaseApp|google-services/i.test(msg)) {
      throw new Error(
        "Google Login ist noch nicht fertig eingerichtet (google-services.json fehlt im APK-Build)."
      );
    }
    if (/DEVELOPER_ERROR|ApiException:\s*10\b|status(?:Code)?[=:\s]+10\b/i.test(msg)) {
      throw new Error(
        "Google Login abgelehnt — bitte SHA-1/SHA-256 in Firebase prüfen und google-services.json neu herunterladen."
      );
    }
    if (/network|timeout|offline/i.test(msg)) {
      const netErr = new Error(
        "Keine Netzwerkverbindung. Bitte prüfe dein Internet."
      ) as Error & { code?: string };
      netErr.code = "auth/network-request-failed";
      throw netErr;
    }
    throw new Error(
      msg ? `Google Login fehlgeschlagen (${msg}).` : "Google Login fehlgeschlagen."
    );
  }
}

export async function signOutNativeGoogle(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { FirebaseAuthentication } = await import(
      "@capacitor-firebase/authentication"
    );
    await FirebaseAuthentication.signOut();
  } catch {
    // ignore native credential cleanup errors
  }
}

export async function requestNativePushToken(
  userId: string
): Promise<string | undefined> {
  if (!isNativeApp()) return undefined;
  if (isNativeOffline()) {
    throw new Error("Offline – Push-Registrierung erst wieder mit Internet möglich.");
  }
  if (!hasNativeGoogleServicesConfig()) {
    throw new Error(
      "Android-Push ist noch nicht konfiguriert (google-services.json fehlt im APK-Build — bitte GitHub Secret ANDROID_GOOGLE_SERVICES_JSON_BASE64 hinterlegen)."
    );
  }

  let perm = await PushNotifications.checkPermissions();
  if (perm.receive !== "granted") {
    perm = await PushNotifications.requestPermissions();
  }
  if (perm.receive !== "granted") {
    throw new Error(
      "Benachrichtigungs-Berechtigung wurde in Android abgelehnt."
    );
  }

  const tempHandles: PluginListenerHandle[] = [];

  try {
    const tokenValue = await new Promise<string>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(
          new Error(
            "Timeout beim Abrufen des Android-Push-Tokens (prüfe google-services.json / Internet)."
          )
        );
      }, 15000);

      Promise.all([
        PushNotifications.addListener("registration", (token) => {
          window.clearTimeout(timeout);
          resolve(token.value);
        }),
        PushNotifications.addListener("registrationError", (error) => {
          window.clearTimeout(timeout);
          reject(
            new Error(
              error?.error ||
                "Android-Push-Registrierung fehlgeschlagen."
            )
          );
        }),
      ])
        .then(([rHandle, eHandle]) => {
          tempHandles.push(rHandle, eHandle);
          return PushNotifications.register();
        })
        .catch((err) => {
          window.clearTimeout(timeout);
          const msg = err instanceof Error ? err.message : String(err);
          if (/FirebaseApp|google-services|Default FirebaseApp/i.test(msg)) {
            reject(
              new Error(
                "Android-Push ist noch nicht konfiguriert (google-services.json fehlt im APK-Build)."
              )
            );
          } else {
            reject(err);
          }
        });
    });

    if (tokenValue && db && userId) {
      await setDoc(
        doc(db, "users", userId),
        {
          uid: userId,
          fcm_tokens: arrayUnion(tokenValue),
        },
        { merge: true }
      );
    }

    return tokenValue;
  } finally {
    tempHandles.forEach((h) => h.remove().catch(() => {}));
  }
}

export async function syncNativePushToken(
  userId: string
): Promise<string | null> {
  if (
    !isNativeApp() ||
    isNativeOffline() ||
    !hasNativeGoogleServicesConfig() ||
    !userId
  ) {
    return null;
  }
  try {
    const perm = await PushNotifications.checkPermissions();
    if (perm.receive !== "granted") return null;
    const token = await requestNativePushToken(userId);
    return token || null;
  } catch (err) {
    console.warn("Silent native FCM token sync skipped:", err);
    return null;
  }
}

export function setupNativePushListeners(
  onNavigate: (route: string) => void
): () => void {
  if (!isNativeApp()) return () => {};

  const handles: PluginListenerHandle[] = [];
  let disposed = false;

  PushNotifications.addListener("pushNotificationReceived", (notification) => {
    const title = notification.title || "AniPulse";
    const body = notification.body || "";
    const msg = body ? `${title}: ${body}` : title;
    toast.info(msg);
  })
    .then((h) => {
      if (disposed) h.remove().catch(() => {});
      else handles.push(h);
    })
    .catch(() => {});

  PushNotifications.addListener(
    "pushNotificationActionPerformed",
    (action) => {
      const rawLink =
        action?.notification?.data?.link ||
        action?.notification?.link ||
        "/";
      if (typeof rawLink === "string" && rawLink.trim()) {
        onNavigate(normalizeNativeRoute(rawLink.trim()));
      }
    }
  )
    .then((h) => {
      if (disposed) h.remove().catch(() => {});
      else handles.push(h);
    })
    .catch(() => {});

  return () => {
    disposed = true;
    handles.forEach((h) => h.remove().catch(() => {}));
  };
}

export function initNativeLifecycle(): () => void {
  if (!isNativeApp()) return () => {};

  const handles: PluginListenerHandle[] = [];
  let disposed = false;

  App.addListener("backButton", ({ canGoBack }) => {
    if (
      typeof document !== "undefined" &&
      document.querySelector('dialog[open][data-blocking-modal="true"]')
    ) {
      return;
    }
    if (canGoBack && window.location.pathname !== "/") {
      window.history.back();
    } else {
      App.exitApp().catch(() => {});
    }
  })
    .then((h) => {
      if (disposed) h.remove().catch(() => {});
      else handles.push(h);
    })
    .catch(() => {});

  App.addListener("resume", () => {
    recoverStuckTouchState();
  })
    .then((h) => {
      if (disposed) h.remove().catch(() => {});
      else handles.push(h);
    })
    .catch(() => {});

  const onVisibilityChange = () => {
    if (!document.hidden) {
      recoverStuckTouchState();
    }
  };
  const onFocus = () => recoverStuckTouchState();

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("focus", onFocus);

  return () => {
    disposed = true;
    handles.forEach((h) => h.remove().catch(() => {}));
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("focus", onFocus);
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} Timeout (${Math.round(ms / 1000)}s)`));
    }, ms);
    promise
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

export async function runNativeConnectionDiagnostics(): Promise<string> {
  if (!isNativeApp()) {
    return "Nur in der Android-App verfügbar.";
  }

  const online =
    typeof navigator !== "undefined" ? navigator.onLine !== false : true;
  const user = auth?.currentUser ?? null;
  const loginInfo = user
    ? `${user.email || "ohne E-Mail"} (${user.uid.slice(0, 6)}…)`
    : "Nicht eingeloggt";

  let firestoreStatus = "Nicht geprüft";
  if (!online) {
    firestoreStatus = "Offline";
  } else if (!user) {
    firestoreStatus = "Kein Login (anmelden für Nutzerdaten)";
  } else {
    try {
      const snap = await withTimeout(
        getDocs(
          query(
            collection(db, "user_works"),
            where("user_id", "==", user.uid),
            limit(500)
          )
        ),
        8000,
        "Firestore"
      );
      firestoreStatus = `OK (${snap.size} Werke)`;
    } catch (err) {
      firestoreStatus =
        err instanceof Error ? `Fehler (${err.message})` : "Fehler";
    }
  }

  let aniListStatus = "Nicht geprüft";
  if (!online) {
    aniListStatus = "Offline";
  } else {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ query: "query { Media(id: 1) { id } }" }),
        signal: controller.signal,
      });
      aniListStatus = res.ok ? "OK" : `HTTP ${res.status}`;
    } catch (err) {
      aniListStatus =
        err instanceof Error ? `Fehler (${err.message})` : "Fehler";
    } finally {
      window.clearTimeout(timer);
    }
  }

  const parts = [
    `Netz: ${online ? "Online" : "Offline"}`,
    `Login: ${loginInfo}`,
    `Firestore: ${firestoreStatus}`,
    `AniList: ${aniListStatus}`,
  ];

  const lastErr = getLastNativeReadError();
  if (lastErr) {
    parts.push(`Letzter Ladefehler: ${lastErr}`);
  }

  return parts.join("\n");
}
