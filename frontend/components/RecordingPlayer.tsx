import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState, useCallback } from 'react';

interface Props {
  src: string;
  className?: string;
}

function fmt(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

/**
 * Recording player with a working scrub bar even on WebM produced by
 * MediaRecorder — those files ship without a Duration in their EBML header,
 * so the browser initially reports `Infinity` and refuses to seek. We force
 * the browser to scan to the end (currentTime = a huge number) once metadata
 * loads, then restore position 0. After that, the native controls + seeking
 * work normally.
 *
 * Exposes the underlying <video> via forwardRef so callers can keep doing
 * `video.currentTime = ms / 1000` from the transcript/highlight click handlers.
 */
export const RecordingPlayer = forwardRef<HTMLVideoElement, Props>(({ src, className }, ref) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement, []);

  const [duration, setDuration] = useState<number>(0);
  const [current, setCurrent] = useState<number>(0);
  const [rate, setRate] = useState<number>(1);
  const [fixingDuration, setFixingDuration] = useState<boolean>(true);

  // Force-resolve the WebM Infinity-duration problem.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    setFixingDuration(true);
    setDuration(0);

    let restoreTo = 0;
    const onMeta = () => {
      if (!Number.isFinite(v.duration)) {
        // Tell the decoder to scan all the way to the end.
        restoreTo = 0;
        try { v.currentTime = 1e101; } catch { /* fallback below */ }
      } else {
        setDuration(v.duration);
        setFixingDuration(false);
      }
    };

    const onDurationChange = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        setDuration(v.duration);
        // After the duration is known, restore position and let the user drive.
        if (fixingDuration) {
          try { v.currentTime = restoreTo; } catch { /* ignore */ }
          setFixingDuration(false);
        }
      }
    };

    const onTime = () => setCurrent(v.currentTime);
    const onRate = () => setRate(v.playbackRate);
    const onError = () => setFixingDuration(false);

    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('durationchange', onDurationChange);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ratechange', onRate);
    v.addEventListener('error', onError);

    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('durationchange', onDurationChange);
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('ratechange', onRate);
      v.removeEventListener('error', onError);
    };
  }, [src]);

  const skip = useCallback((delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) ? v.duration : duration;
    const next = Math.max(0, Math.min(dur || v.currentTime + delta, v.currentTime + delta));
    v.currentTime = next;
  }, [duration]);

  const seekTo = useCallback((sec: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(duration || sec, sec));
  }, [duration]);

  const setRateBtn = (r: number) => {
    const v = videoRef.current;
    if (v) v.playbackRate = r;
  };

  // Keyboard shortcuts when the player is focused.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); v.paused ? v.play() : v.pause(); }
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
        className="w-full rounded-xl bg-black aspect-[9/16] object-contain"
      />

      {/* Always-visible timeline + time readout. Doubles as a guaranteed
          scrubber even before the native controls become responsive. */}
      <div className="mt-3 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
        <span className="w-10 text-right">{fmt(current)}</span>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 1)}
          step={0.1}
          value={Math.min(current, duration || current)}
          onChange={(e) => seekTo(parseFloat(e.target.value))}
          disabled={!duration}
          className="flex-1 accent-brand-500 cursor-pointer disabled:cursor-not-allowed"
          title={fixingDuration ? 'Preparing seek bar…' : 'Drag to seek'}
        />
        <span className="w-10">{duration ? fmt(duration) : '—'}</span>
      </div>

      {/* Skip buttons + playback speed. */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <SkipBtn label="-30s" onClick={() => skip(-30)} />
          <SkipBtn label="-10s" onClick={() => skip(-10)} />
          <SkipBtn label="+10s" onClick={() => skip(10)} />
          <SkipBtn label="+30s" onClick={() => skip(30)} />
          <SkipBtn label="+1m" onClick={() => skip(60)} />
          <SkipBtn label="Middle" onClick={() => duration && seekTo(duration / 2)} disabled={!duration} />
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

      <p className="mt-2 text-[10px] text-slate-400">
        Shortcuts: <kbd>Space</kbd> play/pause · <kbd>←</kbd>/<kbd>→</kbd> ±5s · <kbd>Shift+J</kbd>/<kbd>Shift+L</kbd> ±30s · <kbd>F</kbd> fullscreen
      </p>
    </div>
  );
});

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
