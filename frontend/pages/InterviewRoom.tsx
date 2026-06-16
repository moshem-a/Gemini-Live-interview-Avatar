import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { AvatarDisplay, avatarPosterSrc } from '../components/AvatarDisplay';
import { UserWebCamDisplay } from '../components/UserWebCamDisplay';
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
        <div className="text-center">
          <p className="text-red-500 mb-4">{fatal}</p>
          <button onClick={() => navigate(`/i/${token}`)} className="text-blue-600 underline">Back</button>
        </div>
      </Centered>
    );
  }

  return (
    <div className="relative flex w-full h-screen overflow-hidden bg-gray-50 dark:bg-gray-950">
      <div className="relative flex-1 flex flex-col items-center justify-center gap-4 py-8">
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
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsMuted((m) => !m)}
              className={`px-4 py-2 rounded-full text-sm font-medium border transition-colors ${
                isMuted
                  ? 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 border-red-300'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700'
              }`}
            >
              {isMuted ? 'Unmute' : 'Mute'}
            </button>
            <button
              onClick={endInterview}
              className="px-5 py-2 rounded-full text-sm font-bold bg-red-500 hover:bg-red-600 text-white shadow-md transition-colors"
            >
              End Interview
            </button>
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
            <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2">You're all set</h2>
            <p className="text-gray-500 dark:text-gray-400 mb-6">
              When you click start, the interviewer will greet you and begin. Speak naturally —
              answer out loud, just like a real interview.
            </p>
            <button
              onClick={beginInterview}
              className="px-8 py-3 rounded-full bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-lg transition-colors"
            >
              Start Interview
            </button>
          </div>
        </Overlay>
      )}

      {phase === 'submitting' && (
        <Overlay>
          <div className="text-center">
            <Spinner />
            <p className="mt-4 text-gray-700 dark:text-gray-200 font-medium">Submitting your interview…</p>
            {progress > 0 && progress < 1 && (
              <p className="mt-1 text-sm text-gray-400">{Math.round(progress * 100)}%</p>
            )}
          </div>
        </Overlay>
      )}

      {phase === 'preparing' && (
        <Overlay><div className="text-center"><Spinner /><p className="mt-4 text-gray-500">Preparing…</p></div></Overlay>
      )}
    </div>
  );
};

const Overlay: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-6">
    <div className="rounded-3xl bg-white dark:bg-gray-900 shadow-2xl p-8">{children}</div>
  </div>
);

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-center justify-center w-full h-screen bg-gray-50 dark:bg-gray-950 px-6">{children}</div>
);

const Spinner: React.FC = () => (
  <svg className="animate-spin mx-auto h-8 w-8 text-blue-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
  </svg>
);
