/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * Text-to-image avatar generation via Vertex AI Imagen (predict). Produces a
 * front-facing portrait suitable for the Live Avatar customizedAvatar input.
 */
import { GoogleAuth } from 'google-auth-library';
import fetch from 'node-fetch';

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
// Imagen needs a regional endpoint (not "global").
const IMAGE_LOCATION = process.env.IMAGE_LOCATION || 'us-central1';
const IMAGE_MODEL = process.env.IMAGE_MODEL || 'imagen-3.0-generate-002';

async function token() {
  const client = await auth.getClient();
  return (await client.getAccessToken()).token;
}

/**
 * Generate an avatar portrait from a short description. Returns base64 PNG.
 * @param {string} description e.g. "friendly professional woman in her 30s, business attire"
 */
export async function generateAvatarImage(description) {
  if (!PROJECT) throw new Error('GOOGLE_CLOUD_PROJECT not set.');
  const desc = String(description || '').trim().slice(0, 500) || 'a friendly professional interviewer';

  const prompt =
    `A professional headshot portrait of ${desc}. ` +
    `Front-facing, looking directly at the camera, calm friendly neutral expression, ` +
    `head and shoulders, plain soft studio background, even soft lighting, photorealistic, ` +
    `sharp focus, high detail, vertical portrait framing.`;

  const url = `https://${IMAGE_LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${IMAGE_LOCATION}/publishers/google/models/${IMAGE_MODEL}:predict`;
  const body = {
    instances: [{ prompt }],
    parameters: {
      sampleCount: 1,
      aspectRatio: '9:16',
      personGeneration: 'allow_adult',
      addWatermark: false,
    },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', 'X-Goog-User-Project': PROJECT },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Imagen predict failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
  if (!b64) {
    const reason = data?.predictions?.[0]?.raiFilteredReason || 'no image returned (it may have been filtered)';
    throw new Error(`Avatar generation failed: ${reason}`);
  }
  const mimeType = data?.predictions?.[0]?.mimeType || 'image/png';
  return { imageBase64: b64, mimeType };
}
