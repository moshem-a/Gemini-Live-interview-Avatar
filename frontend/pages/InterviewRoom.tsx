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
import { type LiveConfig } from '../services/configMapper';
import { prewarmInterview } from '../services/prewarm';
import { useAuth } from '../lib/auth';
import { createSession, finalizeSessionDoc, newId, updateSessionProgress } from '../services/db';
import type {
  PublishedInterview, TimedEvent, TranscriptEntry, Session,
} from '../types/interview';
import type { ChatMessage } from '../types';

type Phase = 'preparing' | 'ready' | 'live' | 'submitting' | 'error';

export const InterviewRoom: React.FC = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { ensureAnonymous } = useAuth();

  const navState = (location.state as { language?: string; name?: string; email?: string } | null);
  const chosenLanguage = navState?.language;
  const candidateName = navState?.name?.trim() || '';
  const candidateEmail = navState?.email?.trim().toLowerCase() || '';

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

  const webcamVideoRef = useRef<HTMLVideoElement>(null);
  const captureCamera = !!interview?.captureCandidateCamera;

  const { selectedDeviceId, selectedVideoDeviceId } = useMediaDevices();

  const nowMs = useCallback(() => recorderRef.current?.elapsedMs() ?? 0, []);
  const onEvent = useCallback((type: TimedEvent['type'], offsetMs: number) => {
    eventsRef.current.push({ offsetMs, type });
  }, []);

  const [isMuted, setIsMuted] = useState(false);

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
    kickoffMessage:
      'The candidate has just joined and is ready. Greet them warmly, briefly introduce ' +
      'yourself as the interviewer, and ask your first question now.',
  });

  const poster = useMemo(() => (interview ? avatarPosterSrc(interview.avatar) : '/defaults/avatar.jpg'), [interview]);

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
        recording: {
          partPathPrefix: partPathPrefix(token, sessionIdRef.current),
          parts: partsCounterRef.current,
          format: 'chunked',
          mimeType,
          events: eventsRef.current,
        },
      });
    } catch (e) {
      console.warn('[interview] progress write failed', e);
    }
  }, [token]);

  // Reuse the prewarm started on "Continue" (assets/config already loading).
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
        setInterview(warm.interview);
        setLiveConfig(warm.liveConfig);
        setPhase('ready');
      } catch (e: any) {
        if (active) { setFatal(e?.message || 'Failed to prepare the interview.'); setPhase('error'); }
      }
    })();
    return () => { active = false; };
  }, [token, chosenLanguage, ensureAnonymous]);

  const beginInterview = useCallback(async () => {
    if (startedRef.current || !interview || !liveConfig) return;
    startedRef.current = true;
    try {
      // Create the session document up front (status: in_progress).
      const sessionId = newId('s');
      sessionIdRef.current = sessionId;
      const session: Session = {
        id: sessionId,
        token,
        templateId: interview.templateId,
        ownerUid: interview.ownerUid,
        candidateUid: candidateUidRef.current,
        candidateName,
        candidateEmail,
        candidateLanguage: languageRef.current,
        status: 'in_progress',
        transcript: [],
        createdAt: Date.now(),
      };
      await createSession(session);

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
            await uploadRecordingPart(token, sessionIdRef.current, index, chunk);
            // Fire (throttled) session-doc progress after each successful part.
            writeProgress().catch(() => {});
          } catch (err) {
            console.warn('[interview] part upload failed', index, err);
          }
        })();
        partsInFlightRef.current.push(uploadPromise);
      };

      await recorder.start();
    } catch (e: any) {
      setFatal(e?.message || 'Could not start the interview.');
      setPhase('error');
    }
  }, [interview, liveConfig, token, connect, selectedDeviceId, getMediaGraph, videoRef, captureCamera, poster]);

  const endInterview = useCallback(async () => {
    if (phase !== 'live') return;
    if (finalizingKickedOffRef.current) return;
    finalizingKickedOffRef.current = true;
    setPhase('submitting');
    try {
      disconnect();
      const recorder = recorderRef.current;
      const transcript: TranscriptEntry[] = chatHistoryRef.current.map((m) => ({
        role: m.role, text: m.text, offsetMs: m.offsetMs ?? 0,
      }));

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
        recordingMeta = {
          durationMs,
          mimeType,
          events: allEvents,
          format: 'chunked',
          parts: partsCounterRef.current,
          partPathPrefix: partPathPrefix(token, sessionIdRef.current),
        };
      }

      if (recordingMeta) {
        await finalizeSessionDoc(sessionIdRef.current, recordingMeta, transcript);
      }

      // Server-side compose + evaluate. Best-effort — the interviewer's
      // "Finalize now" button in ResultsView is a safety net.
      try {
        const idToken = idTokenRef.current || await (await ensureAnonymous()).getIdToken();
        await finalizeSessionApi(sessionIdRef.current, idToken);
      } catch (err) {
        console.warn('Evaluation trigger failed (will be retried by interviewer):', err);
      }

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
   * Tab-close safety net. If the candidate closes the tab before hitting
   * "End interview", we fire a small sendBeacon to /kickoff-finalize so the
   * server composes whatever parts made it to Cloud Storage and runs the
   * evaluation. `pagehide` fires more reliably than `beforeunload` on
   * mobile/Chrome; `visibilitychange → hidden` is a backup.
   *
   * The handler is idempotent (`finalizingKickedOffRef`).
   */
  useEffect(() => {
    if (phase !== 'live') return;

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

    const onPageHide = () => fireBeacon();
    const onVisibility = () => { if (document.visibilityState === 'hidden') fireBeacon(); };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [phase]);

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
            <div className="mx-auto mb-4 h-14 w-14 rounded-2xl overflow-hidden ring-1 ring-black/5 shadow-glow animate-float">
              <img src={poster} alt="" className="w-full h-full object-cover" />
            </div>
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
