/**
 * Deploy Firestore + Storage security rules via the Firebase Rules REST API.
 * Auth: uses the access token in CLOUDSDK_AUTH_ACCESS_TOKEN (or arg).
 * Usage: node scripts/deployRules.mjs <projectId> <storageBucket>
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const PROJECT = process.argv[2];
const BUCKET = process.argv[3];
const TOKEN = process.env.CLOUDSDK_AUTH_ACCESS_TOKEN;
if (!PROJECT || !BUCKET || !TOKEN) {
  console.error('Need projectId, storageBucket args and CLOUDSDK_AUTH_ACCESS_TOKEN');
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${TOKEN}`,
  'X-Goog-User-Project': PROJECT,
  'Content-Type': 'application/json',
};

async function api(path, method, body) {
  const res = await fetch(`https://firebaserules.googleapis.com/v1/${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text}`);
  return JSON.parse(text);
}

async function deploy(rulesFile, releaseName, fileLabel) {
  const content = readFileSync(resolve(root, rulesFile), 'utf8');
  const ruleset = await api(`projects/${PROJECT}/rulesets`, 'POST', {
    source: { files: [{ name: fileLabel, content }] },
  });
  console.log(`  ruleset: ${ruleset.name}`);
  // Upsert the release (create, or update if it already exists).
  const releasePath = `projects/${PROJECT}/releases/${releaseName}`;
  try {
    await api(`projects/${PROJECT}/releases`, 'POST', { name: releasePath, rulesetName: ruleset.name });
    console.log(`  created release ${releaseName}`);
  } catch (e) {
    if (String(e).includes('409') || String(e).toLowerCase().includes('already exists')) {
      await api(releasePath, 'DELETE');
      await api(`projects/${PROJECT}/releases`, 'POST', { name: releasePath, rulesetName: ruleset.name });
      console.log(`  replaced release ${releaseName}`);
    } else {
      throw e;
    }
  }
}

console.log('Deploying Firestore rules…');
await deploy('firestore.rules', 'cloud.firestore', 'firestore.rules');
console.log('Deploying Storage rules…');
await deploy('storage.rules', `firebase.storage/${BUCKET}`, 'storage.rules');
console.log('Done.');
