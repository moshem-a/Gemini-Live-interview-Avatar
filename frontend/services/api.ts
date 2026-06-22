/**
 * Client for the backend's interview API (/api/*). These calls are NOT Vertex
 * calls, so the proxy shim ignores them and they hit the Node backend directly.
 */
import type { Skill, InterviewType, Seniority } from '../types/interview';

async function postJson<T>(path: string, body: unknown, idToken: string | null): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`API ${path} failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<T>;
}

export interface ParseJdRequest {
  jobDescription: string;
  role: string;
  roleType: string;
  interviewType: InterviewType;
  seniority?: Seniority;
}

export async function parseJobDescription(
  req: ParseJdRequest,
  idToken: string,
): Promise<{ skills: Skill[] }> {
  return postJson<{ skills: Skill[] }>('/api/templates/parse-jd', req, idToken);
}

/** Triggered by the candidate (anonymous) after upload; server evaluates. */
export async function finalizeSession(
  sessionId: string,
  idToken: string,
): Promise<{ status: string }> {
  return postJson<{ status: string }>(`/api/sessions/${sessionId}/finalize`, {}, idToken);
}

export interface GeneratedTemplate {
  title: string;
  role: string;
  roleType: string;
  interviewType: InterviewType;
  seniority?: Seniority;
  targetDurationMin: number;
  jobDescription: string;
  skills: Skill[];
  extraInstructions: string;
}

/** Draft a complete interview template from a job title. */
export async function generateTemplateFromTitle(
  title: string,
  idToken: string,
): Promise<GeneratedTemplate> {
  return postJson<GeneratedTemplate>('/api/templates/generate-from-title', { title }, idToken);
}

/** Generate an AI avatar portrait from a description. Returns base64 PNG. */
export async function generateAvatar(
  description: string,
  idToken: string,
): Promise<{ imageBase64: string; mimeType: string }> {
  return postJson<{ imageBase64: string; mimeType: string }>('/api/avatars/generate', { description }, idToken);
}

/** Owner-only: mint a time-limited signed URL to stream a recording. */
export async function getRecordingUrl(
  sessionId: string,
  idToken: string,
): Promise<{ url: string }> {
  return postJson<{ url: string }>(`/api/recordings/${sessionId}/url`, {}, idToken);
}
