"use client";

import { PictureInPicture2 } from "lucide-react";
import { minimizeWindow, useFloatingReviewButton } from "@/lib/nativeBubble";

/** Shortcut on the start page: switches the button on, minimizes the app or switches it off. */
export function MinimizeToBubbleButton() {
  const { status, isActive, enable, disable } = useFloatingReviewButton();
  if (!status) return null;

  return (
    <div className="-my-3 flex items-center gap-2 self-end text-[11px] font-medium text-gray-400">
      <button
        type="button"
        onClick={isActive ? minimizeWindow : enable}
        title={
          isActive
            ? "Minimieren und beim Lesen bewerten"
            : "Schwebenden Button zum Bewerten einschalten"
        }
        className="flex items-center gap-1.5 px-1 py-2 hover:text-accent-light transition-colors"
      >
        <PictureInPicture2 size={13} />
        {isActive ? "Beim Lesen bewerten" : "Schwebenden Button einschalten"}
      </button>
      {isActive && (
        <button
          type="button"
          onClick={disable}
          aria-label="Schwebenden Button ausschalten"
          className="border-l border-gray-700 py-2 pl-3 pr-1 hover:text-white transition-colors"
        >
          Ausschalten
        </button>
      )}
    </div>
  );
}

export function FloatingReviewSettings() {
  const { status, isActive, enable, disable, openAppInfo } =
    useFloatingReviewButton();
  if (!status) return null;

  return (
    <div className="mt-3 pt-3 border-t border-gray-800/80 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-bold text-white flex items-center gap-1.5">
            <PictureInPicture2 size={13} className="text-accent-text shrink-0" />
            <span>Schwebender Review-Button</span>
          </div>
          <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
            Bleibt über deiner Lese-App, wenn du AniPulse minimierst. Antippen
            öffnet das Review-Fenster. Zum Ausblenden auf das ✕ ziehen.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={isActive}
          aria-label="Schwebender Review-Button"
          onClick={isActive ? disable : enable}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            isActive ? "bg-accent" : "bg-gray-700"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
              isActive ? "translate-x-5" : ""
            }`}
          />
        </button>
      </div>
      {!status.permission && (
        <p className="text-[11px] text-gray-400 leading-snug">
          Ist der Schalter in den Android-Einstellungen ausgegraut?{" "}
          <button
            type="button"
            onClick={openAppInfo}
            className="font-semibold text-accent-text underline underline-offset-2"
          >
            App-Info öffnen
          </button>
          , oben rechts auf ⋮ tippen und „Eingeschränkte Einstellungen
          zulassen“ wählen. Danach hier noch einmal einschalten.
        </p>
      )}
    </div>
  );
}
