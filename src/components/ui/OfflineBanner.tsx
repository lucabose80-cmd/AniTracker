"use client";

import { useAppStore } from "@/lib/store";
import { useIsNativeApp } from "@/lib/platform";
import { syncNativeOfflineOutbox } from "@/lib/nativeOfflineSync";
import { WifiOff, Clock, RefreshCw } from "lucide-react";

export function OfflineBanner() {
  const isOnline = useAppStore((state) => state.isOnline);
  const rateLimited = useAppStore((state) => state.rateLimited);
  const pendingOfflineCount = useAppStore((state) => state.pendingOfflineCount);
  const isSyncingOffline = useAppStore((state) => state.isSyncingOffline);
  const nativeApp = useIsNativeApp();

  if (!isOnline) {
    const nativeMessage =
      pendingOfflineCount > 0
        ? `Offline-Modus – ${pendingOfflineCount} ${
            pendingOfflineCount === 1 ? "Änderung wartet" : "Änderungen warten"
          } auf Sync.`
        : "Offline-Modus – Fortschritt & neue Reviews werden zwischengespeichert.";

    return (
      <div className="fixed top-16 left-0 right-0 z-40 flex items-center justify-center gap-2 bg-orange-600/95 backdrop-blur-sm py-2 px-4 text-xs sm:text-sm font-bold text-white shadow-lg animate-fade-in">
        <WifiOff size={15} className="shrink-0" />
        <span>
          {nativeApp
            ? nativeMessage
            : "Keine Internetverbindung. Einige Funktionen sind eingeschränkt."}
        </span>
      </div>
    );
  }

  if (nativeApp && (isSyncingOffline || pendingOfflineCount > 0)) {
    return (
      <div className="fixed top-16 left-0 right-0 z-40 flex items-center justify-center gap-2.5 bg-accent/95 backdrop-blur-sm py-2 px-4 text-xs sm:text-sm font-bold text-white shadow-lg animate-fade-in">
        <RefreshCw
          size={14}
          className={`shrink-0 ${isSyncingOffline ? "animate-spin" : ""}`}
        />
        <span>
          {isSyncingOffline
            ? `Synchronisiere ${
                pendingOfflineCount > 0 ? `${pendingOfflineCount} ` : ""
              }Offline-Änderungen...`
            : `${pendingOfflineCount} ${
                pendingOfflineCount === 1
                  ? "Offline-Änderung bereit"
                  : "Offline-Änderungen bereit"
              }`}
        </span>
        {!isSyncingOffline && (
          <button
            type="button"
            onClick={() => {
              syncNativeOfflineOutbox().catch(() => {});
            }}
            className="rounded-lg bg-black/25 hover:bg-black/40 border border-white/25 px-2.5 py-0.5 text-[11px] font-bold text-white transition"
          >
            Jetzt syncen
          </button>
        )}
      </div>
    );
  }

  if (rateLimited) {
    return (
      <div className="fixed top-16 left-0 right-0 z-40 flex items-center justify-center gap-2 bg-amber-600/95 backdrop-blur-sm py-2 px-4 text-xs sm:text-sm font-bold text-white shadow-lg animate-fade-in">
        <Clock size={15} />
        <span>
          AniList-Limit kurzzeitig erreicht – Daten werden automatisch neu geladen...
        </span>
      </div>
    );
  }

  return null;
}
