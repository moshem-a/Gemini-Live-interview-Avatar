/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * Firebase Admin SDK initialization.
 *
 * Uses Application Default Credentials (ADC):
 *  - Locally: `gcloud auth application-default login`
 *  - On Cloud Run: the attached service account (no key file needed).
 *
 * Exposes lazy getters so the rest of the backend can run (e.g. the Vertex
 * proxy) even when Firebase env is not configured during early development.
 */
import admin from 'firebase-admin';

const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT;
const STORAGE_BUCKET =
  process.env.FIREBASE_STORAGE_BUCKET ||
  (PROJECT_ID ? `${PROJECT_ID}.appspot.com` : undefined);

let initialized = false;

export function getAdmin() {
  if (!initialized) {
    if (!PROJECT_ID) {
      throw new Error('GOOGLE_CLOUD_PROJECT must be set to use Firebase Admin.');
    }
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.applicationDefault(),
        projectId: PROJECT_ID,
        storageBucket: STORAGE_BUCKET,
      });
    }
    initialized = true;
  }
  return admin;
}

export function getDb() {
  return getAdmin().firestore();
}

export function getBucket() {
  return getAdmin().storage().bucket();
}

/**
 * Verify a Firebase ID token from an `Authorization: Bearer <token>` header.
 * Returns the decoded token (with `uid`) or null.
 */
export async function verifyIdToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) return null;
  try {
    return await getAdmin().auth().verifyIdToken(idToken);
  } catch (err) {
    console.error('[firebaseAdmin] ID token verification failed:', err.message);
    return null;
  }
}
