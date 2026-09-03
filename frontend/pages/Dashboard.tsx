import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import {
  listTemplates, listSessions, listCompanyTemplates, listCompanySessions, getCompanyBySlug,
} from '../services/db';
import { PRESETS, type Preset } from '../data/presets';
import { Button, Card, Badge, AppHeader, Logo, GradientText, Spinner } from '../components/ui';
import type { InterviewTemplate, Session, Company } from '../types/interview';

function candidateLink(token: string): string {
  return `${window.location.origin}/i/${token}`;
}

const RecBadge: React.FC<{ session: Session }> = ({ session }) => {
  if (session.status !== 'evaluated' || !session.evaluation) {
    const label =
      session.status === 'in_progress' ? 'In progress' :
      session.status === 'completed' || session.status === 'evaluating' ? 'Evaluating…' :
      session.status === 'error' ? 'Error' : session.status;
    return <Badge tone={session.status === 'error' ? 'red' : 'slate'}>{label}</Badge>;
  }
  const rec = session.evaluation.recommendation;
  return <Badge tone={rec === 'pass' ? 'green' : rec === 'fail' ? 'red' : 'amber'}>{rec}</Badge>;
};

const StatCard: React.FC<{ label: string; value: React.ReactNode; icon: string }> = ({ label, value, icon }) => (
  <Card className="p-5">
    <div className="flex items-center justify-between">
      <span className="text-sm text-slate-500 dark:text-slate-400">{label}</span>
      <span className="text-lg">{icon}</span>
    </div>
    <div className="mt-2 text-3xl font-extrabold font-display tracking-tight">{value}</div>
  </Card>
);

export const Dashboard: React.FC = () => {
  const { user, signOut, isSuperAdmin, company: authCompany } = useAuth();
  const { slug: routeSlug } = useParams();
  const navigate = useNavigate();
  const [templates, setTemplates] = useState<InterviewTemplate[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [scopeCompany, setScopeCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);

  const isCompanyScope = !!routeSlug;
  const base = isCompanyScope ? `/c/${routeSlug}` : '';
  const company = scopeCompany;

  // Resolve the company: for a recruiter it's their own company; for a
  // super-admin visiting /c/:slug we look it up by slug.
  useEffect(() => {
    if (!routeSlug) { setScopeCompany(null); return; }
    if (authCompany && authCompany.slug === routeSlug) {
      setScopeCompany(authCompany);
      return;
    }
    getCompanyBySlug(routeSlug).then(setScopeCompany).catch(() => setScopeCompany(null));
  }, [routeSlug, authCompany?.id]);

  const startFromPreset = (preset?: Preset) => {
    setShowPicker(false);
    navigate(`${base}/templates/new`, preset ? { state: { preset } } : undefined);
  };

  useEffect(() => {
    if (!user) return;
    if (isCompanyScope && !company) return; // wait for company lookup
    (async () => {
      try {
        const [t, s] = isCompanyScope && company
          ? await Promise.all([listCompanyTemplates(company.id), listCompanySessions(company.id)])
          : await Promise.all([listTemplates(user.uid), listSessions(user.uid)]);
        setTemplates(t); setSessions(s);
      } catch (e) { console.error(e); } finally { setLoading(false); }
    })();
  }, [user, isCompanyScope, company?.id]);

  const titleFor = (templateId: string) => templates.find((t) => t.id === templateId)?.title || templates.find((t) => t.id === templateId)?.role || 'Interview';

  const stats = useMemo(() => {
    const evaluated = sessions.filter((s) => s.evaluation);
    const passed = evaluated.filter((s) => s.evaluation?.recommendation === 'pass').length;
    const avg = evaluated.length ? Math.round(evaluated.reduce((a, s) => a + (s.evaluation?.overallScore || 0), 0) / evaluated.length) : null;
    return { interviews: templates.length, candidates: sessions.length, passed, avg };
  }, [templates, sessions]);

  const copy = async (token: string) => {
    await navigator.clipboard.writeText(candidateLink(token));
    setCopied(token); setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="min-h-screen">
      <AppHeader
        left={<>
          <Logo />
          <span className="font-display font-bold tracking-tight">
            {isCompanyScope && company ? company.name : 'Interview Studio'}
          </span>
          {isCompanyScope && company && <Badge tone="brand">/c/{company.slug}</Badge>}
        </>}
        right={<>
          {isSuperAdmin && (
            <Link to="/admin" className="text-sm font-semibold rounded-full px-3 py-1.5 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/15 transition-colors">
              ⚙️ Admin
            </Link>
          )}
          <span className="hidden sm:block text-sm text-slate-500 dark:text-slate-400 max-w-[180px] truncate">{user?.email}</span>
          <Button variant="ghost" size="sm" onClick={() => signOut()}>Sign out</Button>
        </>}
      />

      <main className="max-w-6xl mx-auto px-5 sm:px-6 py-8 space-y-10">
        {/* Hero */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 animate-fade-up">
          <div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight">
              {isCompanyScope && company ? `${company.name} workspace` : 'Welcome back 👋'}
            </h1>
            <p className="mt-1 text-slate-500 dark:text-slate-400">
              {isCompanyScope
                ? 'Set up interviews for your team, share the candidate link, and review results here.'
                : 'Design AI-avatar interviews and review candidates at a glance.'}
            </p>
          </div>
          <Button onClick={() => setShowPicker(true)} size="lg">+ New interview</Button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-fade-up">
          <StatCard label="Interviews" value={stats.interviews} icon="🗂️" />
          <StatCard label="Candidates" value={stats.candidates} icon="👥" />
          <StatCard label="Passed" value={stats.passed} icon="✅" />
          <StatCard label="Avg score" value={stats.avg ?? '—'} icon="📈" />
        </div>

        {/* Templates */}
        <section className="animate-fade-up">
          <h2 className="text-lg font-bold tracking-tight mb-4">Your interviews</h2>
          {loading ? (
            <div className="flex items-center gap-2 text-slate-400"><Spinner className="h-4 w-4" /> Loading…</div>
          ) : templates.length === 0 ? (
            <Card className="p-12 text-center text-slate-500 dark:text-slate-400 border-dashed">
              <div className="text-4xl mb-3">✨</div>
              No interviews yet. Create your first one to get a shareable candidate link.
            </Card>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {templates.map((t) => (
                <Card key={t.id} className="group p-5 hover:-translate-y-0.5 hover:shadow-glow transition-all">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold tracking-tight">{t.title || t.role}</h3>
                    <Badge tone="brand">{t.avatar?.kind === 'none' ? '🫧' : t.avatarEnabled === false ? '🎙️' : '🎥'}</Badge>
                  </div>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{t.role}{t.roleType ? ` · ${t.roleType}` : ''}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge tone="slate" className="capitalize">{t.interviewType}</Badge>
                    {t.seniority && <Badge tone="slate" className="capitalize">{t.seniority}</Badge>}
                    <Badge tone="slate">{t.skills.length} skills</Badge>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={() => navigate(`${base}/templates/${t.id}`)}>Edit</Button>
                    {t.publishedToken ? (
                      <Button variant="ghost" size="sm" onClick={() => copy(t.publishedToken!)}>
                        {copied === t.publishedToken ? '✓ Copied' : '🔗 Copy link'}
                      </Button>
                    ) : (
                      <Badge tone="amber">Draft</Badge>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>

        {/* Sessions */}
        <section className="animate-fade-up">
          <h2 className="text-lg font-bold tracking-tight mb-4">Candidate sessions</h2>
          {loading ? null : sessions.length === 0 ? (
            <Card className="p-12 text-center text-slate-500 dark:text-slate-400 border-dashed">
              <div className="text-4xl mb-3">📨</div>
              No interviews taken yet. Share a candidate link to get started.
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <table className="w-full text-sm">
                <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200/70 dark:border-white/10">
                  <tr>
                    <th className="text-left font-medium px-5 py-3.5">Candidate</th>
                    <th className="text-left font-medium px-5 py-3.5 hidden md:table-cell">Interview</th>
                    <th className="text-left font-medium px-5 py-3.5 hidden sm:table-cell">Date</th>
                    <th className="text-left font-medium px-5 py-3.5">Score</th>
                    <th className="text-left font-medium px-5 py-3.5">Result</th>
                    <th className="px-5 py-3.5"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {sessions.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03] transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-slate-900 dark:text-white">{s.candidateName || <span className="text-slate-400 italic">Anonymous</span>}</div>
                        {s.candidateEmail && <div className="text-xs text-slate-500 truncate max-w-[220px]">{s.candidateEmail}</div>}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300 hidden md:table-cell">{titleFor(s.templateId)}</td>
                      <td className="px-5 py-3.5 text-slate-500 hidden sm:table-cell">{new Date(s.createdAt).toLocaleDateString()} {new Date(s.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="px-5 py-3.5 font-bold">{s.evaluation ? Math.round(s.evaluation.overallScore) : '—'}</td>
                      <td className="px-5 py-3.5"><RecBadge session={s} /></td>
                      <td className="px-5 py-3.5 text-right"><Link to={`${base}/sessions/${s.id}`} className="font-semibold text-brand-600 hover:text-brand-500">View →</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </section>
      </main>

      {showPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in" onClick={() => setShowPicker(false)}>
          <Card className="w-full max-w-3xl max-h-[85vh] overflow-auto p-6 animate-fade-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-lg font-bold tracking-tight">Start a new interview</h3>
              <button onClick={() => setShowPicker(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">✕</button>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">Pick a starter template to pre-fill role, skills, and format — then customize. Or start blank.</p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <button onClick={() => startFromPreset()} className="text-left rounded-2xl border-2 border-dashed border-slate-300 dark:border-white/15 p-4 hover:border-brand-500 hover:bg-brand-50/40 dark:hover:bg-brand-500/5 transition-all">
                <div className="text-2xl mb-1">➕</div>
                <div className="font-semibold">Start from scratch</div>
                <div className="text-xs text-slate-500">Build a fully custom interview.</div>
              </button>
              {PRESETS.map((p) => (
                <button key={p.key} onClick={() => startFromPreset(p)} className="text-left rounded-2xl border border-slate-200 dark:border-white/10 p-4 hover:border-brand-400 hover:-translate-y-0.5 hover:shadow-glow transition-all">
                  <div className="flex items-center justify-between">
                    <div className="text-2xl mb-1">{p.icon}</div>
                    <span className="text-[10px] uppercase tracking-wide text-slate-400">{p.category}</span>
                  </div>
                  <div className="font-semibold">{p.title}</div>
                  <div className="text-xs text-slate-500 capitalize">{p.interviewType}{p.seniority ? ` · ${p.seniority}` : ''} · {p.skills.length} skills</div>
                </button>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
