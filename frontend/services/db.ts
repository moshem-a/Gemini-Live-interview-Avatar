/**
 * Firestore data access for templates, published interviews, and sessions.
 * All reads/writes go directly from the browser to Firestore (guarded by rules);
 * only AI evaluation and signed URLs go through the backend.
 */
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, where, orderBy, serverTimestamp, addDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type {
  InterviewTemplate, PublishedInterview, Session, TranscriptEntry, RecordingMeta,
  UserRecord, UserStatus,
} from '../types/interview';

function requireDb() {
  if (!db) throw new Error('Firebase is not configured (missing VITE_FIREBASE_* env).');
  return db;
}

/** 32-byte URL-safe random token used as the candidate link id. */
export function generateToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newId(prefix = ''): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const s = btoa(String.fromCharCode(...bytes)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
  return prefix ? `${prefix}_${s}` : s;
}

// ---- Users / approval ----------------------------------------------------

export async function getUserRecord(uid: string): Promise<UserRecord | null> {
  const snap = await getDoc(doc(requireDb(), 'users', uid));
  return snap.exists() ? (snap.data() as UserRecord) : null;
}

/** Create the user's record if it doesn't exist. Idempotent. */
export async function ensureUserRecord(
  uid: string,
  email: string,
  displayName: string | null,
  photoURL: string | null,
  initialStatus: UserStatus,
): Promise<UserRecord> {
  const ref = doc(requireDb(), 'users', uid);
  const existing = await getDoc(ref);
  if (existing.exists()) return existing.data() as UserRecord;
  const record: UserRecord = {
    uid,
    email,
    displayName: displayName || undefined,
    photoURL: photoURL || undefined,
    status: initialStatus,
    createdAt: Date.now(),
    ...(initialStatus === 'approved' ? { approvedAt: Date.now(), approvedBy: 'self' } : {}),
  };
  await setDoc(ref, record);
  return record;
}

export async function listUsers(): Promise<UserRecord[]> {
  const snap = await getDocs(collection(requireDb(), 'users'));
  return snap.docs.map((d) => d.data() as UserRecord);
}

export async function setUserStatus(uid: string, status: UserStatus, approvedBy: string): Promise<void> {
  await updateDoc(doc(requireDb(), 'users', uid), {
    status,
    approvedAt: Date.now(),
    approvedBy,
  });
}

// ---- Templates -----------------------------------------------------------

export async function createTemplate(
  t: Omit<InterviewTemplate, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const ref = await addDoc(collection(requireDb(), 'templates'), {
    ...t,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  return ref.id;
}

export async function updateTemplate(id: string, patch: Partial<InterviewTemplate>): Promise<void> {
  await updateDoc(doc(requireDb(), 'templates', id), { ...patch, updatedAt: Date.now() });
}

export async function getTemplate(id: string): Promise<InterviewTemplate | null> {
  const snap = await getDoc(doc(requireDb(), 'templates', id));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as InterviewTemplate) : null;
}

export async function listTemplates(ownerUid: string): Promise<InterviewTemplate[]> {
  // Single-field filter (no composite index needed); sort client-side.
  const q = query(collection(requireDb(), 'templates'), where('ownerUid', '==', ownerUid));
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() } as InterviewTemplate))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function deleteTemplate(id: string): Promise<void> {
  await deleteDoc(doc(requireDb(), 'templates', id));
}

// ---- Published interviews (candidate links) ------------------------------

export async function publishInterview(p: PublishedInterview): Promise<void> {
  await setDoc(doc(requireDb(), 'interviews', p.token), p);
}

export async function getPublishedInterview(token: string): Promise<PublishedInterview | null> {
  const snap = await getDoc(doc(requireDb(), 'interviews', token));
  return snap.exists() ? (snap.data() as PublishedInterview) : null;
}

export async function setInterviewStatus(token: string, status: 'active' | 'disabled'): Promise<void> {
  await updateDoc(doc(requireDb(), 'interviews', token), { status });
}

// ---- Sessions ------------------------------------------------------------

export async function createSession(s: Session): Promise<void> {
  await setDoc(doc(requireDb(), 'sessions', s.id), s);
}

export async function appendTranscriptAndEvents(
  sessionId: string,
  transcript: TranscriptEntry[],
): Promise<void> {
  await updateDoc(doc(requireDb(), 'sessions', sessionId), { transcript });
}

/**
 * Periodic progress writer during the interview: transcript so far, parts
 * uploaded so far, current events. Uses dotted keys on `recording.*` so
 * partial updates don't clobber other fields written by other callers.
 */
export async function updateSessionProgress(
  sessionId: string,
  patch: {
    transcript?: TranscriptEntry[];
    status?: Session['status'];
    recording?: Partial<RecordingMeta>;
  },
): Promise<void> {
  const update: Record<string, unknown> = {};
  if (patch.transcript !== undefined) update.transcript = patch.transcript;
  if (patch.status !== undefined) update.status = patch.status;
  if (patch.recording) {
    for (const [k, v] of Object.entries(patch.recording)) {
      if (v !== undefined) update[`recording.${k}`] = v;
    }
  }
  if (Object.keys(update).length === 0) return;
  await updateDoc(doc(requireDb(), 'sessions', sessionId), update);
}

export async function finalizeSessionDoc(
  sessionId: string,
  recording: RecordingMeta,
  transcript: TranscriptEntry[],
): Promise<void> {
  await updateDoc(doc(requireDb(), 'sessions', sessionId), {
    recording,
    transcript,
    status: 'completed',
    completedAt: Date.now(),
  });
}

export async function getSession(id: string): Promise<Session | null> {
  const snap = await getDoc(doc(requireDb(), 'sessions', id));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as Session) : null;
}

export async function listSessions(ownerUid: string): Promise<Session[]> {
  // Single-field filter (no composite index needed); sort client-side.
  const q = query(collection(requireDb(), 'sessions'), where('ownerUid', '==', ownerUid));
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() } as Session))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function setNextRound(
  sessionId: string,
  nextRound: Session['nextRound'],
): Promise<void> {
  await updateDoc(doc(requireDb(), 'sessions', sessionId), { nextRound });
}

export { serverTimestamp };
