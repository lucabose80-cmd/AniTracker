import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";

export const PRODUCTION_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || "https://anitracker-delta.vercel.app";

export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

const emptySubscribe = () => () => {};

export function useIsNativeApp(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => isNativeApp(),
    () => false
  );
}

export function isCapacitorBundle(): boolean {
  return process.env.NEXT_PUBLIC_CAPACITOR_BUILD === "true" || isNativeApp();
}

export function apiUrl(path: string): string {
  if (!path.startsWith("/")) return path;
  if (isCapacitorBundle()) {
    return `${PRODUCTION_BASE_URL.replace(/\/+$/, "")}${path}`;
  }
  return path;
}

export function workHref(workId: string | number): string {
  const id = String(workId);
  if (isCapacitorBundle()) {
    return `/work?id=${encodeURIComponent(id)}`;
  }
  return `/work/${id}`;
}

export function profileHref(userId: string): string {
  if (isCapacitorBundle()) {
    return `/profile/view?id=${encodeURIComponent(userId)}`;
  }
  return `/profile/${userId}`;
}

export function normalizeNativeRoute(rawLink: string): string {
  if (!rawLink || !isCapacitorBundle()) return rawLink;
  try {
    const base = "https://anipulse.local";
    const parsed = new URL(rawLink, base);
    // Keep external URLs untouched
    if (rawLink.startsWith("http://") || rawLink.startsWith("https://")) {
      if (!rawLink.startsWith(PRODUCTION_BASE_URL)) {
        return rawLink;
      }
    }

    const workMatch = parsed.pathname.match(/^\/work\/([^/]+)\/?$/);
    if (workMatch) {
      const id = decodeURIComponent(workMatch[1]);
      const extraQuery = parsed.search ? `&${parsed.search.slice(1)}` : "";
      return `/work?id=${encodeURIComponent(id)}${extraQuery}${parsed.hash}`;
    }

    const profileMatch = parsed.pathname.match(/^\/profile\/([^/]+)\/?$/);
    if (profileMatch && profileMatch[1] !== "view") {
      const id = decodeURIComponent(profileMatch[1]);
      const extraQuery = parsed.search ? `&${parsed.search.slice(1)}` : "";
      return `/profile/view?id=${encodeURIComponent(id)}${extraQuery}${parsed.hash}`;
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return rawLink;
  }
}
