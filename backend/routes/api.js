/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * Interview API: JD->skills, session finalize/evaluate, signed recording URLs.
 * All routes require a Firebase ID token; ownership is re-derived server-side.
 */
import express from 'express';
import { getDb, getBucket, verifyIdToken } from '../lib/firebaseAdmin.js';
import { extractSkills, evaluateSession, generateTemplateFromTitle } from '../services/evaluation.js';
import { generateAvatarImage } from '../services/vertexImage.js';

export const apiRouter = express.Router();

async function requireUser(req, res) {
  const decoded = await verifyIdToken(req.headers.authorization);
  if (!decoded) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  return decoded;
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

// Finalize a session: evaluate the transcript and write results.
// Callable by the owner (re-run) or by the candidate who owns the session.
apiRouter.post('/sessions/:id/finalize', async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  const sessionId = req.params.id;
  try {
    const db = getDb();
    const sessionRef = db.collection('sessions').doc(sessionId);
    const snap = await sessionRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const session = snap.data();

    const isOwner = session.ownerUid === user.uid;
    const isCandidate = session.candidateUid === user.uid;
    if (!isOwner && !isCandidate) return res.status(403).json({ error: 'Forbidden.' });

    if (session.status === 'evaluated' && !isOwner) {
      return res.json({ status: 'evaluated' });
    }
    if (session.status === 'in_progress') {
      return res.status(409).json({ error: 'Interview still in progress.' });
    }

    const tplSnap = await db.collection('templates').doc(session.templateId).get();
    if (!tplSnap.exists) return res.status(404).json({ error: 'Template not found.' });
    const template = { id: tplSnap.id, ...tplSnap.data() };

    await sessionRef.update({ status: 'evaluating' });
    const evaluation = await evaluateSession(template, session);
    await sessionRef.update({ evaluation, status: 'evaluated' });

    res.json({ status: 'evaluated' });
  } catch (e) {
    console.error('[api] finalize error:', e);
    try { await getDb().collection('sessions').doc(sessionId).update({ status: 'error' }); } catch { /* ignore */ }
    res.status(500).json({ error: e.message || 'Evaluation failed.' });
  }
});

// Mint a short-lived signed URL to stream a recording (owner only).
apiRouter.post('/recordings/:id/url', async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  try {
    const db = getDb();
    const snap = await db.collection('sessions').doc(req.params.id).get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const session = snap.data();
    if (session.ownerUid !== user.uid) return res.status(403).json({ error: 'Forbidden.' });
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
