import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { AvatarDisplay, avatarPosterSrc } from '../components/AvatarDisplay';
import { UserWebCamDisplay } from '../components/UserWebCamDisplay';
import { Button, Card, Spinner } from '../components/ui';
import { useMediaDevices } from '../hooks/useMediaDevices';
import { useLiveSession } from '../hooks/useLiveSession';
import { CompositeRecorder } from '../services/recorder';
import { uploadRecording } from '../services/storageUpload';
import { finalizeSession as finalizeSessionApi } from '../services/api';
import { buildLiveConfig, resolveAssets, type LiveConfig } from '../services/configMapper';
import { useAuth } from '../lib/auth';
import {
  getPublishedInterview, createSession, finalizeSessionDoc, newId,
} from '../services/db';
import type {
  PublishedInterview, TimedEvent, TranscriptEntry, Session,
} from '../types/interview';

type Phase = 'preparing' | 'ready' | 'live' | 'submitting' | 'error';

export const InterviewRoom: React.FC = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { ensureAnonymous } = useAuth();

  const chosenLanguage = (location.state as { language?: string } | null)?.language;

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

  // Load interview + resolve assets + build config.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const user = await ensureAnonymous();
        candidateUidRef.current = user.uid;
        const pub = await getPublishedInterview(token);
        if (!pub || pub.status !== 'active' || (pub.expiresAt && Date.now() > pub.expiresAt)) {
          throw new Error('This interview link is no longer available.');
        }
        const language = chosenLanguage && pub.allowedLanguages.includes(chosenLanguage)
          ? chosenLanguage : pub.defaultLanguage;
        languageRef.current = language;
        const assets = await resolveAssets(pub);
        if (!active) return;
        setInterview(pub);
        setLiveConfig(buildLiveConfig(pub, language, assets));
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
      await recorder.start();
    } catch (e: any) {
      setFatal(e?.message || 'Could not start the interview.');
      setPhase('error');
    }
  }, [interview, liveConfig, token, connect, selectedDeviceId, getMediaGraph, videoRef, captureCamera, poster]);

  const endInterview = useCallback(async () => {
    if (phase !== 'live') return;
    setPhase('submitting');
    try {
      disconnect();
      const recorder = recorderRef.current;
      let recordingMeta: Session['recording'] | undefined;
      const transcript: TranscriptEntry[] = chatHistory.map((m) => ({
        role: m.role, text: m.text, offsetMs: m.offsetMs ?? 0,
      }));

      if (recorder) {
        const { blob, durationMs, events, mimeType } = await recorder.stop();
        const allEvents = [...eventsRef.current, ...events.filter(
          (e) => !eventsRef.current.some((x) => x.offsetMs === e.offsetMs && x.type === e.type),
        )].sort((a, b) => a.offsetMs - b.offsetMs);
        const storagePath = await uploadRecording(token, sessionIdRef.current, blob, setProgress);
        recordingMeta = { storagePath, durationMs, mimeType, events: allEvents };
      }

      if (recordingMeta) {
        await finalizeSessionDoc(sessionIdRef.current, recordingMeta, transcript);
      }

      // Kick off server-side evaluation (best-effort; candidate sees no result).
      try {
        const idToken = await (await ensureAnonymous()).getIdToken();
        await finalizeSessionApi(sessionIdRef.current, idToken);
      } catch (err) {
        console.warn('Evaluation trigger failed (will be retried by interviewer):', err);
      }

      navigate(`/i/${token}/done`, { replace: true });
    } catch (e: any) {
      setFatal(e?.message || 'Failed to submit your interview.');
      setPhase('error');
    }
  }, [phase, disconnect, chatHistory, token, navigate, ensureAnonymous]);

  // Clean up on unmount.
  useEffect(() => () => { try { disconnect(); } catch { /* ignore */ } }, [disconnect]);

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
