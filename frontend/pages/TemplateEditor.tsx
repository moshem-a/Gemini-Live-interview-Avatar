import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { presetSkills, type Preset } from '../data/presets';
import { Button, Card, AppHeader, Logo, inputCls, labelCls } from '../components/ui';
import {
  createTemplate, updateTemplate, getTemplate, publishInterview, generateToken,
  getCompanyBySlug,
} from '../services/db';
import type { Company } from '../types/interview';
import { uploadAsset, uploadGeneratedAvatar } from '../services/storageUpload';
import { parseJobDescription, generateAvatar, generateTemplateFromTitle } from '../services/api';
import { buildSystemInstruction, LANGUAGE_NAMES, languageName } from '../services/configMapper';
import {
  BUILTIN_AVATARS, PREBUILT_VOICES,
  type InterviewTemplate, type Skill, type InterviewType, type Seniority,
  type AvatarSelection, type VoiceSelection, type PublishedInterview, type InterviewQuestion,
} from '../types/interview';

const LANGS = Object.keys(LANGUAGE_NAMES);

function emptyTemplate(uid: string): Omit<InterviewTemplate, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    ownerUid: uid,
    title: '',
    role: '',
    roleType: '',
    jobDescription: '',
    skills: [],
    questions: [],
    interviewType: 'mixed',
    seniority: 'mid',
    allowedLanguages: ['en-US'],
    candidateMayChooseLanguage: true,
    defaultLanguage: 'en-US',
    captureCandidateCamera: true,
    avatarEnabled: true,
    // Default to the "Ben" built-in avatar so new interviews start with a
    // fully-rendered persona out of the box.
    avatar: { kind: 'builtin', avatarName: 'Ben' },
    voice: { kind: 'default' },
    extraInstructions: '',
    scoringGuidance: '',
    passThreshold: 65,
    targetDurationMin: 15,
    resumeWindowMin: 3,
  };
}

function seedFromPreset(uid: string, p: Preset): Omit<InterviewTemplate, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    ...emptyTemplate(uid),
    title: p.title,
    role: p.role,
    roleType: p.roleType,
    interviewType: p.interviewType,
    seniority: p.seniority,
    skills: presetSkills(p),
    targetDurationMin: p.targetDurationMin,
    extraInstructions: p.extraInstructions || '',
  };
}

const Section: React.FC<{ title: string; children: React.ReactNode; hint?: string }> = ({ title, children, hint }) => (
  <Card className="p-5 sm:p-6">
    <h3 className="font-semibold tracking-tight">{title}</h3>
    {hint && <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">{hint}</p>}
    <div className={hint ? '' : 'mt-3'}>{children}</div>
  </Card>
);

const input = inputCls;
const label = labelCls;

export const TemplateEditor: React.FC = () => {
  const { id, slug: routeSlug } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { user, getIdToken, company: authCompany } = useAuth();
  const isCompanyScope = !!routeSlug;
  const base = isCompanyScope ? `/c/${routeSlug}` : '';
  const [scopeCompany, setScopeCompany] = useState<Company | null>(null);
  const company = scopeCompany;

  useEffect(() => {
    if (!routeSlug) { setScopeCompany(null); return; }
    if (authCompany && authCompany.slug === routeSlug) {
      setScopeCompany(authCompany);
      return;
    }
    getCompanyBySlug(routeSlug).then(setScopeCompany).catch(() => setScopeCompany(null));
  }, [routeSlug, authCompany?.id]);

  const presetFromNav = (location.state as { preset?: Preset } | null)?.preset;
  const [t, setT] = useState<Omit<InterviewTemplate, 'id' | 'createdAt' | 'updatedAt'> & { publishedToken?: string }>(
    () => (presetFromNav ? seedFromPreset(user?.uid || '', presetFromNav) : emptyTemplate(user?.uid || '')),
  );
  const [templateId, setTemplateId] = useState<string | null>(isNew ? null : id!);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [publishedToken, setPublishedToken] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [autofillBusy, setAutofillBusy] = useState(false);
  const voicePreviewRef = React.useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (isNew || !user) return;
    (async () => {
      const loaded = await getTemplate(id!);
      if (loaded) {
        setT(loaded);
        setPublishedToken(loaded.publishedToken || null);
      }
      setLoading(false);
    })();
  }, [id, isNew, user]);

  const set = <K extends keyof typeof t>(k: K, v: (typeof t)[K]) => setT((prev) => ({ ...prev, [k]: v }));

  const extractSkills = async () => {
    if (!t.jobDescription?.trim()) { setMsg('Paste a job description first.'); return; }
    setParsing(true); setMsg(null);
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('Not authenticated.');
      const { skills } = await parseJobDescription({
        jobDescription: t.jobDescription, role: t.role, roleType: t.roleType,
        interviewType: t.interviewType, seniority: t.seniority,
      }, idToken);
      set('skills', skills);
    } catch (e: any) {
      setMsg(e?.message || 'Could not extract skills.');
    } finally {
      setParsing(false);
    }
  };

  const updateSkill = (i: number, patch: Partial<Skill>) =>
    set('skills', t.skills.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  const addSkill = () => set('skills', [...t.skills, { id: `sk_${Date.now()}`, name: '', weight: 0.1 }]);
  const removeSkill = (i: number) => set('skills', t.skills.filter((_, idx) => idx !== i));

  const questions = t.questions || [];
  const updateQuestion = (i: number, patch: Partial<InterviewQuestion>) =>
    set('questions', questions.map((q, idx) => (idx === i ? { ...q, ...patch } : q)));
  const addQuestion = () =>
    set('questions', [...questions, { id: `q_${Date.now()}`, text: '' }]);
  const removeQuestion = (i: number) =>
    set('questions', questions.filter((_, idx) => idx !== i));
  const normalizeWeights = () => {
    const total = t.skills.reduce((a, s) => a + (s.weight || 0), 0) || 1;
    set('skills', t.skills.map((s) => ({ ...s, weight: Math.round((s.weight / total) * 100) / 100 })));
  };

  const onAvatarUpload = async (file: File) => {
    if (!user) return;
    setMsg('Uploading avatar…');
    try {
      const { url, mimeType } = await uploadAsset(user.uid, 'avatars', file);
      set('avatar', { kind: 'custom', url, mimeType });
      setMsg('Avatar uploaded.');
    } catch (e: any) {
      setMsg(e?.message || 'Avatar upload failed.');
    }
  };

  const autofillFromTitle = async () => {
    if (!user) return;
    const title = t.title.trim();
    if (!title) { setMsg('Type a job title first.'); return; }
    setAutofillBusy(true); setMsg('Drafting interview with AI…');
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('Not authenticated.');
      const draft = await generateTemplateFromTitle(title, idToken);
      // Merge: keep user-set title; overwrite empty-ish fields with the draft.
      setT((prev) => ({
        ...prev,
        title: prev.title || draft.title,
        role: draft.role,
        roleType: draft.roleType || prev.roleType,
        interviewType: draft.interviewType,
        seniority: draft.seniority || prev.seniority,
        targetDurationMin: draft.targetDurationMin || prev.targetDurationMin,
        jobDescription: draft.jobDescription,
        skills: draft.skills,
        extraInstructions: draft.extraInstructions || prev.extraInstructions,
      }));
      setMsg('Draft ready — review & tweak ✨');
    } catch (e: any) {
      setMsg(e?.message || 'Auto-fill failed.');
    } finally {
      setAutofillBusy(false);
    }
  };

  const generateAvatarAi = async () => {
    if (!user) return;
    if (!aiPrompt.trim()) { setMsg('Describe the avatar you want first.'); return; }
    setAiBusy(true); setMsg('Generating avatar with AI…');
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('Not authenticated.');
      const { imageBase64, mimeType } = await generateAvatar(aiPrompt, idToken);
      const up = await uploadGeneratedAvatar(user.uid, imageBase64, mimeType);
      set('avatar', { kind: 'custom', url: up.url, mimeType: up.mimeType });
      setMsg('Avatar generated ✓');
    } catch (e: any) {
      setMsg(e?.message || 'Avatar generation failed.');
    } finally {
      setAiBusy(false);
    }
  };
  const previewVoice = (name: string) => {
    try { voicePreviewRef.current?.pause(); } catch { /* ignore */ }
    const audio = new Audio(`/voice-samples/${name}.wav`);
    voicePreviewRef.current = audio;
    setMsg(`Playing “${name}”…`);
    audio.onended = () => setMsg(null);
    audio.play().catch(() =>
      setMsg(`No preview clip for “${name}” yet. Run backend/scripts/generateVoiceSamples.js to create them.`),
    );
  };

  const onVoiceUpload = async (file: File) => {
    if (!user) return;
    setMsg('Uploading voice sample…');
    const { url, mimeType } = await uploadAsset(user.uid, 'voices', file);
    set('voice', { kind: 'custom', url, mimeType });
    setMsg('Voice uploaded.');
  };

  const save = async (): Promise<string> => {
    if (!user) throw new Error('Not authenticated.');
    setSaving(true);
    try {
      const payload = {
        ...t,
        ownerUid: user.uid,
        ...(company ? { companyId: company.id } : {}),
        questions: (t.questions || []).map((q) => ({
          id: q.id, text: q.text.trim(), ...(q.label ? { label: q.label } : {}),
        })).filter((q) => q.text),
      };
      if (templateId) {
        await updateTemplate(templateId, payload);
        return templateId;
      }
      const newId = await createTemplate(payload);
      setTemplateId(newId);
      return newId;
    } finally {
      setSaving(false);
    }
  };

  const saveOnly = async () => {
    try {
      const wasNew = !templateId;
      const tid = await save();
      setMsg('Saved.');
      // Give new templates a stable, refreshable URL so they can be reopened.
      if (wasNew) navigate(`${base}/templates/${tid}`, { replace: true });
    } catch (e: any) {
      setMsg(e?.message || 'Save failed.');
    }
  };

  const publish = async () => {
    try {
      if (!user) throw new Error('Not authenticated.');
      if (!t.role.trim()) { setMsg('Add a role before publishing.'); return; }
      const tid = await save();
      // Reuse the existing token if already published, else mint a new one.
      const token = publishedToken || generateToken();
      const cleanQuestions = (t.questions || [])
        .map((q) => ({ id: q.id, text: q.text.trim(), ...(q.label ? { label: q.label } : {}) }))
        .filter((q) => q.text);
      const pub: PublishedInterview = {
        token,
        templateId: tid,
        ownerUid: user.uid,
        ...(company ? { companyId: company.id, companySlug: company.slug, companyName: company.name } : {}),
        ...(company?.logoUrl ? { companyLogoUrl: company.logoUrl } : {}),
        title: t.title || t.role,
        role: t.role,
        interviewType: t.interviewType,
        seniority: t.interviewType === 'behavioral' ? undefined : t.seniority,
        questions: cleanQuestions,
        allowedLanguages: t.allowedLanguages,
        candidateMayChooseLanguage: t.candidateMayChooseLanguage,
        defaultLanguage: t.defaultLanguage,
        captureCandidateCamera: t.captureCandidateCamera,
        avatarEnabled: t.avatarEnabled,
        avatar: t.avatar,
        voice: t.voice,
        systemInstructionBase: buildSystemInstruction({ ...t, questions: cleanQuestions }),
        resumeWindowMin: Math.max(0, Math.min(15, t.resumeWindowMin ?? 3)),
        status: 'active',
        createdAt: Date.now(),
        expiresAt: null,
      };
      await publishInterview(pub);
      await updateTemplate(tid, { publishedToken: token });
      setPublishedToken(token);
      setMsg('Published! Candidate link is ready.');
    } catch (e: any) {
      setMsg(e?.message || 'Publish failed.');
    }
  };

  if (loading) return <div className="grid place-items-center min-h-screen text-slate-400">Loading…</div>;

  const showSeniority = t.interviewType !== 'behavioral';
  const link = publishedToken ? `${window.location.origin}/i/${publishedToken}` : '';

  return (
    <div className="min-h-screen">
      <AppHeader
        left={<><Link to={base || '/'} className="text-slate-400 hover:text-slate-600">←</Link><Logo /><span className="font-display font-bold tracking-tight">{isNew ? 'New interview' : 'Edit interview'}</span></>}
        right={<>
          {msg && <span className="text-sm text-slate-500 mr-1 hidden sm:block">{msg}</span>}
          <Button variant="secondary" size="sm" onClick={saveOnly} disabled={saving}>Save</Button>
          <Button size="sm" onClick={publish} disabled={saving}>Publish</Button>
        </>}
      />

      <main className="max-w-3xl mx-auto px-5 sm:px-6 py-8 space-y-5">
        {link && (
          <Card className="p-4 flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-50 to-white dark:from-emerald-500/10 dark:to-transparent border-emerald-200/70 dark:border-emerald-500/20 animate-fade-up">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Candidate link is live 🎉</div>
              <code className="text-sm text-emerald-800/90 dark:text-emerald-200/90 truncate block">{link}</code>
            </div>
            <Button variant="success" size="sm" onClick={() => navigator.clipboard.writeText(link)}>Copy</Button>
          </Card>
        )}

        <Section title="Basics">
          <div className="space-y-3">
            <div>
              <label className={label}>Interview title</label>
              <div className="flex gap-2">
                <input
                  className={`${input} flex-1`}
                  value={t.title}
                  onChange={(e) => set('title', e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !autofillBusy) { e.preventDefault(); autofillFromTitle(); } }}
                  placeholder="e.g. Senior Backend Engineer — Round 1"
                />
                <Button
                  variant="primary"
                  onClick={autofillFromTitle}
                  disabled={autofillBusy || !t.title.trim()}
                  title="Fill the rest with AI based on this title"
                  className="shrink-0"
                >
                  {autofillBusy ? 'Drafting…' : '✨ Fill with AI'}
                </Button>
              </div>
              <p className="text-xs text-slate-400 mt-1.5">
                Type a job title and click <b>Fill with AI</b> — we'll draft the role, type, seniority,
                description, and skills. You can edit anything afterwards.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={label}>Role</label><input className={input} value={t.role} onChange={(e) => set('role', e.target.value)} placeholder="Backend Engineer" /></div>
              <div><label className={label}>Role type / department</label><input className={input} value={t.roleType} onChange={(e) => set('roleType', e.target.value)} placeholder="Engineering" /></div>
            </div>
          </div>
        </Section>

        <Section title="Job description & skills" hint="Paste a JD and we'll extract the skills to assess. You can edit names and weights.">
          <textarea className={`${input} h-32`} value={t.jobDescription} onChange={(e) => set('jobDescription', e.target.value)} placeholder="Paste the job description here…" />
          <div className="mt-2 flex items-center gap-2">
            <button onClick={extractSkills} disabled={parsing} className="text-sm rounded-full bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 px-4 py-2 disabled:opacity-50">
              {parsing ? 'Extracting…' : 'Extract skills from JD'}
            </button>
            <button onClick={addSkill} className="text-sm rounded-full border border-gray-300 dark:border-gray-700 px-3 py-2">+ Add skill</button>
            {t.skills.length > 0 && <button onClick={normalizeWeights} className="text-sm text-gray-500 underline">Normalize weights</button>}
          </div>

          {t.skills.length > 0 && (
            <div className="mt-4 space-y-2">
              <div className="flex items-center gap-2 px-1 text-xs text-slate-400">
                <span className="flex-1">Skill / criterion</span>
                <span className="w-24 text-center">Weight</span>
                <span className="w-6" />
              </div>
              {t.skills.map((s, i) => (
                <div key={s.id} className="rounded-xl border border-gray-200 dark:border-gray-800 p-2.5">
                  <div className="flex items-center gap-2">
                    <input className={`${input} flex-1`} value={s.name} onChange={(e) => updateSkill(i, { name: e.target.value })} placeholder="Skill name" />
                    <input type="number" step="0.05" min="0" max="1" className={`${input} w-24`} value={s.weight} onChange={(e) => updateSkill(i, { weight: parseFloat(e.target.value) || 0 })} title="Weight (0–1)" />
                    <button onClick={() => removeSkill(i)} className="text-gray-400 hover:text-red-500 px-2">✕</button>
                  </div>
                  <input
                    className={`${input} mt-2 text-sm`}
                    value={s.description || ''}
                    onChange={(e) => updateSkill(i, { description: e.target.value })}
                    placeholder="What this criterion means / what a strong answer looks like (guides scoring)"
                  />
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section
          title="Scoring rubric"
          hint="Optional. Define how the evaluator should grade instead of relying on a generic rating. Each skill above is scored 0–100 and combined by weight — use the descriptions to say what 'good' looks like, and add overall grading guidance (score-band definitions, must-haves, red flags) below. The evaluator follows this closely."
        >
          <textarea
            className={`${input} h-36`}
            value={t.scoringGuidance || ''}
            onChange={(e) => set('scoringGuidance', e.target.value)}
            placeholder={'e.g.\n• 85–100: Ships production systems independently; strong trade-off reasoning; cites concrete impact.\n• 70–84: Solid contributor; occasional guidance needed.\n• 55–69: Gaps in depth; struggles to justify decisions.\n• <55: Cannot explain past work.\nMust-have: hands-on experience with the core stack.\nRed flags: vague, unquantified answers; no ownership of outcomes.'}
          />
        </Section>

        <Section title="Specific questions" hint="Optional. If you list questions here, the AI interviewer will make sure to cover each of them (adapting the phrasing as needed). Leave empty to let the AI drive from the skills and JD alone.">
          {questions.length === 0 && (
            <p className="text-sm text-slate-400 mb-2">No specific questions yet — the AI will structure the conversation on its own.</p>
          )}
          {questions.map((q, i) => (
            <div key={q.id} className="flex items-start gap-2 mt-2">
              <div className="mt-2 shrink-0 w-6 text-slate-400 text-sm font-semibold text-right">{i + 1}.</div>
              <textarea
                className={`${input} min-h-[3rem]`}
                value={q.text}
                onChange={(e) => updateQuestion(i, { text: e.target.value })}
                placeholder="e.g. Tell me about a time you disagreed with a teammate and how you resolved it."
              />
              <button
                type="button"
                onClick={() => removeQuestion(i)}
                className="mt-2 text-gray-400 hover:text-red-500 px-2"
                aria-label="Remove question"
              >✕</button>
            </div>
          ))}
          <div className="mt-3">
            <button
              type="button"
              onClick={addQuestion}
              className="text-sm rounded-full border border-gray-300 dark:border-gray-700 px-3 py-2"
            >+ Add question</button>
          </div>
        </Section>

        <Section title="Format">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Interview type</label>
              <select className={input} value={t.interviewType} onChange={(e) => set('interviewType', e.target.value as InterviewType)}>
                <option value="behavioral">Behavioral</option>
                <option value="technical">Technical</option>
                <option value="mixed">Mixed</option>
              </select>
            </div>
            {showSeniority && (
              <div>
                <label className={label}>Seniority</label>
                <select className={input} value={t.seniority} onChange={(e) => set('seniority', e.target.value as Seniority)}>
                  <option value="junior">Junior</option>
                  <option value="mid">Mid</option>
                  <option value="senior">Senior</option>
                </select>
              </div>
            )}
            <div><label className={label}>Pass threshold (0–100)</label><input type="number" min="0" max="100" className={input} value={t.passThreshold} onChange={(e) => set('passThreshold', parseInt(e.target.value) || 0)} /></div>
            <div><label className={label}>Target length (minutes)</label><input type="number" min="3" max="90" className={input} value={t.targetDurationMin} onChange={(e) => set('targetDurationMin', parseInt(e.target.value) || 15)} /></div>
            <div className="col-span-2">
              <label className={label}>Rejoin window (minutes)</label>
              <input
                type="number"
                min="0"
                max="15"
                className={input}
                value={t.resumeWindowMin ?? 3}
                onChange={(e) => {
                  const v = Math.max(0, Math.min(15, parseInt(e.target.value)));
                  set('resumeWindowMin', Number.isFinite(v) ? v : 3);
                }}
              />
              <p className="text-xs text-slate-400 mt-1.5">
                If the candidate loses their internet connection, they can reopen the link and pick
                up right where they left off, as long as they return within this window. Set to
                <b> 0</b> to disable resume. Default is 3 minutes.
              </p>
            </div>
          </div>
        </Section>

        <Section title="Languages">
          <label className={label}>Allowed languages</label>
          <div className="flex flex-wrap gap-2 mb-3">
            {LANGS.map((l) => {
              const on = t.allowedLanguages.includes(l);
              return (
                <button key={l} onClick={() => {
                  const next = on ? t.allowedLanguages.filter((x) => x !== l) : [...t.allowedLanguages, l];
                  set('allowedLanguages', next.length ? next : ['en-US']);
                  if (!next.includes(t.defaultLanguage)) set('defaultLanguage', next[0] || 'en-US');
                }} className={`text-sm rounded-full px-3 py-1.5 border ${on ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300'}`}>
                  {languageName(l)}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className={label}>Default language</label>
              <select className={input} value={t.defaultLanguage} onChange={(e) => set('defaultLanguage', e.target.value)}>
                {t.allowedLanguages.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 pb-2">
              <input type="checkbox" checked={t.candidateMayChooseLanguage} onChange={(e) => set('candidateMayChooseLanguage', e.target.checked)} />
              Let candidate choose the language
            </label>
          </div>
        </Section>

        <Section title="Interview mode">
          <div className="flex flex-wrap gap-2">
            <button onClick={() => { set('avatarEnabled', true); if (t.avatar.kind === 'none') set('avatar', { kind: 'builtin', avatarName: 'Ben' }); }}
              className={`text-sm rounded-full px-4 py-1.5 border ${t.avatarEnabled ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-700'}`}>
              🎥 Video avatar
            </button>
            <button onClick={() => { set('avatarEnabled', false); if (t.avatar.kind === 'none') set('avatar', { kind: 'default' }); }}
              className={`text-sm rounded-full px-4 py-1.5 border ${!t.avatarEnabled && t.avatar.kind !== 'none' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-700'}`}>
              🎙️ Voice only
            </button>
            <button onClick={() => { set('avatarEnabled', false); set('avatar', { kind: 'none' }); }}
              className={`text-sm rounded-full px-4 py-1.5 border ${t.avatar.kind === 'none' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-700'}`}>
              🫧 No avatar (bubble)
            </button>
          </div>
          <p className="text-xs text-gray-400 mt-2">
            {t.avatar.kind === 'none'
              ? 'No avatar: the candidate sees an animated bubble that pulses while the interviewer speaks (voice-only, lowest cost).'
              : t.avatarEnabled
                ? 'The interviewer appears as an animated talking avatar (video).'
                : 'Voice-only: the candidate hears the interviewer and sees a still image (lower latency and cost).'}
          </p>
        </Section>

        {t.avatar.kind !== 'none' && (
        <Section title={t.avatarEnabled ? 'Avatar' : 'Interviewer image'}>
          <div className="flex flex-wrap gap-2 mb-3">
            {(['default', 'builtin', 'custom'] as const).map((k) => (
              <button key={k} onClick={() => set('avatar', k === 'default' ? { kind: 'default' } : k === 'builtin' ? { kind: 'builtin', avatarName: 'Ben' } : (t.avatar.kind === 'custom' ? t.avatar : { kind: 'custom', url: '', mimeType: '' }))}
                className={`text-sm rounded-full px-3 py-1.5 border capitalize ${t.avatar.kind === k ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-700'}`}>
                {k === 'default' ? 'My custom avatar' : k}
              </button>
            ))}
          </div>
          {t.avatar.kind === 'builtin' && (
            <div>
              <select
                className={input}
                value={t.avatar.avatarName}
                onChange={(e) => set('avatar', { kind: 'builtin', avatarName: e.target.value as (typeof BUILTIN_AVATARS)[number] })}
              >
                {BUILTIN_AVATARS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <p className="text-xs text-slate-400 mt-1.5">
                Google's built-in Gemini Live avatars — the actual portrait is rendered by the Live
                API when the interview runs. Ben is the default.
              </p>
            </div>
          )}
          {t.avatar.kind === 'custom' && (
            <div>
              <input type="file" accept="image/png,image/jpeg" onChange={(e) => e.target.files?.[0] && onAvatarUpload(e.target.files[0])} className="text-sm" />
              <p className="text-xs text-slate-400 mt-1">PNG/JPEG, portrait 9:16, neutral expression, head &amp; shoulders. {t.avatar.url ? '✓ uploaded' : ''}</p>
            </div>
          )}

          {/* Generate an avatar with AI */}
          <div className="mt-4 rounded-xl border border-dashed border-brand-300 dark:border-brand-500/30 bg-brand-50/40 dark:bg-brand-500/5 p-4">
            <div className="text-sm font-semibold flex items-center gap-1.5">✨ Generate an avatar with AI</div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-2">Describe the interviewer and we'll create a portrait for you.</p>
            <textarea
              className={`${input} h-20`}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="e.g. friendly professional woman in her 30s, business attire, warm smile, neutral background"
            />
            <div className="mt-2 flex items-center gap-3">
              <Button size="sm" onClick={generateAvatarAi} disabled={aiBusy}>{aiBusy ? 'Generating…' : 'Generate avatar'}</Button>
              {t.avatar.kind === 'custom' && t.avatar.url && (
                <img src={t.avatar.url} alt="Generated avatar" className="h-20 w-20 rounded-xl object-cover ring-1 ring-black/5 shadow" />
              )}
            </div>
          </div>
        </Section>
        )}

        <Section title="Voice">
          <div className="flex flex-wrap gap-2 mb-3">
            {(['default', 'prebuilt', 'custom'] as const).map((k) => (
              <button key={k} onClick={() => set('voice', k === 'default' ? { kind: 'default' } : k === 'prebuilt' ? { kind: 'prebuilt', voiceName: 'Puck' } : (t.voice.kind === 'custom' ? t.voice : { kind: 'custom', url: '', mimeType: '' }))}
                className={`text-sm rounded-full px-3 py-1.5 border capitalize ${t.voice.kind === k ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-700'}`}>
                {k === 'default' ? 'My custom voice' : k}
              </button>
            ))}
          </div>
          {t.voice.kind === 'prebuilt' && (
            <div>
              <div className="flex items-center gap-2">
                <select className={`${input} flex-1`} value={t.voice.voiceName} onChange={(e) => set('voice', { kind: 'prebuilt', voiceName: e.target.value as any })}>
                  {PREBUILT_VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
                <Button type="button" variant="secondary" size="sm" className="shrink-0" onClick={() => previewVoice((t.voice as { kind: 'prebuilt'; voiceName: string }).voiceName)}>
                  ▶ Preview
                </Button>
              </div>
              <p className="text-xs text-slate-400 mt-1.5">Preview plays a short sample of the selected voice.</p>
            </div>
          )}
          {t.voice.kind === 'custom' && (
            <div>
              <input type="file" accept="audio/wav,audio/x-wav,audio/mpeg" onChange={(e) => e.target.files?.[0] && onVoiceUpload(e.target.files[0])} className="text-sm" />
              <p className="text-xs text-gray-400 mt-1">10–20s clear voice sample. {t.voice.url ? '✓ uploaded' : ''}</p>
            </div>
          )}
        </Section>

        <Section title="Recording & extra instructions">
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 mb-3">
            <input type="checkbox" checked={t.captureCandidateCamera} onChange={(e) => set('captureCandidateCamera', e.target.checked)} />
            Record the candidate's camera (otherwise audio only)
          </label>
          <label className={label}>Extra instructions for the interviewer (optional)</label>
          <textarea className={`${input} h-24`} value={t.extraInstructions} onChange={(e) => set('extraInstructions', e.target.value)} placeholder="e.g. Probe for leadership examples; ask about system design trade-offs." />
        </Section>
      </main>
    </div>
  );
};
