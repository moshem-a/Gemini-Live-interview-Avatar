/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * One-time extractor: pulls the embedded default custom avatar image and voice
 * sample out of frontend/resources/live_service_configuration.ts and writes them
 * as static files under frontend/public/defaults/. This keeps the 8.7MB base64
 * out of the JS bundle while still shipping the owner's custom avatar/voice as
 * the system default (served statically by Vite in dev and Express in prod).
 *
 * Usage: node scripts/extractDefaults.js
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const configPath = resolve(root, 'frontend/resources/live_service_configuration.ts');
const outDir = resolve(root, 'frontend/public/defaults');

function parseConfig() {
  const raw = readFileSync(configPath, 'utf8');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('Could not locate config object in live_service_configuration.ts');
  }
  const json = raw.slice(start, end + 1);
  return JSON.parse(json);
}

/**
 * Trim a PCM WAV buffer to at most `maxSeconds` (keeps fmt chunk, shortens data).
 * Cuts the default replicated-voice sample down so it loads + uploads to the
 * Live API much faster, while staying long enough for good voice cloning.
 */
function trimWav(buf, maxSeconds) {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF') return buf;
  let pos = 12, fmtPos = -1, dataPos = -1, dataSize = 0;
  let sampleRate = 0, blockAlign = 2;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ') {
      fmtPos = pos + 8;
      sampleRate = buf.readUInt32LE(pos + 12);
      blockAlign = buf.readUInt16LE(pos + 20) || 2;
    } else if (id === 'data') {
      dataPos = pos + 8; dataSize = size; break;
    }
    pos += 8 + size + (size % 2);
  }
  if (!sampleRate || dataPos < 0) return buf;
  // Compute the TRUE byte rate from sampleRate*blockAlign (the stored byteRate
  // field can be wrong). Trim the data to maxSeconds and fix the headers.
  const trueByteRate = sampleRate * blockAlign;
  let maxBytes = Math.min(dataSize, trueByteRate * maxSeconds);
  maxBytes -= maxBytes % blockAlign;
  if (maxBytes >= dataSize) return buf;
  const out = Buffer.concat([buf.subarray(0, dataPos), buf.subarray(dataPos, dataPos + maxBytes)]);
  out.writeUInt32LE(out.length - 8, 4);          // RIFF chunk size
  if (fmtPos > 0) out.writeUInt32LE(trueByteRate, fmtPos + 8); // fix byteRate field
  out.writeUInt32LE(maxBytes, dataPos - 4);      // data chunk size
  return out;
}

function mimeToExt(mime) {
  if (!mime) return 'bin';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('png')) return 'png';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('pcm')) return 'pcm';
  return 'bin';
}

function main() {
  const cfg = parseConfig();
  mkdirSync(outDir, { recursive: true });

  const meta = { avatar: null, voice: null };

  const avatar = cfg?.avatarConfig?.customizedAvatar;
  if (avatar?.imageData) {
    const ext = mimeToExt(avatar.imageMimeType);
    const file = `avatar.${ext}`;
    writeFileSync(resolve(outDir, file), Buffer.from(avatar.imageData, 'base64'));
    meta.avatar = { file, mimeType: avatar.imageMimeType || 'image/jpeg' };
    console.log(`Wrote ${file} (${avatar.imageMimeType})`);
  } else {
    console.warn('No customizedAvatar.imageData found.');
  }

  const voice = cfg?.generationConfig?.speechConfig?.voiceConfig?.replicatedVoiceConfig;
  if (voice?.voiceSampleAudio) {
    const ext = mimeToExt(voice.mimeType);
    const file = `voice.${ext}`;
    let buf = Buffer.from(voice.voiceSampleAudio, 'base64');
    const before = buf.length;
    if (ext === 'wav') buf = trimWav(buf, 20); // ~20s is ample for voice cloning
    writeFileSync(resolve(outDir, file), buf);
    meta.voice = { file, mimeType: voice.mimeType || 'audio/wav' };
    console.log(`Wrote ${file} (${voice.mimeType}) ${(before / 1048576).toFixed(1)}MB -> ${(buf.length / 1048576).toFixed(1)}MB`);
  } else {
    console.warn('No replicatedVoiceConfig.voiceSampleAudio found.');
  }

  // The default language the owner recorded in (used as a fallback default).
  meta.languageCode = cfg?.generationConfig?.speechConfig?.languageCode || 'en-US';
  writeFileSync(resolve(outDir, 'defaults.json'), JSON.stringify(meta, null, 2));
  console.log('Wrote defaults.json', meta);
}

main();
