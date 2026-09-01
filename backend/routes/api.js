/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * Interview API: JD->skills, session finalize/evaluate, signed recording URLs.
 * All routes require a Firebase ID token; ownership is re-derived server-side.
 */
import express from 'express';
import { getAdmin, getDb, getBucket, verifyIdToken } from '../lib/firebaseAdmin.js';
import { extractSkills, evaluateSession, generateTemplateFromTitle } from '../services/evaluation.js';
import { generateAvatarImage } from '../services/vertexImage.js';
import { composeSessionRecording } from '../services/composeRecording.js';
import { analyzeSessionFraud } from '../services/fraudAnalysis.js';

export const apiRouter = express.Router();

async function requireUser(req, res) {
  const decoded = await verifyIdToken(req.headers.authorization);
  if (!decoded) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  return decoded;
}

// Keep in sync with SUPER_ADMIN_EMAILS (frontend) / isSuperAdmin() (firestore.rules).
const SUPER_ADMIN_EMAILS = [
  'admin@moshem.altostrat.com',
  'moshem@google.com',
];

function isSuperAdmin(user) {
  return !!user?.email && SUPER_ADMIN_EMAILS.includes(user.email);
}

/**
 * Mirror the firestore.rules access model for a session: the requesting user may
 * access it if they are a super-admin, the session owner, or an approved
 * recruiter of the same company (co-viewing within a tenant).
 */
async function canAccessSession(user, session) {
  if (isSuperAdmin(user)) return true;
  if (session.ownerUid === user.uid) return true;
  if (session.companyId) {
    try {
      const userSnap = await getDb().collection('users').doc(user.uid).get();
      const u = userSnap.exists ? userSnap.data() : null;
      if (u && u.status === 'approved' && u.companyId === session.companyId) return true;
    } catch (e) {
      console.error('[api] canAccessSession user lookup failed:', e?.message || e);
    }
  }
  return false;
}

// JD -> skills (interviewer only; reject anonymous).
apiRouter.post('/templates/parse-jd', async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  if (user.firebase?.sign_in_provider === 'anonymous') {
    return res.status(403).json({ error: 'Interviewer account required.' });
  }
  try {
    const { jobDescription, role, roleType, interviewType, seniority } = req.body || {};
    if (!jobDescription || !jobDescription.trim()) {
      return res.status(400).json({ error: 'jobDescription is required.' });
    }
    const result = await extractSkills({ jobDescription, role, roleType, interviewType, seniority });
    res.json(result);
  } catch (e) {
    console.error('[api] parse-jd error:', e);
    res.status(500).json({ error: e.message || 'Failed to parse job description.' });
  }
});

// Auto-fill a complete interview template from a job title (interviewer only).
apiRouter.post('/templates/generate-from-title', async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  if (user.firebase?.sign_in_provider === 'anonymous') {
    return res.status(403).json({ error: 'Interviewer account required.' });
  }
  try {
    const { title } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'title is required.' });
    }
    res.json(await generateTemplateFromTitle(title));
  } catch (e) {
    console.error('[api] generate-from-title error:', e);
    res.status(500).json({ error: e.message || 'Auto-fill failed.' });
  }
});

// Generate an AI avatar portrait from a description (interviewer only).
apiRouter.post('/avatars/generate', async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  if (user.firebase?.sign_in_provider === 'anonymous') {
    return res.status(403).json({ error: 'Interviewer account required.' });
  }
  try {
    const { description } = req.body || {};
    const out = await generateAvatarImage(description);
    res.json(out); // { imageBase64, mimeType }
  } catch (e) {
    console.error('[api] avatar generate error:', e);
    res.status(500).json({ error: e.message || 'Avatar generation failed.' });
  }
});

/**
 * Central finalize runner. Called from both /finalize (candidate happy path,
 * interviewer re-run) and /kickoff-finalize (sendBeacon fallback).
 *
 * Uses a Firestore transaction guard so concurrent triggers can't both run
 * compose+evaluate. If we can't claim the session (someone else did already,
 * or it's already evaluated), we return early with { alreadyRunning:true } or
 * { alreadyDone:true }.
 */
export async function runFinalizeSession(sessionId, actorUid) {
  const db = getDb();
  const sessionRef = db.collection('sessions').doc(sessionId);

  // Transactional guard: if someone else is already evaluating or done, exit.
  const claim = await db.runTransaction(async (tx) => {
    const snap = await tx.get(sessionRef);
    if (!snap.exists) throw Object.assign(new Error('Session not found.'), { httpStatus: 404 });
    const session = snap.data();
    if (session.evaluation && session.status === 'evaluated') {
      return { proceed: false, alreadyDone: true, session };
    }
    if (session.status === 'evaluating') {
      return { proceed: false, alreadyRunning: true, session };
    }
    const isOwner = session.ownerUid === actorUid;
    const isCandidate = session.candidateUid === actorUid;
    if (!isOwner && !isCandidate) {
      throw Object.assign(new Error('Forbidden.'), { httpStatus: 403 });
    }
    tx.update(sessionRef, { status: 'evaluating' });
    return { proceed: true, session };
  });

  if (!claim.proceed) {
    return { status: claim.alreadyDone ? 'evaluated' : 'evaluating', ...claim };
  }

  let session = { ...claim.session };
  try {
    // Compose phase — only when the recording arrived in chunks.
    const rec = session.recording || null;
    if (rec && (rec.format === 'chunked' || (rec.parts && rec.parts > 0)) && !rec.storagePath) {
      try {
        const result = await composeSessionRecording({
          interviewToken: session.token,
          sessionId,
          // Prefer the client-supplied prefix so we compose the CURRENT
          // segment when the candidate rejoined after a disconnect.
          partPathPrefix: rec.partPathPrefix || undefined,
          durationMs: rec.durationMs || 0,
        });
        await sessionRef.update({
          'recording.storagePath': result.storagePath,
          'recording.format': 'single',
          'recording.size': result.size,
        });
        session.recording = { ...rec, storagePath: result.storagePath, format: 'single', size: result.size };
        console.log(`[finalize] composed ${result.partsUsed} parts → ${result.storagePath} (${result.size} B, duration-fixed=${result.durationFixed})`);
      } catch (composeErr) {
        console.warn('[finalize] compose failed, continuing to evaluation without recording link:', composeErr?.message || composeErr);
      }
    }

    // Load template (needed for evaluation).
    const tplSnap = await db.collection('templates').doc(session.templateId).get();
    if (!tplSnap.exists) throw Object.assign(new Error('Template not found.'), { httpStatus: 404 });
    const template = { id: tplSnap.id, ...tplSnap.data() };

    const evaluation = await evaluateSession(template, session);
    // If the transcript was very short, flag the report.
    if (!Array.isArray(session.transcript) || session.transcript.length < 2) {
      evaluation.flags = [...(evaluation.flags || []), 'Interview ended early — evaluation may be unreliable.'];
    }

    // Fraud / integrity analysis — best-effort. This is an experimental POC
    // module and MUST NOT block evaluation. Any error is swallowed and the
    // interview still evaluates normally.
    let fraudReport = null;
    if (session.fraudProbePath) {
      try {
        const res = await analyzeSessionFraud({ session, template });
        fraudReport = res.fraudReport;
      } catch (fraudErr) {
        console.warn('[finalize] fraud analysis failed:', fraudErr?.message || fraudErr);
      }
    }

    const update = { evaluation, status: 'evaluated' };
    if (fraudReport) update.fraudReport = fraudReport;
    await sessionRef.update(update);
    return { status: 'evaluated' };
  } catch (err) {
    try { await sessionRef.update({ status: 'error' }); } catch { /* ignore */ }
    throw err;
  }
}

// Finalize a session: compose (if needed) + evaluate. Callable by owner or candidate.
apiRouter.post('/sessions/:id/finalize', async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  const sessionId = req.params.id;
  try {
    const result = await runFinalizeSession(sessionId, user.uid);
    res.json(result);
  } catch (e) {
    console.error('[api] finalize error:', e);
    res.status(e.httpStatus || 500).json({ error: e.message || 'Evaluation failed.' });
  }
});

/**
 * sendBeacon target — fires from the browser on `pagehide` when the candidate
 * closes the tab. Body: text/plain containing JSON:
 *   { idToken, candidateUid, parts?, transcript? }
 *
 * sendBeacon cannot set custom Authorization headers, so we ship the ID token
 * inside the body and verify server-side.
 *
 * Returns 202 Accepted immediately; the actual compose+evaluate runs via
 * setImmediate() in the background (Cloud Run must have "CPU always allocated"
 * for the background work to reliably complete after the response is sent).
 */
async function readTextBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'string') return resolve(req.body);
    let chunks = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { chunks += c; if (chunks.length > 100_000) req.destroy(); });
    req.on('end', () => resolve(chunks));
    req.on('error', reject);
  });
}

apiRouter.post(
  '/sessions/:id/kickoff-finalize',
  express.text({ type: '*/*', limit: '100kb' }),
  async (req, res) => {
    const sessionId = req.params.id;
    try {
      const raw = typeof req.body === 'string' ? req.body : await readTextBody(req);
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { /* keep {} */ }
      const { idToken, candidateUid, parts, transcript } = body;
      if (!idToken) return res.status(400).json({ error: 'idToken required' });

      let decoded;
      try { decoded = await getAdmin().auth().verifyIdToken(idToken); }
      catch (e) { return res.status(401).json({ error: 'Invalid token' }); }
      if (candidateUid && decoded.uid !== candidateUid) {
        return res.status(403).json({ error: 'Token/candidate mismatch' });
      }

      const db = getDb();
      const sessionRef = db.collection('sessions').doc(sessionId);
      const snap = await sessionRef.get();
      if (!snap.exists) return res.status(404).json({ error: 'Session not found' });
      const session = snap.data();
      if (session.candidateUid !== decoded.uid) return res.status(403).json({ error: 'Forbidden' });

      if (session.status === 'evaluated' || session.status === 'evaluating') {
        return res.status(204).end();
      }

      // Optimistically merge last-known state (Admin SDK bypasses client rules).
      // If the periodic writeProgress already stored a longer transcript
      // (e.g. resumed sessions have prior turns loaded), keep it — the beacon
      // body is truncated to fit into sendBeacon's ~64 KB budget.
      const update = { status: 'awaiting_finalize', lastActiveAt: Date.now() };
      if (Array.isArray(transcript) && transcript.length) {
        const existing = Array.isArray(session.transcript) ? session.transcript : [];
        if (transcript.length >= existing.length) update.transcript = transcript;
      }
      if (typeof parts === 'number' && parts >= 0) {
        // Prefer the client's already-stamped partPathPrefix (which knows
        // about resume subprefixes). Fall back to the default location.
        const preserved = session.recording?.partPathPrefix
          || `recordings/${session.token}/${sessionId}/`;
        update['recording.parts'] = parts;
        update['recording.partPathPrefix'] = preserved;
        update['recording.format'] = 'chunked';
      }
      await sessionRef.update(update);

      // Kick the compose+evaluate work off in the background.
      res.status(202).end();
      setImmediate(() => {
        runFinalizeSession(sessionId, decoded.uid).catch((err) => {
          console.error('[kickoff-finalize] background run failed:', err?.message || err);
        });
      });
    } catch (e) {
      console.error('[api] kickoff-finalize error:', e);
      if (!res.headersSent) res.status(500).json({ error: e.message || 'kickoff-finalize failed' });
    }
  },
);

// Mint a short-lived signed URL to stream a recording (owner only).
apiRouter.post('/recordings/:id/url', async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  try {
    const db = getDb();
    const snap = await db.collection('sessions').doc(req.params.id).get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const session = snap.data();
    if (!(await canAccessSession(user, session))) return res.status(403).json({ error: 'Forbidden.' });
    if (!session.recording?.storagePath) return res.status(404).json({ error: 'No recording.' });

    const [url] = await getBucket().file(session.recording.storagePath).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 60 * 60 * 1000,
    });
    res.json({ url });
  } catch (e) {
    console.error('[api] signed url error:', e);
    res.status(500).json({ error: e.message || 'Could not create URL.' });
  }
});
