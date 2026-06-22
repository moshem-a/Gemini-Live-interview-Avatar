/**
 * CompositeRecorder — records a single WebM combining:
 *   - the avatar <video> (MSE-fed) as the main frame,
 *   - the candidate webcam as a picture-in-picture (optional),
 *   - mixed audio (candidate mic + avatar output audio).
 *
 * It also owns the "recording clock": offsets for transcript entries and timed
 * events are measured from recorder.start(). See useLiveSession's getMediaGraph
 * for the audio taps this consumes (never recreate the avatar element source).
 */
import fixWebmDuration from 'fix-webm-duration';
import type { TimedEvent } from '../types/interview';

export interface CompositeRecorderOptions {
  avatarVideo: HTMLVideoElement;
  candidateVideo?: HTMLVideoElement | null;
  avatarAudioStream: MediaStream | null;
  micStream: MediaStream | null;
  /** Poster shown before the first avatar frame arrives. */
  posterSrc?: string;
  width?: number;
  height?: number;
  fps?: number;
}

function isSameOrigin(url: string): boolean {
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  try { return new URL(url, location.href).origin === location.origin; } catch { return false; }
}

function pickMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c)) return c;
  }
  return 'video/webm';
}

/** Draw `src` over the canvas region with object-fit: cover. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  sw: number, sh: number,
  dx: number, dy: number, dw: number, dh: number,
) {
  if (!sw || !sh) return;
  const scale = Math.max(dw / sw, dh / sh);
  const w = sw * scale;
  const h = sh * scale;
  const ox = dx + (dw - w) / 2;
  const oy = dy + (dh - h) / 2;
  ctx.drawImage(src, ox, oy, w, h);
}

export class CompositeRecorder {
  private opts: Required<Pick<CompositeRecorderOptions, 'width' | 'height' | 'fps'>> &
    CompositeRecorderOptions;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private poster: HTMLImageElement | null = null;
  private posterLoaded = false;
  private rafId: number | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mixCtx: AudioContext | null = null;
  private startTime = 0;
  private stopped = false;
  private durationMs = 0;
  private events: TimedEvent[] = [];
  private mimeType = pickMimeType();

  /** Optional callback for incremental chunk upload. */
  onChunk?: (chunk: Blob) => void;

  constructor(options: CompositeRecorderOptions) {
    // Smaller default frame + lower fps -> smaller file -> faster playback start.
    // 540x960 is plenty for a portrait recording reviewed on a typical screen.
    this.opts = {
      width: options.width ?? 540,
      height: options.height ?? 960,
      fps: options.fps ?? 20,
      ...options,
    };
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.opts.width;
    this.canvas.height = this.opts.height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;

    // Only use a same-origin poster. A cross-origin image (e.g. a custom avatar
    // served from Firebase Storage) would taint the canvas and break
    // captureStream/MediaRecorder. The live avatar video replaces the poster
    // within a couple seconds anyway, so a brief black frame is acceptable.
    if (options.posterSrc && isSameOrigin(options.posterSrc)) {
      const img = new Image();
      img.onload = () => { this.posterLoaded = true; };
      img.src = options.posterSrc;
      this.poster = img;
    }
  }

  get mediaMimeType(): string { return this.mimeType; }

  elapsedMs(): number {
    if (this.stopped) return this.durationMs;
    return this.startTime ? performance.now() - this.startTime : 0;
  }

  addEvent(type: TimedEvent['type'], meta?: Record<string, unknown>) {
    this.events.push({ offsetMs: this.elapsedMs(), type, meta });
  }

  getEvents(): TimedEvent[] { return this.events; }

  private drawFrame = () => {
    const { ctx } = this;
    const { width, height } = this.opts;
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, width, height);

    const av = this.opts.avatarVideo;
    if (av && av.readyState >= 2 && av.videoWidth > 0) {
      drawCover(ctx, av, av.videoWidth, av.videoHeight, 0, 0, width, height);
    } else if (this.poster && this.posterLoaded) {
      drawCover(ctx, this.poster, this.poster.naturalWidth, this.poster.naturalHeight, 0, 0, width, height);
    }

    // Candidate picture-in-picture (bottom-right).
    const cam = this.opts.candidateVideo;
    if (cam && cam.readyState >= 2 && cam.videoWidth > 0) {
      const pipW = Math.round(width * 0.3);
      const pipH = Math.round(pipW * (cam.videoHeight / cam.videoWidth));
      const margin = Math.round(width * 0.03);
      const dx = width - pipW - margin;
      const dy = height - pipH - margin;
      ctx.save();
      ctx.fillStyle = '#000';
      ctx.fillRect(dx - 2, dy - 2, pipW + 4, pipH + 4);
      drawCover(ctx, cam, cam.videoWidth, cam.videoHeight, dx, dy, pipW, pipH);
      ctx.restore();
    }

    this.rafId = requestAnimationFrame(this.drawFrame);
  };

  async start() {
    // Build the combined media stream: canvas video + mixed audio.
    const canvasStream = this.canvas.captureStream(this.opts.fps);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    if (this.opts.micStream || this.opts.avatarAudioStream) {
      const mixCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 48000 });
      this.mixCtx = mixCtx;
      const dest = mixCtx.createMediaStreamDestination();
      const gain = mixCtx.createGain();
      gain.gain.value = 1.0;
      gain.connect(dest);
      if (this.opts.micStream && this.opts.micStream.getAudioTracks().length) {
        mixCtx.createMediaStreamSource(this.opts.micStream).connect(gain);
      }
      if (this.opts.avatarAudioStream && this.opts.avatarAudioStream.getAudioTracks().length) {
        mixCtx.createMediaStreamSource(this.opts.avatarAudioStream).connect(gain);
      }
      if (mixCtx.state === 'suspended') await mixCtx.resume();
      tracks.push(...dest.stream.getAudioTracks());
    }

    const combined = new MediaStream(tracks);
    this.recorder = new MediaRecorder(combined, {
      mimeType: this.mimeType,
      // ~1 Mbps video / 96 kbps audio — about 60% smaller than before with
      // little visible loss for a portrait avatar+PiP recording.
      videoBitsPerSecond: 1_000_000,
      audioBitsPerSecond: 96_000,
    });
    this.recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.chunks.push(e.data);
        this.onChunk?.(e.data);
      }
    };

    this.startTime = performance.now();
    this.stopped = false;
    this.recorder.start(5000); // 5s timeslices
    this.drawFrame();
  }

  async stop(): Promise<{ blob: Blob; durationMs: number; events: TimedEvent[]; mimeType: string }> {
    this.durationMs = this.elapsedMs();
    this.stopped = true;
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }

    const recorder = this.recorder;
    let blob = await new Promise<Blob>((resolve) => {
      if (!recorder || recorder.state === 'inactive') {
        resolve(new Blob(this.chunks, { type: this.mimeType }));
        return;
      }
      recorder.onstop = () => resolve(new Blob(this.chunks, { type: this.mimeType }));
      try { recorder.stop(); } catch { resolve(new Blob(this.chunks, { type: this.mimeType })); }
    });

    if (this.mixCtx) { try { await this.mixCtx.close(); } catch { /* ignore */ } this.mixCtx = null; }

    // Write the EBML Duration element into the recorded WebM so browsers can
    // show a real seek bar AND stream the file as it plays instead of having
    // to download the whole thing first. Best-effort; failures fall through.
    try {
      const fixed = await fixWebmDuration(blob, this.durationMs, { logger: false });
      if (fixed && fixed.size > 0) blob = fixed;
    } catch (e) {
      console.warn('[recorder] WebM duration fix failed:', e);
    }

    return { blob, durationMs: this.durationMs, events: this.events, mimeType: this.mimeType };
  }
}
