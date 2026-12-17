import { useSyncExternalStore } from "react";
import { Capacitor, CapacitorHttp } from "@capacitor/core";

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

function headersToRecord(headers?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;

  const setNormalized = (rawKey: string, rawVal: string) => {
    if (!rawKey) return;
    const key =
      rawKey.toLowerCase() === "content-type" ? "Content-Type" : rawKey;
    result[key] = rawVal;
  };

  if (headers instanceof Headers) {
    headers.forEach((value, key) => setNormalized(key, value));
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      setNormalized(key, value);
    }
  } else {
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined) {
        setNormalized(key, String(value));
      }
    }
  }

  return result;
}

/**
 * Performs HTTP requests for app API routes & OTA manifests.
 * In the native Android APK, uses CapacitorHttp so WebView CORS restrictions
 * on https://localhost -> production origin do not block calls, without enabling
 * global fetch patching that could interfere with the Firebase JS SDK.
 */
export async function apiFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const targetUrl =
    path.startsWith("http://") || path.startsWith("https://")
      ? path
      : apiUrl(path);

  if (!isNativeApp()) {
    return fetch(targetUrl, init);
  }

  const method = (init?.method || "GET").toUpperCase();
  const headers = headersToRecord(init?.headers);

  let data: unknown;
  if (typeof init?.body === "string") {
    const contentType = (headers["Content-Type"] || "").toLowerCase();
    if (contentType.includes("application/json")) {
      try {
        data = JSON.parse(init.body);
      } catch {
        data = init.body;
      }
    } else {
      data = init.body;
    }
  }

  const nativeRes = await CapacitorHttp.request({
    url: targetUrl,
    method,
    headers,
    ...(data !== undefined ? { data } : {}),
    connectTimeout: 15000,
    readTimeout: 20000,
  });

  if (
    typeof nativeRes.status !== "number" ||
    nativeRes.status < 200 ||
    nativeRes.status > 599
  ) {
    throw new Error(`Netzwerkfehler (Status ${nativeRes.status})`);
  }

  const bodyText =
    typeof nativeRes.data === "string"
      ? nativeRes.data
      : nativeRes.data == null
        ? ""
        : JSON.stringify(nativeRes.data);

  const responseHeaders = new Headers();
  if (nativeRes.headers && typeof nativeRes.headers === "object") {
    for (const [k, v] of Object.entries(nativeRes.headers)) {
      if (!k || v === undefined || v === null) continue;
      try {
        responseHeaders.set(k, String(v));
      } catch {
        // Ignore malformed response header names
      }
    }
  }
  if (
    !responseHeaders.has("content-type") &&
    nativeRes.data !== null &&
    typeof nativeRes.data === "object"
  ) {
    responseHeaders.set("content-type", "application/json");
  }

  const isNullBodyStatus =
    nativeRes.status === 204 ||
    nativeRes.status === 205 ||
    nativeRes.status === 304;

  return new Response(isNullBodyStatus ? null : bodyText, {
    status: nativeRes.status,
    headers: responseHeaders,
  });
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
