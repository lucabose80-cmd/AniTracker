/** Unsent input that has to survive page changes and closing the app (this device only). */
export function readLocalDraft<T>(key: string | undefined): T | null {
  try {
    const raw = key ? localStorage.getItem(key) : null;
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as T) : null;
  } catch {
    return null;
  }
}

/** Saves the draft; null removes it. */
export function writeLocalDraft(key: string | undefined, draft: unknown): void {
  if (!key) return;
  try {
    if (draft === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // ignore storage errors
  }
}
