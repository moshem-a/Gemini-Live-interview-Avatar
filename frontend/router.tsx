import React from 'react';
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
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

const FullScreenMessage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full h-screen text-slate-500 dark:text-slate-400">
    {children}
  </div>
);

/** Sign-in + approval gate for interviewer routes. */
const RequireApproved: React.FC = () => {
  const { user, loading, ready, recordReady, userRecord, isSuperAdmin } = useAuth();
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
  // Super-admin is always allowed.
  if (isSuperAdmin) return <Outlet />;
  // Awaiting approval (or rejected) → pending screen.
  if (!userRecord || userRecord.status !== 'approved') return <Navigate to="/pending" replace />;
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
  { path: '/admin', element: <RequireSuperAdmin />, children: [{ index: true, element: <Admin /> }] },

  // Interviewer (authenticated + approved) area.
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
