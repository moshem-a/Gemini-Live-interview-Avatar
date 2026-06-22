/**
 * Authentication context.
 *
 * Interviewers sign in with Google. Candidates use anonymous auth so that
 * Firestore/Storage rules can pin a session/recording to a single browser
 * (request.auth.uid) without exposing any feedback to them.
 *
 * New interviewer accounts require approval by the super-admin before they
 * can use the app. The super-admin email is auto-approved on first sign-in.
 */
import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInAnonymously,
  signOut as fbSignOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import { auth, firebaseReady } from './firebase';
import { ensureUserRecord, getUserRecord } from '../services/db';
import { SUPER_ADMIN_EMAIL, type UserRecord } from '../types/interview';

interface AuthState {
  user: User | null;
  /** The interviewer's `users/{uid}` record (null for anonymous or not yet loaded). */
  userRecord: UserRecord | null;
  loading: boolean;
  ready: boolean;
  /** True once we've finished resolving the userRecord (or determined it's N/A). */
  recordReady: boolean;
  isSuperAdmin: boolean;
  /** Refresh the userRecord from Firestore (e.g. after approval). */
  refreshUserRecord: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  ensureAnonymous: () => Promise<User>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [userRecord, setUserRecord] = useState<UserRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [recordReady, setRecordReady] = useState(false);

  const isSuperAdmin = !!user && !user.isAnonymous && user.email === SUPER_ADMIN_EMAIL;

  // Load (and lazily create) the user record for the current Google user.
  const resolveUserRecord = useCallback(async (u: User | null) => {
    if (!u || u.isAnonymous) { setUserRecord(null); setRecordReady(true); return; }
    setRecordReady(false);
    try {
      const isAdmin = u.email === SUPER_ADMIN_EMAIL;
      const rec = await ensureUserRecord(
        u.uid,
        u.email || '',
        u.displayName,
        u.photoURL,
        isAdmin ? 'approved' : 'pending',
      );
      setUserRecord(rec);
    } catch (e) {
      console.warn('[auth] failed to load user record', e);
      setUserRecord(null);
    } finally {
      setRecordReady(true);
    }
  }, []);

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      setRecordReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setLoading(false);
      await resolveUserRecord(u);
    });
    return unsub;
  }, [resolveUserRecord]);

  const refreshUserRecord = useCallback(async () => {
    if (!user || user.isAnonymous) return;
    setRecordReady(false);
    try {
      const rec = await getUserRecord(user.uid);
      setUserRecord(rec);
    } finally {
      setRecordReady(true);
    }
  }, [user]);

  const signInWithGoogle = useCallback(async () => {
    if (!auth) throw new Error('Firebase is not configured.');
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  }, []);

  const signOut = useCallback(async () => {
    if (!auth) return;
    await fbSignOut(auth);
  }, []);

  // Ensures an (anonymous) user exists; used by the candidate flow.
  const ensureAnonymous = useCallback(async (): Promise<User> => {
    if (!auth) throw new Error('Firebase is not configured.');
    if (auth.currentUser) return auth.currentUser;
    const cred = await signInAnonymously(auth);
    return cred.user;
  }, []);

  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (!auth?.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, []);

  const value: AuthState = {
    user,
    userRecord,
    loading,
    ready: firebaseReady,
    recordReady,
    isSuperAdmin,
    refreshUserRecord,
    signInWithGoogle,
    signOut,
    ensureAnonymous,
    getIdToken,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
