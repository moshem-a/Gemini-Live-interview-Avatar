import React, { useMemo } from 'react';
import { Card, Badge } from './ui';
import type { FraudReport, FraudSignal, FraudLevel } from '../types/interview';

function fmt(ms: number): string {
  const s = Math.floor((ms || 0) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const LEVEL_TONE: Record<FraudLevel, 'green' | 'amber' | 'red' | 'slate'> = {
  none: 'green',
  low: 'amber',
  medium: 'amber',
  high: 'red',
};

const LEVEL_EMOJI: Record<FraudLevel, string> = {
  none: '🟢',
  low: '🟡',
  medium: '🟠',
  high: '🔴',
};

const SIGNAL_LABEL: Record<FraudSignal['type'], string> = {
  gaze_offscreen: 'Gaze off-screen',
  extra_person: 'Extra person in frame',
  off_screen_speech: 'Off-camera speech',
  read_pause: 'Long pause → fluent answer',
  no_face: 'Face not visible',
  other: 'Other',
};

const SIGNAL_ICON: Record<FraudSignal['type'], string> = {
  gaze_offscreen: '👁️',
  extra_person: '👥',
  off_screen_speech: '🗣️',
  read_pause: '📖',
  no_face: '🫥',
  other: '⚠️',
};

interface Props {
  report: FraudReport;
  onSeek: (ms: number) => void;
}

/**
 * Renders the qualitative integrity alert plus the timestamped signals from
 * the POC fraud detector. Explicitly framed as a probabilistic indicator for
 * human review, NEVER an automated determination.
 */
export const FraudPanel: React.FC<Props> = ({ report, onSeek }) => {
  const tone = LEVEL_TONE[report.level];
  const emoji = LEVEL_EMOJI[report.level];

  const grouped = useMemo(() => {
    const byQ = new Map<string, FraudSignal[]>();
    for (const s of report.signals) {
      const key = s.questionLabel || (s.questionIndex != null ? `Question ${s.questionIndex + 1}` : 'Unaligned');
      const arr = byQ.get(key) || [];
      arr.push(s);
      byQ.set(key, arr);
    }
    return Array.from(byQ.entries());
  }, [report.signals]);

  return (
    <Card className={
      report.level === 'high'
        ? 'p-5 border-rose-300 dark:border-rose-500/40 bg-rose-50/40 dark:bg-rose-500/5'
        : report.level === 'medium'
          ? 'p-5 border-amber-300 dark:border-amber-500/40 bg-amber-50/40 dark:bg-amber-500/5'
          : 'p-5'
    }>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="text-2xl leading-none mt-0.5">{emoji}</div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-bold tracking-tight text-lg">Integrity check</h2>
              <Badge tone={tone}>{report.level === 'none' ? 'No signals' : `${report.level} alert`}</Badge>
              <Badge tone="slate">POC</Badge>
            </div>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{report.levelLabel}</p>
          </div>
        </div>
      </div>

      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400 italic">
        Experimental probabilistic indicator — meant to help a human reviewer prioritise their time,
        NOT an automated fraud determination.
      </p>

      {report.signals.length > 0 && (
        <div className="mt-4 space-y-4">
          {grouped.map(([bucket, list]) => (
            <div key={bucket}>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">{bucket}</div>
              <ul className="space-y-1.5">
                {list.map((s, i) => (
                  <li key={`${bucket}-${i}`}>
                    <button
                      onClick={() => onSeek(s.offsetMs)}
                      className="w-full text-left flex items-start gap-2.5 text-sm rounded-xl px-3 py-2 border border-slate-200/70 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors"
                    >
                      <span className="text-lg leading-none mt-0.5">{SIGNAL_ICON[s.type]}</span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">{SIGNAL_LABEL[s.type]}</span>
                          <Badge tone={s.confidence >= 0.7 ? 'red' : s.confidence >= 0.5 ? 'amber' : 'slate'}>
                            {Math.round(s.confidence * 100)}%
                          </Badge>
                          <span className="text-xs text-slate-400">[{fmt(s.offsetMs)}]</span>
                        </div>
                        <div className="mt-0.5 text-slate-600 dark:text-slate-300">{s.description}</div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 text-xs text-slate-400">
        Analyzed {report.framesAnalyzed} webcam frames · model: <code>{report.model}</code>
      </div>
    </Card>
  );
};
