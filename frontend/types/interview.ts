/**
 * Shared domain types for the interview system.
 *
 * These shapes are mirrored (loosely) on the backend; keep field names in sync
 * with backend/services/evaluation.js and the Firestore documents.
 */

/** BCP-47 language code, e.g. "en-US", "he-IL", "es-ES". */
export type LanguageCode = string;

/** Super-admin emails — allowed to manage companies, approve interviewers, etc. */
export const SUPER_ADMIN_EMAILS = [
  'admin@moshem.altostrat.com',
  'moshem@google.com',
] as const;

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  return SUPER_ADMIN_EMAILS.some((s) => s.toLowerCase() === e);
}

/**
 * @deprecated Kept for back-compat with older imports; prefer isSuperAdminEmail.
 * Returns the first configured super-admin (used to be the only one).
 */
export const SUPER_ADMIN_EMAIL: string = SUPER_ADMIN_EMAILS[0];

export type UserStatus = 'pending' | 'approved' | 'rejected';

export interface UserRecord {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  status: UserStatus;
  /** If set, this interviewer belongs to a company (was auto-approved via a company recruiter email). */
  companyId?: string;
  createdAt: number;
  approvedAt?: number;
  approvedBy?: string;
}

/**
 * A tenant company. Super-admin creates companies and lists 1–2 recruiter
 * emails. When a matching email signs in, they are auto-approved and scoped
 * to that company (see ensureUserRecord).
 */
export interface Company {
  id: string;
  name: string;
  /** URL-safe slug used in `/c/{slug}` for the recruiter dashboard. */
  slug: string;
  /**
   * Tokenized Storage download URL (capability link) for the company logo,
   * shown to candidates on the interview landing page. Optional.
   */
  logoUrl?: string;
  /** Contact recruiter emails allowed to log in as company admins (1 or 2). */
  recruiterEmails: string[];
  status: 'active' | 'disabled';
  createdAt: number;
  createdBy: string;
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
 *  - none: no avatar at all — the candidate sees an animated audio bubble that
 *    pulses while the interviewer is speaking (implies voice-only / no video).
 */
export type AvatarSelection =
  | { kind: 'default' }
  | { kind: 'builtin'; avatarName: BuiltinAvatarName }
  // `url` is a tokenized Storage download URL (capability URL) so unauthenticated
  // candidates can fetch the asset without Storage read rules.
  | { kind: 'custom'; url: string; mimeType: string }
  | { kind: 'none' };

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

/** A specific question the interviewer must ask. */
export interface InterviewQuestion {
  id: string;
  text: string;
  /** Optional short label used to align fraud signals with the question. */
  label?: string;
}

/** An interview template authored by an interviewer. */
export interface InterviewTemplate {
  id: string;
  ownerUid: string;
  /** If the owner belongs to a company, templates are scoped to it. */
  companyId?: string;
  title: string;
  role: string;
  roleType: string;
  jobDescription?: string;
  skills: Skill[];
  /** Optional specific questions the interviewer must cover. */
  questions?: InterviewQuestion[];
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
  /**
   * Free-form company-defined scoring rubric / grading guidance. When set, the
   * evaluator applies it as the primary grading standard (level definitions,
   * must-haves, red flags) instead of a generic rating. Each skill is still
   * scored 0-100 and weighted; this steers HOW they are scored.
   */
  scoringGuidance?: string;
  /** Score (0-100) at/above which the candidate is recommended to pass. */
  passThreshold: number;
  /** Soft target length shown to the avatar to pace the interview. */
  targetDurationMin: number;
  /**
   * Minutes a candidate has to rejoin an in-progress interview after their
   * connection drops. 0 disables resume. Defaults to 3.
   */
  resumeWindowMin?: number;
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
  companyId?: string;
  companySlug?: string;
  companyName?: string;
  /** Denormalized company logo (capability URL) so anonymous candidates can render it. */
  companyLogoUrl?: string;
  title: string;
  role: string;
  interviewType: InterviewType;
  seniority?: Seniority;
  /** Mirrored from the template so fraud analysis can align signals to questions. */
  questions?: InterviewQuestion[];
  allowedLanguages: LanguageCode[];
  candidateMayChooseLanguage: boolean;
  defaultLanguage: LanguageCode;
  captureCandidateCamera: boolean;
  avatarEnabled: boolean;
  avatar: AvatarSelection;
  voice: VoiceSelection;
  /** Pre-assembled system instruction WITHOUT the language line (added at runtime). */
  systemInstructionBase: string;
  /** Rejoin window in minutes (0 disables resume). Mirrored from the template. */
  resumeWindowMin?: number;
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
  /**
   * When the candidate rejoins after a disconnect we start a fresh
   * MediaRecorder — resumeIndex > 0 means parts live under `.../r{N}/` so a
   * clean compose is possible. Only the LATEST segment is composed on
   * finalize (POC — prior segments' bytes stay in Storage but aren't shown).
   */
  resumeIndex?: number;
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

/**
 * Fraud / integrity detection (POC — experimental).
 *
 * Each `FraudSignal` is a probabilistic indicator tied to a moment in the
 * recording; the `FraudReport.level` is a qualitative summary meant only to
 * flag interviews for human review, NEVER an automated determination.
 */
export type FraudSignalType =
  | 'gaze_offscreen'          // Candidate looking away/off to the side (possible second screen)
  | 'extra_person'            // Someone else visible in the frame
  | 'off_screen_speech'       // Talking to someone off-camera / mouthing without corresponding audio
  | 'read_pause'              // Long silent look-away then fluent complete answer
  | 'no_face'                 // Face temporarily absent from frame
  | 'other';

export type FraudLevel = 'none' | 'low' | 'medium' | 'high';

export interface FraudSignal {
  offsetMs: number;
  type: FraudSignalType;
  description: string;
  /** 0–1 model confidence — treat as a soft indicator, not a verdict. */
  confidence: number;
  /** Zero-based index into PublishedInterview.questions, if aligned. */
  questionIndex?: number;
  questionLabel?: string;
}

export interface FraudReport {
  level: FraudLevel;
  levelLabel: string;           // Human-readable qualitative message
  signals: FraudSignal[];
  /** Total probe frames analyzed (for transparency). */
  framesAnalyzed: number;
  /** How the probe was gathered — helpful when interpreting missing signals. */
  notes?: string;
  model: string;
  generatedAt: number;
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
  companyId?: string;
  candidateUid: string; // anonymous-auth uid
  candidateName?: string;
  candidateEmail?: string;
  candidateLanguage: LanguageCode;
  status: SessionStatus;
  transcript: TranscriptEntry[];
  recording?: RecordingMeta;
  /** Path in Storage to the fraud-probe JSON (frames + VAD), written by the candidate. */
  fraudProbePath?: string;
  /** Post-hoc fraud analysis (written by the backend). */
  fraudReport?: FraudReport;
  evaluation?: Evaluation; // written only by the backend (Admin SDK)
  nextRound?: { decided: boolean; schedule: boolean; note?: string };
  /** Wall-clock ms of the most recent progress write — used to gate resume. */
  lastActiveAt?: number;
  /** How many times the candidate has rejoined this session (0 = fresh). */
  resumeCount?: number;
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
