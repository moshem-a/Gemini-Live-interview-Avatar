/**
 * Local record of the candidate's most recent in-progress session for an
 * interview link. Written when the interview starts / on progress ticks, and
 * consulted on the CandidateLanding to decide whether to offer "Rejoin
 * interview" instead of the intake form.
 *
 * Stored in localStorage keyed by interview token so multiple tabs / links
 * on the same device don't collide. Kept intentionally small so it fits
 * cleanly in storage even after many interviews.
 */

const KEY_PREFIX = 'interview-resume:';

export interface ResumeMemo {
  sessionId: string;
  candidateUid: string;
  candidateName: string;
  candidateEmail: string;
  language: string;
  /** Wall-clock ms of when the interview was first started on this device. */
  startedAt: number;
}

export function saveResumeMemo(token: string, memo: ResumeMemo): void {
  try {
    localStorage.setItem(KEY_PREFIX + token, JSON.stringify(memo));
  } catch { /* quota / private mode — no-op */ }
}

export function readResumeMemo(token: string): ResumeMemo | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + token);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ResumeMemo;
    if (!parsed?.sessionId || !parsed.candidateUid) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearResumeMemo(token: string): void {
  try { localStorage.removeItem(KEY_PREFIX + token); } catch { /* ignore */ }
}
