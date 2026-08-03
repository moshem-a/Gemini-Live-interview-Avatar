/**
 * Fraud / Integrity probe (POC — experimental).
 *
 * During the interview we sample:
 *   - a small down-scaled JPEG of the candidate webcam every ~3 seconds
 *   - a rolling boolean of "candidate mic active" from an AudioContext analyser
 *
 * At the end of the interview `finalize()` uploads a single JSON blob to
 *   fraud/{interviewToken}/{sessionId}/probe.json
 * The backend post-hoc analysis reads this file, runs Gemini vision over the
 * frames, aligns signals with the transcript, and writes `session.fraudReport`.
 *
 * This module deliberately does NO detection — we let a proper vision model do
 * the qualitative judgement rather than encoding brittle heuristics client-side.
 */

import { ref, uploadBytes } from 'firebase/storage';
import { storage } from '../lib/firebase';

const FRAME_INTERVAL_MS = 3_000;   // capture rate
const MAX_FRAMES = 120;             // hard cap on uploaded frames (~6 min at 3 s)
const FRAME_W = 240;
const FRAME_H = 180;
const JPEG_QUALITY = 0.55;
const VAD_INTERVAL_MS = 200;
const VAD_RMS_THRESHOLD = 0.03;

export interface FraudProbeFrame {
  /** ms since recorder start */
  offsetMs: number;
  /** JPEG base64 (no data: prefix) */
  imageBase64: string;
  /** true if candidate mic RMS in the preceding ~2 s was above threshold */
  micActiveRecently: boolean;
}

export interface FraudVadEvent {
  offsetMs: number;
  /** 'start' when speech begins, 'end' when it stops */
  edge: 'start' | 'end';
}

export interface FraudProbePayload {
  version: 1;
  interviewToken: string;
  sessionId: string;
  capturedAt: number;
  frameIntervalMs: number;
  frameSize: { w: number; h: number };
  frames: FraudProbeFrame[];
  vadEvents: FraudVadEvent[];
  questions: Array<{ id: string; text: string }>;
}

export function probePath(interviewToken: string, sessionId: string): string {
  return `fraud/${interviewToken}/${sessionId}/probe.json`;
}

/**
 * Rolling probe. Wire it up right after the recorder starts so offset zero
 * lines up with the recording clock.
 */
export class FraudProbe {
  private readonly video: HTMLVideoElement;
  private readonly nowMs: () => number;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  private frameTimer: number | null = null;
  private vadTimer: number | null = null;

  private frames: FraudProbeFrame[] = [];
  private vadEvents: FraudVadEvent[] = [];

  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private timeBuf: Float32Array | null = null;
  private lastMicActiveAt: number = -Infinity;
  private micSpeaking = false;

  constructor(opts: {
    candidateVideo: HTMLVideoElement,
    /** Same clock as CompositeRecorder.elapsedMs(). */
    nowMs: () => number,
  }) {
    this.video = opts.candidateVideo;
    this.nowMs = opts.nowMs;
    this.canvas = document.createElement('canvas');
    this.canvas.width = FRAME_W;
    this.canvas.height = FRAME_H;
    const c = this.canvas.getContext('2d');
    if (!c) throw new Error('Canvas 2D not supported');
    this.ctx = c;
  }

  /** Attach mic-VAD from the recorder's audio graph (may throw silently). */
  attachMic(micStream: MediaStream | null): void {
    if (!micStream) return;
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new AC({ sampleRate: 48000 });
      this.audioCtx = ctx;
      const src = ctx.createMediaStreamSource(micStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      this.analyser = analyser;
      this.timeBuf = new Float32Array(analyser.fftSize);
    } catch (e) {
      console.warn('[fraudProbe] mic analyser failed', e);
    }
  }

  start(): void {
    this.frameTimer = window.setInterval(() => this.captureFrame(), FRAME_INTERVAL_MS);
    if (this.analyser) {
      this.vadTimer = window.setInterval(() => this.sampleVad(), VAD_INTERVAL_MS);
    }
    // First capture as soon as the video is available.
    setTimeout(() => this.captureFrame(), 500);
  }

  stop(): void {
    if (this.frameTimer !== null) window.clearInterval(this.frameTimer);
    if (this.vadTimer !== null) window.clearInterval(this.vadTimer);
    this.frameTimer = null;
    this.vadTimer = null;
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch { /* ignore */ }
      this.audioCtx = null;
    }
  }

  private sampleVad(): void {
    const analyser = this.analyser;
    const buf = this.timeBuf;
    if (!analyser || !buf) return;
    analyser.getFloatTimeDomainData(buf as unknown as Float32Array<ArrayBuffer>);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
    const rms = Math.sqrt(sumSq / buf.length);
    const now = this.nowMs();
    const active = rms > VAD_RMS_THRESHOLD;
    if (active) this.lastMicActiveAt = now;
    if (active && !this.micSpeaking) {
      this.micSpeaking = true;
      this.vadEvents.push({ offsetMs: now, edge: 'start' });
    } else if (!active && this.micSpeaking && (now - this.lastMicActiveAt) > 500) {
      this.micSpeaking = false;
      this.vadEvents.push({ offsetMs: now, edge: 'end' });
    }
  }

  private captureFrame(): void {
    if (this.frames.length >= MAX_FRAMES) return;
    const v = this.video;
    if (!v || v.readyState < 2 || !v.videoWidth) return;

    // Scale-cover onto the small canvas so the aspect ratio is preserved.
    const scale = Math.max(FRAME_W / v.videoWidth, FRAME_H / v.videoHeight);
    const w = v.videoWidth * scale;
    const h = v.videoHeight * scale;
    const ox = (FRAME_W - w) / 2;
    const oy = (FRAME_H - h) / 2;
    try {
      this.ctx.fillStyle = '#000';
      this.ctx.fillRect(0, 0, FRAME_W, FRAME_H);
      this.ctx.drawImage(v, ox, oy, w, h);
      const dataUrl = this.canvas.toDataURL('image/jpeg', JPEG_QUALITY);
      const b64 = dataUrl.substring(dataUrl.indexOf(',') + 1);
      const now = this.nowMs();
      const micActiveRecently = now - this.lastMicActiveAt < 2_000;
      this.frames.push({ offsetMs: now, imageBase64: b64, micActiveRecently });
    } catch (e) {
      // Canvas taint (cross-origin element) or other draw error — skip frame.
    }
  }

  snapshot(): { frames: FraudProbeFrame[]; vadEvents: FraudVadEvent[] } {
    return { frames: [...this.frames], vadEvents: [...this.vadEvents] };
  }

  async upload(opts: {
    interviewToken: string;
    sessionId: string;
    questions?: Array<{ id: string; text: string }>;
  }): Promise<string | null> {
    if (!storage) return null;
    if (this.frames.length === 0) return null;
    const payload: FraudProbePayload = {
      version: 1,
      interviewToken: opts.interviewToken,
      sessionId: opts.sessionId,
      capturedAt: Date.now(),
      frameIntervalMs: FRAME_INTERVAL_MS,
      frameSize: { w: FRAME_W, h: FRAME_H },
      frames: this.frames,
      vadEvents: this.vadEvents,
      questions: opts.questions || [],
    };
    const path = probePath(opts.interviewToken, opts.sessionId);
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    try {
      await uploadBytes(ref(storage, path), blob, { contentType: 'application/json' });
      return path;
    } catch (e) {
      console.warn('[fraudProbe] upload failed', e);
      return null;
    }
  }
}
