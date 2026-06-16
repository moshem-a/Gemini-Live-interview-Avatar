/// <reference types="vite/client" />

// Injected by Vite `define` (see vite.config.ts) — shared proxy secret.
declare const __PROXY_HEADER__: string;

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID: string;
  readonly VITE_FIREBASE_APP_ID: string;
  readonly VITE_PROXY_HEADER: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
