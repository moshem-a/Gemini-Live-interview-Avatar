import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Button, Card, GradientText, Logo } from '../components/ui';

/**
 * Shown to interviewers whose `users/{uid}` record exists but isn't approved.
 * Polls the record every 8s so they can land on the dashboard automatically
 * once the admin approves them.
 */
export const PendingApproval: React.FC = () => {
  const { user, userRecord, signOut, refreshUserRecord } = useAuth();
  const navigate = useNavigate();
  const [checking, setChecking] = useState(false);

  // Auto-refresh in case the admin approves while the user is on this page.
  useEffect(() => {
    const id = window.setInterval(() => { refreshUserRecord().catch(() => {}); }, 8000);
    return () => window.clearInterval(id);
  }, [refreshUserRecord]);

  useEffect(() => {
    if (userRecord?.status === 'approved') navigate('/', { replace: true });
  }, [userRecord, navigate]);

  const rejected = userRecord?.status === 'rejected';

  const onCheck = async () => {
    setChecking(true);
    try { await refreshUserRecord(); } finally { setChecking(false); }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center px-6 py-12 overflow-hidden">
      <div className="pointer-events-none absolute -top-24 -right-24 h-96 w-96 rounded-full bg-amber-400/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-24 h-96 w-96 rounded-full bg-brand-500/20 blur-3xl" />

      <Card className="relative w-full max-w-md p-8 sm:p-10 text-center animate-fade-up">
        <Logo size={56} className="mx-auto mb-4 rounded-2xl shadow-glow" />
        <h1 className="font-display text-2xl font-extrabold tracking-tight">
          {rejected ? (
            <span className="text-rose-500">Access not granted</span>
          ) : (
            <><GradientText>Almost there</GradientText> 👋</>
          )}
        </h1>

        {rejected ? (
          <p className="mt-3 text-slate-500 dark:text-slate-400">
            Your request to access <b className="text-slate-700 dark:text-slate-200">Interview Studio</b> was
            not approved. If this looks wrong, please contact the administrator.
          </p>
        ) : (
          <>
            <p className="mt-3 text-slate-500 dark:text-slate-400">
              Your request to access <b className="text-slate-700 dark:text-slate-200">Interview Studio</b> has
              been sent to the administrator. You'll be able to sign in once it's approved.
            </p>
            <p className="mt-2 text-sm text-slate-400">
              This page checks for approval automatically every few seconds.
            </p>
          </>
        )}

        <div className="mt-6 rounded-xl bg-slate-100/70 dark:bg-white/[0.04] p-3 text-sm text-slate-600 dark:text-slate-300">
          Signed in as <b>{user?.email}</b>
        </div>

        <div className="mt-6 flex flex-col gap-2">
          {!rejected && (
            <Button onClick={onCheck} disabled={checking} className="w-full">
              {checking ? 'Checking…' : 'Check status'}
            </Button>
          )}
          <Button variant="ghost" onClick={() => signOut().then(() => navigate('/login'))} className="w-full">
            Sign out
          </Button>
        </div>
      </Card>
    </div>
  );
};
