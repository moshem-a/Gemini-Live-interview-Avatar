import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Button, Card, GradientText, Logo, inputCls, labelCls } from '../components/ui';

export const Login: React.FC = () => {
  const {
    user, loading, ready, recordReady, userRecord, isSuperAdmin,
    signInWithGoogle, signInWithEmail,
  } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'google' | 'email' | null>(null);

  useEffect(() => {
    if (!user || user.isAnonymous) return;
    // Wait until we know the user's approval status.
    if (!recordReady) return;
    if (isSuperAdmin || userRecord?.status === 'approved') navigate('/', { replace: true });
    else navigate('/pending', { replace: true });
  }, [user, recordReady, userRecord, isSuperAdmin, navigate]);

  const handleGoogle = async () => {
    setError(null); setBusy('google');
    try {
      await signInWithGoogle();
    } catch (e: any) {
      setError(e?.message || 'Sign-in failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) { setError('Enter your email and password.'); return; }
    setBusy('email');
    try {
      await signInWithEmail(email, password);
    } catch (err: any) {
      const code = err?.code || '';
      if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) {
        setError('Email or password is incorrect.');
      } else if (code.includes('too-many-requests')) {
        setError('Too many attempts. Please wait a minute and try again.');
      } else {
        setError(err?.message || 'Sign-in failed.');
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center px-6 py-12 overflow-hidden">
      <div className="pointer-events-none absolute -top-24 -right-24 h-96 w-96 rounded-full bg-brand-500/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-24 h-96 w-96 rounded-full bg-violet-500/20 blur-3xl" />

      <Card className="relative w-full max-w-md p-8 sm:p-10 animate-fade-up">
        <div className="text-center">
          <Logo size={64} className="mx-auto mb-6 rounded-2xl shadow-glow animate-float" />
          <h1 className="font-display text-3xl font-extrabold tracking-tight">
            <GradientText>Interview Studio</GradientText>
          </h1>
          <p className="mt-3 text-slate-500 dark:text-slate-400">
            Create lifelike AI-avatar interviews, share a link, and review scored results — all in one place.
          </p>
        </div>

        {!ready && (
          <p className="mt-6 text-sm text-amber-600 bg-amber-50 dark:bg-amber-500/10 rounded-xl px-3 py-2">
            Firebase is not configured. Set the <code>VITE_FIREBASE_*</code> env vars to sign in.
          </p>
        )}

        {/* Email + password */}
        <form onSubmit={handleEmail} className="mt-8 space-y-3">
          <div>
            <label className={labelCls}>Email</label>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className={inputCls}
              disabled={!ready || !!busy}
            />
          </div>
          <div>
            <label className={labelCls}>Password</label>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className={inputCls}
              disabled={!ready || !!busy}
            />
          </div>
          <Button type="submit" disabled={!ready || !!busy} size="lg" className="w-full">
            {busy === 'email' ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>

        <div className="my-6 flex items-center gap-3 text-xs text-slate-400">
          <div className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
          <span>OR</span>
          <div className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
        </div>

        <Button
          onClick={handleGoogle}
          disabled={!ready || loading || !!busy}
          size="lg"
          variant="secondary"
          className="w-full"
        >
          <svg className="h-5 w-5" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"/></svg>
          {busy === 'google' ? 'Signing in…' : 'Continue with Google'}
        </Button>

        {error && <p className="mt-4 text-sm text-rose-500 text-center">{error}</p>}
        <p className="mt-6 text-xs text-slate-400 text-center">Powered by Gemini Live Avatar</p>
      </Card>
    </div>
  );
};
