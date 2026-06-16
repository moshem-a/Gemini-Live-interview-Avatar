# Interview Studio — Live AI-Avatar Interview System

A live, AI-avatar interview platform built on the **Gemini 3.1 Live Avatar** API.
Interviewers create interview templates, share a link, and review scored results;
candidates open the link, pick a language, and are interviewed by a talking avatar.

## What it does

**Interviewer (Google sign-in)**
- Create interviews: role + job description (→ auto-extracted, weighted skills),
  interview type (behavioral / technical / mixed), seniority, allowed languages,
  pass threshold, and extra instructions.
- Pick the avatar (your custom avatar by default, or a built-in Gemini avatar) and
  voice (your custom voice, or a prebuilt one); upload your own image/voice.
- Choose whether to record the candidate's camera.
- Publish → get a shareable candidate link.
- Review a dashboard of sessions: pass/fail, score, per-skill breakdown, strengths,
  weaknesses, improvement areas, a re-watchable recording, and **timestamped key
  moments that jump to the right spot in the video**. Decide on a next round.

**Candidate (link only)**
- Picks a language (if allowed), runs the interview with the avatar, then sees a
  thank-you screen. No scores or feedback are ever shown to the candidate.

## Architecture

- `frontend/` — React + Vite + TypeScript + Tailwind. Live session in
  `hooks/useLiveSession.ts`; per-session config in `services/configMapper.ts`;
  in-browser composite recording in `services/recorder.ts`.
- `backend/` — Express. Proxies the Vertex Live API (`/ws-proxy`) and REST
  (`/api-proxy`), serves the built frontend, and exposes the interview API
  (`/api/templates/parse-jd`, `/api/sessions/:id/finalize`, `/api/recordings/:id/url`).
- Firebase: Firestore (templates/interviews/sessions), Storage (recordings +
  custom assets), Auth (Google for interviewers, Anonymous for candidates).

The owner's custom avatar + voice (from the original demo config) are extracted to
`frontend/public/defaults/` at build time and used as the system default.

## Run locally

```bash
cp frontend/.env.example frontend/.env.local   # fill VITE_FIREBASE_* + VITE_PROXY_HEADER
gcloud auth application-default login
npm install
npm run dev
```

## Deploy

See **[DEPLOY.md](./DEPLOY.md)** for Firebase setup and Cloud Run deployment.

> Note: the Live Avatar model is a private-preview feature allowlisted to the
> configured GCP project.
