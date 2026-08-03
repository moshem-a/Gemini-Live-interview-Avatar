/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * One-off generator for prebuilt-voice preview clips.
 *
 * For each Gemini Live prebuilt voice, opens a BidiGenerateContent session
 * (voice-only / AUDIO modality), has the model speak a short fixed sample
 * sentence, captures the streamed PCM16 audio, and writes a WAV file to
 * frontend/public/voice-samples/{Voice}.wav. The Voice picker in the template
 * editor plays these clips so companies can hear a voice before selecting it.
 *
 * Run once (re-run to refresh) with ADC credentials + project env set:
 *
 *   node --env-file=backend/.env.local backend/scripts/generateVoiceSamples.js
 *
 * or, if the env is already exported:
 *
 *   node backend/scripts/generateVoiceSamples.js
 *
 * Requires: GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION and Application Default
 * Credentials (`gcloud auth application-default login`).
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { GoogleAuth } from 'google-auth-library';
import { WebSocket } from 'ws';

// Keep in sync with PREBUILT_VOICES in frontend/types/interview.ts.
const PREBUILT_VOICES = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr'];

const MODEL = process.env.LIVE_AVATAR_MODEL || 'gemini-3.1-flash-live-preview-04-2026';
const SAMPLE_TEXT =
  "Hi, I'm your interviewer today. When you're ready, we'll begin. Take your time and think out loud.";

const PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'global';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../../frontend/public/voice-samples');

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

function bidiEndpoint() {
  // The bidi service has no 'global' host — mirror the proxy and fall back to
  // us-central1 while keeping the model's location path as configured.
  const host = LOCATION === 'global' ? 'us-central1' : LOCATION;
  return `wss://${host}-aiplatform.googleapis.com//ws/google.cloud.aiplatform.v1beta1.LlmBidiService/BidiGenerateContent`;
}

/** Wrap raw little-endian PCM16 mono bytes in a minimal WAV container. */
function pcm16ToWav(pcm, sampleRate) {
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);       // PCM fmt chunk size
  header.writeUInt16LE(1, 20);        // audio format = PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bytesPerSample * 8, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function generateOne(voiceName, accessToken) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(bidiEndpoint(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Goog-User-Project': PROJECT,
        'Content-Type': 'application/json',
      },
    });

    const chunks = [];
    let sampleRate = 24000;
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; try { ws.close(); } catch {} reject(new Error('timed out')); }
    }, 60_000);

    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) return reject(err);
      if (!chunks.length) return reject(new Error('no audio returned'));
      resolve({ pcm: Buffer.concat(chunks), sampleRate });
    };

    ws.on('open', () => {
      ws.send(JSON.stringify({
        setup: {
          model: `projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${MODEL}`,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
          },
          systemInstruction: {
            parts: [{ text: 'You are an interview assistant. Say EXACTLY the sentence the user gives you, word for word, and nothing else.' }],
          },
        },
      }));
    });

    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }

      if (msg.setupComplete) {
        ws.send(JSON.stringify({
          clientContent: {
            turns: [{ role: 'user', parts: [{ text: `Say: "${SAMPLE_TEXT}"` }] }],
            turnComplete: true,
          },
        }));
        return;
      }

      const parts = msg.serverContent?.modelTurn?.parts || [];
      for (const p of parts) {
        const inline = p.inlineData;
        if (inline?.data && String(inline.mimeType || '').startsWith('audio/')) {
          const m = /rate=(\d+)/.exec(inline.mimeType);
          if (m) sampleRate = parseInt(m[1], 10);
          chunks.push(Buffer.from(inline.data, 'base64'));
        }
      }

      if (msg.serverContent?.turnComplete) finish();
    });

    ws.on('error', (e) => finish(e));
    ws.on('close', () => finish());
  });
}

async function main() {
  if (!PROJECT) {
    console.error('GOOGLE_CLOUD_PROJECT is not set. Set it (and GOOGLE_CLOUD_LOCATION) and ensure ADC is configured.');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const client = await auth.getClient();
  let ok = 0;
  for (const voice of PREBUILT_VOICES) {
    process.stdout.write(`Generating ${voice}… `);
    try {
      // Refresh the token per voice — sessions are short but tokens can expire.
      const { token } = await client.getAccessToken();
      const { pcm, sampleRate } = await generateOne(voice, token);
      const wav = pcm16ToWav(pcm, sampleRate);
      const outPath = path.join(OUT_DIR, `${voice}.wav`);
      fs.writeFileSync(outPath, wav);
      console.log(`ok (${(wav.length / 1024).toFixed(0)} KB @ ${sampleRate} Hz) → ${path.relative(process.cwd(), outPath)}`);
      ok++;
    } catch (e) {
      console.log(`FAILED: ${e?.message || e}`);
    }
  }
  console.log(`\nDone: ${ok}/${PREBUILT_VOICES.length} voice samples written to ${OUT_DIR}`);
  process.exit(ok === PREBUILT_VOICES.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
