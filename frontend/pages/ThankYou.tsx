import React from 'react';

export const ThankYou: React.FC = () => (
  <div className="flex flex-col items-center justify-center w-full h-screen bg-gray-50 dark:bg-gray-950 px-6 text-center">
    <div className="max-w-md">
      <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-green-100 dark:bg-green-500/10">
        <svg className="h-8 w-8 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
        </svg>
      </div>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Thank you!</h1>
      <p className="mt-3 text-gray-600 dark:text-gray-400">
        Your interview has been submitted successfully. The hiring team will review it and get
        back to you soon. You can close this window now.
      </p>
    </div>
  </div>
);
