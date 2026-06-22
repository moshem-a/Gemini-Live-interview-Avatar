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
- ✨ **One-click AI draft** — type a job title, get a full interview template generated for you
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

```mermaid
flowchart TD
    classDef intv  fill:#EEF2FF,stroke:#6366F1,stroke-width:2px,color:#312E81
    classDef cand  fill:#ECFEFF,stroke:#06B6D4,stroke-width:2px,color:#155E75
    classDef eval  fill:#FAF5FF,stroke:#A855F7,stroke-width:2px,color:#581C87
    classDef store fill:#F1F5F9,stroke:#475569,stroke-width:1.5px,color:#0F172A,stroke-dasharray:4 3

    subgraph Interviewer["👤 Interviewer · Google sign-in"]
        direction LR
        I1["📚<br/>Pick starter<br/>template"] --> I2["✏️<br/>Tweak<br/>(role · JD→skills ·<br/>avatar · voice · mode)"]
        I2 --> I3["🚀<br/>Publish"]
    end

    subgraph Candidate["🎙️ Candidate · link only · anonymous auth"]
        direction LR
        C1["🔗<br/>Open link"] --> C2["🌍<br/>Pick language<br/><i>(assets prewarm)</i>"]
        C2 --> C3["🎥<br/>Live interview<br/>+ composite recording"]
        C3 --> C4["✅<br/>Thank-you"]
    end

    subgraph Evaluation["🧠 Evaluation · server-side · Gemini"]
        direction LR
        E1["Transcript +<br/>JD + skills"] --> E2["Structured<br/>JSON eval"]
    end

    I3 -- "🔐 token<br/>shareable URL" --> C1
    C3 -. "transcript + recording" .-> E1
    E2 --> R["📊<br/><b>Results view</b><br/>scores · evidence ·<br/>recording · next round"]:::eval
    R -. "interviewer<br/>decides" .-> I1

    class Interviewer,I1,I2,I3 intv
    class Candidate,C1,C2,C3,C4 cand
    class Evaluation,E1,E2 eval
```

---

## 🏗️ System architecture

```mermaid
flowchart LR
    classDef ui     fill:#EEF2FF,stroke:#6366F1,stroke-width:2px,color:#1E1B4B
    classDef back   fill:#ECFDF5,stroke:#10B981,stroke-width:2px,color:#064E3B
    classDef fb     fill:#FFF7ED,stroke:#F97316,stroke-width:2px,color:#7C2D12
    classDef vx     fill:#FAF5FF,stroke:#A855F7,stroke-width:2px,color:#581C87
    classDef store  fill:#F1F5F9,stroke:#475569,stroke-width:1.5px,color:#0F172A
    classDef note   fill:#FEF3C7,stroke:#F59E0B,stroke-width:1px,color:#78350F

    subgraph Browser["🖥️ Browser · React + Vite"]
        direction TB
        subgraph IUI["👤 Interviewer UI"]
            U1[Dashboard]
            U2[Editor]
            U3[Results]
        end
        subgraph CUI["🎙️ Candidate UI"]
            U4[Landing]
            U5[Interview Room]
            U6[Thank-you]
        end
        SHIM["🪄 Vertex AI shim<br/>intercepts fetch + WebSocket"]:::note
    end

    subgraph Backend["🟢 Node / Express on Cloud Run"]
        direction TB
        B1["/ws-proxy<br/><i>Live API WebSocket</i>"]
        B2["/api-proxy<br/><i>Vertex REST</i>"]
        B3["/api/*<br/><i>auth-gated</i><br/>parse-jd · finalize ·<br/>signed-url · gen-avatar"]
        B4["Static frontend<br/>+ SPA fallback"]
    end

    subgraph Firebase["🟠 Firebase (managed)"]
        direction TB
        F1["🔐 Auth<br/>Google + Anonymous"]
        F2["📚 Firestore<br/>templates · interviews ·<br/>sessions"]
        F3["🗄️ Cloud Storage<br/>recordings · assets"]
    end

    subgraph Vertex["🟣 Vertex AI"]
        direction TB
        V1["💬 Gemini 3.1<br/>Live Avatar<br/><i>WebSocket</i>"]
        V2["🎨 Imagen 3<br/>avatar portraits"]
        V3["📝 Gemini 3.5 Flash<br/>JD parse · evaluation"]
    end

    Browser -- "Firebase Web SDK<br/>(direct · enforced by rules)" --> Firebase
    SHIM -. "wss + REST<br/>(via same-origin proxy)" .-> Backend
    Backend == "ADC OAuth<br/>service account" ==> Vertex
    Backend -. "Admin SDK · ADC" .-> Firebase

    class IUI,CUI,U1,U2,U3,U4,U5,U6 ui
    class Backend,B1,B2,B3,B4 back
    class Firebase,F1,F2,F3 fb
    class Vertex,V1,V2,V3 vx
```

### Why a proxy?
The Live Avatar API needs a server-side OAuth token from Google ADC. The backend
proxies the **Live API WebSocket** (`/ws-proxy`) and **Vertex REST** (`/api-proxy`)
calls coming from the browser, so credentials never leave the server. An
in-browser shim (`vertex-ai-proxy-interceptor.js`) transparently redirects the
`@google/genai` SDK calls through this proxy.

### 🎬 The recording pipeline (in-browser, single container)

```mermaid
flowchart LR
    classDef src   fill:#EEF2FF,stroke:#6366F1,stroke-width:2px,color:#1E1B4B
    classDef mix   fill:#FAF5FF,stroke:#A855F7,stroke-width:2px,color:#581C87
    classDef out   fill:#ECFDF5,stroke:#10B981,stroke-width:2px,color:#064E3B
    classDef store fill:#F1F5F9,stroke:#475569,stroke-width:1.5px,color:#0F172A

    AV["🎥 Avatar &lt;video&gt;<br/>(MediaSource Extensions)"]:::src
    CAM["📷 Candidate webcam"]:::src
    MIC["🎙️ Mic stream"]:::src

    AV   --> CANVAS["🖼️ Canvas (rAF)<br/>composite each frame"]:::mix
    CAM  --> CANVAS
    CANVAS --> VIDTRACK["📺 canvas.captureStream()<br/><i>video track</i>"]:::mix

    AV  -. "WebAudio tap<br/>(shared MediaElementSource)" .-> AUDIO["🎚️ 48 kHz mix<br/>MediaStreamDestination"]:::mix
    MIC --> AUDIO

    VIDTRACK --> REC["🎬 MediaRecorder<br/><i>VP8 + Opus</i>"]:::out
    AUDIO    --> REC
    REC --> BLOB["📦 WebM blob"]:::out
    BLOB --> GCS["☁️ Cloud Storage<br/><i>resumable upload</i>"]:::store
```

> 💡 The avatar's audio is *inside* the streamed mp4 video, so the recorder
> **taps the existing WebAudio graph** (you cannot create a second
> `MediaElementAudioSourceNode` on the same element). Recording-clock offsets
> are anchored to `performance.now()` at `recorder.start()`, so transcript
> entries and evaluation highlights map straight back into the video timeline.

### ⏱️ Live session lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor C as 🎙️ Candidate
    participant FE as 🖥️ Browser
    participant BE as 🟢 Backend (WS proxy)
    participant V as 🟣 Gemini Live Avatar
    participant FS as 📚 Firestore
    participant GCS as ☁️ Cloud Storage

    C->>FE: Click "Continue"
    par Prewarm
        FE->>FE: 🔐 anonymous sign-in
        FE->>FE: 📦 resolve avatar + voice assets
        FE->>FE: 🎙️ request mic / camera
    end
    C->>FE: Click "Start interview"
    FE->>BE: WSS /ws-proxy
    BE->>V: WSS BidiGenerateContent (ADC)
    V-->>FE: setupComplete
    FE->>V: 💬 hidden kickoff cue
    V-->>FE: 🎥 mp4 chunks (avatar+voice)
    FE-->>C: 🔊 avatar greets

    loop Conversation
        C-->>FE: 🎙️ speech
        FE->>V: 📡 PCM frames
        V-->>FE: 🎥 next avatar turn
        FE-->>C: 🔊 response
    end

    C->>FE: End interview
    FE->>FS: write transcript + events
    FE->>GCS: ⬆️ resumable upload (.webm)
    FE->>BE: POST /api/sessions/:id/finalize
    BE->>V: 📝 Gemini eval (transcript+JD)
    V-->>BE: JSON evaluation
    BE->>FS: write evaluation (Admin SDK)
    FE-->>C: ✅ Thank-you screen
```

---

## 🧱 Tech stack

| Layer       | Choice |
|-------------|--------|
| Frontend    | React 18 · Vite · TypeScript · Tailwind · `react-router` |
| Live AI     | Gemini 3.1 Live Avatar (WebSocket, Vertex AI) |
| Other AI    | Gemini 3.5 Flash (JD parsing + evaluation) · Imagen 3 (avatars) |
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
  --set-env-vars GOOGLE_CLOUD_PROJECT=$PROJECT,GOOGLE_CLOUD_LOCATION=global,EVALUATION_MODEL=gemini-3.5-flash,FIREBASE_STORAGE_BUCKET=$PROJECT.appspot.com,PROXY_HEADER=$PH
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
