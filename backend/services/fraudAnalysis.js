/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * Post-hoc fraud / integrity analysis (POC — experimental).
 *
 * Reads a fraud-probe JSON blob written by the candidate at the end of an
 * interview (fraud/{token}/{sessionId}/probe.json). The blob contains a
 * timeline of small down-scaled webcam thumbnails + mic VAD events. We send
 * batches of those thumbnails to a Gemini vision model with a strict
 * detection prompt and reduce the answers into a qualitative FraudReport.
 *
 * This module is deliberately conservative:
 *   - We do NOT compose evidence into an "automated fraud decision".
 *   - The overall alert level is a soft indicator ("some signals — review
 *     recommended") meant to help a human reviewer prioritise their time.
 */

import { getBucket } from '../lib/firebaseAdmin.js';
import { generateJson } from './vertexText.js';

const MODEL = process.env.FRAUD_MODEL || process.env.EVALUATION_MODEL || 'gemini-3.5-flash';
const MAX_FRAMES_TO_ANALYZE = 60;
const BATCH_SIZE = 6;              // frames per Gemini call
const SIGNAL_ENUM = [
  'gaze_offscreen', 'extra_person', 'off_screen_speech', 'read_pause', 'no_face', 'other',
];

const FRAUD_BATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    frameFindings: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          frameIndex: { type: 'INTEGER' },
          signals: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                type: { type: 'STRING', enum: SIGNAL_ENUM },
                description: { type: 'STRING' },
                confidence: { type: 'NUMBER' },
              },
              required: ['type', 'description', 'confidence'],
            },
          },
        },
        required: ['frameIndex', 'signals'],
      },
    },
  },
  required: ['frameFindings'],
};

const SYSTEM_PROMPT =
  'You are a security-review vision assistant helping a HUMAN reviewer flag interview ' +
  'moments that WARRANT their attention. You will look at short bursts of low-resolution ' +
  'webcam thumbnails taken during a candidate video interview. For EACH image, only report ' +
  'signals when you are reasonably confident there is a *visible* anomaly. Never fabricate ' +
  'signals. Prefer silence over speculation. Signals you may report:\n' +
  '  • gaze_offscreen: candidate is clearly looking off to the side (possible second screen/phone).\n' +
  '  • extra_person: someone else visible in the frame beside the candidate.\n' +
  '  • off_screen_speech: candidate appears to be talking to someone off camera or mouthing to the side.\n' +
  '  • no_face: candidate\'s face is not visible in the frame.\n' +
  '  • other: any other visibly suspicious behavior — describe briefly.\n' +
  'Return JSON only. If a frame is unremarkable, return an empty signals array for it. ' +
  'Confidence must be between 0 and 1. Descriptions must be short (<20 words) and factual.';

async function readProbeJson(bucket, path) {
  const [bytes] = await bucket.file(path).download();
  return JSON.parse(bytes.toString('utf8'));
}

function tsToLabel(ms) {
  const s = Math.floor((ms || 0) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function pickFramesForAnalysis(frames) {
  if (frames.length <= MAX_FRAMES_TO_ANALYZE) return frames.map((f, i) => ({ ...f, _index: i }));
  const stride = frames.length / MAX_FRAMES_TO_ANALYZE;
  const picked = [];
  for (let i = 0; i < MAX_FRAMES_TO_ANALYZE; i++) {
    const idx = Math.min(frames.length - 1, Math.floor(i * stride));
    picked.push({ ...frames[idx], _index: idx });
  }
  return picked;
}

async function analyzeBatch(batch) {
  const parts = [
    { text:
      `You will now inspect ${batch.length} thumbnail(s) from a candidate video interview. ` +
      `For each image below, evaluate whether it shows any of the anomalies described in the ` +
      `system instruction. Reference each finding by its 0-based frameIndex WITHIN THIS batch. ` +
      `Return an empty array in 'signals' for unremarkable frames.` },
  ];
  for (let i = 0; i < batch.length; i++) {
    parts.push({ text: `Frame ${i}:` });
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: batch[i].imageBase64 } });
  }

  try {
    const out = await generateJson({
      model: MODEL,
      system: SYSTEM_PROMPT,
      parts,
      schema: FRAUD_BATCH_SCHEMA,
      temperature: 0.1,
    });
    return Array.isArray(out.frameFindings) ? out.frameFindings : [];
  } catch (e) {
    console.warn('[fraudAnalysis] batch failed:', e?.message || e);
    return [];
  }
}

/**
 * Correlate VAD ("candidate mic was active") with a pause + fluent-answer
 * pattern from the transcript. This is a cheap heuristic layered on top of
 * the vision-detected signals and produces `read_pause` events.
 *
 *   - Look at each candidate turn ≥ 200 chars.
 *   - Measure the *genuine* thinking pause — from the moment the interviewer
 *     bot FINISHED asking its question to the moment the candidate started
 *     speaking. If that gap is > 4 s AND the answer is fluent (long single
 *     utterance), flag it.
 *
 * The bot's talking time is excluded on purpose: previously the pause was
 * measured from the candidate's last mic-silence, which swept in the entire
 * duration of the bot asking the next question (the candidate is naturally
 * silent then). That produced many false positives. The bot's speech-end
 * timestamps come from the recording events (`turn_boundary`/`interrupted`).
 */
function inferReadPauseSignals(transcript = [], vadEvents = [], frames = [], events = []) {
  const flagged = [];
  const candidateTurns = transcript.filter((t) => t.role === 'user');
  // Candidate mic edges on the recording clock.
  const vadStarts = vadEvents.filter((v) => v.edge === 'start').map((v) => v.offsetMs).sort((a, b) => a - b);
  const vadEnds = vadEvents.filter((v) => v.edge === 'end').map((v) => v.offsetMs).sort((a, b) => a - b);
  // Moments the interviewer bot FINISHED speaking (question fully asked).
  const botSpeechEnds = (events || [])
    .filter((e) => e && (e.type === 'turn_boundary' || e.type === 'interrupted'))
    .map((e) => e.offsetMs)
    .sort((a, b) => a - b);
  const haveBotTiming = botSpeechEnds.length > 0;

  for (const turn of candidateTurns) {
    const text = String(turn.text || '');
    if (text.length < 200) continue;
    // `offsetMs` on a user turn is its completion (turn-boundary) time.
    const turnEnd = turn.offsetMs || 0;

    let pauseStart;
    let speechStart;
    let excludesBotTalk;
    if (haveBotTiming) {
      // When did the bot finish asking the question this answer responds to?
      const botDone = botSpeechEnds.filter((e) => e < turnEnd).pop();
      if (botDone == null) continue;
      // When did the candidate actually START speaking? First mic activity
      // after the bot finished (fall back to the last mic-start before the turn).
      speechStart = vadStarts.find((s) => s >= botDone && s <= turnEnd)
        ?? vadStarts.filter((s) => s <= turnEnd).pop();
      if (speechStart == null || speechStart < botDone) continue;
      pauseStart = botDone;
      excludesBotTalk = true;
    } else {
      // Legacy sessions without recording events: fall back to the old
      // mic-silence heuristic (bot talk time cannot be excluded here).
      pauseStart = vadEnds.filter((e) => e < turnEnd).pop() ?? 0;
      speechStart = turnEnd;
      excludesBotTalk = false;
    }

    const gapMs = speechStart - pauseStart;
    if (gapMs < 4_000) continue;
    // Find the nearest frame for a rough anchor (helpful for the reviewer).
    let anchorFrame = null;
    for (const f of frames) if (f.offsetMs <= speechStart) anchorFrame = f;
    flagged.push({
      offsetMs: anchorFrame?.offsetMs ?? speechStart,
      type: 'read_pause',
      description:
        `Long silent pause (~${Math.round(gapMs / 1000)} s) ` +
        `${excludesBotTalk ? 'after the interviewer finished asking, ' : ''}before a long, ` +
        `fluent answer — may indicate the candidate was reading from another source.`,
      confidence: 0.55,
    });
  }
  return flagged;
}

/** Given a signal offset and questions timeline, best-guess which question is active. */
function alignQuestionIndex(offsetMs, questions, transcript) {
  if (!Array.isArray(questions) || questions.length === 0) return {};
  const modelTurns = (transcript || []).filter((t) => t.role === 'model');
  if (modelTurns.length === 0) return {};
  // Naive keyword match: find the last model turn whose text contains a
  // non-trivial phrase from any question and use that question's index.
  let best = { qIdx: -1, at: -1 };
  for (const turn of modelTurns) {
    if ((turn.offsetMs || 0) > offsetMs) break;
    const t = String(turn.text || '').toLowerCase();
    for (let i = 0; i < questions.length; i++) {
      const q = String(questions[i].text || '').toLowerCase();
      if (!q || q.length < 12) continue;
      const words = q.split(/\s+/).filter((w) => w.length > 4);
      const key = words.slice(0, 4).join(' ');
      if (key && t.includes(key)) {
        best = { qIdx: i, at: turn.offsetMs || 0 };
      }
    }
  }
  if (best.qIdx < 0) return {};
  return {
    questionIndex: best.qIdx,
    questionLabel: questions[best.qIdx].label || `Question ${best.qIdx + 1}`,
  };
}

function overallLevel(signals) {
  const high = signals.filter((s) => s.confidence >= 0.7).length;
  const total = signals.length;
  if (total === 0) return { level: 'none', label: 'No integrity signals detected.' };
  if (high >= 3 || total >= 6) {
    return {
      level: 'high',
      label: 'Multiple integrity signals detected — likely reason for human follow-up.',
    };
  }
  if (total >= 2) {
    return {
      level: 'medium',
      label: 'Some integrity signals detected — human review recommended.',
    };
  }
  return {
    level: 'low',
    label: 'A minor integrity signal was flagged — review at your discretion.',
  };
}

/**
 * Public entry point.
 *
 * @param {{ session:object, template?:object }} opts session must include
 *   fraudProbePath, transcript, token, id; template may include questions.
 * @returns {Promise<{fraudReport: object|null}>}
 */
export async function analyzeSessionFraud({ session, template }) {
  const probePath = session?.fraudProbePath;
  if (!probePath) return { fraudReport: null };

  const bucket = getBucket();
  let probe;
  try {
    probe = await readProbeJson(bucket, probePath);
  } catch (e) {
    console.warn('[fraudAnalysis] could not read probe:', e?.message || e);
    return { fraudReport: null };
  }

  const frames = Array.isArray(probe.frames) ? probe.frames : [];
  const vadEvents = Array.isArray(probe.vadEvents) ? probe.vadEvents : [];
  const questions = Array.isArray(template?.questions) && template.questions.length
    ? template.questions
    : (Array.isArray(probe.questions) ? probe.questions : []);
  const transcript = Array.isArray(session.transcript) ? session.transcript : [];
  const recordingEvents = Array.isArray(session.recording?.events) ? session.recording.events : [];

  if (frames.length === 0) {
    return {
      fraudReport: {
        level: 'none',
        levelLabel: 'No webcam frames were captured (camera off or not permitted).',
        signals: [],
        framesAnalyzed: 0,
        notes: 'The candidate had no camera capture during this interview.',
        model: MODEL,
        generatedAt: Date.now(),
      },
    };
  }

  const chosen = pickFramesForAnalysis(frames);
  const signals = [];

  for (let i = 0; i < chosen.length; i += BATCH_SIZE) {
    const batch = chosen.slice(i, i + BATCH_SIZE);
    const findings = await analyzeBatch(batch);
    for (const f of findings) {
      const localIdx = Number(f.frameIndex);
      if (!Number.isInteger(localIdx) || localIdx < 0 || localIdx >= batch.length) continue;
      const src = batch[localIdx];
      for (const s of f.signals || []) {
        if (!SIGNAL_ENUM.includes(s.type)) continue;
        const conf = Math.max(0, Math.min(1, Number(s.confidence) || 0));
        if (conf < 0.4) continue;
        const alignment = alignQuestionIndex(src.offsetMs, questions, transcript);
        signals.push({
          offsetMs: src.offsetMs,
          type: s.type,
          description: `${String(s.description || '').slice(0, 200)} (${tsToLabel(src.offsetMs)})`,
          confidence: conf,
          ...alignment,
        });
      }
    }
  }

  // Layer in the transcript/VAD-derived read_pause signals.
  const readPause = inferReadPauseSignals(transcript, vadEvents, frames, recordingEvents);
  for (const p of readPause) {
    const alignment = alignQuestionIndex(p.offsetMs, questions, transcript);
    signals.push({ ...p, ...alignment });
  }

  // Merge near-duplicate signals (same type within a 6s window).
  const merged = [];
  const sorted = signals.slice().sort((a, b) => a.offsetMs - b.offsetMs);
  for (const s of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === s.type && (s.offsetMs - prev.offsetMs) < 6_000) {
      prev.confidence = Math.max(prev.confidence, s.confidence);
    } else {
      merged.push({ ...s });
    }
  }

  const level = overallLevel(merged);
  return {
    fraudReport: {
      level: level.level,
      levelLabel: level.label,
      signals: merged,
      framesAnalyzed: chosen.length,
      notes:
        `Analyzed ${chosen.length} of ${frames.length} captured webcam thumbnails. ` +
        `This is a probabilistic indicator meant to support human review — not an automated ` +
        `fraud determination.`,
      model: MODEL,
      generatedAt: Date.now(),
    },
  };
}
