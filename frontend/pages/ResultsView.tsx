import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { getSession, getTemplate, setNextRound } from '../services/db';
import { getRecordingUrl, finalizeSession } from '../services/api';
import { languageName } from '../services/configMapper';
import type { Session, InterviewTemplate } from '../types/interview';

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

const ScoreRing: React.FC<{ score: number; size?: number }> = ({ score, size = 96 }) => {
  const r = (size - 12) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - score / 100);
  const color = score >= 75 ? '#22c55e' : score >= 50 ? '#f59e0b' : '#ef4444';
  return (
    <svg width={size} height={size} className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} stroke="#e5e7eb" strokeWidth="8" fill="none" />
      <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth="8" fill="none"
        strokeDasharray={c} strokeDashoffset={off} strokeLinecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="fill-gray-900 dark:fill-white font-bold" fontSize="22">{Math.round(score)}</text>
    </svg>
  );
};

export const ResultsView: React.FC = () => {
  const { id = '' } = useParams();
  const { getIdToken } = useAuth();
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
      } catch (e) { /* recording may not be ready */ }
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
    } catch (e: any) {
      setMsg(e?.message || 'Evaluation failed.');
    } finally {
      setEvaluating(false);
    }
  };

  const decideNextRound = async (schedule: boolean) => {
    await setNextRound(id, { decided: true, schedule });
    await load();
  };

  const skillName = useMemo(() => {
    const map: Record<string, string> = {};
    template?.skills.forEach((s) => { map[s.id] = s.name; });
    return map;
  }, [template]);

  if (loading) return <div className="p-10 text-gray-400">Loading…</div>;
  if (!session) return <div className="p-10 text-gray-400">Session not found. <Link to="/" className="text-blue-600">Back</Link></div>;

  const ev = session.evaluation;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <header className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
        <Link to="/" className="text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300">← Back</Link>
        <span className="text-sm text-gray-500">{new Date(session.createdAt).toLocaleString()} · {languageName(session.candidateLanguage)}</span>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 grid lg:grid-cols-[1fr_360px] gap-6">
        <div className="space-y-6">
          {!ev ? (
            <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-6 text-center">
              <p className="text-gray-600 dark:text-gray-300 mb-4">
                {session.status === 'in_progress' ? 'This interview is still in progress.' : 'No evaluation yet for this session.'}
              </p>
              {session.status !== 'in_progress' && (
                <button onClick={runEvaluation} disabled={evaluating} className="rounded-full bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2.5 disabled:opacity-50">
                  {evaluating ? 'Evaluating…' : 'Run evaluation'}
                </button>
              )}
              {msg && <p className="mt-3 text-sm text-gray-500">{msg}</p>}
            </div>
          ) : (
            <>
              <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-6 flex items-center gap-6">
                <ScoreRing score={ev.overallScore} />
                <div>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                    ev.recommendation === 'pass' ? 'bg-green-100 text-green-700 dark:bg-green-500/10 dark:text-green-400'
                      : ev.recommendation === 'fail' ? 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-400'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400'}`}>
                    {ev.recommendation.toUpperCase()}
                  </span>
                  <h1 className="mt-2 text-lg font-bold text-gray-900 dark:text-white">{template?.title || template?.role || 'Interview'}</h1>
                  <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{ev.summary}</p>
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-6">
                <h2 className="font-semibold text-gray-900 dark:text-white mb-4">Skills</h2>
                <div className="space-y-4">
                  {ev.perSkill.map((ps) => (
                    <div key={ps.skillId}>
                      <div className="flex justify-between text-sm mb-1">
                        <span className="text-gray-700 dark:text-gray-300">{ps.skillName || skillName[ps.skillId] || ps.skillId}</span>
                        <span className="font-medium text-gray-900 dark:text-white">{Math.round(ps.score)}</span>
                      </div>
                      <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                        <div className="h-full rounded-full bg-blue-500" style={{ width: `${ps.score}%` }} />
                      </div>
                      <p className="mt-1 text-sm text-gray-500">{ps.rationale}</p>
                      {ps.evidence?.map((q, i) => (
                        <button key={i} onClick={() => seek(q.offsetMs)} className="mt-1 mr-2 text-xs text-blue-600 hover:underline">
                          “{q.quote.slice(0, 60)}{q.quote.length > 60 ? '…' : ''}” [{fmt(q.offsetMs)}]
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-6">
                <ListCard title="Strengths" items={ev.strengths} tone="green" />
                <ListCard title="Weaknesses" items={ev.weaknesses} tone="red" />
              </div>
              <ListCard title="Areas to improve" items={ev.improvementAreas} tone="amber" />
              {ev.flags && ev.flags.length > 0 && <ListCard title="Flags" items={ev.flags} tone="red" />}
            </>
          )}

          {/* Transcript */}
          {session.transcript?.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-6">
              <h2 className="font-semibold text-gray-900 dark:text-white mb-3">Transcript</h2>
              <div className="space-y-2 max-h-96 overflow-auto">
                {session.transcript.map((m, i) => (
                  <div key={i} className="text-sm flex gap-2">
                    <button onClick={() => seek(m.offsetMs)} className="text-xs text-gray-400 shrink-0 w-10 text-right hover:text-blue-600">{fmt(m.offsetMs)}</button>
                    <span className={`font-medium ${m.role === 'model' ? 'text-blue-600' : 'text-gray-900 dark:text-white'}`}>{m.role === 'model' ? 'Interviewer' : 'Candidate'}:</span>
                    <span className="text-gray-700 dark:text-gray-300">{m.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right column: recording + highlights + decision */}
        <div className="space-y-6">
          <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-4">
            <h2 className="font-semibold text-gray-900 dark:text-white mb-3">Recording</h2>
            {videoUrl ? (
              <video ref={videoRef} src={videoUrl} controls className="w-full rounded-xl bg-black" />
            ) : (
              <p className="text-sm text-gray-400">{session.recording ? 'Loading recording…' : 'No recording available.'}</p>
            )}
          </div>

          {ev?.highlights && ev.highlights.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-4">
              <h2 className="font-semibold text-gray-900 dark:text-white mb-3">Key moments</h2>
              <div className="space-y-1.5">
                {ev.highlights.map((h, i) => (
                  <button key={i} onClick={() => seek(h.offsetMs)} className="w-full text-left flex items-start gap-2 text-sm rounded-lg px-2 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800">
                    <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${h.sentiment === 'positive' ? 'bg-green-500' : h.sentiment === 'negative' ? 'bg-red-500' : 'bg-gray-400'}`} />
                    <span className="text-gray-700 dark:text-gray-300 flex-1">{h.label}</span>
                    <span className="text-xs text-gray-400">{fmt(h.offsetMs)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {ev && (
            <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-4">
              <h2 className="font-semibold text-gray-900 dark:text-white mb-3">Decision</h2>
              {session.nextRound?.decided ? (
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  {session.nextRound.schedule ? '✅ Moving to the next round.' : '❌ Not progressing.'}
                </p>
              ) : (
                <div className="flex gap-2">
                  <button onClick={() => decideNextRound(true)} className="flex-1 rounded-full bg-green-600 hover:bg-green-700 text-white text-sm font-semibold py-2">Next round</button>
                  <button onClick={() => decideNextRound(false)} className="flex-1 rounded-full bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-sm font-semibold py-2">Reject</button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

const ListCard: React.FC<{ title: string; items: string[]; tone: 'green' | 'red' | 'amber' }> = ({ title, items, tone }) => {
  const dot = tone === 'green' ? 'bg-green-500' : tone === 'red' ? 'bg-red-500' : 'bg-amber-500';
  return (
    <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-6">
      <h2 className="font-semibold text-gray-900 dark:text-white mb-3">{title}</h2>
      {items.length === 0 ? <p className="text-sm text-gray-400">—</p> : (
        <ul className="space-y-2">
          {items.map((it, i) => (
            <li key={i} className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
              <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />{it}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
