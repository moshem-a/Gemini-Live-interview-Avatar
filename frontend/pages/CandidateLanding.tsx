import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getPublishedInterview } from '../services/db';
import { languageName } from '../services/configMapper';
import { avatarPosterSrc } from '../components/AvatarDisplay';
import type { PublishedInterview } from '../types/interview';

export const CandidateLanding: React.FC = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [interview, setInterview] = useState<PublishedInterview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>('');
  const [consent, setConsent] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const pub = await getPublishedInterview(token);
        if (!pub || pub.status !== 'active' || (pub.expiresAt && Date.now() > pub.expiresAt)) {
          setError('This interview link is no longer available.');
        } else {
          setInterview(pub);
          setLanguage(pub.defaultLanguage);
        }
      } catch (e: any) {
        setError(e?.message || 'Could not load this interview.');
      } finally {
        setLoading(false);
      }
    })();
  }, [token]);

  if (loading) {
    return <Centered>Loading…</Centered>;
  }
  if (error || !interview) {
    return <Centered><span className="text-red-500">{error}</span></Centered>;
  }

  const poster = avatarPosterSrc(interview.avatar);

  const start = () => {
    navigate(`/i/${token}/room`, { state: { language } });
  };

  return (
    <div className="flex flex-col items-center justify-center w-full min-h-screen bg-gray-50 dark:bg-gray-950 px-6 py-10">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-gray-900 shadow-xl border border-gray-100 dark:border-gray-800 overflow-hidden">
        <div className="aspect-[9/16] max-h-[42vh] w-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
          <img src={poster} alt="Interviewer" className="w-full h-full object-cover" />
        </div>
        <div className="p-6">
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">{interview.title || interview.role}</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            You're about to start a live video interview with an AI interviewer for the{' '}
            <span className="font-medium">{interview.role}</span> role.
          </p>

          <div className="mt-5">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Language</label>
            {interview.candidateMayChooseLanguage && interview.allowedLanguages.length > 1 ? (
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 text-gray-900 dark:text-white"
              >
                {interview.allowedLanguages.map((l) => (
                  <option key={l} value={l}>{languageName(l)}</option>
                ))}
              </select>
            ) : (
              <div className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-3 py-2 text-gray-700 dark:text-gray-300">
                {languageName(language)}
              </div>
            )}
          </div>

          <label className="mt-5 flex items-start gap-2 text-sm text-gray-600 dark:text-gray-400">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
            <span>
              I consent to this interview being recorded
              {interview.captureCandidateCamera ? ' (camera and microphone)' : ' (microphone)'} for
              evaluation by the hiring team.
            </span>
          </label>

          <button
            onClick={start}
            disabled={!consent}
            className="mt-6 w-full rounded-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 transition-colors"
          >
            Continue
          </button>
          <p className="mt-3 text-xs text-gray-400 text-center">
            You'll be asked to allow {interview.captureCandidateCamera ? 'camera and microphone' : 'microphone'} access.
          </p>
        </div>
      </div>
    </div>
  );
};

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full h-screen bg-gray-50 dark:bg-gray-950 text-gray-500 dark:text-gray-400 px-6 text-center">
    {children}
  </div>
);
