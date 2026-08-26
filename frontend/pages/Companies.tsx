import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import {
  listCompanies, createCompany, updateCompany, deleteCompany, slugify, isReservedSlug,
} from '../services/db';
import { uploadAsset } from '../services/storageUpload';
import { Button, Card, Badge, AppHeader, Logo, Spinner, inputCls, labelCls } from '../components/ui';
import type { Company } from '../types/interview';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface DraftCompany {
  id?: string;
  name: string;
  slug: string;
  logoUrl?: string;
  recruiterEmails: string[];
  status: 'active' | 'disabled';
}

const EMPTY_DRAFT: DraftCompany = { name: '', slug: '', logoUrl: undefined, recruiterEmails: ['', ''], status: 'active' };

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export const Companies: React.FC = () => {
  const { user, isSuperAdmin } = useAuth();
  const navigate = useNavigate();

  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<DraftCompany | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  useEffect(() => { if (!isSuperAdmin) navigate('/', { replace: true }); }, [isSuperAdmin, navigate]);

  const load = async () => {
    setLoading(true); setErr(null);
    try { setCompanies(await listCompanies()); }
    catch (e: any) { setErr(e?.message || 'Could not load companies.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (isSuperAdmin) load(); }, [isSuperAdmin]);

  const startNew = () => setEditing({ ...EMPTY_DRAFT });
  const startEdit = (c: Company) => setEditing({
    id: c.id, name: c.name, slug: c.slug, logoUrl: c.logoUrl,
    recruiterEmails: [...c.recruiterEmails, '', ''].slice(0, 2),
    status: c.status,
  });
  const cancelEdit = () => setEditing(null);

  const onLogoUpload = async (file: File) => {
    if (!editing || !user) return;
    if (!file.type.startsWith('image/')) { setErr('Logo must be an image file.'); return; }
    if (file.size > MAX_LOGO_BYTES) { setErr('Logo must be under 2 MB.'); return; }
    setUploadingLogo(true); setErr(null);
    try {
      const { url } = await uploadAsset(user.uid, 'logos', file);
      setEditing((d) => (d ? { ...d, logoUrl: url } : d));
    } catch (e: any) {
      setErr(e?.message || 'Logo upload failed.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const validation = useMemo(() => {
    if (!editing) return { ok: false, error: '' };
    const name = editing.name.trim();
    if (!name) return { ok: false, error: 'Company name is required.' };
    const slug = slugify(editing.slug || name);
    if (!slug) return { ok: false, error: 'Slug is required.' };
    if (isReservedSlug(slug)) return { ok: false, error: `Slug "${slug}" is reserved.` };
    const emails = editing.recruiterEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);
    if (emails.length === 0) return { ok: false, error: 'Add at least one recruiter email.' };
    const bad = emails.find((e) => !EMAIL_RE.test(e));
    if (bad) return { ok: false, error: `"${bad}" is not a valid email.` };
    if (new Set(emails).size !== emails.length) return { ok: false, error: 'Duplicate recruiter emails.' };
    return { ok: true, error: '' };
  }, [editing]);

  const save = async () => {
    if (!editing || !user) return;
    if (!validation.ok) { setErr(validation.error); return; }
    setSaving(true); setErr(null);
    try {
      const emails = editing.recruiterEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);
      if (editing.id) {
        await updateCompany(editing.id, {
          name: editing.name.trim(),
          slug: slugify(editing.slug || editing.name),
          logoUrl: editing.logoUrl || '',
          recruiterEmails: emails,
          status: editing.status,
        });
      } else {
        await createCompany({
          name: editing.name.trim(),
          slug: slugify(editing.slug || editing.name),
          recruiterEmails: emails,
          createdBy: user.uid,
          logoUrl: editing.logoUrl || undefined,
        });
      }
      await load();
      setEditing(null);
    } catch (e: any) {
      setErr(e?.message || 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (c: Company) => {
    if (!window.confirm(`Delete company "${c.name}"? Its interviews will remain but recruiters will lose access.`)) return;
    try { await deleteCompany(c.id); await load(); }
    catch (e: any) { setErr(e?.message || 'Delete failed.'); }
  };

  if (!isSuperAdmin) return null;

  return (
    <div className="min-h-screen">
      <AppHeader
        left={<><Link to="/admin" className="text-slate-400 hover:text-slate-600">←</Link><Logo /><span className="font-display font-bold tracking-tight">Companies</span></>}
        right={<span className="text-sm text-slate-500 hidden sm:block">{user?.email}</span>}
      />

      <main className="max-w-5xl mx-auto px-5 sm:px-6 py-8 space-y-6 animate-fade-up">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight">Companies</h1>
            <p className="mt-1 text-slate-500 dark:text-slate-400 max-w-2xl">
              Each company gets its own recruiter workspace at <code>/c/&lt;slug&gt;</code>. List up
              to two recruiter emails — anyone signing in with a matching email is auto-approved
              and scoped to that company.
            </p>
          </div>
          <Button onClick={startNew}>+ New company</Button>
        </div>

        {err && <Card className="p-3 text-sm text-rose-500">{err}</Card>}

        {loading ? (
          <div className="flex items-center gap-2 text-slate-400"><Spinner className="h-4 w-4" /> Loading companies…</div>
        ) : companies.length === 0 && !editing ? (
          <Card className="p-12 text-center text-slate-500 dark:text-slate-400 border-dashed">
            <div className="text-4xl mb-3">🏢</div>
            No companies yet. Add one to onboard a recruiter team.
          </Card>
        ) : (
          <div className="grid gap-3">
            {companies.map((c) => (
              <Card key={c.id} className="p-4 flex flex-wrap items-center gap-4 justify-between">
                <div className="min-w-0 flex items-center gap-3">
                  {c.logoUrl && (
                    <img src={c.logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-contain ring-1 ring-black/5 bg-white" />
                  )}
                  <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-base">{c.name}</span>
                    <Badge tone={c.status === 'active' ? 'green' : 'slate'}>{c.status}</Badge>
                    <code className="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300">/c/{c.slug}</code>
                  </div>
                  <div className="mt-1 text-sm text-slate-500 truncate">
                    Recruiters: {c.recruiterEmails.length === 0
                      ? <span className="italic">none</span>
                      : c.recruiterEmails.join(', ')}
                  </div>
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  <a
                    href={`/c/${c.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold rounded-lg px-3 py-1.5 border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                  >
                    Open ↗
                  </a>
                  <Button variant="secondary" size="sm" onClick={() => startEdit(c)}>Edit</Button>
                  <Button variant="danger" size="sm" onClick={() => remove(c)}>Delete</Button>
                </div>
              </Card>
            ))}
          </div>
        )}

        {editing && (
          <Card className="p-6 space-y-4 border-brand-300 dark:border-brand-500/30">
            <h2 className="font-bold tracking-tight text-lg">{editing.id ? 'Edit company' : 'New company'}</h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Company name</label>
                <input
                  className={inputCls}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value, slug: editing.slug || slugify(e.target.value) })}
                  placeholder="Deel"
                />
              </div>
              <div>
                <label className={labelCls}>Slug (URL path)</label>
                <div className="flex items-center gap-1">
                  <span className="text-slate-400 text-sm">/c/</span>
                  <input
                    className={inputCls}
                    value={editing.slug}
                    onChange={(e) => setEditing({ ...editing, slug: slugify(e.target.value) })}
                    placeholder="deel"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className={labelCls}>Company logo</label>
              <div className="flex items-center gap-4">
                <div className="h-16 w-16 shrink-0 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 grid place-items-center overflow-hidden">
                  {editing.logoUrl
                    ? <img src={editing.logoUrl} alt="Company logo" className="h-full w-full object-contain" />
                    : <span className="text-2xl">🏢</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 text-sm font-semibold rounded-lg px-3.5 py-1.5 border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer">
                    {uploadingLogo ? <Spinner className="h-4 w-4" /> : null}
                    {uploadingLogo ? 'Uploading…' : editing.logoUrl ? 'Replace logo' : 'Upload logo'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={uploadingLogo}
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) onLogoUpload(f); e.target.value = ''; }}
                    />
                  </label>
                  {editing.logoUrl && (
                    <Button variant="ghost" size="sm" disabled={uploadingLogo} onClick={() => setEditing({ ...editing, logoUrl: undefined })}>
                      Remove
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-400 mt-1.5">
                Shown to candidates on the interview sign-up page. PNG/SVG/JPG, up to 2 MB.
              </p>
            </div>

            <div>
              <label className={labelCls}>Recruiter emails (1–2)</label>
              <div className="space-y-2">
                {editing.recruiterEmails.map((email, i) => (
                  <input
                    key={i}
                    type="email"
                    className={inputCls}
                    value={email}
                    onChange={(e) => {
                      const next = [...editing.recruiterEmails];
                      next[i] = e.target.value;
                      setEditing({ ...editing, recruiterEmails: next });
                    }}
                    placeholder={i === 0 ? 'primary@company.com' : 'secondary@company.com (optional)'}
                  />
                ))}
              </div>
              <p className="text-xs text-slate-400 mt-1.5">
                Anyone signing in with one of these emails is auto-approved and scoped to this company.
              </p>
            </div>

            {editing.id && (
              <div>
                <label className={labelCls}>Status</label>
                <select
                  className={inputCls}
                  value={editing.status}
                  onChange={(e) => setEditing({ ...editing, status: e.target.value as 'active' | 'disabled' })}
                >
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            )}

            {validation.error && (
              <div className="text-sm text-rose-500">{validation.error}</div>
            )}

            <div className="flex gap-2 justify-end">
              <Button variant="secondary" onClick={cancelEdit} disabled={saving}>Cancel</Button>
              <Button onClick={save} disabled={saving || !validation.ok}>{saving ? 'Saving…' : 'Save company'}</Button>
            </div>
          </Card>
        )}
      </main>
    </div>
  );
};
