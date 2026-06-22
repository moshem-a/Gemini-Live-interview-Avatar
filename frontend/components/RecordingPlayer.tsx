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
 * Recording player for WebMs produced by MediaRecorder.
 *
 * The native <video controls> handles play/pause/volume/fullscreen well, BUT
 * MediaRecorder WebMs ship without an EBML Duration field, so the browser
 * reports `Infinity` and refuses to scrub. Earlier we tried to "fix" that
 * eagerly on metadata load by seeking to a huge value — that put the video
 * into a never-completing seek state and blocked playback.
 *
 * This version is conservative:
 *  - playback works immediately via the native controls (we never block it),
 *  - relative skip buttons work even with Infinity duration,
 *  - we attempt the duration fix LAZILY, only when the user actually scrubs
 *    or clicks "Enable seeking", so a broken fix can never block playback,
 *  - a Download button is always available as a guaranteed escape hatch.
 */
export const RecordingPlayer = forwardRef<HTMLVideoElement, Props>(
  ({ src, className, downloadName = 'interview-recording.webm' }, ref) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement, []);

    const [duration, setDuration] = useState<number>(0);
    const [current, setCurrent] = useState<number>(0);
    const [rate, setRate] = useState<number>(1);
    const [needsDurationFix, setNeedsDurationFix] = useState<boolean>(false);
    const [fixingDuration, setFixingDuration] = useState<boolean>(false);
    const fixAppliedRef = useRef<boolean>(false);

    // Reset state when src changes and wire up basic listeners.
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;
      setDuration(0);
      setCurrent(0);
      setNeedsDurationFix(false);
      setFixingDuration(false);
      fixAppliedRef.current = false;

      const onMeta = () => {
        if (Number.isFinite(v.duration) && v.duration > 0) {
          setDuration(v.duration);
        } else {
          // We'll only attempt the fix when the user actually scrubs.
          setNeedsDurationFix(true);
        }
      };
      const onDurationChange = () => {
        if (Number.isFinite(v.duration) && v.duration > 0) {
          setDuration(v.duration);
          setNeedsDurationFix(false);
        }
      };
      const onTime = () => setCurrent(v.currentTime);
      const onRate = () => setRate(v.playbackRate);

      v.addEventListener('loadedmetadata', onMeta);
      v.addEventListener('durationchange', onDurationChange);
      v.addEventListener('timeupdate', onTime);
      v.addEventListener('ratechange', onRate);
      return () => {
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('durationchange', onDurationChange);
        v.removeEventListener('timeupdate', onTime);
        v.removeEventListener('ratechange', onRate);
      };
    }, [src]);

    /**
     * Lazy WebM-duration fix. Triggered only when the user wants to seek and
     * the duration is still Infinity. Worst-case it does nothing (and the
     * Download button is right there).
     */
    const applyDurationFix = useCallback(() => {
      const v = videoRef.current;
      if (!v || fixAppliedRef.current) return;
      if (Number.isFinite(v.duration) && v.duration > 0) return;
      fixAppliedRef.current = true;
      setFixingDuration(true);
      const wasPaused = v.paused;
      try { v.pause(); } catch { /* ignore */ }
      const cleanup = () => {
        setFixingDuration(false);
        v.removeEventListener('timeupdate', onTu);
        v.removeEventListener('durationchange', onDc);
        v.removeEventListener('error', onErr);
        clearTimeout(timer);
      };
      const onTu = () => {
        if (Number.isFinite(v.duration) && v.duration > 0) {
          try { v.currentTime = 0; } catch { /* ignore */ }
          if (!wasPaused) v.play().catch(() => {});
          cleanup();
        }
      };
      const onDc = onTu;
      const onErr = cleanup;
      const timer = setTimeout(cleanup, 8000); // give up after 8s
      v.addEventListener('timeupdate', onTu);
      v.addEventListener('durationchange', onDc);
      v.addEventListener('error', onErr);
      // Use Number.MAX_SAFE_INTEGER — well-supported and safe.
      try { v.currentTime = Number.MAX_SAFE_INTEGER; } catch { cleanup(); }
    }, []);

    const seekTo = useCallback((sec: number) => {
      const v = videoRef.current;
      if (!v) return;
      if (!Number.isFinite(v.duration) || v.duration <= 0) {
        applyDurationFix();
        return;
      }
      v.currentTime = Math.max(0, Math.min(v.duration, sec));
    }, [applyDurationFix]);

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

    // Keyboard shortcuts.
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
        <video
          ref={videoRef}
          src={src}
          controls
          preload="metadata"
          playsInline
          className="w-full rounded-xl bg-black aspect-[9/16] object-contain"
        />

        {/* Always-visible timeline + time readout. */}
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span className="w-10 text-right">{fmt(current)}</span>
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 1}
            step={0.1}
            value={Math.min(current, duration || current)}
            onChange={(e) => seekTo(parseFloat(e.target.value))}
            onMouseDown={() => { if (needsDurationFix) applyDurationFix(); }}
            disabled={fixingDuration}
            className="flex-1 accent-brand-500 cursor-pointer disabled:cursor-wait"
            title={duration > 0 ? 'Drag to seek' : (fixingDuration ? 'Preparing seek bar…' : 'Click to enable seeking')}
          />
          <span className="w-10">{duration > 0 ? fmt(duration) : (fixingDuration ? '…' : '—')}</span>
        </div>

        {/* Skip buttons + playback speed + download. */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 flex-wrap">
            <SkipBtn label="-30s" onClick={() => skip(-30)} />
            <SkipBtn label="-10s" onClick={() => skip(-10)} />
            <SkipBtn label="+10s" onClick={() => skip(10)} />
            <SkipBtn label="+30s" onClick={() => skip(30)} />
            <SkipBtn label="+1m" onClick={() => skip(60)} />
            <SkipBtn label="Middle" onClick={() => duration > 0 && seekTo(duration / 2)} disabled={duration <= 0} />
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
