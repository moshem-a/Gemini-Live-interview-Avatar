import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { listUsers, setUserStatus } from '../services/db';
import { Button, Card, Badge, AppHeader, Logo, Spinner } from '../components/ui';
import type { UserRecord, UserStatus } from '../types/interview';

const STATUS_TONE: Record<UserStatus, 'amber' | 'green' | 'red'> = {
  pending: 'amber',
  approved: 'green',
  rejected: 'red',
};

export const Admin: React.FC = () => {
  const { user, isSuperAdmin } = useAuth();
  const navigate = useNavigate();
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | UserStatus>('pending');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!isSuperAdmin) navigate('/', { replace: true });
  }, [isSuperAdmin, navigate]);

  const load = async () => {
    setLoading(true); setErr(null);
    try {
      const list = await listUsers();
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setUsers(list);
    } catch (e: any) {
      setErr(e?.message || 'Could not load users.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { if (isSuperAdmin) load(); }, [isSuperAdmin]);

  const counts = useMemo(() => {
    const c = { pending: 0, approved: 0, rejected: 0, all: users.length };
    for (const u of users) c[u.status] = (c[u.status] || 0) + 1;
    return c;
  }, [users]);

  const filtered = useMemo(
    () => (filter === 'all' ? users : users.filter((u) => u.status === filter)),
    [users, filter],
  );

  const decide = async (u: UserRecord, status: UserStatus) => {
    if (!user) return;
    setBusy(u.uid); setErr(null);
    try {
      await setUserStatus(u.uid, status, user.uid);
      setUsers((prev) => prev.map((x) => (x.uid === u.uid ? { ...x, status, approvedAt: Date.now() } : x)));
    } catch (e: any) {
      setErr(e?.message || 'Update failed.');
    } finally {
      setBusy(null);
    }
  };

  if (!isSuperAdmin) return null;

  return (
    <div className="min-h-screen">
      <AppHeader
        left={<><Link to="/" className="text-slate-400 hover:text-slate-600">←</Link><Logo /><span className="font-display font-bold tracking-tight">Admin</span></>}
        right={<span className="text-sm text-slate-500 hidden sm:block">{user?.email}</span>}
      />

      <main className="max-w-5xl mx-auto px-5 sm:px-6 py-8 space-y-6 animate-fade-up">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight">User access</h1>
            <p className="mt-1 text-slate-500 dark:text-slate-400">
              Approve interviewers who request access. Only approved users can create interviews, publish links, or review results.
            </p>
          </div>
          <Link
            to="/admin/companies"
            className="inline-flex items-center gap-1.5 text-sm font-semibold rounded-full px-4 py-2 bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-500/15"
          >
            🏢 Manage companies
          </Link>
        </div>

        {/* Filter tabs */}
        <div className="flex flex-wrap gap-2">
          {(['pending', 'approved', 'rejected', 'all'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`text-sm rounded-full px-4 py-1.5 transition-colors capitalize ${
                filter === f
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              {f} <span className="opacity-70 ml-1">{counts[f]}</span>
            </button>
          ))}
        </div>

        {err && <Card className="p-3 text-sm text-rose-500">{err}</Card>}

        {loading ? (
          <div className="flex items-center gap-2 text-slate-400"><Spinner className="h-4 w-4" /> Loading users…</div>
        ) : filtered.length === 0 ? (
          <Card className="p-12 text-center text-slate-500 dark:text-slate-400 border-dashed">
            <div className="text-4xl mb-3">{filter === 'pending' ? '✅' : '—'}</div>
            {filter === 'pending' ? 'No pending requests right now.' : 'No users to show.'}
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200/70 dark:border-white/10">
                <tr>
                  <th className="text-left font-medium px-5 py-3.5">User</th>
                  <th className="text-left font-medium px-5 py-3.5 hidden sm:table-cell">Requested</th>
                  <th className="text-left font-medium px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {filtered.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03] transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        {u.photoURL
                          ? <img src={u.photoURL} alt="" className="h-9 w-9 rounded-full ring-1 ring-black/5" referrerPolicy="no-referrer" />
                          : <div className="h-9 w-9 rounded-full bg-gradient-to-br from-brand-500 to-violet-600 grid place-items-center text-white font-bold">{(u.email || '?')[0].toUpperCase()}</div>}
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{u.displayName || u.email}</div>
                          {u.displayName && <div className="text-xs text-slate-500 truncate">{u.email}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-slate-500 hidden sm:table-cell">{new Date(u.createdAt || 0).toLocaleString()}</td>
                    <td className="px-5 py-3.5"><Badge tone={STATUS_TONE[u.status]}>{u.status}</Badge></td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="flex justify-end gap-2 flex-wrap">
                        {u.status !== 'approved' && (
                          <Button variant="success" size="sm" disabled={busy === u.uid} onClick={() => decide(u, 'approved')}>
                            {busy === u.uid ? '…' : 'Approve'}
                          </Button>
                        )}
                        {u.status !== 'rejected' && (
                          <Button variant="secondary" size="sm" disabled={busy === u.uid} onClick={() => decide(u, 'rejected')}>
                            {u.status === 'approved' ? 'Revoke' : 'Reject'}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </main>
    </div>
  );
};
