import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getPublishedInterview, getSession } from '../services/db';
import { languageName } from '../services/configMapper';
import { prewarmInterview, prewarmMedia } from '../services/prewarm';
import { useAuth } from '../lib/auth';
import { avatarPosterSrc } from '../components/AvatarDisplay';
import { Button, Card, Badge, inputCls, labelCls, Spinner } from '../components/ui';
import { readResumeMemo, clearResumeMemo, type ResumeMemo } from '../services/resumeMemo';
import type { PublishedInterview, Session } from '../types/interview';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const CandidateLanding: React.FC = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { ensureAnonymous } = useAuth();
  const [interview, setInterview] = useState<PublishedInterview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>('');
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [attempted, setAttempted] = useState(false);

  // Resume state: if we discover an in-progress session for this device
  // within the interview's rejoin window, offer the candidate to continue.
  const [resumable, setResumable] = useState<{
    memo: ResumeMemo;
    session: Session;
    windowMs: number;
    resumeExpiresAt: number;
  } | null>(null);
  const [resumeTick, setResumeTick] = useState(0);

  useEffect(() => {
    (async () => {
      try {
        const pub = await getPublishedInterview(token);
        if (!pub || pub.status !== 'active' || (pub.expiresAt && Date.now() > pub.expiresAt)) {
          setError('This interview link is no longer available.');
          return;
        }
        setInterview(pub);
        setLanguage(pub.defaultLanguage);

        // Look for a locally-remembered in-progress session for this link.
        const memo = readResumeMemo(token);
        const windowMin = Math.max(0, Math.min(15, pub.resumeWindowMin ?? 3));
        if (memo && windowMin > 0) {
          try {
            // Anonymous-auth must be signed in to READ the session doc.
            await ensureAnonymous();
            const s = await getSession(memo.sessionId);
            const windowMs = windowMin * 60_000;
            const anchorAt = s?.lastActiveAt || s?.createdAt || memo.startedAt;
            const resumeExpiresAt = anchorAt + windowMs;
            if (
              s
              && s.token === token
              && s.candidateUid === memo.candidateUid
              && (s.status === 'in_progress' || s.status === 'awaiting_finalize')
              && Date.now() < resumeExpiresAt
            ) {
              setResumable({ memo, session: s, windowMs, resumeExpiresAt });
              setName(memo.candidateName || '');
              setEmail(memo.candidateEmail || '');
              setLanguage(memo.language || pub.defaultLanguage);
            } else {
              // Expired or completed elsewhere — forget it so we don't keep asking.
              clearResumeMemo(token);
            }
          } catch (readErr) {
            console.warn('[candidate] resume lookup failed', readErr);
          }
        }
      } catch (e: any) {
        setError(e?.message || 'Could not load this interview.');
      } finally {
        setLoading(false);
      }
    })();
  }, [token, ensureAnonymous]);

  // Live countdown while the resume card is visible.
  useEffect(() => {
    if (!resumable) return;
    const id = window.setInterval(() => setResumeTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [resumable]);

  const secondsLeft = useMemo(() => {
    if (!resumable) return 0;
    return Math.max(0, Math.ceil((resumable.resumeExpiresAt - Date.now()) / 1000));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumable, resumeTick]);

  useEffect(() => {
    if (resumable && secondsLeft === 0) {
      clearResumeMemo(token);
      setResumable(null);
    }
  }, [secondsLeft, resumable, token]);

  const nameOk = name.trim().length >= 2;
  const emailOk = EMAIL_RE.test(email.trim());
  const canContinue = useMemo(() => nameOk && emailOk && consent, [nameOk, emailOk, consent]);

  if (loading) return <Centered><Spinner className="text-brand-500" /></Centered>;
  if (error || !interview) return <Centered><span className="text-rose-500">{error}</span></Centered>;

  const poster = avatarPosterSrc(interview.avatar);
  const noAvatar = interview.avatar?.kind === 'none';
  const start = () => {
    setAttempted(true);
    if (!canContinue) return;
    // Kick off everything heavy NOW (the click is also the media-permission
    // gesture) so the room is ready by the time it mounts.
    prewarmInterview(token, language).catch(() => {});
    prewarmMedia(interview.captureCandidateCamera);
    ensureAnonymous().catch(() => {});
    // Clear any stale resume record when starting fresh.
    clearResumeMemo(token);
    navigate(`/i/${token}/room`, {
      state: { language, name: name.trim(), email: email.trim().toLowerCase(), noAvatar },
    });
  };

  const resume = () => {
    if (!resumable) return;
    prewarmInterview(token, resumable.memo.language || language).catch(() => {});
    prewarmMedia(interview.captureCandidateCamera);
    ensureAnonymous().catch(() => {});
    navigate(`/i/${token}/room`, {
      state: {
        language: resumable.memo.language || language,
        name: resumable.memo.candidateName,
        email: resumable.memo.candidateEmail,
        resumeSessionId: resumable.memo.sessionId,
        noAvatar,
      },
    });
  };

  const restartFromScratch = () => {
    clearResumeMemo(token);
    setResumable(null);
    setName('');
    setEmail('');
    setConsent(false);
    setAttempted(false);
  };

  const showNameError = attempted && !nameOk;
  const showEmailError = attempted && !emailOk;
  const showConsentError = attempted && !consent;

  return (
    <div className="relative flex min-h-screen items-center justify-center px-5 py-10 overflow-hidden">
      <div className="pointer-events-none absolute -top-32 -left-20 h-96 w-96 rounded-full bg-brand-500/15 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -right-20 h-96 w-96 rounded-full bg-violet-500/15 blur-3xl" />

      {interview.companyLogoUrl && (
        <img
          src={interview.companyLogoUrl}
          alt={interview.companyName ? `${interview.companyName} logo` : 'Company logo'}
          className="absolute top-5 left-5 z-20 h-10 sm:h-12 w-auto max-w-[180px] object-contain"
        />
      )}

      <Card className="relative grid w-full max-w-3xl overflow-hidden md:grid-cols-2 animate-fade-up">
        {/* Visual side */}
        <div className="relative hidden md:block">
          {noAvatar ? (
            <div className="absolute inset-0 bg-gradient-to-br from-brand-500 to-violet-600 flex items-center justify-center">
              <div className="h-28 w-28 rounded-full bg-white/25 ring-1 ring-white/40 shadow-glow animate-float" />
            </div>
          ) : (
            <img src={poster} alt="Interviewer" className="absolute inset-0 h-full w-full object-cover" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
          <div className="absolute bottom-5 left-5 right-5 text-white">
            <Badge tone="brand" className="backdrop-blur bg-white/15 text-white ring-white/20">{noAvatar ? '🫧 Audio interview' : interview.avatarEnabled ? '🎥 Live video avatar' : '🎙️ Voice interview'}</Badge>
            <p className="mt-2 text-sm text-white/85">Your AI interviewer is ready when you are.</p>
          </div>
        </div>

        {/* Form side */}
        <div className="p-7 sm:p-8">
          <Badge tone="slate" className="mb-3">{interview.interviewType}{interview.seniority ? ` · ${interview.seniority}` : ''}</Badge>
          <h1 className="font-display text-2xl font-extrabold tracking-tight">{interview.title || interview.role}</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            You're about to start a live interview for the <span className="font-semibold text-slate-700 dark:text-slate-200">{interview.role}</span> role.
          </p>

          {resumable && (
            <div className="mt-5 rounded-2xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-4">
              <div className="flex items-start gap-3">
                <span className="text-2xl leading-none mt-0.5">🔄</span>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-emerald-800 dark:text-emerald-200">
                    Rejoin your interview
                  </div>
                  <p className="mt-1 text-sm text-emerald-800/80 dark:text-emerald-200/80">
                    We saved your progress
                    {resumable.memo.candidateName ? ` for ${resumable.memo.candidateName}` : ''}.
                    Rejoin now and the interviewer will pick up right where you left off.
                  </p>
                  <p className="mt-1 text-xs text-emerald-700/70 dark:text-emerald-300/70">
                    Time remaining to rejoin:{' '}
                    <b>{Math.floor(secondsLeft / 60)}m {String(secondsLeft % 60).padStart(2, '0')}s</b>
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="success" size="md" onClick={resume}>
                  Rejoin interview →
                </Button>
                <Button variant="ghost" size="md" onClick={restartFromScratch}>
                  Start over
                </Button>
              </div>
            </div>
          )}

          {/* Candidate identity */}
          <div className="mt-5">
            <label className={labelCls}>Your full name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Alex Cohen"
              autoComplete="name"
              autoFocus
              className={`${inputCls} ${showNameError ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20' : ''}`}
            />
            {showNameError && <p className="mt-1 text-xs text-rose-500">Please enter your name.</p>}
          </div>

          <div className="mt-4">
            <label className={labelCls}>Email address</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              autoComplete="email"
              inputMode="email"
              className={`${inputCls} ${showEmailError ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20' : ''}`}
            />
            {showEmailError && <p className="mt-1 text-xs text-rose-500">Please enter a valid email address.</p>}
          </div>

          <div className="mt-4">
            <label className={labelCls}>Interview language</label>
            {interview.candidateMayChooseLanguage && interview.allowedLanguages.length > 1 ? (
              <select value={language} onChange={(e) => setLanguage(e.target.value)} className={inputCls}>
                {interview.allowedLanguages.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}
              </select>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-3.5 py-2.5 text-slate-700 dark:text-slate-300">
                {languageName(language)}
              </div>
            )}
          </div>

          <label className="mt-5 flex items-start gap-2.5 text-sm text-slate-600 dark:text-slate-400 cursor-pointer">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 rounded accent-brand-600" />
            <span>I consent to this interview being recorded {interview.captureCandidateCamera ? '(camera and microphone)' : '(microphone)'} for evaluation by the hiring team.</span>
          </label>
          {showConsentError && <p className="mt-1 text-xs text-rose-500">Please tick the consent box.</p>}

          <Button onClick={start} size="lg" className="mt-6 w-full">Continue →</Button>
          <p className="mt-3 text-center text-xs text-slate-400">
            You'll be asked to allow {interview.captureCandidateCamera ? 'camera & microphone' : 'microphone'} access.
          </p>
        </div>
      </Card>
    </div>
  );
};

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full min-h-screen px-6 text-center text-slate-500 dark:text-slate-400">{children}</div>
);
