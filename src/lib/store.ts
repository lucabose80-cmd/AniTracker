import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { get, set, del } from "idb-keyval";

export type ContentType = "ANIME" | "MANGA";
export type AccentTheme = "emerald" | "blue";

export const ACCENT_STORAGE_KEY = "anipulse_accent_theme";

export function applyAccentThemeToDocument(theme: AccentTheme) {
  if (typeof document === "undefined") return;
  if (theme === "blue") {
    document.documentElement.dataset.accent = "blue";
  } else {
    delete document.documentElement.dataset.accent;
  }
  try {
    window.localStorage.setItem(ACCENT_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

interface AppState {
  contentType: ContentType;
  setContentType: (type: ContentType) => void;
  toggleContentType: () => void;

  accentTheme: AccentTheme;
  setAccentTheme: (theme: AccentTheme) => void;

  isOnline: boolean;
  setIsOnline: (online: boolean) => void;

  searchHistory: string[];
  addSearchHistory: (term: string) => void;
  clearSearchHistory: () => void;

  rateLimited: boolean;
  setRateLimited: (limited: boolean) => void;
  reloadTrigger: number;
  triggerReload: () => void;

  unreadNotifications: number;
  setUnreadNotifications: (count: number) => void;

  pendingOfflineCount: number;
  setPendingOfflineCount: (count: number) => void;
  isSyncingOffline: boolean;
  setIsSyncingOffline: (syncing: boolean) => void;

  isUpdateModalOpen: boolean;
  setIsUpdateModalOpen: (open: boolean) => void;
}

const idbStorage = {
  getItem: async (name: string): Promise<string | null> => {
    try {
      const value = await get(name);
      return value !== undefined ? value : null;
    } catch (e) {
      if (typeof window !== "undefined") console.warn("IDB fail", e);
      return null;
    }
  },
  setItem: async (name: string, value: string): Promise<void> => {
    try {
      await set(name, value);
    } catch (e) {
      if (typeof window !== "undefined") console.warn("IDB fail", e);
    }
  },
  removeItem: async (name: string): Promise<void> => {
    try {
      await del(name);
    } catch (e) {
      if (typeof window !== "undefined") console.warn("IDB fail", e);
    }
  },
};

export const useAppStore = create<AppState>()(
  persist(
    (setState) => ({
      contentType: "ANIME",
      setContentType: (type) => setState({ contentType: type }),
      toggleContentType: () =>
        setState((state) => ({
          contentType: state.contentType === "ANIME" ? "MANGA" : "ANIME",
        })),

      accentTheme: "emerald",
      setAccentTheme: (theme) => {
        applyAccentThemeToDocument(theme);
        setState({ accentTheme: theme });
      },

      isOnline: true,
      setIsOnline: (online) => setState({ isOnline: online }),

      searchHistory: [],
      addSearchHistory: (term) =>
        setState((state) => {
          const newHistory = [
            term,
            ...state.searchHistory.filter((t) => t !== term),
          ].slice(0, 5);
          return { searchHistory: newHistory };
        }),
      clearSearchHistory: () => setState({ searchHistory: [] }),

      rateLimited: false,
      setRateLimited: (limited) => setState({ rateLimited: limited }),
      reloadTrigger: 0,
      triggerReload: () =>
        setState((state) => ({ reloadTrigger: state.reloadTrigger + 1 })),

      unreadNotifications: 0,
      setUnreadNotifications: (count) =>
        setState({ unreadNotifications: count }),

      pendingOfflineCount: 0,
      setPendingOfflineCount: (count) =>
        setState({ pendingOfflineCount: count }),
      isSyncingOffline: false,
      setIsSyncingOffline: (syncing) =>
        setState({ isSyncingOffline: syncing }),

      isUpdateModalOpen: false,
      setIsUpdateModalOpen: (open) =>
        setState({ isUpdateModalOpen: open }),
    }),
    {
      name: "anitracker-store",
      storage: createJSONStorage(() => idbStorage),
      partialize: (state) => ({
        contentType: state.contentType,
        accentTheme: state.accentTheme,
        searchHistory: state.searchHistory,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.accentTheme) {
          applyAccentThemeToDocument(state.accentTheme);
        }
      },
    }
  )
);
