import React from 'react';
import { Card } from '../components/ui';

export const ThankYou: React.FC = () => (
  <div className="relative flex min-h-screen items-center justify-center px-6 overflow-hidden">
    <div className="pointer-events-none absolute -top-24 right-0 h-96 w-96 rounded-full bg-emerald-400/20 blur-3xl" />
    <Card className="relative w-full max-w-md p-10 text-center animate-fade-up">
      <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-green-500 shadow-lg shadow-emerald-500/30">
        <svg className="h-10 w-10 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
        </svg>
      </div>
      <h1 className="font-display text-2xl font-extrabold tracking-tight">All done — thank you!</h1>
      <p className="mt-3 text-slate-500 dark:text-slate-400">
        Your interview was submitted successfully. The hiring team will review it and get back to you soon.
        You can safely close this window now.
      </p>
    </Card>
  </div>
);
