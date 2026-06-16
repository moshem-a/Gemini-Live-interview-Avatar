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

const FullScreenMessage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full h-screen text-gray-500 dark:text-gray-400">
    {children}
  </div>
);

/** Gate interviewer routes behind Google sign-in. */
const RequireAuth: React.FC = () => {
  const { user, loading, ready } = useAuth();
  if (!ready) {
    return (
      <FullScreenMessage>
        Firebase is not configured. Set <code className="mx-1">VITE_FIREBASE_*</code> env vars.
      </FullScreenMessage>
    );
  }
  if (loading) return <FullScreenMessage>Loading…</FullScreenMessage>;
  // Anonymous users (candidates) are not interviewers.
  if (!user || user.isAnonymous) return <Navigate to="/login" replace />;
  return <Outlet />;
};

export const router = createBrowserRouter([
  // Interviewer (authenticated) area.
  { path: '/login', element: <Login /> },
  {
    path: '/',
    element: <RequireAuth />,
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
