/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-side composer: takes the per-timeslice WebM parts a candidate uploaded
 * during the interview (recordings/{token}/{sessionId}/part-NNNN.webm) and
 * assembles them into a single playable recordings/{token}/{sessionId}.webm.
 *
 * GCS `compose` (bucket.combine) is a metadata-only concatenation on the server
 * side — no bytes are downloaded — but caps at 32 sources per call, so for long
 * interviews we build a small tree of intermediate files.
 *
 * After compose, we optionally download the composed file and rewrite the EBML
 * Duration header via `fix-webm-duration` so the seek bar shows the right
 * length (browsers otherwise report Infinity for MediaRecorder-produced WebMs).
 * That step is capped at 60 min to bound memory on Cloud Run.
 */
import { Blob } from 'node:buffer';
import fixWebmDurationMod from 'fix-webm-duration';
import { getBucket } from '../lib/firebaseAdmin.js';

const fixWebmDuration = fixWebmDurationMod?.default || fixWebmDurationMod;

const COMPOSE_LIMIT = 32;
const PART_NAME_RE = /^part-(\d{4})\.webm$/;
const DURATION_FIX_MAX_MS = 60 * 60 * 1000; // 60 min

/**
 * Fetch all part-*.webm objects DIRECTLY under `prefix`, ordered by index.
 * We deliberately exclude files nested one level deeper (e.g. `r1/part-*`),
 * since those belong to a different resume segment produced by a fresh
 * MediaRecorder whose EBML header wouldn't line up with these bytes.
 */
async function listSessionParts(bucket, prefix) {
  const [files] = await bucket.getFiles({ prefix, autoPaginate: true });
  const parts = [];
  for (const f of files) {
    if (!f.name.startsWith(prefix)) continue;
    const relPath = f.name.slice(prefix.length);
    const m = PART_NAME_RE.exec(relPath);
    if (!m) continue;
    parts.push({ file: f, index: parseInt(m[1], 10) });
  }
  parts.sort((a, b) => a.index - b.index);
  return parts;
}

/** Multi-pass compose with a bottom-up tree respecting GCS's 32-source limit. */
async function composeTree(bucket, sourceFiles, finalName) {
  let level = sourceFiles.slice();
  let tempSeq = 0;
  const finalFile = bucket.file(finalName);
  const prefix = finalName.replace(/\.webm$/, '/');

  // Combine into intermediate _compose-*.webm files until we can fit into one call.
  while (level.length > COMPOSE_LIMIT) {
    const next = [];
    for (let i = 0; i < level.length; i += COMPOSE_LIMIT) {
      const group = level.slice(i, i + COMPOSE_LIMIT);
      const tempName = `${prefix}_compose-${String(tempSeq++).padStart(4, '0')}.webm`;
      const dest = bucket.file(tempName);
      await bucket.combine(group, dest, { contentType: 'video/webm' });
      next.push(dest);
    }
    level = next;
  }

  // Final combine → destination.
  await bucket.combine(level, finalFile, { contentType: 'video/webm' });
  return finalFile;
}

/** Best-effort: rewrite the EBML Duration element on the composed file. */
async function applyDurationFix(bucket, finalFile, durationMs) {
  if (!durationMs || durationMs > DURATION_FIX_MAX_MS) return { fixed: false, reason: 'skipped' };
  if (typeof fixWebmDuration !== 'function') return { fixed: false, reason: 'no-lib' };
  try {
    const [bytes] = await finalFile.download();
    const blob = new Blob([bytes], { type: 'video/webm' });
    const fixed = await fixWebmDuration(blob, durationMs, { logger: false });
    const buf = Buffer.from(await fixed.arrayBuffer());
    await finalFile.save(buf, { resumable: true, contentType: 'video/webm', metadata: { cacheControl: 'no-cache' } });
    return { fixed: true, size: buf.length };
  } catch (e) {
    console.warn('[composeRecording] duration fix failed:', e?.message || e);
    return { fixed: false, reason: 'error' };
  }
}

/**
 * Compose all `part-NNNN.webm` under the session's active prefix (either the
 * default `recordings/{token}/{sessionId}/` or a resume subprefix like
 * `recordings/{token}/{sessionId}/r1/`) into `recordings/{token}/{sessionId}.webm`.
 *
 * @param {{
 *   interviewToken: string,
 *   sessionId: string,
 *   partPathPrefix?: string,
 *   durationMs?: number,
 *   mimeType?: string,
 * }} opts
 * @returns {Promise<{storagePath: string, size: number, partsUsed: number, durationMs: number, durationFixed: boolean}>}
 */
export async function composeSessionRecording({
  interviewToken, sessionId, partPathPrefix, durationMs = 0,
}) {
  if (!interviewToken || !sessionId) throw new Error('interviewToken and sessionId are required');
  const bucket = getBucket();

  const prefix = partPathPrefix || `recordings/${interviewToken}/${sessionId}/`;
  if (!prefix.endsWith('/')) throw new Error('partPathPrefix must end with a "/"');
  const finalName = `recordings/${interviewToken}/${sessionId}.webm`;

  const parts = await listSessionParts(bucket, prefix);
  if (parts.length === 0) {
    const err = new Error('NO_PARTS');
    err.code = 'NO_PARTS';
    throw err;
  }
  if (parts[0].index !== 0) {
    // Without part-0000 (which carries the EBML header + Tracks element) the
    // composed file is unplayable. Fail loud so the caller knows.
    const err = new Error('MISSING_INITIALIZATION');
    err.code = 'MISSING_INITIALIZATION';
    throw err;
  }

  console.log(`[composeRecording] composing ${parts.length} parts from ${prefix} → ${finalName}`);
  const finalFile = await composeTree(bucket, parts.map((p) => p.file), finalName);
  const [metadata] = await finalFile.getMetadata();
  const size = Number(metadata.size || 0);

  const fixResult = await applyDurationFix(bucket, finalFile, durationMs);

  // Best-effort cleanup of ALL parts / intermediate files for this session
  // (including any abandoned resume-segment subprefixes). Never fail on cleanup.
  const cleanupRoot = `recordings/${interviewToken}/${sessionId}/`;
  try {
    await bucket.deleteFiles({ prefix: cleanupRoot, force: true });
    console.log(`[composeRecording] cleaned up parts under ${cleanupRoot}`);
  } catch (e) {
    console.warn('[composeRecording] cleanup failed (non-fatal):', e?.message || e);
  }

  return {
    storagePath: finalName,
    size,
    partsUsed: parts.length,
    durationMs,
    durationFixed: fixResult.fixed,
  };
}
