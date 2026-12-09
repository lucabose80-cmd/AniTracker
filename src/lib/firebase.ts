import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  Firestore,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentSingleTabManager,
} from "firebase/firestore";
import { isNativeApp } from "@/lib/platform";

const firebaseConfig = {
  apiKey: "AIzaSyD9J0wKxGWQGCx0jrjAiKa5rSM36iKu3gs",
  authDomain: "anitracker-e6364.firebaseapp.com",
  projectId: "anitracker-e6364",
  storageBucket: "anitracker-e6364.firebasestorage.app",
  messagingSenderId: "848563417624",
  appId: "1:848563417624:web:d66d901b2348af7b9c496d",
  measurementId: "G-FLJNZ6WY2G"
};

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);

function initFirestoreDb(): Firestore {
  if (!isNativeApp()) {
    return getFirestore(app);
  }
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentSingleTabManager({ forceOwnership: true }),
      }),
    });
  } catch (err) {
    console.warn("Native Firestore persistence fallback:", err);
    return getFirestore(app);
  }
}

export const db = initFirestoreDb();

// Analytics can only be initialized on the client side
// export const analytics = typeof window !== "undefined" ? getAnalytics(app) : null;
