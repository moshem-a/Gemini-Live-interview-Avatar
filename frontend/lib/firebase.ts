/**
 * Firebase Web SDK initialization.
 *
 * Config comes from build-time env vars (Vite exposes `import.meta.env.VITE_*`).
 * These values are public by design — security is enforced by Firestore/Storage
 * rules, not by hiding the web config. See `.env.example` for the keys to set.
 */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { initializeFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseReady: boolean = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId,
);

if (!firebaseReady) {
  // eslint-disable-next-line no-console
  console.warn(
    '[firebase] Missing VITE_FIREBASE_* env vars. Auth/Firestore/Storage are disabled. ' +
      'Copy frontend/.env.example to frontend/.env.local and fill it in.',
  );
}

export const app: FirebaseApp | null = firebaseReady ? initializeApp(firebaseConfig) : null;
export const auth: Auth | null = app ? getAuth(app) : null;
// ignoreUndefinedProperties: drop undefined fields instead of throwing
// (e.g. optional seniority/jobDescription/skill descriptions).
export const db: Firestore | null = app ? initializeFirestore(app, { ignoreUndefinedProperties: true }) : null;
export const storage: FirebaseStorage | null = app ? getStorage(app) : null;
