import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

export const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

/** True when the Firebase web config is present. Google login needs it. */
export const firebaseEnabled = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

/** Local-only test mode, used only when it is switched on and Firebase is not set up. */
export const demoMode = !firebaseEnabled && process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

let cached: { app: FirebaseApp; auth: Auth; db: Firestore } | null = null;

/** Lazily initialises Firebase in the browser. Returns null when it is not configured. */
export function getFirebase() {
  if (!firebaseEnabled || typeof window === 'undefined') return null;
  if (cached) return cached;
  // On https (production) the sign-in helper is proxied through this app (see next.config.mjs),
  // so login keeps working where browsers block third-party storage. Plain-http localhost
  // can't serve it, so dev uses Firebase's own domain (popup login works there).
  const useProxy =
    window.location.protocol === 'https:' && process.env.NEXT_PUBLIC_FIREBASE_AUTH_PROXY !== 'false';
  const authDomain = useProxy ? window.location.host : firebaseConfig.authDomain;
  const app = getApps()[0] ?? initializeApp({ ...firebaseConfig, authDomain });
  const auth = getAuth(app);
  let db: Firestore;
  try {
    // Offline cache: entries are saved instantly and synced when the network is back.
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    db = getFirestore(app);
  }
  cached = { app, auth, db };
  return cached;
}
