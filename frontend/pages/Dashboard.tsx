import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { listTemplates, listSessions } from '../services/db';
import { PRESETS, type Preset } from '../data/presets';
import type { InterviewTemplate, Session } from '../types/interview';

function candidateLink(token: string): string {
  return `${window.location.origin}/i/${token}`;
}

const RecBadge: React.FC<{ session: Session }> = ({ session }) => {
  if (session.status !== 'evaluated' || !session.evaluation) {
    const label =
      session.status === 'in_progress' ? 'In progress' :
      session.status === 'completed' || session.status === 'evaluating' ? 'Evaluating…' :
      session.status === 'error' ? 'Error' : session.status;
    return <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-500">{label}</span>;
  }
  const rec = session.evaluation.recommendation;
  const cls = rec === 'pass' ? 'bg-green-100 text-green-700 dark:bg-green-500/10 dark:text-green-400'
    : rec === 'fail' ? 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-400'
    : 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400';
  return <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${cls}`}>{rec}</span>;
};

export const Dashboard: React.FC = () => {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [templates, setTemplates] = useState<InterviewTemplate[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);

  const startFromPreset = (preset?: Preset) => {
    setShowPicker(false);
    navigate('/templates/new', preset ? { state: { preset } } : undefined);
  };

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const [t, s] = await Promise.all([listTemplates(user.uid), listSessions(user.uid)]);
        setTemplates(t);
        setSessions(s);
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    })();
  }, [user]);

  const titleFor = (templateId: string) => templates.find((t) => t.id === templateId)?.title || templates.find((t) => t.id === templateId)?.role || 'Interview';

  const copy = async (token: string) => {
    await navigator.clipboard.writeText(candidateLink(token));
    setCopied(token);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <header className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl overflow-hidden"><img src="/defaults/avatar.jpg" alt="" className="w-full h-full object-cover" /></div>
          <span className="font-bold text-gray-900 dark:text-white">Interview Studio</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-500 hidden sm:block">{user?.email}</span>
          <button onClick={() => signOut()} className="text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300">Sign out</button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-10">
        {/* Templates */}
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">Interviews</h2>
            <button onClick={() => setShowPicker(true)} className="rounded-full bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2 transition-colors">
              + New interview
            </button>
          </div>

          {loading ? (
            <p className="text-gray-400">Loading…</p>
          ) : templates.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 p-10 text-center text-gray-500">
              No interviews yet. Create your first one to get a shareable candidate link.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-4">
              {templates.map((t) => (
                <div key={t.id} className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-5">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-semibold text-gray-900 dark:text-white">{t.title || t.role}</h3>
                      <p className="text-sm text-gray-500">{t.role}{t.roleType ? ` · ${t.roleType}` : ''}</p>
                    </div>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-500 capitalize">{t.interviewType}{t.seniority ? ` · ${t.seniority}` : ''}</span>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button onClick={() => navigate(`/templates/${t.id}`)} className="text-sm rounded-full border border-gray-200 dark:border-gray-700 px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800">Edit</button>
                    {t.publishedToken ? (
                      <button onClick={() => copy(t.publishedToken!)} className="text-sm rounded-full bg-gray-100 dark:bg-gray-800 px-3 py-1.5 hover:bg-gray-200 dark:hover:bg-gray-700">
                        {copied === t.publishedToken ? 'Copied!' : 'Copy candidate link'}
                      </button>
                    ) : (
                      <span className="text-xs text-amber-600 self-center">Not published yet</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Sessions */}
        <section>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-4">Candidate sessions</h2>
          {loading ? (
            <p className="text-gray-400">Loading…</p>
          ) : sessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 p-10 text-center text-gray-500">
              No interviews have been taken yet. Share a candidate link to get started.
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-800">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 text-gray-500">
                  <tr>
                    <th className="text-left font-medium px-4 py-3">Interview</th>
                    <th className="text-left font-medium px-4 py-3">Date</th>
                    <th className="text-left font-medium px-4 py-3">Score</th>
                    <th className="text-left font-medium px-4 py-3">Result</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800 bg-white dark:bg-gray-950">
                  {sessions.map((s) => (
                    <tr key={s.id} className="hover:bg-gray-50 dark:hover:bg-gray-900">
                      <td className="px-4 py-3 text-gray-900 dark:text-white">{titleFor(s.templateId)}</td>
                      <td className="px-4 py-3 text-gray-500">{new Date(s.createdAt).toLocaleString()}</td>
                      <td className="px-4 py-3 text-gray-900 dark:text-white font-medium">{s.evaluation ? `${Math.round(s.evaluation.overallScore)}` : '—'}</td>
                      <td className="px-4 py-3"><RecBadge session={s} /></td>
                      <td className="px-4 py-3 text-right">
                        <Link to={`/sessions/${s.id}`} className="text-blue-600 hover:underline">View</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {showPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setShowPicker(false)}>
          <div className="w-full max-w-3xl max-h-[85vh] overflow-auto rounded-3xl bg-white dark:bg-gray-900 shadow-2xl p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">Start a new interview</h3>
              <button onClick={() => setShowPicker(false)} className="text-gray-400 hover:text-gray-600 text-xl leading-none">✕</button>
            </div>
            <p className="text-sm text-gray-500 mb-4">Pick a starter template to pre-fill role, skills, and format — then customize. Or start blank.</p>
            <div className="grid sm:grid-cols-2 gap-3">
              <button onClick={() => startFromPreset()} className="text-left rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-700 p-4 hover:border-blue-500 transition-colors">
                <div className="text-2xl mb-1">➕</div>
                <div className="font-semibold text-gray-900 dark:text-white">Start from scratch</div>
                <div className="text-xs text-gray-500">Build a fully custom interview.</div>
              </button>
              {PRESETS.map((p) => (
                <button key={p.key} onClick={() => startFromPreset(p)} className="text-left rounded-2xl border border-gray-200 dark:border-gray-800 p-4 hover:border-blue-500 hover:shadow-md transition-all">
                  <div className="flex items-center justify-between">
                    <div className="text-2xl mb-1">{p.icon}</div>
                    <span className="text-[10px] uppercase tracking-wide text-gray-400">{p.category}</span>
                  </div>
                  <div className="font-semibold text-gray-900 dark:text-white">{p.title}</div>
                  <div className="text-xs text-gray-500 capitalize">{p.interviewType}{p.seniority ? ` · ${p.seniority}` : ''} · {p.skills.length} skills</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
