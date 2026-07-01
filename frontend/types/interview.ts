/**
 * Shared domain types for the interview system.
 *
 * These shapes are mirrored (loosely) on the backend; keep field names in sync
 * with backend/services/evaluation.js and the Firestore documents.
 */

/** BCP-47 language code, e.g. "en-US", "he-IL", "es-ES". */
export type LanguageCode = string;

/** The single super-admin email allowed to approve new interviewers. */
export const SUPER_ADMIN_EMAIL = 'admin@moshem.altostrat.com';

export type UserStatus = 'pending' | 'approved' | 'rejected';

export interface UserRecord {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  status: UserStatus;
  createdAt: number;
  approvedAt?: number;
  approvedBy?: string;
}

export type InterviewType = 'behavioral' | 'technical' | 'mixed';
export type Seniority = 'junior' | 'mid' | 'senior';
export type Recommendation = 'pass' | 'fail' | 'borderline';

/** Built-in Gemini Live avatar names (from the Live Avatar appendix). */
export const BUILTIN_AVATARS = [
  'Jay', 'Paul', 'Sam', 'Ingrid', 'Kira', 'Vera',
  'Ben', 'Kai', 'Leo', 'Carmen', 'Piper',
] as const;
export type BuiltinAvatarName = (typeof BUILTIN_AVATARS)[number];

/** Common Gemini prebuilt voices usable with the Live API. */
export const PREBUILT_VOICES = [
  'Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr',
] as const;
export type PrebuiltVoiceName = (typeof PREBUILT_VOICES)[number];

/**
 * Avatar selection for a template.
 *  - default: the system owner's embedded custom avatar (served from /defaults)
 *  - builtin: one of the Gemini built-in avatars (rendered by name)
 *  - custom: an interviewer-uploaded image stored in Cloud Storage
 */
export type AvatarSelection =
  | { kind: 'default' }
  | { kind: 'builtin'; avatarName: BuiltinAvatarName }
  // `url` is a tokenized Storage download URL (capability URL) so unauthenticated
  // candidates can fetch the asset without Storage read rules.
  | { kind: 'custom'; url: string; mimeType: string };

/**
 * Voice selection for a template.
 *  - default: the system owner's embedded replicated voice (served from /defaults)
 *  - prebuilt: a named Gemini voice
 *  - custom: an interviewer-uploaded voice sample stored in Cloud Storage
 */
export type VoiceSelection =
  | { kind: 'default' }
  | { kind: 'prebuilt'; voiceName: PrebuiltVoiceName }
  | { kind: 'custom'; url: string; mimeType: string };

/** A competency derived from the job description and scored after the interview. */
export interface Skill {
  id: string;
  name: string;
  /** Relative importance; weights across a template's skills sum to 1. */
  weight: number;
  description?: string;
}

/** An interview template authored by an interviewer. */
export interface InterviewTemplate {
  id: string;
  ownerUid: string;
  title: string;
  role: string;
  roleType: string;
  jobDescription?: string;
  skills: Skill[];
  interviewType: InterviewType;
  seniority?: Seniority;
  allowedLanguages: LanguageCode[];
  candidateMayChooseLanguage: boolean;
  defaultLanguage: LanguageCode;
  captureCandidateCamera: boolean;
  /** true = animated video avatar; false = voice-only (static image + audio). */
  avatarEnabled: boolean;
  avatar: AvatarSelection;
  voice: VoiceSelection;
  extraInstructions?: string;
  /** Score (0-100) at/above which the candidate is recommended to pass. */
  passThreshold: number;
  /** Soft target length shown to the avatar to pace the interview. */
  targetDurationMin: number;
  /** Candidate link token once published (the interviews/{token} doc id). */
  publishedToken?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * A published, shareable interview instance. The document id IS the candidate
 * token. This is a *sanitized* projection of a template — no JD, no skill
 * weights, no PII — safe to be readable by anyone holding the link.
 */
export interface PublishedInterview {
  token: string;
  templateId: string;
  ownerUid: string;
  title: string;
  role: string;
  interviewType: InterviewType;
  seniority?: Seniority;
  allowedLanguages: LanguageCode[];
  candidateMayChooseLanguage: boolean;
  defaultLanguage: LanguageCode;
  captureCandidateCamera: boolean;
  avatarEnabled: boolean;
  avatar: AvatarSelection;
  voice: VoiceSelection;
  /** Pre-assembled system instruction WITHOUT the language line (added at runtime). */
  systemInstructionBase: string;
  status: 'active' | 'disabled';
  createdAt: number;
  expiresAt: number | null;
}

/** A single transcript line with an offset into the recording clock. */
export interface TranscriptEntry {
  role: 'user' | 'model';
  text: string;
  /** Milliseconds since recording start. */
  offsetMs: number;
}

/** A timed event aligned to the recording clock (turn boundaries, etc.). */
export interface TimedEvent {
  offsetMs: number;
  type: 'setup_complete' | 'turn_boundary' | 'agent_start' | 'user_speech' | 'interrupted';
  meta?: Record<string, unknown>;
}

export interface RecordingMeta {
  /** Set once the final composed WebM exists at recordings/{token}/{sessionId}.webm.
   *  Absent while the recording is still being uploaded in parts. */
  storagePath?: string;
  durationMs: number;
  mimeType: string;
  events: TimedEvent[];
  /** Chunked-upload fields (set as the interview runs). */
  parts?: number;
  partPathPrefix?: string;
  format?: 'single' | 'chunked';
}

/** Evidence quote tied to a recording offset (clickable in ResultsView). */
export interface EvidenceQuote {
  quote: string;
  offsetMs: number;
}

export interface PerSkillScore {
  skillId: string;
  skillName: string;
  score: number; // 0-100
  rationale: string;
  evidence: EvidenceQuote[];
}

export interface Highlight {
  offsetMs: number;
  label: string;
  sentiment: 'positive' | 'negative' | 'neutral';
}

export interface Evaluation {
  overallScore: number; // 0-100, weighted mean of perSkill
  recommendation: Recommendation;
  summary: string;
  perSkill: PerSkillScore[];
  strengths: string[];
  weaknesses: string[];
  improvementAreas: string[];
  highlights: Highlight[];
  flags?: string[];
  model: string;
  evaluatedAt: number;
}

export type SessionStatus =
  | 'in_progress'
  | 'completed'
  | 'awaiting_finalize'
  | 'evaluating'
  | 'evaluated'
  | 'error';

/** A candidate's interview run. */
export interface Session {
  id: string;
  token: string;
  templateId: string;
  ownerUid: string;
  candidateUid: string; // anonymous-auth uid
  candidateName?: string;
  candidateEmail?: string;
  candidateLanguage: LanguageCode;
  status: SessionStatus;
  transcript: TranscriptEntry[];
  recording?: RecordingMeta;
  evaluation?: Evaluation; // written only by the backend (Admin SDK)
  nextRound?: { decided: boolean; schedule: boolean; note?: string };
  createdAt: number;
  completedAt?: number;
}

/**
 * Runtime config the candidate app resolves before starting a live session.
 * Combines the published interview with resolved (base64) avatar/voice assets.
 */
export interface ResolvedAssets {
  avatar:
    | { kind: 'builtin'; avatarName: string }
    | { kind: 'customized'; imageData: string; imageMimeType: string };
  voice:
    | { kind: 'prebuilt'; voiceName: string }
    | { kind: 'replicated'; voiceSampleAudio: string; mimeType: string };
}
