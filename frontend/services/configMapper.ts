/**
 * Translates an interview template / published interview into:
 *  1. a system instruction string for the avatar interviewer, and
 *  2. the live `config` object passed to `ai.live.connect({ config })`.
 *
 * Avatar/voice binary assets are resolved separately (resolveAssets) so this
 * file stays pure and testable.
 */
import type {
  InterviewTemplate, PublishedInterview, ResolvedAssets, LanguageCode,
} from '../types/interview';

export const LIVE_AVATAR_MODEL = 'gemini-3.1-flash-live-preview-04-2026';

/**
 * Turn-taking / voice-activity-detection tuning.
 *
 * The Live API's default automatic VAD ends the candidate's turn after a short
 * pause, which makes the interviewer talk over people who are just thinking
 * mid-answer. We make end-of-speech detection more patient so the model waits
 * for a genuine, sustained pause before it responds.
 *
 * - silenceDurationMs: how long the candidate must be silent before the turn is
 *   considered over. Larger = fewer interruptions (at the cost of a slightly
 *   longer beat before the interviewer replies).
 * - endOfSpeechSensitivity LOW: the detector "ends speech less often".
 * - startOfSpeechSensitivity LOW: brief breaths/fillers don't register as a new
 *   turn, so the interviewer isn't nudged to cut in.
 * - prefixPaddingMs: a bit of speech required before start-of-speech commits.
 *
 * Env-overridable at build time via VITE_VAD_SILENCE_MS for quick tuning.
 */
const VAD_SILENCE_MS = Number((import.meta as any).env?.VITE_VAD_SILENCE_MS) || 1200;
const VAD_PREFIX_PADDING_MS = 300;

/** Human-readable language names for common BCP-47 codes (for the prompt). */
export const LANGUAGE_NAMES: Record<string, string> = {
  'en-US': 'English', 'en-GB': 'English (UK)',
  'he-IL': 'Hebrew', 'es-ES': 'Spanish', 'es-419': 'Spanish (Latin America)',
  'fr-FR': 'French', 'de-DE': 'German', 'it-IT': 'Italian', 'pt-BR': 'Portuguese (Brazil)',
  'nl-NL': 'Dutch', 'ru-RU': 'Russian', 'ar-XA': 'Arabic', 'hi-IN': 'Hindi',
  'ja-JP': 'Japanese', 'ko-KR': 'Korean', 'cmn-CN': 'Mandarin Chinese',
  'pl-PL': 'Polish', 'tr-TR': 'Turkish', 'uk-UA': 'Ukrainian', 'vi-VN': 'Vietnamese',
};

export function languageName(code: LanguageCode): string {
  return LANGUAGE_NAMES[code] || code;
}

/**
 * Assemble the persona/guardrails system instruction from a template, WITHOUT
 * the language line (which is appended per-candidate at runtime). Stored on the
 * published interview as `systemInstructionBase`.
 */
export function buildSystemInstruction(t: Pick<InterviewTemplate,
  'role' | 'roleType' | 'interviewType' | 'seniority' | 'skills' | 'questions' |
  'extraInstructions' | 'targetDurationMin'>): string {
  const lines: string[] = [];

  lines.push(
    `You are a professional, experienced job interviewer conducting a LIVE, spoken interview ` +
    `for the role of "${t.role}"${t.roleType ? ` (${t.roleType})` : ''}.`,
  );

  if (t.interviewType === 'behavioral') {
    lines.push(
      `This is a BEHAVIORAL interview. Focus on past experiences, situations, motivation, ` +
      `teamwork, communication, and how the candidate handled real challenges. Ask for concrete ` +
      `examples (situation, action, result).`,
    );
  } else if (t.interviewType === 'technical') {
    lines.push(
      `This is a TECHNICAL interview. Probe the candidate's hands-on knowledge, problem-solving, ` +
      `and depth in the skills below. Ask follow-ups that test real understanding, not buzzwords.`,
    );
  } else {
    lines.push(
      `This is a MIXED interview: blend behavioral questions (experience, communication, teamwork) ` +
      `with technical questions that test real depth in the skills below.`,
    );
  }

  if (t.seniority && t.interviewType !== 'behavioral') {
    const calib: Record<string, string> = {
      junior: `Calibrate to a JUNIOR level: fundamentals, learning ability, and potential matter ` +
        `more than deep experience.`,
      mid: `Calibrate to a MID level: solid independent execution, sound judgment, and practical ` +
        `depth across the core skills.`,
      senior: `Calibrate to a SENIOR level: architecture/strategy, leadership, trade-off reasoning, ` +
        `and mentoring; expect depth and ownership.`,
    };
    lines.push(calib[t.seniority]);
  }

  if (t.skills?.length) {
    lines.push(
      `Over the course of the interview, assess the candidate on these competencies, weaving ` +
      `questions to cover each: ${t.skills.map((s) => s.name).join(', ')}.`,
    );
  }

  if (t.questions && t.questions.length) {
    lines.push(
      `Required questions — cover EACH of the following during the interview, in an order that ` +
      `feels natural (paraphrase as needed but preserve intent). Ask follow-ups as appropriate.\n` +
      t.questions.map((q, i) => `${i + 1}. ${q.text}`).join('\n'),
    );
  }

  lines.push(
    `Conduct guidelines:\n` +
    `- Open by briefly introducing yourself as the interviewer and putting the candidate at ease.\n` +
    `- Ask ONE question at a time. Listen, then ask natural follow-ups before moving on.\n` +
    `- NEVER talk over or interrupt the candidate. Let them fully finish their thought. If they ` +
    `pause to think mid-answer, stay silent and give them a few seconds — only respond once it is ` +
    `clear they have finished. It is better to wait a moment too long than to cut them off.\n` +
    `- Keep your turns concise and conversational; let the candidate do most of the talking.\n` +
    `- Stay warm but professional and neutral. Do NOT reveal any scores, judgments, or feedback.\n` +
    `- If the candidate asks how they did or about results, say the team will review and follow up.\n` +
    `- Aim for about ${t.targetDurationMin} minutes. When near the end, ask if they have questions, ` +
    `then thank them and let them know the team will be in touch. Do not score them out loud.`,
  );

  if (t.extraInstructions?.trim()) {
    lines.push(`Additional instructions from the hiring team:\n${t.extraInstructions.trim()}`);
  }

  return lines.join('\n\n');
}

/** Append the language directive to the base instruction for a given language. */
export function withLanguage(systemInstructionBase: string, language: LanguageCode): string {
  return (
    `${systemInstructionBase}\n\n` +
    `LANGUAGE: Conduct the entire interview strictly in ${languageName(language)} (${language}). ` +
    `Speak only in this language and do not switch, even if the candidate uses another language ` +
    `briefly — gently continue in ${languageName(language)}.`
  );
}

// ---- Asset resolution ----------------------------------------------------

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(binary); // raw base64, no data: prefix (required by the SDK)
}

async function fetchAsBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch asset ${url}: ${res.status}`);
  return blobToBase64(await res.blob());
}

/**
 * Resolve avatar/voice into the binary forms the Live API needs.
 * Defaults are served as static files from /defaults; custom assets come from
 * Cloud Storage; built-in/prebuilt selections need no binary.
 */
export async function resolveAssets(p: PublishedInterview): Promise<ResolvedAssets> {
  // Avatar — only fetched when the video avatar is enabled. Voice-only and the
  // no-avatar "bubble" mode both skip the fetch entirely.
  let avatar: ResolvedAssets['avatar'];
  if (p.avatarEnabled === false || p.avatar.kind === 'none') {
    avatar = { kind: 'builtin', avatarName: '' }; // unused in voice-only / bubble mode
  } else if (p.avatar.kind === 'builtin') {
    avatar = { kind: 'builtin', avatarName: p.avatar.avatarName };
  } else if (p.avatar.kind === 'custom') {
    avatar = { kind: 'customized', imageData: await fetchAsBase64(p.avatar.url), imageMimeType: p.avatar.mimeType };
  } else {
    avatar = { kind: 'customized', imageData: await fetchAsBase64('/defaults/avatar.jpg'), imageMimeType: 'image/jpeg' };
  }

  // Voice
  let voice: ResolvedAssets['voice'];
  if (p.voice.kind === 'prebuilt') {
    voice = { kind: 'prebuilt', voiceName: p.voice.voiceName };
  } else if (p.voice.kind === 'custom') {
    voice = { kind: 'replicated', voiceSampleAudio: await fetchAsBase64(p.voice.url), mimeType: p.voice.mimeType };
  } else {
    voice = { kind: 'replicated', voiceSampleAudio: await fetchAsBase64('/defaults/voice.wav'), mimeType: 'audio/wav' };
  }

  return { avatar, voice };
}

// ---- Live config assembly ------------------------------------------------

export interface LiveConfig {
  model: string;
  responseModalities: string[];
  systemInstruction: { parts: { text: string }[] };
  /** Present only when the video avatar is enabled. */
  avatarConfig?: Record<string, unknown>;
  speechConfig: Record<string, unknown>;
  inputAudioTranscription: Record<string, never>;
  outputAudioTranscription: Record<string, never>;
  /** Turn-taking / VAD tuning so the interviewer doesn't talk over the candidate. */
  realtimeInputConfig: Record<string, unknown>;
}

/**
 * Build the object passed to ai.live.connect({ config }). Mirrors the key names
 * the @google/genai SDK + the Live Avatar API expect (camelCase).
 *
 * When `avatarEnabled` is false the interview runs voice-only: AUDIO response
 * modality, no avatarConfig (same model + voice, so the custom voice still
 * works — we just skip the video output).
 */
export function buildLiveConfig(
  p: PublishedInterview,
  chosenLanguage: LanguageCode,
  assets: ResolvedAssets,
): LiveConfig {
  // The no-avatar "bubble" mode is inherently audio-only, even if avatarEnabled
  // was left on, so it never tries to build a video avatar with no image.
  const audioOnly = p.avatarEnabled === false || p.avatar.kind === 'none';

  const voiceConfig =
    assets.voice.kind === 'prebuilt'
      ? { prebuiltVoiceConfig: { voiceName: assets.voice.voiceName } }
      : { replicatedVoiceConfig: { voiceSampleAudio: assets.voice.voiceSampleAudio, mimeType: assets.voice.mimeType } };

  const config: LiveConfig = {
    model: `publishers/google/models/${LIVE_AVATAR_MODEL}`,
    responseModalities: audioOnly ? ['AUDIO'] : ['VIDEO'],
    systemInstruction: { parts: [{ text: withLanguage(p.systemInstructionBase, chosenLanguage) }] },
    speechConfig: { languageCode: chosenLanguage, voiceConfig },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    // Wait for a real, sustained pause before ending the candidate's turn so the
    // interviewer stops cutting people off mid-sentence.
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: VAD_PREFIX_PADDING_MS,
        silenceDurationMs: VAD_SILENCE_MS,
      },
    },
  };

  if (!audioOnly) {
    config.avatarConfig =
      assets.avatar.kind === 'builtin'
        ? { avatarName: assets.avatar.avatarName }
        : { customizedAvatar: { imageData: assets.avatar.imageData, imageMimeType: assets.avatar.imageMimeType } };
  }

  return config;
}
