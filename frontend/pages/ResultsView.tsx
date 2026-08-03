import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { getSession, getTemplate, setNextRound } from '../services/db';
import { getRecordingUrl, finalizeSession } from '../services/api';
import { languageName } from '../services/configMapper';
import { Button, Card, Badge, AppHeader, Logo, Spinner } from '../components/ui';
import { RecordingPlayer } from '../components/RecordingPlayer';
import { FraudPanel } from '../components/FraudPanel';
import type { Session, InterviewTemplate } from '../types/interview';

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const ScoreRing: React.FC<{ score: number; size?: number }> = ({ score, size = 120 }) => {
  const r = (size - 14) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - score / 100);
  const color = score >= 75 ? '#10b981' : score >= 50 ? '#f59e0b' : '#ef4444';
  return (
    <svg width={size} height={size} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} stroke="currentColor" className="text-slate-200 dark:text-white/10" strokeWidth="10" fill="none" />
      <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth="10" fill="none" strokeDasharray={c} strokeDashoffset={off} strokeLinecap="round" style={{ transition: 'stroke-dashoffset 1s ease' }} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="fill-slate-900 dark:fill-white font-extrabold rotate-90" style={{ transformOrigin: 'center' }} fontSize="26">{Math.round(score)}</text>
    </svg>
  );
};

export const ResultsView: React.FC = () => {
  const { id = '', slug: routeSlug } = useParams();
  const { getIdToken } = useAuth();
  const base = routeSlug ? `/c/${routeSlug}` : '';
  const [session, setSession] = useState<Session | null>(null);
  const [template, setTemplate] = useState<InterviewTemplate | null>(null);
  const [loading, setLoading] = useState(true);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const load = async () => {
    const s = await getSession(id);
    setSession(s);
    if (s?.templateId) setTemplate(await getTemplate(s.templateId));
    setLoading(false);
    if (s?.recording) {
      try {
        const idToken = await getIdToken();
        if (idToken) setVideoUrl((await getRecordingUrl(id, idToken)).url);
      } catch { /* not ready */ }
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  const seek = (ms: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = ms / 1000;
      videoRef.current.play().catch(() => {});
      videoRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const runEvaluation = async () => {
    setEvaluating(true); setMsg(null);
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('Not authenticated.');
      await finalizeSession(id, idToken);
      await load();
      setMsg('Evaluation complete.');
    } catch (e: any) { setMsg(e?.message || 'Evaluation failed.'); } finally { setEvaluating(false); }
  };

  const decideNextRound = async (schedule: boolean) => { await setNextRound(id, { decided: true, schedule }); await load(); };

  const skillName = useMemo(() => {
    const map: Record<string, string> = {};
    template?.skills.forEach((s) => { map[s.id] = s.name; });
    return map;
  }, [template]);

  if (loading) return <Centered><Spinner className="text-brand-500" /></Centered>;
  if (!session) return <Centered>Session not found. <Link to={base || '/'} className="text-brand-600 ml-1">Back</Link></Centered>;

  const ev = session.evaluation;

  return (
    <div className="min-h-screen">
      <AppHeader
        left={<><Link to={base || '/'} className="text-slate-400 hover:text-slate-600">←</Link><Logo /><span className="font-display font-bold tracking-tight">Results</span></>}
        right={<span className="text-sm text-slate-500">{new Date(session.createdAt).toLocaleString()} · {languageName(session.candidateLanguage)}</span>}
      />

      <main className="max-w-6xl mx-auto px-5 sm:px-6 py-8 grid lg:grid-cols-[1fr_380px] gap-6">
        <div className="space-y-6 animate-fade-up">
          {(session.candidateName || session.candidateEmail) && (
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-full bg-gradient-to-br from-brand-500 to-violet-600 grid place-items-center text-white font-bold text-lg shrink-0">
                {(session.candidateName || session.candidateEmail || '?')[0].toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="font-display text-lg font-extrabold tracking-tight truncate">{session.candidateName || 'Candidate'}</div>
                {session.candidateEmail && (
                  <a href={`mailto:${session.candidateEmail}`} className="text-sm text-brand-600 hover:text-brand-500 truncate block">{session.candidateEmail}</a>
                )}
              </div>
            </div>
          )}
          {session.fraudReport && (
            <FraudPanel report={session.fraudReport} onSeek={seek} />
          )}

          {!ev ? (
            <Card className="p-8 text-center">
              {(() => {
                const partsUploaded = session.recording?.parts || 0;
                const isEvaluating = session.status === 'evaluating';
                const isAwaiting = session.status === 'awaiting_finalize';
                const canFinalize =
                  isAwaiting ||
                  session.status === 'completed' ||
                  (session.status === 'in_progress' && partsUploaded > 0);
                let msgLine: string;
                if (isEvaluating) msgLine = 'Composing recording and evaluating… this can take a minute.';
                else if (isAwaiting) msgLine = 'Interview submitted. Server is finalizing — click below if it doesn\'t appear shortly.';
                else if (session.status === 'in_progress' && partsUploaded > 0) msgLine = `The candidate closed the interview before submitting. ${partsUploaded} recording chunks are safely stored — you can finalize now.`;
                else if (session.status === 'in_progress') msgLine = 'This interview is still in progress.';
                else msgLine = 'No evaluation yet for this session.';
                return (
                  <>
                    <p className="text-slate-600 dark:text-slate-300 mb-4">{msgLine}</p>
                    {canFinalize && (
                      <Button onClick={runEvaluation} disabled={evaluating || isEvaluating}>
                        {(evaluating || isEvaluating)
                          ? <><Spinner className="h-4 w-4" /> Finalizing…</>
                          : (partsUploaded > 0 ? 'Finalize now' : 'Run evaluation')}
                      </Button>
                    )}
                    {msg && <p className="mt-3 text-sm text-slate-500">{msg}</p>}
                  </>
                );
              })()}
            </Card>
          ) : (
            <>
              <Card className="p-6 flex items-center gap-6 bg-gradient-to-br from-white to-brand-50/40 dark:from-white/[0.04] dark:to-brand-500/[0.05]">
                <ScoreRing score={ev.overallScore} />
                <div>
                  <Badge tone={ev.recommendation === 'pass' ? 'green' : ev.recommendation === 'fail' ? 'red' : 'amber'} className="uppercase tracking-wide">{ev.recommendation}</Badge>
                  <h1 className="mt-2 font-display text-xl font-extrabold tracking-tight">{template?.title || template?.role || 'Interview'}</h1>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{ev.summary}</p>
                </div>
              </Card>

              <Card className="p-6">
                <h2 className="font-bold tracking-tight mb-4">Skills</h2>
                <div className="space-y-4">
                  {ev.perSkill.map((ps) => (
                    <div key={ps.skillId}>
                      <div className="flex justify-between text-sm mb-1.5">
                        <span className="text-slate-700 dark:text-slate-300 font-medium">{ps.skillName || skillName[ps.skillId] || ps.skillId}</span>
                        <span className="font-bold">{Math.round(ps.score)}</span>
                      </div>
                      <div className="h-2.5 rounded-full bg-slate-100 dark:bg-white/10 overflow-hidden">
                        <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-violet-500" style={{ width: `${ps.score}%`, transition: 'width 1s ease' }} />
                      </div>
                      <p className="mt-1.5 text-sm text-slate-500">{ps.rationale}</p>
                      {ps.evidence?.map((q, i) => (
                        <button key={i} onClick={() => seek(q.offsetMs)} className="mt-1 mr-2 text-xs text-brand-600 hover:text-brand-500 hover:underline">
                          “{q.quote.slice(0, 60)}{q.quote.length > 60 ? '…' : ''}” [{fmt(q.offsetMs)}]
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
                {template?.scoringGuidance?.trim() && (
                  <details className="mt-4 rounded-xl border border-slate-200 dark:border-white/10 p-3">
                    <summary className="cursor-pointer text-sm font-medium text-slate-600 dark:text-slate-300">
                      Scoring rubric applied
                    </summary>
                    <p className="mt-2 text-sm text-slate-500 whitespace-pre-wrap">{template.scoringGuidance.trim()}</p>
                  </details>
                )}
              </Card>

              <div className="grid sm:grid-cols-2 gap-6">
                <ListCard title="Strengths" items={ev.strengths} tone="green" />
                <ListCard title="Weaknesses" items={ev.weaknesses} tone="red" />
              </div>
              <ListCard title="Areas to improve" items={ev.improvementAreas} tone="amber" />
              {ev.flags && ev.flags.length > 0 && <ListCard title="Flags" items={ev.flags} tone="red" />}
            </>
          )}

          {session.transcript?.length > 0 && (
            <Card className="p-6">
              <h2 className="font-bold tracking-tight mb-3">Transcript</h2>
              <div className="space-y-2.5 max-h-96 overflow-auto pr-1">
                {session.transcript.map((m, i) => (
                  <div key={i} className="text-sm flex gap-2.5">
                    <button onClick={() => seek(m.offsetMs)} className="text-xs text-slate-400 shrink-0 w-10 text-right hover:text-brand-600 pt-0.5">{fmt(m.offsetMs)}</button>
                    <span className={`font-semibold shrink-0 ${m.role === 'model' ? 'text-brand-600' : 'text-slate-900 dark:text-white'}`}>{m.role === 'model' ? 'Interviewer' : 'Candidate'}:</span>
                    <span className="text-slate-700 dark:text-slate-300">{m.text}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>

        {/* Right column */}
        <div className="space-y-6 animate-fade-up">
          <Card className="p-4 lg:sticky lg:top-20">
            <h2 className="font-bold tracking-tight mb-3">Recording</h2>
            {videoUrl ? (
              <RecordingPlayer ref={videoRef} src={videoUrl} />
            ) : (
              <div className="aspect-[9/16] rounded-xl bg-slate-100 dark:bg-white/5 grid place-items-center text-sm text-slate-400">{session.recording ? 'Loading recording…' : 'No recording available.'}</div>
            )}
          </Card>

          {ev?.highlights && ev.highlights.length > 0 && (
            <Card className="p-4">
              <h2 className="font-bold tracking-tight mb-3">Key moments</h2>
              <div className="space-y-1">
                {ev.highlights.map((h, i) => (
                  <button key={i} onClick={() => seek(h.offsetMs)} className="w-full text-left flex items-start gap-2.5 text-sm rounded-xl px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
                    <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${h.sentiment === 'positive' ? 'bg-emerald-500' : h.sentiment === 'negative' ? 'bg-rose-500' : 'bg-slate-400'}`} />
                    <span className="text-slate-700 dark:text-slate-300 flex-1">{h.label}</span>
                    <span className="text-xs text-slate-400">{fmt(h.offsetMs)}</span>
                  </button>
                ))}
              </div>
            </Card>
          )}

          {ev && (
            <Card className="p-4">
              <h2 className="font-bold tracking-tight mb-3">Decision</h2>
              {session.nextRound?.decided ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">{session.nextRound.schedule ? '✅ Moving to the next round.' : '❌ Not progressing.'}</p>
              ) : (
                <div className="flex gap-2">
                  <Button variant="success" size="sm" className="flex-1" onClick={() => decideNextRound(true)}>Next round</Button>
                  <Button variant="secondary" size="sm" className="flex-1" onClick={() => decideNextRound(false)}>Reject</Button>
                </div>
              )}
            </Card>
          )}
        </div>
      </main>
    </div>
  );
};

const ListCard: React.FC<{ title: string; items: string[]; tone: 'green' | 'red' | 'amber' }> = ({ title, items, tone }) => {
  const dot = tone === 'green' ? 'bg-emerald-500' : tone === 'red' ? 'bg-rose-500' : 'bg-amber-500';
  return (
    <Card className="p-6">
      <h2 className="font-bold tracking-tight mb-3">{title}</h2>
      {items.length === 0 ? <p className="text-sm text-slate-400">—</p> : (
        <ul className="space-y-2">
          {items.map((it, i) => (
            <li key={i} className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300">
              <span className={`mt-1.5 h-1.5 w-1.5 rounded-full shrink-0 ${dot}`} />{it}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full min-h-screen text-slate-500 dark:text-slate-400">{children}</div>
);
