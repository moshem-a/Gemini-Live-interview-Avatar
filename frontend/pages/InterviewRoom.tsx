import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { AvatarDisplay, avatarPosterSrc } from '../components/AvatarDisplay';
import { UserWebCamDisplay } from '../components/UserWebCamDisplay';
import { Button, Card, Spinner } from '../components/ui';
import { useMediaDevices } from '../hooks/useMediaDevices';
import { useLiveSession } from '../hooks/useLiveSession';
import { CompositeRecorder } from '../services/recorder';
import { uploadRecordingPart, partPathPrefix } from '../services/storageUpload';
import { finalizeSession as finalizeSessionApi } from '../services/api';
import { FraudProbe } from '../services/fraudProbe';
import { type LiveConfig } from '../services/configMapper';
import { prewarmInterview } from '../services/prewarm';
import { useAuth } from '../lib/auth';
import {
  createSession, finalizeSessionDoc, newId, updateSessionProgress,
  getSession, touchSessionActivity, setFraudProbePath,
} from '../services/db';
import { saveResumeMemo, clearResumeMemo } from '../services/resumeMemo';
import type {
  PublishedInterview, TimedEvent, TranscriptEntry, Session,
} from '../types/interview';
import type { ChatMessage } from '../types';

/**
 * Produce a kickoff message that briefs the interviewer on what was already
 * covered when the candidate rejoins after a disconnect. Kept short so the
 * model doesn't try to re-summarize it out loud.
 */
function buildResumeKickoff(prior: TranscriptEntry[], candidateName: string): string {
  const tail = prior.slice(-16); // just the tail — enough context, no bloat
  const lines = tail.map((m) => `${m.role === 'model' ? 'INTERVIEWER' : 'CANDIDATE'}: ${m.text}`);
  return (
    `The candidate${candidateName ? ` (${candidateName})` : ''} briefly lost their internet ` +
    `connection and has now rejoined. Do NOT restart the interview or re-introduce yourself. ` +
    `Briefly acknowledge they're back (one short sentence), then pick up exactly where you ` +
    `left off — either continuing the current topic or asking your next planned question.\n\n` +
    `Here is the tail of the conversation so far (most recent last):\n${lines.join('\n')}`
  );
}

/** Neutral poster (brand gradient bubble on a dark field) used for the composite
 *  recording when the interview runs in no-avatar "bubble" mode. */
const BUBBLE_POSTER = `data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='720' height='1280'>" +
  "<defs><radialGradient id='b' cx='50%' cy='42%' r='60%'>" +
  "<stop offset='0%' stop-color='#818cf8'/><stop offset='100%' stop-color='#4f46e5'/>" +
  "</radialGradient></defs>" +
  "<rect width='720' height='1280' fill='#0b0f1a'/>" +
  "<circle cx='360' cy='540' r='150' fill='url(#b)'/></svg>"
)}`;

const DEFAULT_KICKOFF =
  'The candidate has just joined and is ready. Greet them warmly, briefly introduce ' +
  'yourself as the interviewer, and ask your first question now.';

type Phase = 'preparing' | 'ready' | 'live' | 'submitting' | 'error';

export const InterviewRoom: React.FC = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { ensureAnonymous } = useAuth();

  const navState = (location.state as {
    language?: string; name?: string; email?: string; resumeSessionId?: string; noAvatar?: boolean;
  } | null);
  const chosenLanguage = navState?.language;
  // Hint carried from the landing page so we know it's a bubble interview before
  // the full interview config finishes loading — avoids flashing the default
  // avatar image during the "preparing" phase.
  const noAvatarHint = !!navState?.noAvatar;
  const candidateName = navState?.name?.trim() || '';
  const candidateEmail = navState?.email?.trim().toLowerCase() || '';
  const resumeSessionId = navState?.resumeSessionId || '';
  const isResuming = !!resumeSessionId;

  // If someone reloads this URL directly (or lands here without going through
  // the form), send them back to fill in name + email.
  useEffect(() => {
    if (!candidateName || !candidateEmail) navigate(`/i/${token}`, { replace: true });
  }, [candidateName, candidateEmail, token, navigate]);

  const [phase, setPhase] = useState<Phase>('preparing');
  const [fatal, setFatal] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  const [interview, setInterview] = useState<PublishedInterview | null>(null);
  const [liveConfig, setLiveConfig] = useState<LiveConfig | null>(null);
  const languageRef = useRef<string>('');

  const sessionIdRef = useRef<string>('');
  const candidateUidRef = useRef<string>('');
  const recorderRef = useRef<CompositeRecorder | null>(null);
  const fraudProbeRef = useRef<FraudProbe | null>(null);
  const eventsRef = useRef<TimedEvent[]>([]);
  const startedRef = useRef(false);

  // Incremental-upload state — see plan §2.4.
  const partsCounterRef = useRef<number>(0);           // next index to assign
  const partsInFlightRef = useRef<Promise<unknown>[]>([]);
  const lastProgressWriteRef = useRef<number>(0);
  const finalizingKickedOffRef = useRef<boolean>(false);
  const idTokenRef = useRef<string>('');
  const chatHistoryRef = useRef<ChatMessage[]>([]);
  const headerBlobRef = useRef<Blob | null>(null);     // part-0 kept in memory as belt-and-braces
  const resumeCountRef = useRef<number>(0);            // per-session-lifetime; increments on rejoin
  const resumeIndexRef = useRef<number>(0);            // subdir index for parts (0 = original)
  const priorTranscriptRef = useRef<TranscriptEntry[]>([]);

  const webcamVideoRef = useRef<HTMLVideoElement>(null);
  const captureCamera = !!interview?.captureCandidateCamera;

  const { selectedDeviceId, selectedVideoDeviceId } = useMediaDevices();

  const nowMs = useCallback(() => recorderRef.current?.elapsedMs() ?? 0, []);
  const onEvent = useCallback((type: TimedEvent['type'], offsetMs: number) => {
    eventsRef.current.push({ offsetMs, type });
  }, []);

  const [isMuted, setIsMuted] = useState(false);
  const [kickoffMessage, setKickoffMessage] = useState<string>(DEFAULT_KICKOFF);

  const {
    isConnected, isConnecting, isWaitingForVideo, hasVideo, error: sessionError,
    chatHistory, videoRef, connect, disconnect, getMediaGraph, agentTalking,
  } = useLiveSession({
    liveConfig,
    selectedAudioOutputId: '',
    isMuted,
    isVideoEnabled: false, // record candidate locally; don't stream frames to the model
    webcamVideoRef,
    nowMs,
    onEvent,
    kickoffMessage,
  });

  // No-avatar "bubble" mode: candidate sees an animated audio bubble instead of
  // any avatar image/video.
  // Once the interview loads its config is authoritative; before that we fall
  // back to the landing-page hint so bubble mode is shown from the first frame.
  const noAvatar = interview ? interview.avatar?.kind === 'none' : noAvatarHint;
  // In bubble mode the composite recording has no face to show, so we use a
  // neutral bubble poster (a stranger's photo would be misleading).
  const poster = useMemo(() => {
    if (!interview) return noAvatarHint ? BUBBLE_POSTER : '/defaults/avatar.jpg';
    if (interview.avatar?.kind === 'none') return BUBBLE_POSTER;
    return avatarPosterSrc(interview.avatar);
  }, [interview, noAvatarHint]);

  // Mirror chatHistory into a ref so unload/beacon handlers see the latest.
  useEffect(() => { chatHistoryRef.current = chatHistory; }, [chatHistory]);

  // Cache the anonymous ID token — pagehide can't await. Refresh every 30 min.
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const user = await ensureAnonymous();
        const t = await user.getIdToken();
        if (!cancelled) idTokenRef.current = t;
      } catch { /* ignore; interview flow will still work */ }
    };
    refresh();
    const id = window.setInterval(refresh, 30 * 60 * 1000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [ensureAnonymous]);

  /**
   * Write partial progress to the session doc — transcript so far, parts
   * uploaded so far, current events. Throttled to at most 1 write per 15 s.
   * If `force`, bypass the throttle (used from the tab-close path).
   */
  const writeProgress = useCallback(async (force = false) => {
    if (!sessionIdRef.current) return;
    const now = Date.now();
    if (!force && now - lastProgressWriteRef.current < 15_000) return;
    lastProgressWriteRef.current = now;
    const transcript: TranscriptEntry[] = chatHistoryRef.current.map((m) => ({
      role: m.role, text: m.text, offsetMs: m.offsetMs ?? 0,
    }));
    const mimeType = recorderRef.current?.mediaMimeType || 'video/webm';
    try {
      await updateSessionProgress(sessionIdRef.current, {
        transcript,
        resumeCount: resumeCountRef.current,
        recording: {
          partPathPrefix: partPathPrefix(token, sessionIdRef.current, resumeIndexRef.current),
          parts: partsCounterRef.current,
          format: 'chunked',
          mimeType,
          events: eventsRef.current,
          resumeIndex: resumeIndexRef.current,
        },
      });
    } catch (e) {
      console.warn('[interview] progress write failed', e);
    }
  }, [token]);

  // Reuse the prewarm started on "Continue" (assets/config already loading).
  // On resume, also load the existing session so we can seed the prior
  // transcript and shape the interviewer's kickoff message accordingly.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [user, warm] = await Promise.all([
          ensureAnonymous(),
          prewarmInterview(token, chosenLanguage || ''),
        ]);
        candidateUidRef.current = user.uid;
        languageRef.current = warm.language;
        if (!active) return;

        // Resume: hydrate refs from the existing session doc.
        if (isResuming) {
          try {
            const existing = await getSession(resumeSessionId);
            if (!existing || existing.token !== token || existing.candidateUid !== user.uid) {
              throw new Error('This interview can no longer be resumed. Please start over.');
            }
            if (existing.status === 'evaluated' || existing.status === 'completed') {
              throw new Error('This interview has already been submitted.');
            }
            sessionIdRef.current = existing.id;
            resumeCountRef.current = (existing.resumeCount || 0) + 1;
            resumeIndexRef.current = resumeCountRef.current;
            priorTranscriptRef.current = existing.transcript || [];
            // Seed chat history so the transcript UI reflects prior turns.
            chatHistoryRef.current = (existing.transcript || []).map((t) => ({
              role: t.role, text: t.text, offsetMs: t.offsetMs,
            } as ChatMessage));
            setKickoffMessage(buildResumeKickoff(existing.transcript || [], candidateName));
          } catch (resErr: any) {
            if (active) {
              setFatal(resErr?.message || 'Could not resume this interview.');
              setPhase('error');
              return;
            }
          }
        }

        setInterview(warm.interview);
        setLiveConfig(warm.liveConfig);
        setPhase('ready');
      } catch (e: any) {
        if (active) { setFatal(e?.message || 'Failed to prepare the interview.'); setPhase('error'); }
      }
    })();
    return () => { active = false; };
  }, [token, chosenLanguage, ensureAnonymous, isResuming, resumeSessionId, candidateName]);

  const beginInterview = useCallback(async () => {
    if (startedRef.current || !interview || !liveConfig) return;
    startedRef.current = true;
    try {
      // Fresh interview: create the session document up front (status: in_progress).
      // Resume: reuse the existing sessionId that was hydrated by the prewarm effect.
      if (!isResuming) {
        const sessionId = newId('s');
        sessionIdRef.current = sessionId;
        const session: Session = {
          id: sessionId,
          token,
          templateId: interview.templateId,
          ownerUid: interview.ownerUid,
          ...(interview.companyId ? { companyId: interview.companyId } : {}),
          candidateUid: candidateUidRef.current,
          candidateName,
          candidateEmail,
          candidateLanguage: languageRef.current,
          status: 'in_progress',
          transcript: [],
          createdAt: Date.now(),
          lastActiveAt: Date.now(),
          resumeCount: 0,
        };
        await createSession(session);
      } else {
        // Best-effort: bump lastActiveAt so nobody else thinks the session expired.
        touchSessionActivity(sessionIdRef.current).catch(() => {});
      }

      // Remember locally so a follow-up disconnect on this device offers Resume.
      saveResumeMemo(token, {
        sessionId: sessionIdRef.current,
        candidateUid: candidateUidRef.current,
        candidateName,
        candidateEmail,
        language: languageRef.current,
        startedAt: Date.now(),
      });

      setPhase('live');
      // Connect the live session (this user click is the required audio gesture).
      await connect(selectedDeviceId);

      // Start the composite recorder using the live audio graph.
      const graph = getMediaGraph();
      const recorder = new CompositeRecorder({
        avatarVideo: videoRef.current as HTMLVideoElement,
        candidateVideo: captureCamera ? webcamVideoRef.current : null,
        avatarAudioStream: graph?.avatarAudioStream ?? null,
        micStream: graph?.micStream ?? null,
        posterSrc: poster,
      });
      recorderRef.current = recorder;

      // Wire incremental uploads BEFORE start() so we don't miss the first chunk.
      partsCounterRef.current = 0;
      partsInFlightRef.current = [];
      recorder.onChunk = (chunk) => {
        const index = partsCounterRef.current;
        partsCounterRef.current = index + 1;
        if (index === 0) headerBlobRef.current = chunk; // keep header for beacon re-send
        const uploadPromise = (async () => {
          try {
            await uploadRecordingPart(
              token,
              sessionIdRef.current,
              index,
              chunk,
              resumeIndexRef.current,
            );
            // Fire (throttled) session-doc progress after each successful part.
            writeProgress().catch(() => {});
          } catch (err) {
            console.warn('[interview] part upload failed', index, err);
          }
        })();
        partsInFlightRef.current.push(uploadPromise);
      };

      await recorder.start();

      // Start fraud probe alongside the recorder (only meaningful when camera on).
      if (captureCamera && webcamVideoRef.current) {
        try {
          const probe = new FraudProbe({
            candidateVideo: webcamVideoRef.current,
            nowMs,
          });
          probe.attachMic(graph?.micStream ?? null);
          probe.start();
          fraudProbeRef.current = probe;
        } catch (e) {
          console.warn('[interview] fraud probe failed to start', e);
        }
      }
    } catch (e: any) {
      setFatal(e?.message || 'Could not start the interview.');
      setPhase('error');
    }
  }, [interview, liveConfig, token, connect, selectedDeviceId, getMediaGraph, videoRef, captureCamera, poster, nowMs]);

  const endInterview = useCallback(async () => {
    if (phase !== 'live') return;
    if (finalizingKickedOffRef.current) return;
    finalizingKickedOffRef.current = true;
    setPhase('submitting');
    try {
      disconnect();
      const recorder = recorderRef.current;
      // Merge the prior transcript (from before the disconnect) with the new
      // turns captured this session so evaluation sees the FULL conversation.
      const priorTurns = priorTranscriptRef.current;
      const newTurns: TranscriptEntry[] = chatHistoryRef.current
        .filter((m) => !priorTurns.some(
          (p) => p.role === m.role && p.text === m.text && p.offsetMs === (m.offsetMs ?? 0),
        ))
        .map((m) => ({ role: m.role, text: m.text, offsetMs: m.offsetMs ?? 0 }));
      const transcript: TranscriptEntry[] = [...priorTurns, ...newTurns];

      let recordingMeta: Session['recording'] | undefined;
      if (recorder) {
        // stop() fires a final `dataavailable` → our onChunk enqueues the tail
        // part upload. Then wait for all in-flight uploads to finish (usually
        // just 1–2, since most parts were streamed during the interview).
        const { durationMs, events, mimeType } = await recorder.stop();
        await Promise.allSettled(partsInFlightRef.current);

        const allEvents = [...eventsRef.current, ...events.filter(
          (e) => !eventsRef.current.some((x) => x.offsetMs === e.offsetMs && x.type === e.type),
        )].sort((a, b) => a.offsetMs - b.offsetMs);

        // Server will compose parts into the final .webm and fix the duration.
        // We tell the server WHERE to look (current resume prefix) so parts
        // from a previous, abandoned segment aren't spliced in.
        recordingMeta = {
          durationMs,
          mimeType,
          events: allEvents,
          format: 'chunked',
          parts: partsCounterRef.current,
          partPathPrefix: partPathPrefix(token, sessionIdRef.current, resumeIndexRef.current),
          resumeIndex: resumeIndexRef.current,
        };
      }

      // Finalize the session doc synchronously so the candidate's record is
      // durable before they navigate. Recording parts are already in Cloud
      // Storage from the streaming uploads.
      if (recordingMeta) {
        await finalizeSessionDoc(sessionIdRef.current, recordingMeta, transcript);
      }

      // Everything BELOW is fire-and-forget: fraud probe upload and the
      // server-side compose+evaluate trigger both take non-trivial time and
      // must NOT keep the candidate on the "Submitting…" screen.
      //  - fraud probe: uploaded to Storage, then a lightweight patch adds
      //    fraudProbePath to the session so the finalize picks it up.
      //  - finalize API: server composes parts + runs Gemini evaluation. The
      //    interviewer's ResultsView polls / re-runs finalize as needed.
      const probe = fraudProbeRef.current;
      const questionsSnapshot = interview?.questions?.map((q) => ({ id: q.id, text: q.text })) || [];
      const sessionIdSnap = sessionIdRef.current;
      const tokenSnap = token;
      fraudProbeRef.current = null;

      (async () => {
        try {
          if (probe) {
            probe.stop();
            const path = await probe.upload({
              interviewToken: tokenSnap,
              sessionId: sessionIdSnap,
              questions: questionsSnapshot,
            });
            if (path) await setFraudProbePath(sessionIdSnap, path);
          }
        } catch (e) {
          console.warn('[interview] fraud probe post-submit failed', e);
        }

        // Kick off evaluation on the server. The response can take 30-60s;
        // we don't wait for it.
        try {
          const idToken = idTokenRef.current || await (await ensureAnonymous()).getIdToken();
          finalizeSessionApi(sessionIdSnap, idToken).catch((err) => {
            console.warn('Evaluation trigger failed (retried by interviewer):', err);
          });
        } catch (err) {
          console.warn('Evaluation trigger setup failed:', err);
        }
      })();

      // Interview submitted successfully — clear the local resume record
      // so the candidate isn't offered "Rejoin" for a completed interview.
      clearResumeMemo(token);
      navigate(`/i/${token}/done`, { replace: true });
    } catch (e: any) {
      finalizingKickedOffRef.current = false; // allow user to retry
      setFatal(e?.message || 'Failed to submit your interview.');
      setPhase('error');
    }
  }, [phase, disconnect, token, navigate, ensureAnonymous]);

  // Clean up on unmount.
  useEffect(() => () => { try { disconnect(); } catch { /* ignore */ } }, [disconnect]);

  /**
   * Tab-lifecycle safety net.
   *
   * A HIDDEN tab (tab switch, minimize, screen lock, permission prompt,
   * mobile app-switch, bfcache) is NOT the end of the interview. Hiding must
   * therefore only persist a checkpoint — flush the current recorder buffer so
   * the latest chunk uploads, and force a progress write — WITHOUT stopping the
   * recorder and WITHOUT marking the session for finalize. Doing otherwise (the
   * old behaviour) truncated the recording the first time the candidate glanced
   * away and left the "End interview" button dead (the finalize guard was set).
   *
   * Only a genuine page-unload (`pagehide` that is not going into bfcache) fires
   * the finalize beacon so the server composes whatever parts reached Cloud
   * Storage and runs the evaluation. The finalize path stays idempotent
   * (`finalizingKickedOffRef`).
   */
  useEffect(() => {
    if (phase !== 'live') return;

    // Keep the recording alive; just save what we have so far so a later crash
    // loses at most one in-flight chunk. Runs in parallel with the interview.
    const persistCheckpoint = () => {
      try { recorderRef.current?.flushRequestData(); } catch { /* ignore */ }
      writeProgress(true).catch(() => { /* best-effort */ });
    };

    const fireBeacon = () => {
      if (finalizingKickedOffRef.current) return;
      finalizingKickedOffRef.current = true;
      const rec = recorderRef.current;
      try { rec?.flushRequestData(); } catch { /* ignore */ }
      try { rec?.stopSync(); } catch { /* ignore */ }
      try {
        const body = JSON.stringify({
          idToken: idTokenRef.current || '',
          candidateUid: candidateUidRef.current,
          parts: partsCounterRef.current,
          // Truncate to fit inside sendBeacon's ~64 KB budget.
          transcript: chatHistoryRef.current.slice(-40).map((m) => ({
            role: m.role,
            text: (m.text || '').slice(0, 400),
            offsetMs: m.offsetMs ?? 0,
          })),
        });
        // text/plain avoids CORS preflight (sendBeacon has no headers).
        const blob = new Blob([body], { type: 'text/plain' });
        navigator.sendBeacon?.(
          `/api/sessions/${sessionIdRef.current}/kickoff-finalize`,
          blob,
        );
      } catch (e) {
        /* pagehide is best-effort — nothing to do here */
      }
    };

    const onPageHide = (e: PageTransitionEvent) => {
      // Going into bfcache (e.g. mobile app-switch) — the page can come back,
      // so treat it like a hide, not a close.
      if (e.persisted) { persistCheckpoint(); return; }
      fireBeacon();
    };
    // Hidden ≠ closed: never finalize or stop the recorder here.
    const onVisibility = () => { if (document.visibilityState === 'hidden') persistCheckpoint(); };

    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [phase, writeProgress]);

  const isLoading = isConnecting || isWaitingForVideo;

  if (phase === 'error') {
    return (
      <Centered>
        <Card className="p-8 text-center max-w-sm">
          <div className="text-4xl mb-3">⚠️</div>
          <p className="text-rose-500 mb-5">{fatal}</p>
          <Button variant="secondary" onClick={() => navigate(`/i/${token}`)}>← Back</Button>
        </Card>
      </Centered>
    );
  }

  return (
    <div className="relative flex w-full h-screen overflow-hidden">
      <div className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 h-[40rem] w-[40rem] rounded-full bg-brand-500/10 blur-3xl" />
      <div className="relative flex-1 flex flex-col items-center justify-center gap-5 py-8">
        <AvatarDisplay
          videoRef={videoRef}
          hasVideo={hasVideo}
          isConnected={isConnected}
          isLoading={isLoading}
          error={sessionError}
          avatarSrc={poster}
          statusLabel={phase === 'ready' ? 'Ready when you are' : 'Listening…'}
          speaking={agentTalking}
          bubble={noAvatar}
        />

        {phase === 'live' && (
          <div className="flex items-center gap-3 animate-fade-up">
            <Button variant={isMuted ? 'danger' : 'secondary'} onClick={() => setIsMuted((m) => !m)}>
              {isMuted ? '🔇 Unmute' : '🎙️ Mute'}
            </Button>
            <Button variant="danger" onClick={endInterview}>End interview</Button>
          </div>
        )}
      </div>

      {captureCamera && phase === 'live' && (
        <UserWebCamDisplay
          videoMode="webcam"
          deviceId={selectedVideoDeviceId}
          videoRef={webcamVideoRef}
          onVideoStop={() => { /* candidate cannot toggle; ignore */ }}
        />
      )}

      {/* Ready overlay (the click is the audio gesture). */}
      {phase === 'ready' && (
        <Overlay>
          <div className="text-center max-w-sm">
            {noAvatar ? (
              <div className="mx-auto mb-4 h-14 w-14 rounded-full bg-gradient-to-br from-brand-400 to-brand-600 shadow-glow animate-float" />
            ) : (
              <div className="mx-auto mb-4 h-14 w-14 rounded-2xl overflow-hidden ring-1 ring-black/5 shadow-glow animate-float">
                <img src={poster} alt="" className="w-full h-full object-cover" />
              </div>
            )}
            <h2 className="font-display text-2xl font-extrabold tracking-tight mb-2">You're all set</h2>
            <p className="text-slate-500 dark:text-slate-400 mb-6">
              When you click start, the interviewer will greet you and begin. Speak naturally — answer
              out loud, just like a real interview.
            </p>
            <Button onClick={beginInterview} size="lg" className="w-full">Start interview</Button>
          </div>
        </Overlay>
      )}

      {phase === 'submitting' && (
        <Overlay>
          <div className="text-center">
            <Spinner className="mx-auto h-8 w-8 text-brand-500" />
            <p className="mt-4 font-medium">Submitting your interview…</p>
            {progress > 0 && progress < 1 && <p className="mt-1 text-sm text-slate-400">{Math.round(progress * 100)}%</p>}
          </div>
        </Overlay>
      )}

      {phase === 'preparing' && (
        <Overlay><div className="text-center"><Spinner className="mx-auto h-8 w-8 text-brand-500" /><p className="mt-4 text-slate-500">Preparing…</p></div></Overlay>
      )}
    </div>
  );
};

const Overlay: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="absolute inset-0 z-[60] flex items-center justify-center bg-slate-900/40 backdrop-blur-md p-6 animate-fade-in">
    <Card className="p-8 sm:p-10 animate-fade-up">{children}</Card>
  </div>
);

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full h-screen px-6">{children}</div>
);
