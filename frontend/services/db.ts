/**
 * Firestore data access for templates, published interviews, and sessions.
 * All reads/writes go directly from the browser to Firestore (guarded by rules);
 * only AI evaluation and signed URLs go through the backend.
 */
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField,
  query, where, orderBy, serverTimestamp, addDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type {
  InterviewTemplate, PublishedInterview, Session, TranscriptEntry, RecordingMeta,
  UserRecord, UserStatus, Company,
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

// ---- Companies (multi-tenant) --------------------------------------------

const COMPANIES = 'companies';

function normalizeEmail(e: string): string {
  return String(e || '').trim().toLowerCase();
}

export function slugify(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

const RESERVED_SLUGS = new Set([
  'admin', 'login', 'pending', 'i', 'c', 'api', 'templates', 'sessions',
]);

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

export async function listCompanies(): Promise<Company[]> {
  const snap = await getDocs(collection(requireDb(), COMPANIES));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Company, 'id'>) }))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function getCompany(companyId: string): Promise<Company | null> {
  const snap = await getDoc(doc(requireDb(), COMPANIES, companyId));
  return snap.exists() ? ({ id: snap.id, ...(snap.data() as Omit<Company, 'id'>) }) : null;
}

export async function getCompanyBySlug(slug: string): Promise<Company | null> {
  const q = query(collection(requireDb(), COMPANIES), where('slug', '==', slug));
  const snap = await getDocs(q);
  const d = snap.docs[0];
  return d ? ({ id: d.id, ...(d.data() as Omit<Company, 'id'>) }) : null;
}

export async function findCompanyForEmail(email: string): Promise<Company | null> {
  const target = normalizeEmail(email);
  if (!target) return null;
  const q = query(collection(requireDb(), COMPANIES), where('recruiterEmails', 'array-contains', target));
  const snap = await getDocs(q);
  const d = snap.docs.find((doc) => (doc.data() as Company).status === 'active');
  return d ? ({ id: d.id, ...(d.data() as Omit<Company, 'id'>) }) : null;
}

export async function createCompany(input: {
  name: string;
  slug: string;
  recruiterEmails: string[];
  createdBy: string;
  logoUrl?: string;
}): Promise<Company> {
  const slug = slugify(input.slug || input.name);
  if (!slug) throw new Error('A URL-safe slug is required.');
  if (isReservedSlug(slug)) throw new Error(`Slug "${slug}" is reserved.`);
  const existing = await getCompanyBySlug(slug);
  if (existing) throw new Error(`Slug "${slug}" is already in use.`);
  const record: Omit<Company, 'id'> = {
    name: input.name.trim(),
    slug,
    recruiterEmails: (input.recruiterEmails || [])
      .map(normalizeEmail).filter(Boolean).slice(0, 5),
    ...(input.logoUrl ? { logoUrl: input.logoUrl } : {}),
    status: 'active',
    createdAt: Date.now(),
    createdBy: input.createdBy,
  };
  const ref = await addDoc(collection(requireDb(), COMPANIES), record);
  return { id: ref.id, ...record };
}

export async function updateCompany(companyId: string, patch: Partial<Omit<Company, 'id'>>): Promise<void> {
  const clean: Record<string, unknown> = { ...patch };
  if (patch.recruiterEmails) {
    clean.recruiterEmails = patch.recruiterEmails.map(normalizeEmail).filter(Boolean).slice(0, 5);
  }
  // An empty logoUrl means "remove the logo"; Firestore can't store undefined.
  if ('logoUrl' in patch) {
    clean.logoUrl = patch.logoUrl ? patch.logoUrl : deleteField();
  }
  if (patch.slug) {
    const s = slugify(patch.slug);
    if (!s) throw new Error('Slug required.');
    if (isReservedSlug(s)) throw new Error(`Slug "${s}" is reserved.`);
    clean.slug = s;
  }
  await updateDoc(doc(requireDb(), COMPANIES, companyId), clean);
}

export async function deleteCompany(companyId: string): Promise<void> {
  await deleteDoc(doc(requireDb(), COMPANIES, companyId));
}

// ---- Users / approval ----------------------------------------------------

export async function getUserRecord(uid: string): Promise<UserRecord | null> {
  const snap = await getDoc(doc(requireDb(), 'users', uid));
  return snap.exists() ? (snap.data() as UserRecord) : null;
}

/**
 * Create the user's record if it doesn't exist. Idempotent.
 *
 * On first sign-in, if `initialStatus` is 'pending' we also look up whether
 * the email matches a company's recruiter roster; if so, the user is instead
 * created as 'approved' and tagged with that company.
 */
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

  // Auto-approve recruiters listed on an active company.
  let companyId: string | undefined;
  let effectiveStatus: UserStatus = initialStatus;
  if (initialStatus !== 'approved') {
    try {
      const company = await findCompanyForEmail(email);
      if (company) {
        companyId = company.id;
        effectiveStatus = 'approved';
      }
    } catch (e) {
      console.warn('[db] company lookup failed for', email, e);
    }
  }

  const record: UserRecord = {
    uid,
    email,
    displayName: displayName || undefined,
    photoURL: photoURL || undefined,
    status: effectiveStatus,
    ...(companyId ? { companyId } : {}),
    createdAt: Date.now(),
    ...(effectiveStatus === 'approved'
      ? { approvedAt: Date.now(), approvedBy: companyId ? 'company-roster' : 'self' }
      : {}),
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

/** All templates that belong to a company (aggregated across recruiters). */
export async function listCompanyTemplates(companyId: string): Promise<InterviewTemplate[]> {
  const q = query(collection(requireDb(), 'templates'), where('companyId', '==', companyId));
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
 *
 * Also stamps `lastActiveAt` so the candidate landing can decide whether an
 * in-progress session is still within its resume window.
 */
export async function updateSessionProgress(
  sessionId: string,
  patch: {
    transcript?: TranscriptEntry[];
    status?: Session['status'];
    recording?: Partial<RecordingMeta>;
    resumeCount?: number;
  },
): Promise<void> {
  const update: Record<string, unknown> = { lastActiveAt: Date.now() };
  if (patch.transcript !== undefined) update.transcript = patch.transcript;
  if (patch.status !== undefined) update.status = patch.status;
  if (patch.resumeCount !== undefined) update.resumeCount = patch.resumeCount;
  if (patch.recording) {
    for (const [k, v] of Object.entries(patch.recording)) {
      if (v !== undefined) update[`recording.${k}`] = v;
    }
  }
  await updateDoc(doc(requireDb(), 'sessions', sessionId), update);
}

/** Attach the fraud-probe Storage path to an already-finalized session. */
export async function setFraudProbePath(sessionId: string, path: string): Promise<void> {
  try {
    await updateDoc(doc(requireDb(), 'sessions', sessionId), {
      fraudProbePath: path,
      lastActiveAt: Date.now(),
    });
  } catch (e) {
    console.warn('[db] setFraudProbePath failed', e);
  }
}

/** Bump lastActiveAt without touching anything else — a heartbeat. */
export async function touchSessionActivity(sessionId: string): Promise<void> {
  try {
    await updateDoc(doc(requireDb(), 'sessions', sessionId), { lastActiveAt: Date.now() });
  } catch (e) {
    // heartbeats are best-effort
  }
}

export async function finalizeSessionDoc(
  sessionId: string,
  recording: RecordingMeta,
  transcript: TranscriptEntry[],
  fraudProbePath?: string,
): Promise<void> {
  await updateDoc(doc(requireDb(), 'sessions', sessionId), {
    recording,
    transcript,
    status: 'completed',
    completedAt: Date.now(),
    lastActiveAt: Date.now(),
    ...(fraudProbePath ? { fraudProbePath } : {}),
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

/** All sessions for a given company. */
export async function listCompanySessions(companyId: string): Promise<Session[]> {
  const q = query(collection(requireDb(), 'sessions'), where('companyId', '==', companyId));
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
