import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const FIREBASE_WEB_API_KEY =
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
  "AIzaSyD9J0wKxGWQGCx0jrjAiKa5rSM36iKu3gs";

function getNormalizedPrivateKey(): string {
  let raw = process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (!raw) {
    throw new Error(
      "Missing FIREBASE_PRIVATE_KEY environment variable for Firebase Admin SDK."
    );
  }
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    raw = raw.slice(1, -1);
  }
  return raw.replace(/\\n/g, "\n");
}

const initApp = () => {
  if (!getApps().length) {
    try {
      const projectId = process.env.FIREBASE_PROJECT_ID || "anitracker-e6364";
      const clientEmail =
        process.env.FIREBASE_CLIENT_EMAIL ||
        "firebase-adminsdk-fbsvc@anitracker-e6364.iam.gserviceaccount.com";
      const privateKey = getNormalizedPrivateKey();

      initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
    } catch (error) {
      console.error('Firebase Admin initialization error', error);
      throw error;
    }
  }
};

export const adminDb = {
  get collection() { initApp(); return getFirestore().collection.bind(getFirestore()); },
  get batch() { initApp(); return getFirestore().batch.bind(getFirestore()); },
} as unknown as ReturnType<typeof getFirestore>;

export const adminMessaging = {
  get sendEachForMulticast() { initApp(); return getMessaging().sendEachForMulticast.bind(getMessaging()); }
} as unknown as ReturnType<typeof getMessaging>;

export async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string }> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(5000),
    }
  );
  if (!res.ok) {
    throw new Error(`Invalid Firebase ID token (HTTP ${res.status})`);
  }
  const data = await res.json();
  const uid = data?.users?.[0]?.localId;
  if (typeof uid !== "string" || !uid) {
    throw new Error("Invalid Firebase ID token payload");
  }
  return { uid };
}
