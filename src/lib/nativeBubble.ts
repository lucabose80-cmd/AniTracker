import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { mergeStoredNativeSnapshots } from "@/lib/nativeOffline";
import { isNativeApp } from "@/lib/platform";
import { useAppStore } from "@/lib/store";
import { confirmAction, toast } from "@/lib/ui-feedback";

export const REVIEW_OVERLAY_PATH = "/review-overlay";

const PLUGIN_NAME = "AniPulseBubble";
const CHANGED_KEY = "anipulse_review_overlay_changed_at";

interface BubbleStatus {
  /** „Über anderen Apps einblenden“ ist erlaubt. */
  permission: boolean;
  enabled: boolean;
}

interface AniPulseBubblePlugin {
  getStatus(): Promise<BubbleStatus>;
  setEnabled(options: { enabled: boolean }): Promise<BubbleStatus>;
  openPermissionSettings(): Promise<void>;
  openAppInfo(): Promise<void>;
  minimize(): Promise<void>;
  openApp(): Promise<void>;
}

const plugin = registerPlugin<AniPulseBubblePlugin>(PLUGIN_NAME);

/** False in the browser and in APKs that were built before the button existed. */
export function isBubbleAvailable(): boolean {
  return isNativeApp() && Capacitor.isPluginAvailable(PLUGIN_NAME);
}

export function isReviewOverlayPath(pathname: string | null): boolean {
  return Boolean(pathname?.startsWith(REVIEW_OVERLAY_PATH));
}

export function minimizeWindow(): void {
  if (isBubbleAvailable()) plugin.minimize().catch(() => {});
}

/** Switches the button off from the floating window, after asking, and returns to the reading app. */
export async function turnOffFromReviewWindow(): Promise<void> {
  if (!isBubbleAvailable()) return;
  const confirmed = await confirmAction({
    title: "Schwebenden Button ausschalten?",
    message:
      "Er verschwindet, bis du ihn in AniPulse auf der Startseite oder im Profil wieder einschaltest.",
    confirmLabel: "Ausschalten",
  });
  if (!confirmed) return;
  try {
    await plugin.setEnabled({ enabled: false });
    minimizeWindow();
  } catch {
    toast.error("Der schwebende Button konnte nicht ausgeschaltet werden.");
  }
}

export function openMainApp(): void {
  if (isBubbleAvailable()) plugin.openApp().catch(() => {});
}

/** Tells the app that something was posted in the floating window. */
export function markReviewOverlayChanged(): void {
  try {
    localStorage.setItem(CHANGED_KEY, String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

let handledChange: string | null | undefined;

/** Reloads the app's data if the floating window has posted something meanwhile. */
export async function applyReviewOverlayChanges(): Promise<void> {
  let latest: string | null = null;
  try {
    latest = localStorage.getItem(CHANGED_KEY);
  } catch {
    return;
  }
  const isFirstCheck = handledChange === undefined;
  if (handledChange === latest) return;
  handledChange = latest;
  if (isFirstCheck) return;
  await mergeStoredNativeSnapshots();
  useAppStore.getState().triggerReload();
}

export function useFloatingReviewButton() {
  const [status, setStatus] = useState<BubbleStatus | null>(null);
  const waitingForPermission = useRef(false);

  const activate = useCallback(async () => {
    setStatus(await plugin.setEnabled({ enabled: true }));
    toast.success("Schwebender Button ist an. Minimiere die App, um ihn zu sehen.");
  }, []);

  useEffect(() => {
    if (!isBubbleAvailable()) return;
    let disposed = false;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const next = await plugin.getStatus();
        if (disposed) return;
        setStatus(next);
        if (waitingForPermission.current && next.permission) {
          waitingForPermission.current = false;
          await activate();
        }
      } catch {
        // keep the last known state
      }
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activate]);

  const enable = async () => {
    try {
      if (status?.permission) {
        await activate();
        return;
      }
      waitingForPermission.current = true;
      toast.info("Erlaube AniPulse „Über anderen Apps einblenden“ und komm dann zurück.");
      await plugin.openPermissionSettings();
    } catch {
      toast.error("Der schwebende Button konnte nicht eingeschaltet werden.");
    }
  };

  const disable = async () => {
    waitingForPermission.current = false;
    try {
      setStatus(await plugin.setEnabled({ enabled: false }));
      toast.success("Schwebender Button ist aus.");
    } catch {
      toast.error("Der schwebende Button konnte nicht ausgeschaltet werden.");
    }
  };

  const openAppInfo = () => {
    waitingForPermission.current = true;
    plugin.openAppInfo().catch(() => {});
  };

  return {
    /** null = not available here or not loaded yet */
    status,
    isActive: Boolean(status?.enabled && status.permission),
    enable,
    disable,
    openAppInfo,
  };
}
