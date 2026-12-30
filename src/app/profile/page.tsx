"use client";

import {
  User as UserIcon,
  X,
  LogOut,
  LogIn,
  Bell,
  Star,
  ChevronDown,
  ChevronUp,
  Palette,
  Check,
  Smartphone,
  RefreshCw,
  LayoutGrid,
  Plus,
  ExternalLink,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { signOut, onAuthStateChanged, User } from "firebase/auth";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import {
  getUserProfile,
  updateNotificationSettings,
  updateUserProfileData,
} from "@/lib/db/users";
import { requestForToken, repairToken } from "@/lib/fcm";
import { getAllUserWorks } from "@/lib/db/works";
import { fetchAniListBatch } from "@/lib/anilist";
import { AccentTheme, useAppStore } from "@/lib/store";
import { ProfileStats } from "@/components/ui/ProfileStats";
import { UserProfile, UserWork } from "@/types/database";
import { AniListMedia, getAniListTitle } from "@/types/anilist";
import { toast } from "@/lib/ui-feedback";
import { useIsNativeApp, workHref, apiFetch } from "@/lib/platform";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import {
  getCalendarOverrides,
  getDeviceTimezoneInfo,
  type DeviceTimezoneInfo,
} from "@/lib/db/calendar";
import { getPausedWorksMap } from "@/lib/db/pauses";
import {
  applyOtaUpdateNow,
  checkOtaUpdate,
  getInstalledOtaInfo,
  runNativeConnectionDiagnostics,
  signOutNativeGoogle,
} from "@/lib/nativeBridge";
import {
  cancelAllNativeReleaseNotifications,
  getNativeReleaseNotificationStatus,
  rescheduleNativeReleaseNotificationsFromCache,
  scheduleTestOfflineReleaseNotification,
  setLocalReleaseNotifsEnabled,
  type NativeReleaseNotificationStatus,
} from "@/lib/nativeReleaseNotifications";
import {
  getNativeWidgetStatus,
  pinNativeWidget,
  syncNativeWidgetsFromCache,
  type AniPulseWidgetKind,
  type AniPulseWidgetStatus,
} from "@/lib/nativeWidgets";
import { FloatingReviewSettings } from "@/components/ui/FloatingReviewButton";
import {
  checkForApkUpdate,
  buildAppHubUpdateUrl,
  formatApkVersionTag,
  getInstalledAndroidAppInfo,
  openApkUpdateInBrowser,
  type ApkUpdateInfo,
} from "@/lib/apkUpdateCheck";
import { AccountPasswordPanel } from "@/components/ui/AccountPasswordPanel";

interface FavoriteWorkDetails extends AniListMedia {
  userScore?: number;
}

function FavoriteItem({
  id,
  index,
  workDetails,
}: {
  id: string;
  index: number;
  workDetails?: FavoriteWorkDetails;
}) {
  const cover =
    workDetails?.coverImage?.extraLarge || workDetails?.coverImage?.large;

  return (
    <div className="w-full aspect-[3/4] relative rounded-lg bg-surface-elevated border border-gray-700 hover:border-accent-border-strong transition flex items-center justify-center font-bold text-gray-500 overflow-hidden shadow-sm group">
      <span className="absolute top-1 left-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent font-bold text-white shadow-md z-10 border border-accent-border-strong text-[10px]">
        {index + 1}
      </span>

      {workDetails ? (
        <Link
          href={workHref(id)}
          className="absolute inset-0 block h-full w-full group"
        >
          {cover ? (
            <img
              src={cover}
              alt={getAniListTitle(workDetails, "Cover")}
              className="h-full w-full object-cover transition-transform group-hover:scale-105"
            />
          ) : (
            <div className="h-full w-full bg-gray-800" />
          )}
          <div className="absolute bottom-0 w-full bg-black/80 backdrop-blur-md text-[10px] text-center text-accent-light py-1 font-bold">
            ★ {workDetails.userScore?.toFixed(1) || "?"}
          </div>
        </Link>
      ) : (
        <span className="text-xs text-center p-2 text-white line-clamp-3">
          Lade...
        </span>
      )}
    </div>
  );
}

export default function ProfilePage() {
  const router = useRouter();
  const contentType = useAppStore((s) => s.contentType);
  const accentTheme = useAppStore((s) => s.accentTheme);
  const setAccentTheme = useAppStore((s) => s.setAccentTheme);
  const reloadTrigger = useAppStore((s) => s.reloadTrigger);

  const [user, setUser] = useState<User | null>(null);
  const [dbUser, setDbUser] = useState<UserProfile | null>(null);
  const [isPushEnabled, setIsPushEnabled] = useState(false);
  const [showPushSection, setShowPushSection] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const nativeApp = useIsNativeApp();
  const [otaInfo, setOtaInfo] = useState<{
    appVersion: string;
    bundleVersion: string;
    nativeVersion: string;
  } | null>(null);
  const [installedApkInfo, setInstalledApkInfo] = useState<{
    version: string;
    buildCode: number;
  } | null>(null);
  const [apkUpdateInfo, setApkUpdateInfo] = useState<ApkUpdateInfo | null>(
    null
  );
  const [otaChecking, setOtaChecking] = useState(false);
  const [otaStatusText, setOtaStatusText] = useState<string | null>(null);
  const [otaStatusError, setOtaStatusError] = useState(false);
  const [readyOtaBundleId, setReadyOtaBundleId] = useState<string | null>(null);
  const [otaApplying, setOtaApplying] = useState(false);
  const [diagChecking, setDiagChecking] = useState(false);
  const [diagText, setDiagText] = useState<string | null>(null);
  const [localNotifStatus, setLocalNotifStatus] =
    useState<NativeReleaseNotificationStatus | null>(null);
  const [localNotifBusy, setLocalNotifBusy] = useState(false);
  const [deviceTzInfo, setDeviceTzInfo] = useState<DeviceTimezoneInfo | null>(
    null
  );
  const [widgetStatus, setWidgetStatus] = useState<AniPulseWidgetStatus | null>(
    null
  );
  const [widgetSyncBusy, setWidgetSyncBusy] = useState(false);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editUsername, setEditUsername] = useState("");
  const [editAvatarUrl, setEditAvatarUrl] = useState("");

  const [notifySettings, setNotifySettings] = useState({
    releases: true,
    likes: true,
    replies: true,
    social: true,
  });

  const [allWorks, setAllWorks] = useState<UserWork[]>([]);
  const [aniListDetails, setAniListDetails] = useState<
    Record<string, AniListMedia>
  >({});
  const [onlyMalOpen, setOnlyMalOpen] = useState(false);

  useEffect(() => {
    if (!nativeApp) return;
    getInstalledOtaInfo().then(setOtaInfo).catch(() => {});
    getInstalledAndroidAppInfo().then(setInstalledApkInfo).catch(() => {});
    getNativeReleaseNotificationStatus()
      .then(setLocalNotifStatus)
      .catch(() => {});
    getNativeWidgetStatus().then(setWidgetStatus).catch(() => {});
    const timer = window.setTimeout(() => {
      setDeviceTzInfo(getDeviceTimezoneInfo());
    }, 0);
    return () => window.clearTimeout(timer);
  }, [nativeApp, reloadTrigger]);

  useEffect(() => {
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        const profile = await getUserProfile(currentUser.uid);
        if (profile) {
          setDbUser(profile);
          if (profile.notification_settings) {
            setNotifySettings(profile.notification_settings);
          }
          setIsPushEnabled(
            Boolean(profile.fcm_tokens && profile.fcm_tokens.length > 0)
          );
        }

        const works = await getAllUserWorks(currentUser.uid);
        setAllWorks(works);
        const idsToFetch = works
          .map((w) => parseInt(w.work_id, 10))
          .filter((n) => !Number.isNaN(n) && n > 0);
        if (idsToFetch.length > 0) {
          const mediaList = await fetchAniListBatch(idsToFetch);
          const map: Record<string, AniListMedia> = {};
          mediaList.forEach((m) => {
            map[m.id.toString()] = m;
          });
          setAniListDetails(map);
        } else {
          setAniListDetails({});
        }
        if (nativeApp) {
          getNativeReleaseNotificationStatus()
            .then(setLocalNotifStatus)
            .catch(() => {});
        }
      } else {
        setDbUser(null);
        setAllWorks([]);
        setAniListDetails({});
        setIsPushEnabled(false);
        setShowPushSection(false);
      }
    });
    return () => unsubscribe();
  }, [nativeApp]);

  const handleLogout = async () => {
    if (nativeApp) {
      await signOutNativeGoogle();
    }
    if (auth) {
      await signOut(auth);
      router.push("/login");
    }
  };

  const handleToggle = async (key: keyof typeof notifySettings) => {
    if (!user) return;
    const prevSettings = notifySettings;
    const newSettings = { ...prevSettings, [key]: !prevSettings[key] };
    setNotifySettings(newSettings);
    try {
      await updateNotificationSettings(user.uid, newSettings);
      if (nativeApp && key === "releases") {
        rescheduleNativeReleaseNotificationsFromCache(user.uid, {
          releasesEnabledOverride: newSettings.releases,
        })
          .then(() =>
            getNativeReleaseNotificationStatus().then(setLocalNotifStatus)
          )
          .catch(() => {});
      }
    } catch {
      setNotifySettings(prevSettings);
    }
  };

  const handleThemeChange = (theme: AccentTheme) => {
    setAccentTheme(theme);
    toast.success(
      theme === "emerald"
        ? "Farbschema auf Emerald Grün umgestellt."
        : "Farbschema auf AniPulse Blau umgestellt."
    );
  };

  const handleRepairPush = async () => {
    if (!user) return;
    setIsSaving(true);
    try {
      const token = await repairToken(user.uid);
      if (token) {
        setIsPushEnabled(true);
        toast.success("Push-Benachrichtigungen erfolgreich repariert!");
      } else if (
        !nativeApp &&
        typeof Notification !== "undefined" &&
        Notification.permission === "denied"
      ) {
        toast.error(
          "Benachrichtigungen sind im Browser blockiert. Bitte erlaube sie in den Website-Einstellungen."
        );
      } else {
        toast.error(
          "Fehler beim Reparieren der Push-Benachrichtigungen. Bitte prüfe die Berechtigungen."
        );
      }
    } catch (e) {
      console.error(e);
      toast.error(
        e instanceof Error
          ? e.message
          : "Fehler beim Reparieren der Push-Benachrichtigungen."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const enablePush = async () => {
    if (!user) return;
    setIsSaving(true);
    try {
      const token = await requestForToken(user.uid);
      if (token) {
        setIsPushEnabled(true);
        toast.success("Push-Benachrichtigungen aktiviert!");
      } else if (
        !nativeApp &&
        typeof Notification !== "undefined" &&
        Notification.permission === "denied"
      ) {
        toast.error(
          "Benachrichtigungen sind im Browser blockiert. Bitte erlaube sie in den Website-Einstellungen."
        );
      } else {
        toast.error("Push-Benachrichtigungen konnten nicht aktiviert werden.");
      }
    } catch (e) {
      console.error(e);
      toast.error(
        e instanceof Error
          ? `Fehler beim Aktivieren: ${e.message}`
          : "Fehler beim Aktivieren der Push-Benachrichtigungen."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleManualOtaCheck = async () => {
    if (!nativeApp || otaChecking) return;
    setOtaChecking(true);
    setOtaStatusText(null);
    setOtaStatusError(false);
    try {
      const [apkResult, otaResult] = await Promise.allSettled([
        checkForApkUpdate({ force: true, respectDismissed: false }),
        checkOtaUpdate({ silent: false }),
      ]);

      setReadyOtaBundleId(
        otaResult.status === "fulfilled" && otaResult.value.status === "updated"
          ? otaResult.value.bundleId ?? null
          : null
      );

      const apkUpdate =
        apkResult.status === "fulfilled" ? apkResult.value : null;

      if (apkUpdate) {
        setApkUpdateInfo(apkUpdate);
        const currentLabel = formatApkVersionTag(apkUpdate.currentVersion);
        const latestLabel = formatApkVersionTag(apkUpdate.latestVersion);
        const versionRange =
          currentLabel && latestLabel
            ? `${currentLabel} → ${latestLabel}`
            : latestLabel || currentLabel;
        const msg = `Neues APK-Update verfügbar (${versionRange}${
          apkUpdate.sizeLabel ? `, ${apkUpdate.sizeLabel}` : ""
        }).`;
        setOtaStatusText(msg);
        setOtaStatusError(false);
        toast.success(msg);
      } else {
        setApkUpdateInfo(null);
        if (otaResult.status === "fulfilled") {
          const res = otaResult.value;
          if (
            res.status === "error" &&
            res.message.includes("Noch kein OTA-Update")
          ) {
            const currentVer = formatApkVersionTag(
              installedApkInfo?.version ||
                otaInfo?.nativeVersion ||
                otaInfo?.appVersion ||
                "2.0.1"
            );
            const msg = `APK ist aktuell (${currentVer}). OTA-Updates werden nach Merge auf main aktiv.`;
            setOtaStatusText(msg);
            setOtaStatusError(false);
            toast.info(msg);
          } else {
            setOtaStatusText(res.message);
            if (res.status === "error") {
              setOtaStatusError(true);
              toast.error(res.message);
            } else if (res.status === "updated") {
              toast.success(res.message);
            } else {
              toast.info(res.message);
            }
          }
        } else {
          const msg =
            otaResult.reason instanceof Error
              ? otaResult.reason.message
              : "Update-Prüfung fehlgeschlagen.";
          setOtaStatusText(msg);
          setOtaStatusError(true);
          toast.error(msg);
        }
      }

      const [latestInfo, latestApk] = await Promise.all([
        getInstalledOtaInfo().catch(() => null),
        getInstalledAndroidAppInfo().catch(() => null),
      ]);
      if (latestInfo) setOtaInfo(latestInfo);
      if (latestApk) setInstalledApkInfo(latestApk);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Update-Prüfung fehlgeschlagen.";
      setOtaStatusText(msg);
      setOtaStatusError(true);
      toast.error(msg);
    } finally {
      setOtaChecking(false);
    }
  };

  const handleApplyReadyOta = async () => {
    if (!readyOtaBundleId || otaApplying) return;
    setOtaApplying(true);
    try {
      // Reloads the app into the downloaded bundle
      await applyOtaUpdateNow(readyOtaBundleId);
    } catch (err) {
      console.error("Applying OTA update failed:", err);
      toast.error(
        "Update konnte nicht geladen werden. Bitte die App ganz schließen und neu öffnen."
      );
      setOtaApplying(false);
    }
  };

  const handleRunDiagnostics = async () => {
    if (!nativeApp || diagChecking) return;
    setDiagChecking(true);
    try {
      const result = await runNativeConnectionDiagnostics();
      setDiagText(result);
    } catch (err) {
      setDiagText(
        err instanceof Error ? `Diagnose-Fehler: ${err.message}` : "Diagnose fehlgeschlagen."
      );
    } finally {
      setDiagChecking(false);
    }
  };

  const handleToggleLocalReleaseNotifs = async () => {
    if (!nativeApp || localNotifBusy) return;
    const currentlyEnabled = localNotifStatus?.enabled ?? true;
    const nextEnabled = !currentlyEnabled;
    setLocalNotifBusy(true);
    try {
      setLocalReleaseNotifsEnabled(nextEnabled);
      if (nextEnabled) {
        if (!user) {
          toast.info(
            "Bitte melde dich einmal an, damit Release-Termine geplant werden können."
          );
        } else {
          if (typeof navigator !== "undefined" && navigator.onLine) {
            await Promise.allSettled([
              getCalendarOverrides(),
              getPausedWorksMap(),
            ]);
          }
          const res = await rescheduleNativeReleaseNotificationsFromCache(
            user.uid,
            { requestPermissionIfNeeded: true }
          );
          if (res.permissionDenied) {
            setLocalReleaseNotifsEnabled(false);
            toast.error(
              "Bitte erlaube Benachrichtigungen in den Android-App-Einstellungen."
            );
          } else {
            toast.success(
              `Offline-Release-Benachrichtigungen aktiv (${res.scheduled} geplant).`
            );
          }
        }
      } else {
        await cancelAllNativeReleaseNotifications();
        toast.info("Offline-Release-Benachrichtigungen deaktiviert.");
      }
      const latestStatus = await getNativeReleaseNotificationStatus();
      setLocalNotifStatus(latestStatus);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Offline-Benachrichtigungen konnten nicht umgestellt werden."
      );
    } finally {
      setLocalNotifBusy(false);
    }
  };

  const handleRescheduleLocalNotifs = async () => {
    if (!nativeApp || localNotifBusy) return;
    if (!user) {
      toast.info("Bitte zuerst einloggen.");
      return;
    }
    setLocalNotifBusy(true);
    try {
      if (typeof navigator !== "undefined" && navigator.onLine) {
        await Promise.allSettled([getCalendarOverrides(), getPausedWorksMap()]);
      }
      const res = await rescheduleNativeReleaseNotificationsFromCache(user.uid, {
        requestPermissionIfNeeded: true,
      });
      const latestStatus = await getNativeReleaseNotificationStatus();
      setLocalNotifStatus(latestStatus);
      if (res.permissionDenied) {
        toast.error(
          "Benachrichtigungs-Berechtigung in Android nicht erteilt."
        );
      } else {
        toast.success(
          `${res.scheduled} Release-Benachrichtigung(en) für die nächsten 14 Tage geplant.`
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Neuplanung der Benachrichtigungen fehlgeschlagen."
      );
    } finally {
      setLocalNotifBusy(false);
    }
  };

  const handleTestLocalNotif = async () => {
    if (!nativeApp || localNotifBusy) return;
    setLocalNotifBusy(true);
    try {
      const sampleWork =
        allWorks.find(
          (w) =>
            w.status === "CURRENT" &&
            (aniListDetails[w.work_id]?.coverImage?.large ||
              aniListDetails[w.work_id]?.coverImage?.medium)
        ) ||
        allWorks.find(
          (w) =>
            aniListDetails[w.work_id]?.coverImage?.large ||
            aniListDetails[w.work_id]?.coverImage?.medium
        );
      const sampleMedia = sampleWork
        ? aniListDetails[sampleWork.work_id]
        : undefined;
      const sample =
        sampleWork && sampleMedia
          ? {
              workId: sampleWork.work_id,
              title: getAniListTitle(sampleMedia),
              coverUrl:
                sampleMedia.coverImage?.large ||
                sampleMedia.coverImage?.medium ||
                undefined,
            }
          : undefined;

      const res = await scheduleTestOfflineReleaseNotification(5, sample);
      toast.success(
        res.exact
          ? "Test-Benachrichtigung in 5 Sek. geplant — sperre jetzt das Handy oder teste den Flugmodus."
          : "Test-Benachrichtigung in 5 Sek. geplant (Hinweis: Ohne ‚Alarme & Erinnerungen‘-Freigabe kann Android im Energiesparmodus leicht verzögern)."
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Test-Benachrichtigung fehlgeschlagen."
      );
    } finally {
      setLocalNotifBusy(false);
    }
  };

  const handleSyncWidgets = async () => {
    if (!nativeApp || widgetSyncBusy) return;
    setWidgetSyncBusy(true);
    try {
      const ok = await syncNativeWidgetsFromCache(user?.uid ?? null, {
        force: true,
      });
      const latest = await getNativeWidgetStatus().catch(() => null);
      if (latest) setWidgetStatus(latest);
      if (ok) {
        toast.success("Home-Screen Widgets wurden aktualisiert.");
      } else {
        toast.info("Widget-Daten werden beim nächsten Laden synchronisiert.");
      }
    } catch {
      toast.error("Widgets konnten nicht aktualisiert werden.");
    } finally {
      setWidgetSyncBusy(false);
    }
  };

  const handlePinWidget = async (
    kind: AniPulseWidgetKind,
    label: string
  ) => {
    if (!nativeApp || widgetSyncBusy) return;
    setWidgetSyncBusy(true);
    try {
      await syncNativeWidgetsFromCache(user?.uid ?? null, { force: true });
      const res = await pinNativeWidget(kind);
      if (!res.supported || !res.requested) {
        toast.info(
          `Dein Launcher blockiert direktes Anheften — füge „${label}“ über langes Tippen auf den Startbildschirm → Widgets hinzu.`
        );
      } else {
        toast.success(
          `System-Dialog zum Hinzufügen von „${label}“ geöffnet.`
        );
      }
      window.setTimeout(() => {
        getNativeWidgetStatus().then(setWidgetStatus).catch(() => {});
      }, 1500);
    } catch {
      toast.info(
        `Füge „${label}“ über langes Tippen auf den Startbildschirm → Widgets hinzu.`
      );
    } finally {
      setWidgetSyncBusy(false);
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new window.Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");

        const MAX_SIZE = 256;
        let width = img.width;
        let height = img.height;

        if (width > height && width > MAX_SIZE) {
          height *= MAX_SIZE / width;
          width = MAX_SIZE;
        } else if (height > MAX_SIZE) {
          width *= MAX_SIZE / height;
          height = MAX_SIZE;
        }

        canvas.width = width;
        canvas.height = height;

        ctx?.drawImage(img, 0, 0, width, height);
        const base64String = canvas.toDataURL("image/jpeg", 0.8);
        setEditAvatarUrl(base64String);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsSaving(true);
    try {
      await updateUserProfileData(user.uid, editUsername, editAvatarUrl);
      setDbUser((prev) =>
        prev
          ? { ...prev, username: editUsername, avatar_url: editAvatarUrl }
          : null
      );
      setIsEditingProfile(false);
      toast.success("Profil gespeichert.");
    } catch (e) {
      console.error(e);
      toast.error("Fehler beim Speichern des Profils.");
    } finally {
      setIsSaving(false);
    }
  };

  const favItems = useMemo(() => {
    if (!dbUser || Object.keys(aniListDetails).length === 0) return [];

    return allWorks
      .filter((w) => {
        const score =
          Number(w.evaluation?.overallScore) ||
          Number(w.evaluation?.manualScore) ||
          0;
        return (
          aniListDetails[w.work_id]?.type === contentType &&
          w.status !== "PLANNING" &&
          score > 0
        );
      })
      .sort((a, b) => {
        const scoreA =
          Number(a.evaluation?.overallScore) ||
          Number(a.evaluation?.manualScore) ||
          0;
        const scoreB =
          Number(b.evaluation?.overallScore) ||
          Number(b.evaluation?.manualScore) ||
          0;
        return scoreB - scoreA;
      })
      .slice(0, 9)
      .map((w) => {
        const score =
          Number(w.evaluation?.overallScore) ||
          Number(w.evaluation?.manualScore) ||
          0;
        return {
          id: w.work_id,
          details: {
            ...aniListDetails[w.work_id],
            userScore: score,
          } as FavoriteWorkDetails,
        };
      });
  }, [contentType, dbUser, aniListDetails, allWorks]);

  const ratedWorks = useMemo(() => {
    return allWorks
      .filter((w) => {
        const score =
          Number(w.evaluation?.overallScore) ||
          Number(w.evaluation?.manualScore) ||
          0;
        return (
          aniListDetails[w.work_id]?.type === contentType &&
          score > 0 &&
          (!onlyMalOpen || !w.mal_rated)
        );
      })
      .sort((a, b) => {
        const scoreA =
          Number(a.evaluation?.overallScore) ||
          Number(a.evaluation?.manualScore) ||
          0;
        const scoreB =
          Number(b.evaluation?.overallScore) ||
          Number(b.evaluation?.manualScore) ||
          0;
        return scoreB - scoreA;
      });
  }, [allWorks, aniListDetails, contentType, onlyMalOpen]);

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-4 max-w-lg mx-auto">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-xl font-bold">
          <UserIcon className="text-accent-text" />
          Profil
        </h2>
      </div>

      <div className="flex flex-col items-center gap-4 rounded-2xl border border-gray-800 bg-surface-elevated p-6 shadow-lg relative">
        {user && (
          <button
            type="button"
            onClick={() => {
              setEditUsername(dbUser?.username || "");
              setEditAvatarUrl(dbUser?.avatar_url || "");
              setIsEditingProfile(true);
            }}
            className="absolute top-4 right-4 text-xs bg-gray-800 hover:bg-gray-700 px-3 py-1 rounded transition text-gray-300 font-bold"
          >
            Profil bearbeiten
          </button>
        )}

        <div className="h-24 w-24 rounded-full bg-gray-800 flex items-center justify-center text-3xl font-bold text-white shadow-accent-glow border border-accent-border overflow-hidden">
          {dbUser?.avatar_url ? (
            <img
              src={dbUser.avatar_url}
              alt="Avatar"
              className="w-full h-full object-cover"
            />
          ) : (
            dbUser?.username?.[0]?.toUpperCase() ||
            auth?.currentUser?.email?.[0]?.toUpperCase() ||
            "U"
          )}
        </div>
        <div className="text-center">
          <h3 className="text-lg font-bold">
            {dbUser?.username || user?.displayName || "AniPulse User"}
          </h3>
          <p className="text-sm text-gray-400">
            {user?.email || "Nicht angemeldet"}
          </p>
        </div>

        {user ? (
          <>
            <AccountPasswordPanel user={user} />
            <button
              type="button"
              onClick={handleLogout}
              className="mt-2 flex items-center gap-2 rounded-lg border border-red-900/50 bg-red-900/20 px-4 py-2 text-sm font-semibold text-red-400 transition hover:bg-red-900/40"
            >
              <LogOut size={16} /> Abmelden
            </button>
          </>
        ) : (
          <Link
            href="/login"
            className="mt-4 flex items-center gap-2 rounded-lg bg-accent px-6 py-2 text-sm font-bold text-white transition hover:bg-accent-hover shadow-lg"
          >
            <LogIn size={16} /> Jetzt Einloggen
          </Link>
        )}
      </div>

      {/* DESIGN & FARBSCHEMA SWITCHER (App-wide Emerald <-> Blue) */}
      <section className="bg-surface-elevated border border-gray-800 rounded-2xl p-4 shadow-lg flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Palette size={17} className="text-accent-text shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-white">
                Design &amp; Farbschema
              </h3>
              <p className="text-[11px] text-gray-400">
                Gilt sofort für die gesamte App (Navigation, Feed, Kalender &amp;
                Buttons)
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleThemeChange("emerald")}
            className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition ${
              accentTheme === "emerald"
                ? "bg-emerald-500/15 border-emerald-500/60 text-white shadow-sm"
                : "bg-surface-inset border-gray-800 text-gray-300 hover:border-gray-700"
            }`}
          >
            <span className="w-6 h-6 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 border border-emerald-300/40 shrink-0 flex items-center justify-center">
              {accentTheme === "emerald" && (
                <Check size={13} className="text-white" />
              )}
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold leading-tight">
                Emerald Grün
              </div>
              <div className="text-[10px] text-gray-400 mt-0.5">Standard</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleThemeChange("blue")}
            className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition ${
              accentTheme === "blue"
                ? "bg-blue-500/15 border-blue-500/60 text-white shadow-sm"
                : "bg-surface-inset border-gray-800 text-gray-300 hover:border-gray-700"
            }`}
          >
            <span className="w-6 h-6 rounded-full bg-gradient-to-br from-sky-400 to-blue-600 border border-blue-300/40 shrink-0 flex items-center justify-center">
              {accentTheme === "blue" && (
                <Check size={13} className="text-white" />
              )}
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold leading-tight">
                AniPulse Blau
              </div>
              <div className="text-[10px] text-gray-400 mt-0.5">Klassisch</div>
            </div>
          </button>
        </div>
      </section>

      <ProfileStats allWorks={allWorks} aniListDetails={aniListDetails} />

      {user && (
        <section className="bg-surface-elevated border border-gray-800 rounded-2xl shadow-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPushSection((prev) => !prev)}
            className="w-full flex items-center justify-between px-5 py-4 hover:bg-white/[0.03] transition text-left"
          >
            <div className="flex items-center gap-2.5">
              <Bell size={18} className="text-accent-text shrink-0" />
              <span className="text-base font-bold text-white">
                Push-Benachrichtigungen
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  isPushEnabled
                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                    : "bg-gray-800 border-gray-700 text-gray-400"
                }`}
              >
                {isPushEnabled ? "Aktiv" : "Inaktiv"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-gray-400 font-semibold">
              <span>{showPushSection ? "Einklappen" : "Einstellungen"}</span>
              {showPushSection ? (
                <ChevronUp size={16} />
              ) : (
                <ChevronDown size={16} />
              )}
            </div>
          </button>

          {showPushSection && (
            <div className="px-5 pb-5 pt-2 border-t border-gray-800/80">
              {isPushEnabled && (
                <div className="flex items-center justify-end gap-2 flex-wrap mb-3">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!user) return;
                      setIsSaving(true);
                      try {
                        await requestForToken(user.uid).catch(() => {});

                        const loadedMedia = Object.values(aniListDetails);
                        const sampleAnime = loadedMedia.find(
                          (m) =>
                            m?.type === "ANIME" &&
                            (m?.coverImage?.large || m?.coverImage?.medium)
                        );
                        const sampleManga = loadedMedia.find(
                          (m) =>
                            m?.type === "MANGA" &&
                            (m?.coverImage?.large || m?.coverImage?.medium)
                        );
                        const fallbackSample = loadedMedia.find(
                          (m) => m?.coverImage?.large || m?.coverImage?.medium
                        );
                        const sampleAnimeIcon =
                          sampleAnime?.coverImage?.large ||
                          sampleAnime?.coverImage?.medium ||
                          fallbackSample?.coverImage?.large ||
                          fallbackSample?.coverImage?.medium ||
                          undefined;
                        const sampleMangaIcon =
                          sampleManga?.coverImage?.large ||
                          sampleManga?.coverImage?.medium ||
                          sampleAnimeIcon;
                        const demoActor =
                          dbUser?.username || "AniPulse-User";

                        const testScenarios: Array<{
                          type: string;
                          tag: string;
                          title: string;
                          body: string;
                          link: string;
                          icon?: string;
                        }> = [
                          {
                            type: "releases",
                            tag: `test-1-anime-release-${Date.now()}`,
                            title:
                              "[Test 1/7 · Anime-Release] Neue Folge verfügbar!",
                            body: "Episode 12 von Solo Leveling Season 2 ist jetzt online.",
                            link: "/calendar",
                            icon: sampleAnimeIcon,
                          },
                          {
                            type: "releases",
                            tag: `test-2-manga-release-${Date.now()}`,
                            title:
                              "[Test 2/7 · Manga-Release] Neues Kapitel verfügbar!",
                            body: "Kapitel 1140 von One Piece ist jetzt online.",
                            link: "/calendar",
                            icon: sampleMangaIcon,
                          },
                          {
                            type: "releases",
                            tag: `test-3-wishlist-release-${Date.now()}`,
                            title:
                              "[Test 3/7 · Wunschliste → Aktiv] Jetzt verfügbar!",
                            body: "Chainsaw Man Movie: Reze Arc ist erschienen und wurde in deine Aktiv-Liste verschoben!",
                            link: "/library",
                            icon: sampleAnimeIcon,
                          },
                          {
                            type: "social",
                            tag: `test-4-review-list-${Date.now()}`,
                            title: `[Test 4/7 · Review Feed] Neues Review von ${demoActor}!`,
                            body: `${demoActor} hat 3 Folgen/Kapitel bewertet (Frieren Ep. 28: 10/10 · Dandadan Ep. 12: 9.5/10).`,
                            link: "/",
                            icon: sampleAnimeIcon,
                          },
                          {
                            type: "social",
                            tag: `test-5-rating-${Date.now()}`,
                            title:
                              "[Test 5/7 · Werk-Bewertung] Neue Gesamtbewertung",
                            body: `${demoActor} hat Attack on Titan insgesamt mit 9.8/10 bewertet.`,
                            link: "/",
                            icon: sampleAnimeIcon,
                          },
                          {
                            type: "replies",
                            tag: `test-6-review-reply-${Date.now()}`,
                            title: `[Test 6/7 · Meinung] ${demoActor} zu deinem Review`,
                            body: "„Stimme dir komplett zu, das Pacing und die Animation am Ende waren eine glatte 10/10!“",
                            link: "/",
                            icon: sampleAnimeIcon,
                          },
                          {
                            type: "likes",
                            tag: `test-7-reaction-${Date.now()}`,
                            title: `[Test 7/7 · Reaktion] ${demoActor} hat reagiert 🔥`,
                            body: "Neue Reaktion auf deinen Review-Beitrag im Feed.",
                            link: "/",
                            icon: sampleMangaIcon,
                          },
                        ];

                        await new Promise((r) => setTimeout(r, 3000));

                        let totalSent = 0;
                        let lastErrorDetail = "";
                        let hasHttpError = false;
                        for (let i = 0; i < testScenarios.length; i++) {
                          const item = testScenarios[i];
                          const res = await apiFetch("/api/notify", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              targetUserId: user.uid,
                              type: item.type,
                              title: item.title,
                              body: item.body,
                              link: item.link,
                              tag: item.tag,
                              icon: item.icon,
                              forceNotification: true,
                            }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (res.ok && data.success && data.successCount > 0) {
                            totalSent++;
                          } else {
                            if (!res.ok) {
                              hasHttpError = true;
                            }
                            const detail =
                              (typeof data?.error === "string" && data.error) ||
                              (typeof data?.message === "string" &&
                                data.message) ||
                              (!res.ok ? `HTTP ${res.status}` : "");
                            if (detail) {
                              lastErrorDetail = detail;
                            }
                          }
                          if (i < testScenarios.length - 1) {
                            await new Promise((r) => setTimeout(r, 350));
                          }
                        }

                        if (totalSent > 0) {
                          toast.success(
                            `${totalSent}/${testScenarios.length} Test-Push-Benachrichtigungen gesendet!`
                          );
                        } else if (hasHttpError && lastErrorDetail) {
                          toast.error(
                            `Fehler beim Senden der Test-Benachrichtigungen (${lastErrorDetail}).`
                          );
                        } else {
                          toast.error(
                            "Push-Token abgelaufen. Klicke einmal auf „Reparieren“."
                          );
                        }
                      } catch (err) {
                        console.error(err);
                        const detail =
                          err instanceof Error && err.message
                            ? ` (${err.message})`
                            : "";
                        toast.error(
                          `Fehler beim Senden der Test-Benachrichtigungen${detail}.`
                        );
                      } finally {
                        setIsSaving(false);
                      }
                    }}
                    disabled={isSaving}
                    className="text-[11px] bg-accent-soft hover:bg-accent-soft-hover text-accent-light border border-accent-border px-2.5 py-1 rounded-lg font-semibold transition"
                  >
                    {isSaving
                      ? "Sende 7 Tests (3s)..."
                      : "Alle 7 Push-Arten testen"}
                  </button>
                  <button
                    type="button"
                    onClick={handleRepairPush}
                    disabled={isSaving}
                    className="text-[11px] bg-amber-600/20 hover:bg-amber-600/35 text-amber-300 border border-amber-500/30 px-2.5 py-1 rounded-lg font-semibold transition"
                  >
                    {isSaving ? "..." : "Reparieren"}
                  </button>
                </div>
              )}

              {isPushEnabled && (
                <p className="text-[11px] text-gray-400 mb-3 leading-relaxed">
                  <strong>Tipp für den Sperrbildschirm-Test:</strong> Nach Klick
                  auf{" "}
                  <span className="text-accent-light font-semibold">
                    „Alle 7 Push-Arten testen“
                  </span>{" "}
                  startet ein <strong>3-Sekunden-Countdown</strong> – sperre in
                  diesen 3 Sekunden direkt dein Handy, damit du alle
                  Benachrichtigungen live auf dem Lock-Screen siehst.
                </p>
              )}

              {!nativeApp &&
                typeof window !== "undefined" &&
                typeof Notification !== "undefined" &&
                Notification.permission !== "granted" &&
                isPushEnabled && (
                  <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center justify-between gap-2">
                    <span>
                      Auf diesem Gerät/Browser sind Push-Mitteilungen noch nicht
                      erlaubt.
                    </span>
                    <button
                      type="button"
                      onClick={enablePush}
                      disabled={isSaving}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 text-black font-bold shrink-0"
                    >
                      Hier aktivieren
                    </button>
                  </div>
                )}

              {!isPushEnabled ? (
                <div className="text-center">
                  <p className="text-xs text-gray-400 mb-4">
                    Erlaube Push-Benachrichtigungen, um über neue Folgen,
                    Kapitel und Reviews informiert zu werden.
                  </p>
                  <button
                    type="button"
                    onClick={enablePush}
                    disabled={isSaving}
                    className="w-full bg-accent hover:bg-accent-hover text-white font-bold py-3 px-4 rounded-lg transition disabled:opacity-50"
                  >
                    {isSaving
                      ? "Aktiviert..."
                      : "Push-Benachrichtigungen aktivieren"}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-white">
                        Neue Folgen &amp; Kapitel
                      </div>
                      <div className="text-xs text-gray-500">
                        Für Werke aus deiner Bibliothek
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggle("releases")}
                      className={`w-12 h-6 rounded-full transition-colors relative ${
                        notifySettings.releases ? "bg-accent" : "bg-gray-700"
                      }`}
                    >
                      <span
                        className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                          notifySettings.releases
                            ? "translate-x-6"
                            : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-white">
                        Likes &amp; Reaktionen
                      </div>
                      <div className="text-xs text-gray-500">
                        Wenn jemand auf deine Beiträge reagiert
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggle("likes")}
                      className={`w-12 h-6 rounded-full transition-colors relative ${
                        notifySettings.likes ? "bg-accent" : "bg-gray-700"
                      }`}
                    >
                      <span
                        className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                          notifySettings.likes
                            ? "translate-x-6"
                            : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-white">
                        Antworten &amp; Meinungen
                      </div>
                      <div className="text-xs text-gray-500">
                        Auf deine Reviews und Kommentare
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggle("replies")}
                      className={`w-12 h-6 rounded-full transition-colors relative ${
                        notifySettings.replies ? "bg-accent" : "bg-gray-700"
                      }`}
                    >
                      <span
                        className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                          notifySettings.replies
                            ? "translate-x-6"
                            : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-white">
                        Review Feed
                      </div>
                      <div className="text-xs text-gray-500">
                        Neue Reviews &amp; Beiträge der Community
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggle("social")}
                      className={`w-12 h-6 rounded-full transition-colors relative ${
                        notifySettings.social ? "bg-accent" : "bg-gray-700"
                      }`}
                    >
                      <span
                        className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                          notifySettings.social
                            ? "translate-x-6"
                            : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {nativeApp && (
        <section className="bg-surface-elevated border border-gray-800 rounded-2xl p-4 shadow-lg">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Smartphone size={18} className="text-accent-text shrink-0" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">
                  Android-App &amp; Updates
                </h3>
                <p className="text-[11px] text-gray-400 truncate mt-0.5">
                  APK{" "}
                  {formatApkVersionTag(
                    installedApkInfo?.version ||
                      otaInfo?.nativeVersion ||
                      otaInfo?.appVersion ||
                      "2.0.1"
                  )}
                  {installedApkInfo?.buildCode
                    ? ` (Build ${installedApkInfo.buildCode})`
                    : ""}{" "}
                  · Bundle: {otaInfo?.bundleVersion || "builtin"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleManualOtaCheck}
              disabled={otaChecking}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent-soft hover:bg-accent-soft-hover border border-accent-border px-3 py-2 text-xs font-bold text-accent-light transition disabled:opacity-50 shrink-0"
            >
              <RefreshCw
                size={14}
                className={otaChecking ? "animate-spin" : ""}
              />
              {otaChecking ? "Prüft..." : "Nach Updates suchen"}
            </button>
          </div>
          {otaStatusText && (
            <p
              className={`mt-2.5 text-xs rounded-xl px-3 py-2 border ${
                otaStatusError
                  ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
                  : "bg-surface-inset border-gray-800 text-gray-300"
              }`}
            >
              {otaStatusText}
            </p>
          )}
          {readyOtaBundleId && (
            <button
              type="button"
              onClick={handleApplyReadyOta}
              disabled={otaApplying}
              className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl bg-accent hover:bg-accent-hover px-3 py-2.5 text-xs font-bold text-white transition disabled:opacity-60"
            >
              <RefreshCw
                size={14}
                className={otaApplying ? "animate-spin" : ""}
              />
              {otaApplying ? "Lädt neu..." : "Jetzt neu laden"}
            </button>
          )}
          {apkUpdateInfo && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-accent-border bg-accent-soft/60 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-bold text-white">
                  Neue APK bereit:{" "}
                  <span className="text-accent-light">
                    {formatApkVersionTag(apkUpdateInfo.currentVersion)} →{" "}
                    {formatApkVersionTag(apkUpdateInfo.latestVersion)}
                  </span>
                </p>
                {apkUpdateInfo.sizeLabel && (
                  <p className="text-[11px] text-gray-300 mt-0.5">
                    Größe: {apkUpdateInfo.sizeLabel} · direkt drüberinstallierbar
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => openApkUpdateInBrowser(apkUpdateInfo.updateUrl)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-3 py-1.5 text-xs font-bold text-white transition shrink-0"
              >
                <ExternalLink size={13} />
                Im Browser laden (App-Hub)
              </button>
            </div>
          )}
          <div className="mt-3 pt-3 border-t border-gray-800/80 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRunDiagnostics}
                disabled={diagChecking}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-700 bg-surface-inset hover:bg-gray-800 px-3 py-1.5 text-[11px] font-semibold text-gray-200 transition disabled:opacity-50"
              >
                <RefreshCw
                  size={12}
                  className={diagChecking ? "animate-spin" : ""}
                />
                {diagChecking ? "Prüft Verbindung..." : "Verbindung prüfen"}
              </button>
              <button
                type="button"
                onClick={() =>
                  openApkUpdateInBrowser(
                    buildAppHubUpdateUrl(
                      installedApkInfo?.version,
                      installedApkInfo?.buildCode
                    )
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-700 bg-surface-inset hover:bg-gray-800 px-3 py-1.5 text-[11px] font-semibold text-gray-200 transition"
              >
                <ExternalLink size={12} />
                App-Hub öffnen
              </button>
            </div>
            {diagText && (
              <pre className="text-[11px] leading-relaxed whitespace-pre-wrap break-words rounded-xl border border-gray-800 bg-surface-inset px-3 py-2 text-gray-300 font-mono">
                {diagText}
              </pre>
            )}
          </div>

          <div className="mt-3 pt-3 border-t border-gray-800/80 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Bell size={13} className="text-accent-text shrink-0" />
                  <span>Offline-Release-Benachrichtigungen</span>
                </div>
                <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
                  Plant bekannte Folgen &amp; Kapitel der nächsten 14 Tage lokal
                  im Handy (funktioniert auch im Flugmodus).
                </p>
              </div>
              <button
                type="button"
                onClick={handleToggleLocalReleaseNotifs}
                disabled={localNotifBusy}
                aria-label="Offline-Release-Benachrichtigungen umschalten"
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 disabled:opacity-50 ${
                  localNotifStatus?.enabled ?? true
                    ? "bg-accent"
                    : "bg-gray-700"
                }`}
              >
                <span
                  className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
                    localNotifStatus?.enabled ?? true
                      ? "translate-x-5"
                      : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="rounded-xl border border-gray-800/90 bg-surface-inset px-3 py-2 text-[11px] text-gray-300 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Berechtigung:{" "}
                  <strong
                    className={
                      localNotifStatus?.permission === "granted"
                        ? "text-emerald-300"
                        : localNotifStatus?.permission === "denied"
                        ? "text-rose-300"
                        : "text-amber-300"
                    }
                  >
                    {localNotifStatus?.permission === "granted"
                      ? "Erlaubt"
                      : localNotifStatus?.permission === "denied"
                      ? "Blockiert"
                      : "Ausstehend"}
                  </strong>
                </span>
                <span>
                  Geplant:{" "}
                  <strong className="text-white tabular-nums">
                    {localNotifStatus?.pendingCount ?? 0}
                  </strong>
                </span>
              </div>

              {localNotifStatus?.nextNotification && (
                <p className="text-gray-400 truncate">
                  Nächste:{" "}
                  <span className="text-gray-200 font-medium">
                    {localNotifStatus.nextNotification.body ||
                      localNotifStatus.nextNotification.title}
                  </span>{" "}
                  ·{" "}
                  {format(
                    new Date(localNotifStatus.nextNotification.atMs),
                    "EEE dd.MM. HH:mm",
                    { locale: de }
                  )}
                </p>
              )}

              {deviceTzInfo && (
                <p className="text-gray-400 leading-snug">
                  Zeitzone:{" "}
                  <span className="text-gray-200 font-medium">
                    {deviceTzInfo.timeZone} ({deviceTzInfo.offsetLabel})
                  </span>
                  {deviceTzInfo.differsFromBerlin
                    ? " · Reise-Modus aktiv (Alarme fest in UTC verankert)"
                    : " · Termine fest in UTC verankert"}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRescheduleLocalNotifs}
                disabled={localNotifBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-700 bg-surface-inset hover:bg-gray-800 px-3 py-1.5 text-[11px] font-semibold text-gray-200 transition disabled:opacity-50"
              >
                <RefreshCw
                  size={12}
                  className={localNotifBusy ? "animate-spin" : ""}
                />
                Jetzt neu planen
              </button>
              <button
                type="button"
                onClick={handleTestLocalNotif}
                disabled={localNotifBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft hover:bg-accent-soft-hover px-3 py-1.5 text-[11px] font-semibold text-accent-light transition disabled:opacity-50"
              >
                <Bell size={12} />
                Test in 5 Sek. (Offline)
              </button>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-gray-800/80 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <LayoutGrid size={13} className="text-accent-text shrink-0" />
                  <span>Home-Screen Widgets</span>
                </div>
                <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
                  2 Widgets für deinen Android-Startbildschirm (
                  {widgetStatus?.total ?? 0} aktiv).
                </p>
              </div>
              <button
                type="button"
                onClick={handleSyncWidgets}
                disabled={widgetSyncBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-700 bg-surface-inset hover:bg-gray-800 px-2.5 py-1.5 text-[11px] font-semibold text-gray-200 transition disabled:opacity-50 shrink-0"
              >
                <RefreshCw
                  size={12}
                  className={widgetSyncBusy ? "animate-spin" : ""}
                />
                Aktualisieren
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(
                [
                  {
                    kind: "releases" as const,
                    label: "Releases & Folgen",
                    desc: "Countdowns, offene Folgen & +1 direkt abhaken",
                    count: widgetStatus?.releases ?? 0,
                  },
                  {
                    kind: "reviews" as const,
                    label: "Reviews",
                    desc: "Community-Reviews mit Sortierung & Filter",
                    count: widgetStatus?.reviews ?? 0,
                  },
                ] as const
              ).map((item) => (
                <div
                  key={item.kind}
                  className="flex items-center justify-between gap-2 rounded-xl border border-gray-800 bg-surface-inset px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <span className="truncate">{item.label}</span>
                      {item.count > 0 && (
                        <span className="rounded-full bg-accent-soft border border-accent-border px-1.5 py-0.2 text-[10px] font-bold text-accent-light tabular-nums">
                          {item.count}
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-gray-400 truncate">
                      {item.desc}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePinWidget(item.kind, item.label)}
                    disabled={widgetSyncBusy}
                    className="inline-flex items-center gap-1 rounded-lg border border-accent-border bg-accent-soft hover:bg-accent-soft-hover px-2.5 py-1 text-[11px] font-semibold text-accent-light transition disabled:opacity-50 shrink-0"
                  >
                    <Plus size={12} />
                    Hinzufügen
                  </button>
                </div>
              ))}
            </div>
          </div>

          <FloatingReviewSettings />
        </section>
      )}

      {user && (
        <section>
          <h3 className="mb-1.5 text-lg font-bold flex items-center gap-2">
            <Star className="text-accent-text" />
            Meine All-Time Top 9 ({contentType})
          </h3>
          <p className="text-xs text-gray-400 mb-4">
            Deine 9 bestbewerteten Werke. Wird automatisch berechnet.
          </p>

          {favItems.length === 0 ? (
            <div className="text-sm text-gray-500 border border-gray-800 bg-surface-elevated rounded-xl p-6 text-center">
              Du hast noch keine Werke bewertet.
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2 mt-2">
              {favItems.map((item, index) => (
                <FavoriteItem
                  key={item.id}
                  id={item.id}
                  index={index}
                  workDetails={item.details}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {user && (
        <section className="bg-surface-elevated border border-gray-800 rounded-2xl p-4 shadow-lg">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-base font-bold text-white">
              Alle Bewertungen ({ratedWorks.length})
            </h3>
            <button
              type="button"
              onClick={() => setOnlyMalOpen((prev) => !prev)}
              className={`px-3 py-1 rounded-full text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                onlyMalOpen
                  ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                  : "bg-surface-inset border-gray-700 text-gray-400 hover:text-white"
              }`}
            >
              Nur AniList/MAL offen
            </button>
          </div>

          {ratedWorks.length === 0 ? (
            <p className="text-xs text-gray-500 text-center py-6">
              {onlyMalOpen
                ? "Alle bewerteten Werke sind bereits auf AniList/MAL markiert."
                : "Keine bewerteten Werke für diese Kategorie vorhanden."}
            </p>
          ) : (
            <div className="max-h-[420px] overflow-y-auto space-y-2 pr-1">
              {ratedWorks.map((w) => {
                const details = aniListDetails[w.work_id];
                const title = getAniListTitle(details, `Werk #${w.work_id}`);
                const cover =
                  details?.coverImage?.large || details?.coverImage?.extraLarge;
                const score =
                  Number(w.evaluation?.overallScore) ||
                  Number(w.evaluation?.manualScore) ||
                  0;
                const rewatch = w.evaluation?.rewatchPotential || 0;

                return (
                  <div
                    key={w.work_id}
                    className="flex items-center gap-3 rounded-xl border border-gray-800/90 bg-surface-inset p-2.5 hover:border-gray-700 transition-colors"
                  >
                    <Link
                      href={workHref(w.work_id)}
                      className="w-10 h-14 rounded-md overflow-hidden bg-gray-800 shrink-0 block"
                    >
                      {cover ? (
                        <img
                          src={cover}
                          alt={title}
                          className="w-full h-full object-cover"
                        />
                      ) : null}
                    </Link>

                    <div className="flex-1 min-w-0">
                      <Link
                        href={workHref(w.work_id)}
                        className="text-sm font-semibold text-white hover:text-accent-light transition-colors line-clamp-1 block"
                      >
                        {title}
                      </Link>
                      <div className="flex items-center flex-wrap gap-1.5 mt-1">
                        {rewatch > 0 && (
                          <span className="inline-flex items-center rounded-full bg-purple-500/15 border border-purple-500/30 px-2 py-0.5 text-[10px] font-semibold text-purple-300">
                            Rewatch: {rewatch}/10
                          </span>
                        )}
                        {!w.mal_rated && (
                          <span className="inline-flex items-center rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                            AniList offen
                          </span>
                        )}
                      </div>
                    </div>

                    <span className="text-sm font-bold text-accent-text shrink-0 tabular-nums">
                      ★ {score.toFixed(1)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Profil Edit Modal */}
      {isEditingProfile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => !isSaving && setIsEditingProfile(false)}
        >
          <form
            onSubmit={handleSaveProfile}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-gray-800 bg-surface shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-gray-800/80">
              <h3 className="text-sm font-bold text-white">
                Profil bearbeiten
              </h3>
              <button
                type="button"
                onClick={() => !isSaving && setIsEditingProfile(false)}
                className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
                aria-label="Schließen"
              >
                <X size={17} />
              </button>
            </div>

            <div className="p-4 flex flex-col gap-3">
              <div className="rounded-xl border border-gray-800/90 bg-surface-inset p-3.5">
                <label className="block text-xs font-bold text-gray-300 mb-1.5">
                  Benutzername
                </label>
                <input
                  type="text"
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="w-full bg-surface-control border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-accent-border-strong"
                  required
                />
              </div>

              <div className="rounded-xl border border-gray-800/90 bg-surface-inset p-3.5">
                <label className="block text-xs font-bold text-gray-300 mb-2.5">
                  Profilbild
                </label>

                <div className="flex flex-col items-center gap-3">
                  <div className="h-20 w-20 rounded-full bg-gray-800 flex items-center justify-center overflow-hidden border border-gray-700">
                    {editAvatarUrl ? (
                      <img
                        src={editAvatarUrl}
                        alt="Preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-gray-500 text-xs">Kein Bild</span>
                    )}
                  </div>

                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    ref={fileInputRef}
                    onChange={handleImageUpload}
                  />

                  <div className="flex gap-2 w-full">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex-1 bg-surface-control hover:bg-gray-700 text-white text-xs font-semibold py-2 rounded-xl transition"
                    >
                      Bild vom Handy wählen
                    </button>
                    {editAvatarUrl && (
                      <button
                        type="button"
                        onClick={() => setEditAvatarUrl("")}
                        className="bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold px-3 py-2 rounded-xl transition"
                      >
                        Entfernen
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-gray-500 w-full text-center">
                    Bild wird automatisch optimiert gespeichert.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-gray-800/80 bg-surface-inset">
              <button
                type="button"
                onClick={() => setIsEditingProfile(false)}
                disabled={isSaving}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:text-white bg-white/5 hover:bg-white/10 transition"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-accent hover:bg-accent-hover disabled:opacity-50 transition shadow-md"
              >
                {isSaving ? "Speichert..." : "Speichern"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
