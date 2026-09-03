import { useState, useRef, useCallback, useEffect } from 'react';
import { GoogleGenAI, LiveServerMessage } from '@google/genai';
import { decode, createBlob } from '../services/audioUtils';
import { ChatMessage } from '../types';
import type { LiveConfig } from '../services/configMapper';
import type { TimedEvent } from '../types/interview';

export interface MediaGraph {
  /** AudioContext driving avatar output (24kHz). */
  outputCtx: AudioContext;
  /** MediaStream carrying the avatar's output audio (tapped from the graph). */
  avatarAudioStream: MediaStream | null;
  /** Candidate microphone stream. */
  micStream: MediaStream | null;
}

export interface UseLiveSessionOptions {
  /** Resolved live config (avatar/voice/language/system instruction). */
  liveConfig: LiveConfig | null;
  selectedAudioOutputId: string;
  isMuted: boolean;
  isVideoEnabled: boolean;
  webcamVideoRef: React.RefObject<HTMLVideoElement | null>;
  /** Returns the current recording-clock offset in ms (default: performance.now). */
  nowMs?: () => number;
  /** Fired on session lifecycle moments, stamped by the caller against nowMs. */
  onEvent?: (type: TimedEvent['type'], offsetMs: number) => void;
  /** Sent once after setup so the interviewer greets first (avatar speaks first). */
  kickoffMessage?: string;
}

export const useLiveSession = ({
  liveConfig,
  selectedAudioOutputId,
  isMuted,
  isVideoEnabled,
  webcamVideoRef,
  nowMs,
  onEvent,
  kickoffMessage,
}: UseLiveSessionOptions) => {
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isSetupComplete, setIsSetupComplete] = useState<boolean>(false);
  const [isWaitingForVideo, setIsWaitingForVideo] = useState<boolean>(false);
  const [hasVideo, setHasVideo] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [liveInput, setLiveInput] = useState<string>('');
  const [liveOutput, setLiveOutput] = useState<string>('');
  const [agentTalking, setAgentTalking] = useState<boolean>(false);

  const [debugStats, setDebugStats] = useState({
    buffered: 0,
    droppedFrames: 0,
    duration: 0,
    latency: 0,
  });

  const isSetupCompleteRef = useRef<boolean>(false);
  const agentTalkingRef = useRef<boolean>(false);
  const currentInputTextRef = useRef<string>('');
  const currentOutputTextRef = useRef<string>('');

  // Recording clock + event emitter (kept in refs so callbacks stay stable).
  const nowMsRef = useRef<() => number>(nowMs || (() => performance.now()));
  const onEventRef = useRef<UseLiveSessionOptions['onEvent']>(onEvent);
  useEffect(() => { nowMsRef.current = nowMs || (() => performance.now()); }, [nowMs]);
  useEffect(() => { onEventRef.current = onEvent; }, [onEvent]);
  const emit = useCallback((type: TimedEvent['type']) => {
    onEventRef.current?.(type, nowMsRef.current());
  }, []);
  const kickoffRef = useRef<string | undefined>(kickoffMessage);
  useEffect(() => { kickoffRef.current = kickoffMessage; }, [kickoffMessage]);

  const sessionPromiseRef = useRef<Promise<any> | null>(null);
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const outputNodeRef = useRef<GainNode | null>(null);
  const videoSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const videoAnalyserRef = useRef<AnalyserNode | null>(null);
  const recordTapRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  // Voice-only (no-avatar) audio playback scheduling.
  const nextAudioTimeRef = useRef<number>(0);
  const audioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const streamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const mediaSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const frameIntervalRef = useRef<number | null>(null);

  // Latency Tracking Refs
  const lastUserSpeechTimeRef = useRef<number>(0);
  const userHasSpokenForNextTurnRef = useRef<boolean>(false);
  const trackingAvatarAudioRef = useRef<boolean>(false);
  const avatarAudioStartPlayheadRef = useRef<number | null>(null);
  const avatarAudioStartPlayheadSystemTimeRef = useRef<number | null>(null);
  const latencyRef = useRef<number>(0);
  // Guards the audio-ducked catch-up seek so we don't re-trigger it every frame.
  const catchUpSeekingRef = useRef<boolean>(false);

  // Video Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mseRef = useRef<MediaSource | null>(null);
  const sourceBufferRef = useRef<SourceBuffer | null>(null);
  const videoQueueRef = useRef<ArrayBuffer[]>([]);
  const cachedInitSegmentRef = useRef<ArrayBuffer | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const videoErrorListenerAddedRef = useRef<boolean>(false);

  useEffect(() => {
    agentTalkingRef.current = agentTalking;
  }, [agentTalking]);

  // Initialize Output AudioContext (+ recording tap)
  useEffect(() => {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    outputAudioContextRef.current = ctx;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    outputNodeRef.current = gain;

    // Parallel tap for recording the avatar's output audio. This does NOT
    // replace the speaker path; it runs alongside it.
    try {
      const tap = ctx.createMediaStreamDestination();
      gain.connect(tap);
      recordTapRef.current = tap;
    } catch (e) {
      // Recording tap is optional; ignore if unsupported.
    }

    if (videoRef.current) {
      try {
        // A media element may have exactly ONE MediaElementAudioSourceNode.
        videoSourceRef.current = ctx.createMediaElementSource(videoRef.current);
        videoAnalyserRef.current = ctx.createAnalyser();
        videoAnalyserRef.current.fftSize = 2048;
        videoSourceRef.current.connect(videoAnalyserRef.current);
        videoAnalyserRef.current.connect(gain);
      } catch (e) {
        setError("Failed to create media element source");
      }
    }

    return () => {
      ctx.close();
    };
  }, []);

  // Apply selected audio output device
  useEffect(() => {
    const applyAudioOutput = async () => {
      if (!selectedAudioOutputId) return;

      if (videoRef.current && typeof (videoRef.current as any).setSinkId === 'function') {
        try {
          await (videoRef.current as any).setSinkId(selectedAudioOutputId);
        } catch (e) {
          setError("Failed to set video sink");
        }
      }

      if (outputAudioContextRef.current && typeof (outputAudioContextRef.current as any).setSinkId === 'function') {
        try {
          await (outputAudioContextRef.current as any).setSinkId(selectedAudioOutputId);
        } catch (e) {
          setError("Failed to set audio context sink");
        }
      }
    };

    applyAudioOutput();
  }, [selectedAudioOutputId, isConnected]);

  // Apply mute state
  useEffect(() => {
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach(track => {
        track.enabled = !isMuted;
      });
    }
  }, [isMuted]);

  // Video Streaming Effect
  useEffect(() => {
    if (isConnected && isVideoEnabled) {
      const canvasEl = document.createElement('canvas');
      const ctx = canvasEl.getContext('2d');

      frameIntervalRef.current = window.setInterval(() => {
        if (!isSetupCompleteRef.current) return; // Gate video sending until setup is complete
        if (!webcamVideoRef.current || !sessionPromiseRef.current) return;
        const videoEl = webcamVideoRef.current;

        if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          let width = videoEl.videoWidth;
          let height = videoEl.videoHeight;
          const maxDim = 768;

          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }

          canvasEl.width = width;
          canvasEl.height = height;
          ctx?.drawImage(videoEl, 0, 0, width, height);

          canvasEl.toBlob(
            (blob) => {
              if (blob) {
                const reader = new FileReader();
                reader.onloadend = () => {
                  const frame = (reader.result as string).split(',')[1];
                  if (sessionPromiseRef.current) {
                    sessionPromiseRef.current.then((session) => {
                      try {
                        session.sendRealtimeInput({
                          video: {
                            data: frame,
                            mimeType: 'image/jpeg'
                          }
                        });
                      } catch (e) {
                        console.error("Failed to send video frame", e);
                      }
                    });
                  }
                };
                reader.readAsDataURL(blob);
              }
            },
            'image/jpeg',
            0.8
          );
        }
      }, 1000);
    }

    return () => {
      if (frameIntervalRef.current) {
        window.clearInterval(frameIntervalRef.current);
        frameIntervalRef.current = null;
      }
    };
  }, [isConnected, isVideoEnabled, webcamVideoRef]);

  const initMediaSource = useCallback(() => {
    const videoElement = videoRef.current;
    if (!videoElement) return;
    if (!window.MediaSource) {
      setError("MediaSource API not supported.");
      return;
    }
    if (mseRef.current) return;

    const mediaSource = new MediaSource();
    mseRef.current = mediaSource;
    videoElement.src = URL.createObjectURL(mediaSource);

    if (!videoErrorListenerAddedRef.current) {
      videoElement.addEventListener("error", (e) => {
        if (!mseRef.current) return;
        mseRef.current = null;
        sourceBufferRef.current = null;
        videoQueueRef.current = [];
        setError("Video playback error.");
      });
      videoErrorListenerAddedRef.current = true;
    }

    mediaSource.addEventListener("sourceopen", () => {
      try {
        let sourceBuffer = sourceBufferRef.current;
        if (!sourceBuffer) {
          const type = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
          if (MediaSource.isTypeSupported(type)) {
            sourceBuffer = mediaSource.addSourceBuffer(type);
          } else {
            sourceBuffer = mediaSource.addSourceBuffer("video/mp4");
          }
          sourceBuffer.mode = "sequence";
          sourceBufferRef.current = sourceBuffer;

          const cachedInitSegment = cachedInitSegmentRef.current;
          if (cachedInitSegment && videoQueueRef.current[0] !== cachedInitSegment) {
            videoQueueRef.current.unshift(cachedInitSegment);
          }
        }

        const currentSourceBuffer = sourceBufferRef.current;
        if (!currentSourceBuffer) {
          return;
        }

        if (videoQueueRef.current.length > 0 && !currentSourceBuffer.updating) {
          const chunk = videoQueueRef.current.shift();
          if (chunk) {
            try {
              currentSourceBuffer.appendBuffer(chunk);
            } catch (e) {
              setError("Error setting video stream");
            }
          }
        }

        currentSourceBuffer.addEventListener("updateend", () => {
          const sb = sourceBufferRef.current;
          const ms = mseRef.current;
          if (!sb || !ms) return;

          if (videoElement.paused) {
            videoElement.play().catch((e) => {
              setError("Error playing video");
            });
          }

          if (ms.readyState === 'open' && videoElement.buffered.length > 0) {
            try {
              const end = videoElement.buffered.end(videoElement.buffered.length - 1);
              ms.setLiveSeekableRange(0, end);
            } catch (e) {
              // Ignore
            }
          }

          // --- Explicitly remove unneeded data from the buffer ---
          // We keep 5 seconds of history to prevent playback stalls, but aggressively remove older data.
          if (!sb.updating && videoElement.currentTime > 6) {
            try {
              if (videoElement.buffered.length > 0) {
                const start = videoElement.buffered.start(0);
                const endToRemove = videoElement.currentTime - 5;
                if (endToRemove > start) {
                  sb.remove(start, endToRemove);
                  return;
                }
              }
            } catch (e) {
              // Ignore
            }
          }

          if (videoQueueRef.current.length > 0 && !sb.updating) {
            const chunk = videoQueueRef.current.shift();
            if (chunk) {
              try {
                sb.appendBuffer(chunk);
              } catch (e) {
                setError("Error setting video stream");
              }
            }
          }
        });
      } catch (e: any) {
        setError('Failed to initialize video stream.');
      }
    });
  }, []);

  const monitoringLoop = useCallback(() => {
    if (videoRef.current) {
      const video = videoRef.current;

      // --- Latency Check ---
      // Check if we are tracking 3 seconds of audible video playback
      if (trackingAvatarAudioRef.current && videoAnalyserRef.current) {
        if (avatarAudioStartPlayheadRef.current === null) {
          const dataArray = new Float32Array(videoAnalyserRef.current.fftSize);
          videoAnalyserRef.current.getFloatTimeDomainData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i] * dataArray[i];
          }
          const rms = Math.sqrt(sum / dataArray.length);

          if (rms > 0.02) {
            avatarAudioStartPlayheadRef.current = video.currentTime;
            avatarAudioStartPlayheadSystemTimeRef.current = performance.now();
          }
        } else if (video.currentTime - avatarAudioStartPlayheadRef.current >= 3) {
          if (avatarAudioStartPlayheadSystemTimeRef.current !== null && lastUserSpeechTimeRef.current > 0) {
            latencyRef.current = avatarAudioStartPlayheadSystemTimeRef.current - lastUserSpeechTimeRef.current;
          }
          trackingAvatarAudioRef.current = false;
          avatarAudioStartPlayheadRef.current = null;
          avatarAudioStartPlayheadSystemTimeRef.current = null;
        }
      }

      // --- Adaptive buffer management based on agent talking state ---
      if (video.readyState >= 2 && !video.paused && video.buffered.length > 0) {
        const bufferedEnd = video.buffered.end(video.buffered.length - 1);
        const bufferAhead = bufferedEnd - video.currentTime;

        if (agentTalkingRef.current) {
          video.playbackRate = 1.0;
        } else {
          if (bufferAhead > 2.0) {
            // Jumping the playhead forward ~2s in a live MSE stream produces an
            // audible pop/"bash" right as a sentence ends. Duck the shared
            // output gain across the seek to mask the discontinuity, then ramp
            // back. Guarded so it fires once per catch-up, not every frame.
            if (!catchUpSeekingRef.current) {
              catchUpSeekingRef.current = true;
              const target = bufferedEnd - 0.05;
              const g = outputNodeRef.current;
              const actx = outputAudioContextRef.current;
              if (g && actx) {
                const t = actx.currentTime;
                g.gain.cancelScheduledValues(t);
                g.gain.setValueAtTime(g.gain.value, t);
                g.gain.linearRampToValueAtTime(0.0001, t + 0.02);
                setTimeout(() => {
                  try { video.currentTime = target; video.playbackRate = 1.0; } catch { /* ignore */ }
                  const g2 = outputNodeRef.current;
                  const actx2 = outputAudioContextRef.current;
                  if (g2 && actx2) {
                    const t2 = actx2.currentTime;
                    g2.gain.cancelScheduledValues(t2);
                    g2.gain.setValueAtTime(g2.gain.value, t2);
                    g2.gain.linearRampToValueAtTime(1.0, t2 + 0.06);
                  }
                  catchUpSeekingRef.current = false;
                }, 25);
              } else {
                video.currentTime = target;
                video.playbackRate = 1.0;
                catchUpSeekingRef.current = false;
              }
            }
          } else if (bufferAhead > 0.4) {
            video.playbackRate = Math.min(1.2, 1.0 + bufferAhead * 2);
          } else {
            video.playbackRate = 1.0;
          }
        }
      }

      // Update debug stats
      let buffered = 0;
      let duration = video.duration;

      if (video.buffered.length > 0) {
        const bufferedEnd = video.buffered.end(video.buffered.length - 1);
        buffered = bufferedEnd - video.currentTime;
        if (isNaN(duration) || !isFinite(duration)) {
          duration = bufferedEnd;
        }
      } else if (isNaN(duration) || !isFinite(duration)) {
        duration = 0;
      }

      let droppedFrames = 0;
      if (typeof (video as any).getVideoPlaybackQuality === 'function') {
        droppedFrames = (video as any).getVideoPlaybackQuality().droppedVideoFrames;
      }
      setDebugStats({
        buffered: Math.max(0, buffered),
        droppedFrames,
        duration: duration,
        latency: latencyRef.current,
      });
    }
    animationFrameRef.current = requestAnimationFrame(monitoringLoop);
  }, []);

  // --- Voice-only audio playback (when responseModalities = AUDIO) ---
  const playAudioChunk = useCallback((uint8: Uint8Array, sampleRate: number) => {
    const ctx = outputAudioContextRef.current;
    const gain = outputNodeRef.current;
    if (!ctx || !gain) return;
    // PCM16 little-endian -> Float32 mono AudioBuffer.
    const int16 = new Int16Array(uint8.buffer, uint8.byteOffset, Math.floor(uint8.byteLength / 2));
    const buffer = ctx.createBuffer(1, int16.length, sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < int16.length; i++) channel[i] = int16[i] / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(gain); // gain -> destination (+ recording tap)
    const startAt = Math.max(ctx.currentTime, nextAudioTimeRef.current);
    src.start(startAt);
    nextAudioTimeRef.current = startAt + buffer.duration;
    audioSourcesRef.current.add(src);
    src.onended = () => audioSourcesRef.current.delete(src);
  }, []);

  const stopScheduledAudio = useCallback(() => {
    const ctx = outputAudioContextRef.current;
    const g = outputNodeRef.current;
    const sources = Array.from(audioSourcesRef.current);
    audioSourcesRef.current.clear();
    nextAudioTimeRef.current = 0;
    // Hard-stopping a buffer mid-waveform clicks. Duck the output gain to ~0
    // over ~15ms, stop the sources under cover of silence, then restore the
    // gain so the next turn's audio comes in cleanly.
    if (ctx && g && sources.length) {
      const t = ctx.currentTime;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0.0001, t + 0.015);
      setTimeout(() => {
        sources.forEach((s) => { try { s.stop(); } catch { /* ignore */ } });
        const g2 = outputNodeRef.current;
        const ctx2 = outputAudioContextRef.current;
        if (g2 && ctx2) {
          const t2 = ctx2.currentTime;
          g2.gain.cancelScheduledValues(t2);
          g2.gain.setValueAtTime(0.0001, t2);
          g2.gain.linearRampToValueAtTime(1.0, t2 + 0.02);
        }
      }, 20);
    } else {
      sources.forEach((s) => { try { s.stop(); } catch { /* ignore */ } });
    }
  }, []);

  const disconnect = useCallback(() => {
    setIsConnected(false);
    setIsConnecting(false);
    setIsSetupComplete(false);
    isSetupCompleteRef.current = false;
    setIsWaitingForVideo(false);
    setHasVideo(false);

    userHasSpokenForNextTurnRef.current = false;
    trackingAvatarAudioRef.current = false;
    avatarAudioStartPlayheadRef.current = null;
    avatarAudioStartPlayheadSystemTimeRef.current = null;
    latencyRef.current = 0;
    setDebugStats({
      buffered: 0,
      droppedFrames: 0,
      duration: 0,
      latency: 0,
    });

    if (sessionPromiseRef.current) {
      sessionPromiseRef.current.then(session => {
        try {
          session.close();
        } catch (e) {
          setError("Failed to close session");
        }
      });
      sessionPromiseRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }

    if (scriptProcessorRef.current) {
      scriptProcessorRef.current.disconnect();
      scriptProcessorRef.current = null;
    }

    if (mediaSourceRef.current) {
      mediaSourceRef.current.disconnect();
      mediaSourceRef.current = null;
    }

    if (inputAudioContextRef.current) {
      inputAudioContextRef.current.close();
      inputAudioContextRef.current = null;
    }

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }

    stopScheduledAudio();

    videoQueueRef.current = [];
    cachedInitSegmentRef.current = null;
    if (mseRef.current && mseRef.current.readyState === 'open') {
      try {
        mseRef.current.endOfStream();
      } catch (e) { setError("Failed to end stream") }
    }
    if (videoRef.current) {
      videoRef.current.pause();
      if (videoRef.current.src && videoRef.current.src.startsWith('blob:')) {
        URL.revokeObjectURL(videoRef.current.src);
      }
      videoRef.current.removeAttribute('src');
      videoRef.current.load();
    }
    sourceBufferRef.current = null;
    mseRef.current = null;
  }, []);

  const connect = useCallback(async (deviceId: string) => {
    if (isConnected || isConnecting) return;
    if (!liveConfig) {
      setError('Interview is not configured yet.');
      return;
    }

    const audioMode = !(liveConfig.responseModalities || []).includes('VIDEO');
    nextAudioTimeRef.current = 0;

    setIsConnecting(true);
    setIsSetupComplete(false);
    isSetupCompleteRef.current = false;
    setIsWaitingForVideo(true);
    setError(null);
    setHasVideo(false);

    setChatHistory([]);
    setLiveInput('');
    setLiveOutput('');
    currentInputTextRef.current = '';
    currentOutputTextRef.current = '';

    userHasSpokenForNextTurnRef.current = false;
    trackingAvatarAudioRef.current = false;
    avatarAudioStartPlayheadRef.current = null;
    avatarAudioStartPlayheadSystemTimeRef.current = null;
    latencyRef.current = 0;

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY, vertexai: true });
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true
      });

      stream.getAudioTracks().forEach(track => track.enabled = !isMuted);
      streamRef.current = stream;

      const inputAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      inputAudioContextRef.current = inputAudioContext;

      if (outputAudioContextRef.current?.state === 'suspended') {
        await outputAudioContextRef.current.resume();
      }

      videoQueueRef.current = [];
      cachedInitSegmentRef.current = null;

      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      monitoringLoop();

      const startAudioInput = () => {
        if (scriptProcessorRef.current || !inputAudioContextRef.current || !streamRef.current) return;

        const source = inputAudioContextRef.current.createMediaStreamSource(streamRef.current);
        const scriptProcessor = inputAudioContextRef.current.createScriptProcessor(4096, 1, 1);

        scriptProcessor.onaudioprocess = (audioProcessingEvent) => {
          if (!isSetupCompleteRef.current) return; // Gate audio sending until setup is complete

          const inputData = audioProcessingEvent.inputBuffer.getChannelData(0);

          let sum = 0;
          for (let i = 0; i < inputData.length; i++) {
            sum += inputData[i] * inputData[i];
          }
          const rms = Math.sqrt(sum / inputData.length);
          if (rms > 0.01) {
            if (!userHasSpokenForNextTurnRef.current) emit('user_speech');
            lastUserSpeechTimeRef.current = performance.now();
            userHasSpokenForNextTurnRef.current = true;
          }

          const pcmBlob = createBlob(inputData);
          if (sessionPromiseRef.current) {
            sessionPromiseRef.current.then((session) => {
              session.sendRealtimeInput({ media: pcmBlob });
            });
          }
        };

        source.connect(scriptProcessor);
        scriptProcessor.connect(inputAudioContextRef.current.destination);

        mediaSourceRef.current = source;
        scriptProcessorRef.current = scriptProcessor;
      };

      const sessionPromise = ai.live.connect({
        model: liveConfig.model,
        callbacks: {
          onopen: () => {
            setIsConnected(true);
            // Do not set isConnecting to false here, wait for setupComplete
            startAudioInput();
          },
          onmessage: async (message: LiveServerMessage) => {
            if (message.setupComplete) {
              setIsSetupComplete(true);
              isSetupCompleteRef.current = true;
              setIsConnecting(false); // Setup is complete, no longer connecting
              if (audioMode) setIsWaitingForVideo(false); // no video to wait for
              emit('setup_complete');
              // Trigger the interviewer to greet first (the model otherwise waits
              // for the candidate to speak). Not added to the visible transcript.
              if (kickoffRef.current && sessionPromiseRef.current) {
                const kickoff = kickoffRef.current;
                sessionPromiseRef.current.then((session) => {
                  try { session.sendRealtimeInput({ text: kickoff }); } catch (e) { /* ignore */ }
                });
              }
            }

            if (message.serverContent?.outputTranscription) {
              // Mark agent as talking on the first output transcription chunk of a turn
              if (currentOutputTextRef.current === '') {
                setAgentTalking(true);
                emit('agent_start');
              }
              currentOutputTextRef.current += message.serverContent.outputTranscription.text;
              setLiveOutput(currentOutputTextRef.current);
            }

            if (message.serverContent?.inputTranscription) {
              currentInputTextRef.current += message.serverContent.inputTranscription.text;
              setLiveInput(currentInputTextRef.current);
            }

            const flushTranscriptions = () => {
              const inputText = currentInputTextRef.current.trim();
              const outputText = currentOutputTextRef.current.trim();
              const offsetMs = nowMsRef.current();

              if (inputText || outputText) {
                setChatHistory(prev => {
                  const newHistory = [...prev];
                  if (inputText) {
                    newHistory.push({
                      id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                      role: 'user',
                      text: inputText,
                      isFinal: true,
                      offsetMs,
                    });
                  }
                  if (outputText) {
                    newHistory.push({
                      id: `model-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                      role: 'model',
                      text: outputText,
                      isFinal: true,
                      offsetMs,
                    });
                  }
                  return newHistory;
                });

                if (inputText) {
                  currentInputTextRef.current = '';
                  setLiveInput('');
                }
                if (outputText) {
                  currentOutputTextRef.current = '';
                  setLiveOutput('');
                }
              }
            };

            if (message.serverContent?.interrupted || message.serverContent?.turnComplete) {
              flushTranscriptions();
              setAgentTalking(false);
              if (audioMode && message.serverContent?.interrupted) stopScheduledAudio();
              emit(message.serverContent?.interrupted ? 'interrupted' : 'turn_boundary');
            }

            const parts = message.serverContent?.modelTurn?.parts;
            if (parts) {
              for (const part of parts) {
                if (part.inlineData) {
                  const mimeType = part.inlineData.mimeType;
                  const base64Data = part.inlineData.data;

                  // Voice-only mode: play streamed PCM audio.
                  if (audioMode && mimeType && base64Data && mimeType.startsWith('audio/')) {
                    const rateMatch = /rate=(\d+)/.exec(mimeType);
                    const rate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
                    playAudioChunk(decode(base64Data), rate);
                    continue;
                  }

                  if (mimeType && base64Data && mimeType.startsWith('video/mp4')) {
                    if (userHasSpokenForNextTurnRef.current) {
                      trackingAvatarAudioRef.current = true;
                      userHasSpokenForNextTurnRef.current = false;
                      avatarAudioStartPlayheadRef.current = null;
                      avatarAudioStartPlayheadSystemTimeRef.current = null;
                    }

                    setHasVideo(true);
                    setIsWaitingForVideo(false);
                    initMediaSource();

                    const uint8Array = decode(base64Data);
                    const arrayBuffer = uint8Array.buffer.slice(uint8Array.byteOffset, uint8Array.byteOffset + uint8Array.byteLength) as ArrayBuffer;

                    if (!cachedInitSegmentRef.current) {
                      cachedInitSegmentRef.current = arrayBuffer;
                    }

                    const sourceBuffer = sourceBufferRef.current;
                    if (sourceBuffer && !sourceBuffer.updating && videoQueueRef.current.length === 0) {
                      try {
                        sourceBuffer.appendBuffer(arrayBuffer);
                      } catch (e: any) {
                        if (e.name === "InvalidStateError") {
                          mseRef.current = null;
                          sourceBufferRef.current = null;
                          videoQueueRef.current = [];
                          setError("MediaSource Invalid State");
                        } else {
                          videoQueueRef.current.push(arrayBuffer);
                        }
                      }
                    } else {
                      videoQueueRef.current.push(arrayBuffer);
                    }
                  }
                }
              }
            }
          },
          onerror: (e: ErrorEvent) => {
            setError('A connection error occurred.');
            disconnect();
          },
          onclose: (e: CloseEvent) => {
            disconnect();
          },
        },
        config: {
          ...(liveConfig.avatarConfig ? { avatarConfig: liveConfig.avatarConfig } : {}),
          speechConfig: liveConfig.speechConfig,
          responseModalities: liveConfig.responseModalities as any,
          systemInstruction: liveConfig.systemInstruction,
          inputAudioTranscription: liveConfig.inputAudioTranscription,
          outputAudioTranscription: liveConfig.outputAudioTranscription,
          realtimeInputConfig: liveConfig.realtimeInputConfig,
        } as any,
      });

      sessionPromiseRef.current = sessionPromise;
    } catch (err) {
      disconnect();
    }
  }, [isConnected, isConnecting, disconnect, initMediaSource, monitoringLoop, isMuted, liveConfig, emit, playAudioChunk, stopScheduledAudio]);

  const switchMicrophone = useCallback(async (deviceId: string) => {
    if (isConnected && streamRef.current) {
      try {
        const newStream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId ? { deviceId: { exact: deviceId } } : true
        });

        newStream.getAudioTracks().forEach(track => track.enabled = !isMuted);

        if (mediaSourceRef.current) {
          mediaSourceRef.current.disconnect();
        }
        streamRef.current.getTracks().forEach(track => track.stop());

        if (inputAudioContextRef.current && scriptProcessorRef.current) {
          const newSource = inputAudioContextRef.current.createMediaStreamSource(newStream);
          newSource.connect(scriptProcessorRef.current);
          mediaSourceRef.current = newSource;
        }
        streamRef.current = newStream;
      } catch (err) {
        setError("Failed to switch microphone.");
      }
    }
  }, [isConnected, isMuted]);

  const sendTextMessage = useCallback((text: string) => {
    if (!text.trim() || !sessionPromiseRef.current || !isSetupCompleteRef.current) return;

    sessionPromiseRef.current.then((session) => {
      try {
        session.sendRealtimeInput({ text });

        // Add to chat history immediately for better UX
        setChatHistory(prev => [
          ...prev,
          {
            id: `user-text-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
            role: 'user',
            text: text.trim(),
            isFinal: true,
            offsetMs: nowMsRef.current(),
          }
        ]);
      } catch (e) {
        console.error("Failed to send text message", e);
      }
    });
  }, []);

  /** Current audio nodes for the composite recorder (valid after connect). */
  const getMediaGraph = useCallback((): MediaGraph | null => {
    if (!outputAudioContextRef.current) return null;
    return {
      outputCtx: outputAudioContextRef.current,
      avatarAudioStream: recordTapRef.current?.stream || null,
      micStream: streamRef.current,
    };
  }, []);

  return {
    isConnected,
    isConnecting,
    isSetupComplete,
    isWaitingForVideo,
    hasVideo,
    error,
    chatHistory,
    liveInput,
    liveOutput,
    agentTalking,
    debugStats,
    videoRef,
    connect,
    disconnect,
    switchMicrophone,
    sendTextMessage,
    getMediaGraph,
  };
};
