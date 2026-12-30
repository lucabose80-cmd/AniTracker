export const APK_PROMPT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export type ApkPromptDevice = "android" | "desktop" | "ios";

export function detectApkPromptDevice(
  userAgent: string,
  maxTouchPoints: number
): ApkPromptDevice {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  // iPadOS pretends to be a Mac, but no Mac has a touchscreen.
  if (/macintosh/i.test(userAgent) && maxTouchPoints > 1) return "ios";
  return "desktop";
}

/** `lastShown` is the stored time in ms. Missing, broken or future values count as due. */
export function isApkPromptDue(lastShown: string | null, nowMs: number): boolean {
  const last = Number(lastShown);
  if (!lastShown || !Number.isFinite(last) || last > nowMs) return true;
  return nowMs - last >= APK_PROMPT_INTERVAL_MS;
}
