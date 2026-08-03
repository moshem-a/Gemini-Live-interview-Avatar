import React from 'react';
import { createBrowserRouter, Navigate, Outlet, useParams } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { TemplateEditor } from './pages/TemplateEditor';
import { ResultsView } from './pages/ResultsView';
import { CandidateLanding } from './pages/CandidateLanding';
import { InterviewRoom } from './pages/InterviewRoom';
import { ThankYou } from './pages/ThankYou';
import { PendingApproval } from './pages/PendingApproval';
import { Admin } from './pages/Admin';
import { Companies } from './pages/Companies';

const FullScreenMessage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full h-screen text-slate-500 dark:text-slate-400">
    {children}
  </div>
);

/** Sign-in + approval gate for interviewer routes. */
const RequireApproved: React.FC = () => {
  const { user, loading, ready, recordReady, userRecord, company, isSuperAdmin } = useAuth();
  if (!ready) {
    return (
      <FullScreenMessage>
        Firebase is not configured. Set <code className="mx-1">VITE_FIREBASE_*</code> env vars.
      </FullScreenMessage>
    );
  }
  if (loading || (user && !user.isAnonymous && !recordReady)) {
    return <FullScreenMessage>Loading…</FullScreenMessage>;
  }
  // Not signed in or anonymous (candidate) → login.
  if (!user || user.isAnonymous) return <Navigate to="/login" replace />;
  // Super-admin is always allowed on the personal dashboard.
  if (isSuperAdmin) return <Outlet />;
  // Awaiting approval (or rejected) → pending screen.
  if (!userRecord || userRecord.status !== 'approved') return <Navigate to="/pending" replace />;
  // Company-scoped users are redirected into their workspace.
  if (company && company.status === 'active') {
    return <Navigate to={`/c/${company.slug}`} replace />;
  }
  return <Outlet />;
};

/** Recruiter routes under /c/:slug — must be approved and part of THIS company. */
const RequireCompanyAccess: React.FC = () => {
  const { slug = '' } = useParams();
  const { user, loading, recordReady, userRecord, company, isSuperAdmin } = useAuth();

  if (loading || (user && !user.isAnonymous && !recordReady)) return <FullScreenMessage>Loading…</FullScreenMessage>;
  if (!user || user.isAnonymous) return <Navigate to="/login" replace />;
  if (!isSuperAdmin) {
    if (!userRecord || userRecord.status !== 'approved') return <Navigate to="/pending" replace />;
    if (!company || company.slug !== slug || company.status !== 'active') return <Navigate to="/" replace />;
  }
  return <Outlet />;
};

/** Super-admin only. */
const RequireSuperAdmin: React.FC = () => {
  const { user, loading, recordReady, isSuperAdmin } = useAuth();
  if (loading || (user && !user.isAnonymous && !recordReady)) return <FullScreenMessage>Loading…</FullScreenMessage>;
  if (!user || user.isAnonymous) return <Navigate to="/login" replace />;
  if (!isSuperAdmin) return <Navigate to="/" replace />;
  return <Outlet />;
};

export const router = createBrowserRouter([
  // Public auth pages.
  { path: '/login', element: <Login /> },
  { path: '/pending', element: <PendingApproval /> },

  // Super-admin only.
  {
    path: '/admin',
    element: <RequireSuperAdmin />,
    children: [
      { index: true, element: <Admin /> },
      { path: 'companies', element: <Companies /> },
    ],
  },

  // Company-scoped recruiter area.
  {
    path: '/c/:slug',
    element: <RequireCompanyAccess />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'templates/new', element: <TemplateEditor /> },
      { path: 'templates/:id', element: <TemplateEditor /> },
      { path: 'sessions/:id', element: <ResultsView /> },
    ],
  },

  // Interviewer (authenticated + approved) area — super-admin's personal space.
  {
    path: '/',
    element: <RequireApproved />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'templates/new', element: <TemplateEditor /> },
      { path: 'templates/:id', element: <TemplateEditor /> },
      { path: 'sessions/:id', element: <ResultsView /> },
    ],
  },

  // Candidate (public, token-based) area.
  { path: '/i/:token', element: <CandidateLanding /> },
  { path: '/i/:token/room', element: <InterviewRoom /> },
  { path: '/i/:token/done', element: <ThankYou /> },

  // Fallback.
  { path: '*', element: <Navigate to="/" replace /> },
]);
