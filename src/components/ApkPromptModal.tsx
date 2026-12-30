"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { onAuthStateChanged } from "firebase/auth";
import {
  BellRing,
  ExternalLink,
  LayoutGrid,
  PictureInPicture2,
  Smartphone,
  WifiOff,
} from "lucide-react";
import { buildAppHubUpdateUrl } from "@/lib/apkUpdateCheck";
import {
  detectApkPromptDevice,
  isApkPromptDue,
  type ApkPromptDevice,
} from "@/lib/apkPrompt";
import { auth } from "@/lib/firebase";
import { isNativeApp } from "@/lib/platform";
import { useAppStore } from "@/lib/store";

const LAST_SHOWN_KEY = "anipulse_apk_prompt_last_ms";
// "from=web" tells the App-Hub that no APK is installed yet.
const APK_URL = `${buildAppHubUpdateUrl()}?from=web`;

const BENEFITS = [
  {
    icon: WifiOff,
    title: "Offline nutzen",
    text: "Fortschritt und Reviews eintragen, der Abgleich folgt später",
  },
  {
    icon: LayoutGrid,
    title: "Widgets",
    text: "Releases und offene Reviews auf dem Startbildschirm",
  },
  {
    icon: BellRing,
    title: "Release-Erinnerungen",
    text: "kommen auch ohne Internet",
  },
  {
    icon: PictureInPicture2,
    title: "Schwebender Button",
    text: "direkt beim Lesen bewerten",
  },
];

/** Suggests the Android app to signed-in users of the web version, once a week per browser. */
export function ApkPromptModal() {
  const [device, setDevice] = useState<ApkPromptDevice | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (isNativeApp()) return;
    const currentDevice = detectApkPromptDevice(
      navigator.userAgent,
      navigator.maxTouchPoints
    );
    if (currentDevice === "ios") return;

    const showIfDue = () => {
      if (!auth.currentUser || !navigator.onLine) return;
      if (document.visibilityState !== "visible") return;
      if (document.querySelector("dialog[open]")) return;
      try {
        // The app is mounted behind the splash screen and mounted again after it.
        if (sessionStorage.getItem("splashDismissed") !== "true") return;
        const now = Date.now();
        if (!isApkPromptDue(localStorage.getItem(LAST_SHOWN_KEY), now)) return;
        localStorage.setItem(LAST_SHOWN_KEY, String(now));
      } catch {
        return; // without storage it would come up on every start
      }
      setDevice(currentDevice);
    };

    const unsubscribe = onAuthStateChanged(auth, showIfDue);
    // An installed web app can stay open for weeks and is only resumed.
    document.addEventListener("visibilitychange", showIfDue);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", showIfDue);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!device || !dialog) return;
    if (!dialog.open) dialog.showModal();
    // Holds back the pause dialog until this one is closed.
    useAppStore.getState().setIsUpdateModalOpen(true);
    return () => useAppStore.getState().setIsUpdateModalOpen(false);
  }, [device]);

  if (!device) return null;
  const close = () => setDevice(null);

  return createPortal(
    <dialog
      ref={dialogRef}
      data-blocking-modal="true"
      aria-labelledby={titleId}
      onClose={close}
      className="native-update-dialog fixed inset-0 m-auto w-[calc(100vw-2rem)] max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl border border-accent-border bg-surface p-0 text-foreground shadow-2xl open:animate-fade-in"
    >
      <div className="flex flex-col items-center p-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-accent-border bg-accent-soft text-accent-text shadow-accent-glow">
          <Smartphone size={26} />
        </div>

        <h1
          id={titleId}
          className="mt-4 text-lg font-extrabold tracking-tight text-white"
        >
          {device === "android"
            ? "Willst du die Android-App nutzen?"
            : "AniPulse gibt es auch als Android-App"}
        </h1>

        <ul className="mt-4 flex w-full flex-col gap-3 rounded-2xl border border-gray-800 bg-surface-inset px-4 py-3.5 text-left">
          {BENEFITS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3">
              <Icon size={16} className="mt-0.5 shrink-0 text-accent-text" />
              <span className="text-xs leading-snug text-gray-300">
                <strong className="block text-white">{title}</strong>
                {text}
              </span>
            </li>
          ))}
        </ul>

        <p className="mt-3.5 text-xs leading-relaxed text-gray-300">
          {device === "android"
            ? "Melde dich in der App mit demselben Konto an, dann ist alles da."
            : "Öffne den App-Hub auf deinem Android-Handy und melde dich in der App mit demselben Konto an."}
        </p>

        <div className="mt-5 flex w-full flex-col gap-2.5">
          <a
            href={APK_URL}
            target="_blank"
            rel="noopener noreferrer"
            autoFocus
            onClick={close}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent hover:bg-accent-hover active:scale-[0.99] px-4 py-3 text-sm font-bold text-white shadow-accent-glow transition"
          >
            <ExternalLink size={16} />
            {device === "android" ? "APK im App-Hub laden" : "App-Hub öffnen"}
          </a>
          <button
            type="button"
            onClick={close}
            className="w-full rounded-2xl border border-gray-800 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-semibold text-gray-300 hover:text-white transition"
          >
            Später
          </button>
        </div>
      </div>
    </dialog>,
    document.body
  );
}
