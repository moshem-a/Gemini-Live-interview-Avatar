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
  kind: 'avatars' | 'voices',
  file: File,
): Promise<{ url: string; mimeType: string }> {
  if (!storage) throw new Error('Storage not configured.');
  const ext = file.name.includes('.') ? file.name.split('.').pop() : 'bin';
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const storagePath = `accounts/${uid}/${kind}/${id}`;
  const r = ref(storage, storagePath);
  await uploadBytes(r, file, { contentType: file.type || undefined });
  const url = await getDownloadURL(r);
  return { url, mimeType: file.type || (kind === 'avatars' ? 'image/png' : 'audio/wav') };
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
