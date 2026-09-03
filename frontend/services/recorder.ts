/**
 * CompositeRecorder — records a single WebM combining:
 *   - the avatar <video> (MSE-fed) in the top half,
 *   - the candidate webcam in the bottom half (optional; if absent the avatar
 *     fills the whole frame),
 *   - mixed audio (candidate mic + avatar output audio).
 *
 * It also owns the "recording clock": offsets for transcript entries and timed
 * events are measured from recorder.start(). See useLiveSession's getMediaGraph
 * for the audio taps this consumes (never recreate the avatar element source).
 */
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
  // Self-contained data: URLs (e.g. the no-avatar bubble poster) are safe to
  // draw — they carry no external references, so they don't taint the canvas.
  if (url.startsWith('data:')) return true;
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

    // Stacked 50/50 layout: interviewer (avatar) fills the top half, candidate
    // fills the bottom half. This keeps the candidate at a size comparable to
    // the interviewer so reviewers can actually see gaze/off-screen cues —
    // versus the old tiny bottom-right picture-in-picture.
    const cam = this.opts.candidateVideo;
    const hasCam = !!(cam && cam.readyState >= 2 && cam.videoWidth > 0);
    // When there's no candidate camera, let the avatar use the full frame.
    const avatarH = hasCam ? Math.floor(height / 2) : height;

    const av = this.opts.avatarVideo;
    if (av && av.readyState >= 2 && av.videoWidth > 0) {
      drawCover(ctx, av, av.videoWidth, av.videoHeight, 0, 0, width, avatarH);
    } else if (this.poster && this.posterLoaded) {
      drawCover(ctx, this.poster, this.poster.naturalWidth, this.poster.naturalHeight, 0, 0, width, avatarH);
    }

    if (hasCam) {
      const camY = avatarH;
      const camH = height - avatarH;
      drawCover(ctx, cam!, cam!.videoWidth, cam!.videoHeight, 0, camY, width, camH);
      // Thin divider between the two panes.
      ctx.save();
      ctx.fillStyle = '#000';
      ctx.fillRect(0, camY - 1, width, 2);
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
    // 5 s timeslices — parts stream to Cloud Storage as the interview runs, so a
    // crash/abrupt close loses at most the last ~5 s rather than a big tail.
    // This is the "parallel save" that lets a stopped interview keep its record
    // and be resumed from where it left off.
    this.recorder.start(5_000);
    this.drawFrame();
  }

  /**
   * Request the MediaRecorder to flush its current buffer as an immediate
   * `dataavailable` event. Safe to call from a synchronous handler (e.g.
   * pagehide) — we just enqueue the flush; the actual delivery may not
   * complete before the tab dies.
   */
  flushRequestData(): void {
    try { this.recorder?.requestData?.(); } catch { /* ignore */ }
  }

  /**
   * Synchronous stop — fires from unload handlers where async work is unsafe.
   * Does NOT wait for `onstop`, does NOT compose or fix the duration.
   */
  stopSync(): void {
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    this.stopped = true;
    try { this.recorder?.stop(); } catch { /* ignore */ }
  }

  /**
   * Normal end-of-interview stop. Fires the final `dataavailable` chunk (which
   * goes through `onChunk` → part upload) and returns metadata. The blob is
   * kept for legacy fallback callers but the server does compose + duration
   * fix from the uploaded parts under the chunked-upload flow.
   */
  async stop(): Promise<{ blob: Blob; durationMs: number; events: TimedEvent[]; mimeType: string }> {
    this.durationMs = this.elapsedMs();
    this.stopped = true;
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }

    const recorder = this.recorder;
    const blob = await new Promise<Blob>((resolve) => {
      if (!recorder || recorder.state === 'inactive') {
        resolve(new Blob(this.chunks, { type: this.mimeType }));
        return;
      }
      recorder.onstop = () => resolve(new Blob(this.chunks, { type: this.mimeType }));
      try { recorder.stop(); } catch { resolve(new Blob(this.chunks, { type: this.mimeType })); }
    });

    if (this.mixCtx) { try { await this.mixCtx.close(); } catch { /* ignore */ } this.mixCtx = null; }

    return { blob, durationMs: this.durationMs, events: this.events, mimeType: this.mimeType };
  }
}
