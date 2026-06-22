import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';

interface Props {
  src: string;
  className?: string;
  /** Suggested download filename. */
  downloadName?: string;
}

function fmt(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

/**
 * Recording player.
 *
 * The browser's native <video controls> handles the scrub bar, play/pause,
 * volume, and fullscreen. New recordings now ship with a proper EBML Duration
 * (we write it in `recorder.ts` after MediaRecorder.stop()), so the native
 * scrub bar shows the real length and the browser streams the file as it
 * plays instead of downloading the whole thing first.
 *
 * On top of the native controls we add:
 *   - Skip buttons (-30s / -10s / +10s / +30s / +1m / Middle)
 *   - Playback speed (1x / 1.25x / 1.5x / 2x)
 *   - Download — always works as an escape hatch
 *   - Keyboard shortcuts (Space, arrows, Shift+J/L, F, M)
 */
export const RecordingPlayer = forwardRef<HTMLVideoElement, Props>(
  ({ src, className, downloadName = 'interview-recording.webm' }, ref) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement, []);

    const [duration, setDuration] = useState<number>(0);
    const [rate, setRate] = useState<number>(1);
    const [loading, setLoading] = useState<boolean>(true);

    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;
      setLoading(true);
      setDuration(0);

      const onMeta = () => {
        if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
      };
      const onDurationChange = onMeta;
      const onCanPlay = () => setLoading(false);
      const onWaiting = () => setLoading(true);
      const onPlaying = () => setLoading(false);
      const onRate = () => setRate(v.playbackRate);

      v.addEventListener('loadedmetadata', onMeta);
      v.addEventListener('durationchange', onDurationChange);
      v.addEventListener('canplay', onCanPlay);
      v.addEventListener('playing', onPlaying);
      v.addEventListener('waiting', onWaiting);
      v.addEventListener('ratechange', onRate);
      return () => {
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('durationchange', onDurationChange);
        v.removeEventListener('canplay', onCanPlay);
        v.removeEventListener('playing', onPlaying);
        v.removeEventListener('waiting', onWaiting);
        v.removeEventListener('ratechange', onRate);
      };
    }, [src]);

    const skip = useCallback((delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      const target = v.currentTime + delta;
      if (delta > 0 && Number.isFinite(v.duration) && v.duration > 0) {
        v.currentTime = Math.min(v.duration, target);
      } else {
        v.currentTime = Math.max(0, target);
      }
    }, []);

    const setRateBtn = (r: number) => {
      const v = videoRef.current;
      if (v) v.playbackRate = r;
    };

    // Keyboard shortcuts (ignore when typing).
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        const v = videoRef.current; if (!v) return;
        if (e.key === ' ' || e.key === 'k') { e.preventDefault(); v.paused ? v.play().catch(() => {}) : v.pause(); }
        else if (e.key === 'ArrowLeft' || e.key === 'j') { e.preventDefault(); skip(-5); }
        else if (e.key === 'ArrowRight' || e.key === 'l') { e.preventDefault(); skip(5); }
        else if (e.key === 'J') { e.preventDefault(); skip(-30); }
        else if (e.key === 'L') { e.preventDefault(); skip(30); }
        else if (e.key === 'm') { e.preventDefault(); v.muted = !v.muted; }
        else if (e.key === 'f') { e.preventDefault(); v.requestFullscreen?.(); }
      };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }, [skip]);

    return (
      <div className={className}>
        <div className="relative">
          <video
            ref={videoRef}
            src={src}
            controls
            preload="auto"
            playsInline
            className="w-full rounded-xl bg-black aspect-[9/16] object-contain"
          />
          {loading && (
            <div className="absolute inset-0 grid place-items-center bg-black/40 rounded-xl pointer-events-none">
              <div className="flex items-center gap-2 text-white text-sm bg-black/60 backdrop-blur rounded-full px-4 py-2 ring-1 ring-white/10">
                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                Loading recording…
              </div>
            </div>
          )}
        </div>

        {/* Skip buttons + speed (no duplicate scrub bar — native controls cover it). */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 flex-wrap">
            <SkipBtn label="-30s" onClick={() => skip(-30)} />
            <SkipBtn label="-10s" onClick={() => skip(-10)} />
            <SkipBtn label="+10s" onClick={() => skip(10)} />
            <SkipBtn label="+30s" onClick={() => skip(30)} />
            <SkipBtn label="+1m" onClick={() => skip(60)} />
            <SkipBtn
              label="Middle"
              onClick={() => {
                const v = videoRef.current;
                if (v && duration > 0) v.currentTime = duration / 2;
              }}
              disabled={duration <= 0}
            />
          </div>
          <div className="flex items-center gap-1">
            {[1, 1.25, 1.5, 2].map((r) => (
              <button
                key={r}
                onClick={() => setRateBtn(r)}
                className={`text-xs rounded-md px-2 py-1 transition-colors ${
                  Math.abs(rate - r) < 0.01
                    ? 'bg-brand-600 text-white font-semibold'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10'
                }`}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3">
          <a
            href={src}
            download={downloadName}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg px-3 py-1.5 bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 text-slate-700 dark:text-slate-200 transition-colors"
          >
            ⬇️ Download recording
          </a>
          <p className="text-[10px] text-slate-400">
            <kbd>Space</kbd> play · <kbd>←</kbd>/<kbd>→</kbd> ±5s · <kbd>Shift+J</kbd>/<kbd>Shift+L</kbd> ±30s · <kbd>F</kbd> fullscreen
          </p>
        </div>
      </div>
    );
  },
);

RecordingPlayer.displayName = 'RecordingPlayer';

const SkipBtn: React.FC<{ label: string; onClick: () => void; disabled?: boolean }> = ({ label, onClick, disabled }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className="text-xs rounded-lg px-2.5 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
  >
    {label}
  </button>
);
