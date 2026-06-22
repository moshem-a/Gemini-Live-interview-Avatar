<div align="center">

# 🎙️ Interview Studio

### Live AI-Avatar Interview System

**Run lifelike video interviews with a talking AI avatar.**
Create role-specific interview templates, share a link, and get a scored evaluation with a clickable recording — powered by the **Gemini 3.1 Live Avatar API**.

[![Built with Gemini](https://img.shields.io/badge/Built%20with-Gemini%203.1%20Live%20Avatar-6366F1?style=flat-square)](https://cloud.google.com/vertex-ai)
[![Stack](https://img.shields.io/badge/Stack-React%20%2B%20Node%20%2B%20Firebase-22c55e?style=flat-square)](#tech-stack)
[![Cloud Run](https://img.shields.io/badge/Deploy-Cloud%20Run-4285F4?style=flat-square)](https://cloud.google.com/run)

</div>

---

## ✨ Highlights

- 🎥 **Talking AI avatar** — animated, lip-synced video powered by Gemini Live Avatar
- 🎙️ **Voice-only mode** — same model, audio-only, lower latency
- 🧠 **AI-generated avatars** — describe an interviewer and Imagen creates a portrait
- 📚 **Starter template library** — frontend, backend, PM, designer, sales, support…
- 📝 **JD → skills** — paste a job description, get weighted competencies automatically
- 🌍 **Multilingual** — admin chooses allowed languages; candidate picks one
- 🎬 **Composite recording** — avatar + candidate webcam (PiP) + mixed audio in one WebM
- 📊 **Scored evaluation** — overall score, per-skill bars, evidence quotes that **seek the video**
- 🔗 **Shareable candidate links** — secure tokens, anonymous-auth pinning
- 🔒 **Privacy-first** — JD/feedback never reach the candidate; per-link can be disabled

---

## 🧭 How it works (at a glance)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            INTERVIEWER (Google sign-in)                     │
│                                                                             │
│  Pick a starter   ───►  Tweak in editor      ───►  Publish ──►  Share link  │
│  template               (role, JD→skills,           interviews/{token}      │
│                         avatar, voice, mode)                                │
└─────────────────────────────────────────────────────────────────────────────┘
                                                          │
                                                          ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                       CANDIDATE  (link only · anonymous auth)               │
│                                                                             │
│  Open link  ──►  Pick language  ──►  Live interview with avatar  ──► Done   │
│                  (assets prewarmed)    composite recording uploads          │
└─────────────────────────────────────────────────────────────────────────────┘
                                                          │
                                                          ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                      EVALUATION  (server-side, Gemini)                      │
│                                                                             │
│  Transcript + JD + skills  ──►  Structured JSON eval  ──►  Stored in        │
│                                  (scores, evidence,         sessions/{id}   │
│                                   highlights, pass/fail)                    │
└─────────────────────────────────────────────────────────────────────────────┘
                                                          │
                                                          ▼
                           Interviewer reviews results,
                            seeks recording, decides
                                  next round.
```

---

## 🏗️ System architecture

```
                       ┌──────────────────────────────────────┐
                       │       Browser  (React + Vite)        │
                       │                                      │
                       │  ┌─Interviewer ───────────────────┐  │
                       │  │  Dashboard · Editor · Results  │  │
                       │  └────────────────────────────────┘  │
                       │  ┌─Candidate ─────────────────────┐  │
                       │  │  Landing · Interview · Done    │  │
                       │  └────────────────────────────────┘  │
                       │                                      │
                       │   Live audio/video, composite        │
                       │   recording, transcript w/ offsets   │
                       └────────────┬──────────────┬──────────┘
        Firebase Web SDK            │              │   Vertex shim (fetch+WS)
   (Auth · Firestore · Storage)     │              │
                                    │              │
                       ┌────────────▼──┐    ┌──────▼────────────────────────┐
                       │   Firebase    │    │   Node / Express backend      │
                       │   (managed)   │    │                               │
                       │               │    │  /ws-proxy   ◀── Live WS ──▶  │
                       │  • Auth       │    │  /api-proxy  ◀── REST  ────▶  │
                       │  • Firestore  │    │  /api/* (auth-gated)          │
                       │  • Storage    │    │                               │
                       └───────────────┘    │  + serves built frontend      │
                                 ▲          └───────────────┬───────────────┘
                                 │  Admin SDK (ADC)         │ ADC (gcloud / SA)
                                 │                          ▼
                                 │              ┌──────────────────────────┐
                                 └──────────────│       Vertex AI          │
                                                │                          │
                                                │  • Gemini 3.1 Live       │
                                                │    Avatar (WebSocket)    │
                                                │  • Imagen 3 (avatars)    │
                                                │  • Gemini text           │
                                                │    (JD parse + eval)     │
                                                └──────────────────────────┘
```

### Why a proxy?
The Live Avatar API needs a server-side OAuth token from Google ADC. The backend
proxies the **Live API WebSocket** (`/ws-proxy`) and **Vertex REST** (`/api-proxy`)
calls coming from the browser, so credentials never leave the server. An
in-browser shim (`vertex-ai-proxy-interceptor.js`) transparently redirects the
`@google/genai` SDK calls through this proxy.

### The recording pipeline (in-browser, single container)
```
   Avatar <video> (MSE)             Candidate webcam
            │                              │
            └─────► HTMLCanvas (rAF) ◄─────┘   ← composited each frame
                          │
                          ▼
                 canvas.captureStream()  ← video track
                          │
   Avatar AudioContext ───┼──► MediaStreamDest ──┐
                          │                       ├──► 48 kHz mix ──► MediaRecorder
   Mic stream     ────────┴──► MediaStreamDest ──┘                       │
                                                                          ▼
                                                                       WebM blob
                                                            uploadResumable to
                                                            Cloud Storage
```
> 💡 The avatar's audio is *inside* the streamed mp4 video, so the recorder
> **taps the existing WebAudio graph** (you cannot create a second
> `MediaElementAudioSourceNode` on the same element). Recording-clock offsets
> are anchored to `performance.now()` at `recorder.start()`, so transcript
> entries and evaluation highlights map straight back into the video timeline.

---

## 🧱 Tech stack

| Layer       | Choice |
|-------------|--------|
| Frontend    | React 18 · Vite · TypeScript · Tailwind · `react-router` |
| Live AI     | Gemini 3.1 Live Avatar (WebSocket, Vertex AI) |
| Other AI    | Gemini 2.5 (JD parsing + evaluation) · Imagen 3 (avatars) |
| Backend     | Node + Express (proxy + interview API + static) |
| Auth        | Firebase Auth — Google (interviewers) + Anonymous (candidates) |
| Database    | Firestore |
| Storage     | Cloud Storage (recordings + custom assets) |
| Recording   | Browser MediaRecorder (VP8/Opus WebM) |
| Hosting     | Cloud Run (single container) |

---

## 📂 Repository structure

```
.
├── frontend/                     # Vite + React app
│   ├── pages/                    # Login · Dashboard · TemplateEditor · ResultsView ·
│   │                             # CandidateLanding · InterviewRoom · ThankYou
│   ├── components/               # AvatarDisplay · ControlBar · TopBar · UI kit
│   ├── hooks/                    # useLiveSession · useMediaDevices · useTheme
│   ├── services/                 # configMapper · recorder · prewarm · db · api ·
│   │                             # storageUpload · audioUtils
│   ├── data/presets.ts           # Starter interview templates
│   ├── lib/                      # firebase.ts · auth.tsx
│   ├── public/defaults/          # Owner's default avatar.jpg + voice.wav (build-time)
│   └── vertex-ai-proxy-interceptor.js
├── backend/                      # Express server
│   ├── server.js                 # Vertex proxy + static + SPA fallback
│   ├── routes/api.js             # /api/templates/parse-jd · /sessions/:id/finalize ·
│   │                             # /recordings/:id/url · /avatars/generate
│   ├── services/
│   │   ├── vertexText.js         # generateContent + JSON schema
│   │   ├── vertexImage.js        # Imagen avatar generation
│   │   └── evaluation.js         # JD → skills, transcript → scored evaluation
│   └── lib/firebaseAdmin.js      # Admin SDK + ID-token verify
├── scripts/
│   ├── extractDefaults.js        # Strip 8.7MB base64 out of the bundle (trims voice)
│   └── deployRules.mjs           # Deploy Firestore + Storage rules via REST
├── firestore.rules · firestore.indexes.json · storage.rules · firebase.json
├── Dockerfile · cloudbuild.yaml · DEPLOY.md
└── README.md
```

---

## 🔐 Data model

| Collection | Doc            | Owner       | Read           | Write |
|------------|----------------|-------------|----------------|-------|
| `accounts/{uid}`        | interviewer profile           | interviewer | self only      | self |
| `templates/{id}`        | full template (JD, weights)   | interviewer | owner          | owner |
| `interviews/{token}`    | **sanitized** published instance | interviewer | anyone with the link (get-only) | owner |
| `sessions/{id}`         | transcript, recording, eval   | interviewer | owner (+ candidate, no eval)    | candidate while in-progress; eval = server only |

> **Candidate security**: the unguessable token is the bearer credential, and
> the candidate signs in anonymously so Firestore rules can pin a session to
> exactly one browser. The `evaluation` field is written **only** by the backend
> (Admin SDK), so candidates cannot fabricate results.

---

## 🚀 Run it

### Local dev

```bash
cp frontend/.env.example frontend/.env.local   # fill VITE_FIREBASE_* + VITE_PROXY_HEADER
gcloud auth application-default login
npm install
npm run dev                                     # frontend :5173, backend :5000
```

### Deploy to Cloud Run

```bash
PROJECT=your-gcp-project
PH=$(openssl rand -hex 24)                     # shared secret for the proxy shim

gcloud builds submit --config cloudbuild.yaml --substitutions=_PROXY_HEADER=$PH --project $PROJECT .
gcloud run deploy interview-studio \
  --image us-central1-docker.pkg.dev/$PROJECT/interview/interview-studio \
  --region us-central1 \
  --allow-unauthenticated \
  --timeout 3600 \
  --min-instances 1 \
  --set-env-vars GOOGLE_CLOUD_PROJECT=$PROJECT,GOOGLE_CLOUD_LOCATION=global,EVALUATION_MODEL=gemini-2.5-flash,FIREBASE_STORAGE_BUCKET=$PROJECT.appspot.com,PROXY_HEADER=$PH
```

**Important Cloud Run notes**
- `--timeout 3600` — Live API WebSockets are capped at the request timeout (max 60 min).
- `--min-instances 1` — avoids cold-start dropping the WS handshake.
- `PROXY_HEADER` env **must equal** the `VITE_PROXY_HEADER` baked into the image.

Full Firebase setup, IAM bindings, and troubleshooting in **[DEPLOY.md](./DEPLOY.md)**.

---

## ⚡ Performance optimizations

The candidate flow has a few one-shot heavy steps (asset load, Live API setup, model warm-up). The app makes them feel instant:

- **Default voice trimmed** at build time (5.5 MB → 1.8 MB) — smaller fetch *and* Live API setup payload.
- **Prewarm on "Continue"** — fetches the interview, resolves base64 assets, builds the live config, signs the candidate in anonymously, and requests mic/camera permission *while* navigating to the interview room.
- **Auto-greet** — once the WS setup completes, the backend cue makes the interviewer speak first (the model otherwise waits silently for input).
- **Reused audio graph for recording** — a single `MediaElementAudioSourceNode` powers both playback and the recording tap (recreating it would silence the avatar).

---

## 🧩 Notable design decisions

- **Single container** for frontend + backend + WS proxy → simpler deploy, sticky sessions.
- **JD never leaves the server** — passed only to the evaluation prompt, not into the live system instruction.
- **Skills are the bridge** — the live system instruction lists skills to probe; the JD itself drives evaluation only.
- **Weighted overall score** computed deterministically from per-skill scores (the model proposes, the server verifies).
- **Tokenized download URLs** for custom avatar/voice assets — candidates fetch without needing Storage read rules.

---

## 📄 License

Internal / prototype use. The Gemini Live Avatar API is a private preview feature
allowlisted to the configured GCP project.
