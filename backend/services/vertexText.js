/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-side Vertex AI generateContent helper. Uses ADC (same credentials as
 * the proxy / Firebase Admin) and supports structured JSON output via
 * responseSchema. Runs on the backend so prompts and the JD stay private and
 * are not subject to the client rate-limiter.
 */
import { GoogleAuth } from 'google-auth-library';
import fetch from 'node-fetch';

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

const PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'global';

function endpoint(model) {
  const host = LOCATION === 'global' ? 'aiplatform.googleapis.com' : `${LOCATION}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${model}:generateContent`;
}

async function token() {
  const client = await auth.getClient();
  const t = await client.getAccessToken();
  return t.token;
}

/**
 * Generate structured JSON. Returns the parsed object.
 *
 * `parts` (optional) lets the caller assemble a richer user turn — e.g. a
 * mix of text and inline images: `[{ text }, { inlineData:{ mimeType, data:base64 } }, ...]`.
 * When provided, `user` is ignored.
 *
 * @param {{ model:string, system:string, user?:string, parts?:Array<object>, schema?:object, temperature?:number }} opts
 */
export async function generateJson({ model, system, user, parts, schema, temperature = 0.2 }) {
  if (!PROJECT) throw new Error('GOOGLE_CLOUD_PROJECT not set.');
  const userParts = Array.isArray(parts) && parts.length ? parts : [{ text: user || '' }];
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: userParts }],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json',
      ...(schema ? { responseSchema: schema } : {}),
    },
  };

  const res = await fetch(endpoint(model), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await token()}`,
      'Content-Type': 'application/json',
      'X-Goog-User-Project': PROJECT,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`generateContent failed (${res.status}): ${text}`);
  }

  const data = await res.json();
  const responseParts = data?.candidates?.[0]?.content?.parts || [];
  const text = responseParts.map((p) => p.text || '').join('').trim();
  if (!text) throw new Error('Empty response from model.');

  try {
    return JSON.parse(text);
  } catch {
    // One repair attempt: strip code fences / leading prose.
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end !== -1) return JSON.parse(text.slice(start, end + 1));
    throw new Error('Model did not return valid JSON.');
  }
}

export { PROJECT, LOCATION };
