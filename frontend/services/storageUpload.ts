/**
 * Resumable upload of an interview recording to Cloud Storage.
 * Path: recordings/{interviewToken}/{sessionId}.webm
 */
import { ref, uploadBytes, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { storage } from '../lib/firebase';

/**
 * Upload an interviewer-owned asset (custom avatar image / voice sample) and
 * return a tokenized download URL. The URL is a capability link, so candidates
 * (a different anonymous uid) can fetch it without Storage read permission.
 */
export async function uploadAsset(
  uid: string,
  kind: 'avatars' | 'voices' | 'logos',
  file: File,
): Promise<{ url: string; mimeType: string }> {
  if (!storage) throw new Error('Storage not configured.');
  const ext = file.name.includes('.') ? file.name.split('.').pop() : 'bin';
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const storagePath = `accounts/${uid}/${kind}/${id}`;
  const r = ref(storage, storagePath);
  await uploadBytes(r, file, { contentType: file.type || undefined });
  const url = await getDownloadURL(r);
  const fallbackMime = kind === 'voices' ? 'audio/wav' : 'image/png';
  return { url, mimeType: file.type || fallbackMime };
}

/** Upload a generated avatar (base64) and return a tokenized download URL. */
export async function uploadGeneratedAvatar(
  uid: string,
  imageBase64: string,
  mimeType = 'image/png',
): Promise<{ url: string; mimeType: string }> {
  if (!storage) throw new Error('Storage not configured.');
  const bytes = Uint8Array.from(atob(imageBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const ext = mimeType.includes('png') ? 'png' : 'jpg';
  const path = `accounts/${uid}/avatars/gen_${Date.now()}.${ext}`;
  const r = ref(storage, path);
  await uploadBytes(r, blob, { contentType: mimeType });
  return { url: await getDownloadURL(r), mimeType };
}

export function recordingPath(interviewToken: string, sessionId: string): string {
  return `recordings/${interviewToken}/${sessionId}.webm`;
}

/**
 * Directory under which per-timeslice part-NNNN.webm objects live.
 *
 * On resume, `resumeIndex > 0` shifts writes into a `.../r{N}/` subfolder so
 * the fresh MediaRecorder's parts don't collide with the abandoned parts
 * from the previous connection. The backend composes only the parts under
 * the CURRENT prefix.
 */
export function partPathPrefix(interviewToken: string, sessionId: string, resumeIndex = 0): string {
  const base = `recordings/${interviewToken}/${sessionId}/`;
  return resumeIndex > 0 ? `${base}r${resumeIndex}/` : base;
}

export function partFileName(index: number): string {
  return `part-${String(index).padStart(4, '0')}.webm`;
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Upload a single per-timeslice WebM chunk during the interview.
 *
 * Part-0 gets 3 retries with exponential backoff — it carries the WebM EBML
 * header and Tracks element; without it, the composed final file is
 * unplayable. Other parts get one retry. All uploads to the same index
 * overwrite the same object, so retries are safely idempotent.
 */
export async function uploadRecordingPart(
  interviewToken: string,
  sessionId: string,
  index: number,
  blob: Blob,
  resumeIndex = 0,
): Promise<{ path: string; index: number; size: number }> {
  if (!storage) throw new Error('Storage not configured.');
  const path = partPathPrefix(interviewToken, sessionId, resumeIndex) + partFileName(index);
  const storageRef = ref(storage, path);
  const isCritical = index === 0;
  const maxRetries = isCritical ? 3 : 1;
  let attempt = 0;
  let lastErr: unknown;

  while (attempt <= maxRetries) {
    try {
      const task = uploadBytesResumable(storageRef, blob, {
        contentType: 'video/webm',
        customMetadata: { index: String(index) },
      });
      await new Promise<void>((resolve, reject) => {
        task.on('state_changed', undefined, reject, () => resolve());
      });
      return { path, index, size: blob.size };
    } catch (err) {
      lastErr = err;
      attempt += 1;
      if (attempt > maxRetries) break;
      const backoffMs = isCritical ? 500 * 2 ** (attempt - 1) : 2000;
      console.warn(`[storageUpload] part ${index} attempt ${attempt} failed; retrying in ${backoffMs}ms`, err);
      await delay(backoffMs);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Part ${index} upload failed`);
}

export async function uploadRecording(
  interviewToken: string,
  sessionId: string,
  blob: Blob,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  if (!storage) throw new Error('Storage not configured.');
  const path = recordingPath(interviewToken, sessionId);
  const storageRef = ref(storage, path);
  const task = uploadBytesResumable(storageRef, blob, { contentType: blob.type || 'video/webm' });

  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (snap) => onProgress?.(snap.bytesTransferred / Math.max(1, snap.totalBytes)),
      reject,
      () => resolve(),
    );
  });

  return path;
}
