/**
 * Prewarm cache: starts loading an interview's avatar/voice assets and builds
 * the live config the moment the candidate clicks "Continue", so the interview
 * room is ready with little to no wait. Results are cached per token+language
 * (module-level, survives the SPA route change) and de-duplicated.
 */
import { getPublishedInterview } from './db';
import { resolveAssets, buildLiveConfig, type LiveConfig } from './configMapper';
import type { PublishedInterview, ResolvedAssets } from '../types/interview';

export interface Prewarmed {
  interview: PublishedInterview;
  assets: ResolvedAssets;
  liveConfig: LiveConfig;
  language: string;
}

const cache = new Map<string, Promise<Prewarmed>>();
const keyOf = (token: string, language: string) => `${token}|${language}`;

export function prewarmInterview(token: string, language: string): Promise<Prewarmed> {
  const key = keyOf(token, language);
  if (!cache.has(key)) {
    const p = (async (): Promise<Prewarmed> => {
      const interview = await getPublishedInterview(token);
      if (!interview || interview.status !== 'active' || (interview.expiresAt && Date.now() > interview.expiresAt)) {
        throw new Error('This interview link is no longer available.');
      }
      const lang = interview.allowedLanguages.includes(language) ? language : interview.defaultLanguage;
      const assets = await resolveAssets(interview);
      const liveConfig = buildLiveConfig(interview, lang, assets);
      return { interview, assets, liveConfig, language: lang };
    })().catch((e) => {
      cache.delete(key); // allow a retry on failure
      throw e;
    });
    cache.set(key, p);
  }
  return cache.get(key)!;
}

/** Best-effort warming of mic/camera permission so connect() doesn't prompt. */
export function prewarmMedia(withCamera: boolean): void {
  if (!navigator.mediaDevices?.getUserMedia) return;
  navigator.mediaDevices
    .getUserMedia({ audio: true, video: withCamera })
    .then((stream) => stream.getTracks().forEach((t) => t.stop()))
    .catch(() => { /* user can still grant later */ });
}
