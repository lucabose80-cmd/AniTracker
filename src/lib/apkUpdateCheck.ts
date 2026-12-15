import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { isNativeOffline } from "@/lib/nativeOffline";
import { apiFetch } from "@/lib/platform";

const APP_HUB_BASE = "https://app-hub-nu-lemon.vercel.app";
const APP_ID = "anipulse";

// Optional (wichtig wegen unserer OTA-Updates):
// Nur dann ein APK-Update anzeigen, wenn native Änderungen (z. B. neues Widget/Plugin)
// eine höhere APK-Buildnummer erfordern. Auf null setzen, um immer auf die neueste APK zu prüfen.
const REQUIRED_MIN_APK_CODE: number | null = null;

const APK_UPDATE_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const LAST_CHECK_KEY = "anipulse_apk_update_last_check_ms";
const DISMISSED_CODE_KEY = "anipulse_apk_update_dismissed_code";

export interface ApkUpdateInfo {
  currentVersion: string;
  currentCode: number;
  latestVersion: string | null;
  latestCode: number | null;
  sizeLabel: string | null;
  updateUrl: string;
  releaseNotes: string | null;
}

function isNativeAndroid(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android"
    );
  } catch {
    return false;
  }
}

export function formatApkVersionTag(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return /^v\d/i.test(trimmed) ? `v${trimmed.slice(1)}` : `v${trimmed}`;
}

export async function getInstalledAndroidAppInfo(): Promise<{
  version: string;
  buildCode: number;
} | null> {
  if (!isNativeAndroid()) return null;
  try {
    const info = await App.getInfo();
    const version =
      typeof info?.version === "string" && info.version.trim()
        ? info.version.trim()
        : "";
    if (!version) return null;
    const parsedCode = Number.parseInt(info?.build ?? "", 10);
    const buildCode =
      Number.isFinite(parsedCode) && parsedCode > 0 ? parsedCode : 0;
    return { version, buildCode };
  } catch {
    return null;
  }
}

export function buildAppHubUpdateUrl(
  currentVersion?: string,
  currentCode?: number
): string {
  const params = new URLSearchParams();
  if (currentVersion && currentVersion.trim()) {
    params.set("current", currentVersion.trim());
  }
  if (typeof currentCode === "number" && currentCode > 0) {
    params.set("currentCode", String(currentCode));
  }
  const query = params.toString();
  return `${APP_HUB_BASE}/update/${APP_ID}${query ? `?${query}` : ""}`;
}

export function dismissApkUpdate(latestCode: number | null): void {
  if (typeof window === "undefined" || latestCode === null || latestCode <= 0) {
    return;
  }
  try {
    localStorage.setItem(DISMISSED_CODE_KEY, String(latestCode));
  } catch {
    // ignore storage errors
  }
}

export function openApkUpdateInBrowser(url: string): void {
  if (typeof window === "undefined" || !url) return;
  try {
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (!opened) {
      window.location.href = url;
    }
  } catch {
    window.location.href = url;
  }
}

export async function checkForApkUpdate(options?: {
  force?: boolean;
  respectDismissed?: boolean;
}): Promise<ApkUpdateInfo | null> {
  if (!isNativeAndroid() || isNativeOffline()) {
    return null;
  }

  try {
    if (!options?.force) {
      const lastCheck = Number(localStorage.getItem(LAST_CHECK_KEY) || "0");
      if (
        Number.isFinite(lastCheck) &&
        Date.now() - lastCheck < APK_UPDATE_CHECK_COOLDOWN_MS
      ) {
        return null;
      }
    }
  } catch {
    // ignore localStorage read errors
  }

  try {
    const info = await getInstalledAndroidAppInfo();
    if (!info) return null;

    if (
      REQUIRED_MIN_APK_CODE !== null &&
      info.buildCode >= REQUIRED_MIN_APK_CODE
    ) {
      return null;
    }

    const params = new URLSearchParams({
      current: info.version,
      ...(info.buildCode > 0 ? { currentCode: String(info.buildCode) } : {}),
    });

    const res = await apiFetch(`${APP_HUB_BASE}/api/apps/${APP_ID}?${params}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;

    const data = await res.json();
    try {
      localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
    } catch {
      // ignore localStorage write errors
    }

    const needsUpdate =
      REQUIRED_MIN_APK_CODE !== null
        ? info.buildCode < REQUIRED_MIN_APK_CODE
        : data?.updateCheck?.updateAvailable === true;

    if (!needsUpdate) {
      return null;
    }

    const latestCode =
      typeof data?.versionCode === "number" && Number.isFinite(data.versionCode)
        ? data.versionCode
        : null;

    if (options?.respectDismissed && latestCode !== null) {
      try {
        if (localStorage.getItem(DISMISSED_CODE_KEY) === String(latestCode)) {
          return null;
        }
      } catch {
        // ignore localStorage read errors
      }
    }

    return {
      currentVersion: info.version,
      currentCode: info.buildCode,
      latestVersion:
        typeof data?.latestVersion === "string" ? data.latestVersion : null,
      latestCode,
      sizeLabel: typeof data?.sizeLabel === "string" ? data.sizeLabel : null,
      updateUrl: buildAppHubUpdateUrl(info.version, info.buildCode),
      releaseNotes:
        typeof data?.releaseNotes === "string" ? data.releaseNotes : null,
    };
  } catch {
    return null;
  }
}
