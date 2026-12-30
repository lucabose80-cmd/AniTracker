import { db, getDocsOnline } from "@/lib/firebase";
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
} from "firebase/firestore";
import { UserWork } from "@/types/database";
import {
  assertNativeOnlineWrite,
  enqueueOfflineWorkPatch,
  getNativeFsSnapshotData,
  isNativeOffline,
  patchNativeCachedUserWork,
  withNativeOfflineRead,
} from "@/lib/nativeOffline";
import { scheduleNativeReleaseNotificationsDebounced } from "@/lib/nativeReleaseNotifications";

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      result[key] = stripUndefined(value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }
  return result as Partial<T>;
}

// Speichert oder aktualisiert eine Bewertung/Tracking für ein bestimmtes Werk durch einen User
export async function saveUserWork(
  userId: string,
  workId: string,
  data: Partial<UserWork>,
  /** Set by the offline sync, whose entry must not go back into the queue. */
  sendNow = false
) {
  const cleanData = stripUndefined(data as Record<string, unknown>);
  if (!sendNow && isNativeOffline()) {
    await enqueueOfflineWorkPatch(
      userId,
      workId,
      cleanData as Partial<UserWork>,
      "save"
    );
    scheduleNativeReleaseNotificationsDebounced(userId);
    return;
  }
  if (!db) throw new Error("Firestore ist nicht initialisiert");

  const docId = `${userId}_${workId}`;
  const docRef = doc(db, "user_works", docId);

  const docSnap = await getDoc(docRef);
  const now = Date.now();

  if (docSnap.exists()) {
    await updateDoc(docRef, {
      ...cleanData,
      user_id: userId,
      work_id: workId,
      updated_at: now,
    });
  } else {
    await setDoc(docRef, {
      ...cleanData,
      user_id: userId,
      work_id: workId,
      status: data.status || "PLANNING",
      priority_tier: data.priority_tier || 3,
      updated_at: now,
    });
  }

  patchNativeCachedUserWork(userId, workId, {
    ...(cleanData as Partial<UserWork>),
    user_id: userId,
    work_id: workId,
    updated_at: now,
  });
  scheduleNativeReleaseNotificationsDebounced(userId);
}

// Holt die Tracking-Daten eines Users für ein spezifisches Werk
export async function getUserWork(
  userId: string,
  workId: string
): Promise<UserWork | null> {
  if (!db) return null;
  const firestore = db;

  const work = await withNativeOfflineRead(
    `fs:user_work:${userId}:${workId}`,
    async () => {
      const docId = `${userId}_${workId}`;
      const docRef = doc(firestore, "user_works", docId);
      const docSnap = await getDoc(docRef);

      if (docSnap.exists()) {
        return docSnap.data() as UserWork;
      }

      return null;
    },
    null
  );
  if (work || !isNativeOffline()) return work;

  // Offline and never opened before: the stored library knows the work too.
  const library = await getNativeFsSnapshotData<UserWork[]>(
    `fs:user_works:${userId}`
  );
  return library?.find((w) => w.work_id === workId) ?? null;
}

// Holt alle Werke eines Users
export async function getAllUserWorks(userId: string): Promise<UserWork[]> {
  if (!db) return [];
  const firestore = db;

  try {
    return await withNativeOfflineRead(
      `fs:user_works:${userId}`,
      async () => {
        const worksRef = collection(firestore, "user_works");
        const q = query(worksRef, where("user_id", "==", userId));
        const querySnapshot = await getDocsOnline(q);

        const works: UserWork[] = [];
        querySnapshot.forEach((docSnap) => {
          works.push(docSnap.data() as UserWork);
        });

        return works;
      },
      []
    );
  } catch (error) {
    console.error("Fehler beim Laden der Bibliothek:", error);
    return [];
  }
}

// Holt alle Werke aller Nutzer (für Community-Markierungen in der Suche)
export async function getAllCommunityWorks(): Promise<UserWork[]> {
  if (!db) return [];
  const firestore = db;

  try {
    return await withNativeOfflineRead(
      "fs:community_works",
      async () => {
        const worksRef = collection(firestore, "user_works");
        const snap = await getDocsOnline(worksRef);
        const works: UserWork[] = [];
        snap.forEach((docSnap) => {
          works.push(docSnap.data() as UserWork);
        });
        return works;
      },
      []
    );
  } catch (error) {
    console.error("Fehler beim Laden der Community-Werke:", error);
    return [];
  }
}

// Löscht ein Werk aus der Bibliothek
export async function removeUserWork(userId: string, workId: string) {
  assertNativeOnlineWrite("Entfernen aus der Bibliothek");
  if (!db) return;
  const docId = `${userId}_${workId}`;
  const docRef = doc(db, "user_works", docId);
  await deleteDoc(docRef);
}

export async function updateEpisodeProgress(
  userId: string,
  workId: string,
  current_episode: number,
  sendNow = false
): Promise<void> {
  if (!sendNow && isNativeOffline()) {
    await enqueueOfflineWorkPatch(
      userId,
      workId,
      { current_episode, auto_added: false },
      "progress"
    );
    scheduleNativeReleaseNotificationsDebounced(userId);
    return;
  }
  if (!db) return;
  const docId = `${userId}_${workId}`;
  const docRef = doc(db, "user_works", docId);
  const docSnap = await getDoc(docRef);
  const now = Date.now();

  if (docSnap.exists()) {
    await updateDoc(docRef, {
      user_id: userId,
      work_id: workId,
      current_episode,
      auto_added: false,
      updated_at: now,
    });
  } else {
    // Always supply required user_id, work_id, status & priority_tier so Firestore rules accept creation
    await setDoc(docRef, {
      user_id: userId,
      work_id: workId,
      status: "CURRENT",
      priority_tier: 3,
      current_episode,
      auto_added: false,
      updated_at: now,
    });
  }

  patchNativeCachedUserWork(userId, workId, {
    current_episode,
    auto_added: false,
    updated_at: now,
  });
  scheduleNativeReleaseNotificationsDebounced(userId);
}

export async function updateUserWorkStatus(
  userId: string,
  workId: string,
  status: UserWork["status"],
  sendNow = false
): Promise<void> {
  if (!sendNow && isNativeOffline()) {
    await enqueueOfflineWorkPatch(
      userId,
      workId,
      { status, auto_added: false },
      "status"
    );
    scheduleNativeReleaseNotificationsDebounced(userId);
    return;
  }
  if (!db) return;
  const docId = `${userId}_${workId}`;
  const docRef = doc(db, "user_works", docId);
  const docSnap = await getDoc(docRef);
  const now = Date.now();

  if (docSnap.exists()) {
    await updateDoc(docRef, {
      user_id: userId,
      work_id: workId,
      status,
      auto_added: false,
      updated_at: now,
    });
  } else {
    await setDoc(docRef, {
      user_id: userId,
      work_id: workId,
      status,
      priority_tier: 3,
      current_episode: 0,
      auto_added: false,
      updated_at: now,
    });
  }

  patchNativeCachedUserWork(userId, workId, {
    status,
    auto_added: false,
    updated_at: now,
  });
  scheduleNativeReleaseNotificationsDebounced(userId);
}
