# Deployment Guide — Live Interview System

## Live deployment (already provisioned)

- **Service URL:** https://interview-studio-880601596687.us-central1.run.app
- **Project / region:** `agentic-system-488914` / `us-central1`
- **Image:** `us-central1-docker.pkg.dev/agentic-system-488914/interview/interview-studio`
- **Firebase web app:** "Interview Studio" (`1:880601596687:web:9b6c4cf66a7c5b5a0c747a`)
- **Storage bucket:** `agentic-system-488914-interviews` (linked to Firebase Storage)
- **Auth:** Google + Anonymous enabled; Cloud Run domain added to authorized domains
- **Rules:** Firestore + Storage rules deployed
- **Runtime SA roles:** aiplatform.user, datastore.user, storage.admin, iam.serviceAccountTokenCreator

### ⚠️ Public access is blocked by an org policy

The organization enforces **Domain Restricted Sharing**
(`constraints/iam.allowedPolicyMemberDomains`), which forbids `allUsers`. The
service is therefore fronted by **IAP** and is reachable only by Google identities
granted `roles/iap.httpsResourceAccessor` (currently `admin@moshem.altostrat.com`).

**Candidate links require public access.** An org admin must do ONE of:

```bash
# Option A — make it truly public (best for candidate links):
#   1) allow non-domain members on this project:
gcloud org-policies set-policy - <<'EOF'
name: projects/agentic-system-488914/policies/iam.allowedPolicyMemberDomains
spec:
  rules: [{ allowAll: true }]
EOF
#   2) turn OFF IAP and grant allUsers invoker:
gcloud run services update interview-studio --region us-central1 \
  --update-annotations run.googleapis.com/iap-enabled=false
gcloud run services add-iam-policy-binding interview-studio --region us-central1 \
  --member=allUsers --role=roles/run.invoker

# Option B — keep IAP (internal only): grant each interviewer/candidate
gcloud projects add-iam-policy-binding agentic-system-488914 \
  --member=user:SOMEONE@example.com --role=roles/iap.httpsResourceAccessor
```

To redeploy after code changes: `gcloud builds submit --config cloudbuild.yaml
--substitutions=_PROXY_HEADER=$(cat /tmp/ph.txt) .` then
`gcloud run deploy interview-studio --image <image> --region us-central1 …`
(see command used below).

---


This app is a single container: the Node/Express backend serves the built React
frontend **and** proxies the Gemini Live API (WebSocket) + the interview API.

- Frontend: React + Vite + Tailwind (`frontend/`)
- Backend: Express proxy + interview API + static server (`backend/`)
- Data: Firebase (Firestore + Cloud Storage + Auth)
- Live avatar: Vertex AI `gemini-3.1-flash-live-preview-04-2026` (allowlisted)
- Evaluation/JD parsing: Vertex AI text model (`EVALUATION_MODEL`, default `gemini-3.5-flash`)

GCP project: `agentic-system-488914` · region for live API: `global` (→ us-central1 ws).

---

## 1. One-time Firebase setup

In the [Firebase console](https://console.firebase.google.com/) for `agentic-system-488914`:

1. **Add Firebase** to the existing GCP project.
2. **Authentication** → enable **Google** and **Anonymous** sign-in providers.
   - Add your Cloud Run domain (and `localhost`) to *Authorized domains*.
3. **Firestore** → create database (production mode).
4. **Storage** → create the default bucket.
5. **Project settings → Your apps → Web app** → register an app and copy the web
   config into `frontend/.env.local` (see `frontend/.env.example`).

Deploy the security rules + indexes (from the repo root):

```bash
npm i -g firebase-tools           # if needed
firebase login
firebase deploy --only firestore:rules,firestore:indexes,storage --project agentic-system-488914
```

## 2. Local development

```bash
cp frontend/.env.example frontend/.env.local   # fill in VITE_FIREBASE_* values
gcloud auth application-default login           # for Vertex + Admin SDK locally
npm install
npm run dev                                     # frontend :5173, backend :5000
```

The default avatar/voice are extracted from the embedded config into
`frontend/public/defaults/` automatically (`predev`/`prebuild`).

## 3. Build & deploy to Cloud Run

Vertex models + Firebase Admin authenticate via the Cloud Run **service account**
(ADC) — no key files. Grant it the needed roles once:

```bash
PROJECT=agentic-system-488914
SA="$(gcloud iam service-accounts list --project $PROJECT --format='value(email)' --filter='displayName:Compute Engine default' )"
# (or create a dedicated SA and pass --service-account to deploy)
for role in roles/aiplatform.user roles/datastore.user roles/storage.objectAdmin roles/firebaseauth.admin; do
  gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$SA" --role=$role
done
```

Build the image (bakes the public Firebase web config + proxy header into the
frontend) and deploy:

```bash
PROJECT=agentic-system-488914
REGION=us-central1
IMAGE=gcr.io/$PROJECT/interview-studio

gcloud builds submit --tag $IMAGE \
  --substitutions=_NOOP=1 .   # or: docker build with --build-arg VITE_* then push

# If building locally, pass the public config as build args:
# docker build \
#   --build-arg VITE_FIREBASE_API_KEY=... \
#   --build-arg VITE_FIREBASE_AUTH_DOMAIN=agentic-system-488914.firebaseapp.com \
#   --build-arg VITE_FIREBASE_PROJECT_ID=agentic-system-488914 \
#   --build-arg VITE_FIREBASE_STORAGE_BUCKET=agentic-system-488914.appspot.com \
#   --build-arg VITE_FIREBASE_MESSAGING_SENDER_ID=... \
#   --build-arg VITE_FIREBASE_APP_ID=... \
#   --build-arg VITE_PROXY_HEADER=$(openssl rand -hex 16) \
#   -t $IMAGE . && docker push $IMAGE

gcloud run deploy interview-studio \
  --image $IMAGE \
  --region $REGION \
  --allow-unauthenticated \
  --timeout 3600 \
  --min-instances 1 \
  --memory 1Gi \
  --set-env-vars GOOGLE_CLOUD_PROJECT=$PROJECT,GOOGLE_CLOUD_LOCATION=global,EVALUATION_MODEL=gemini-3.5-flash,FIREBASE_STORAGE_BUCKET=$PROJECT.appspot.com,PROXY_HEADER=<same-as-VITE_PROXY_HEADER>
```

**Important Cloud Run notes**

- `--timeout 3600`: Cloud Run caps a WebSocket connection at the request timeout
  (max 60 min). Interviews must finish within an hour.
- `--min-instances 1`: avoids cold-start dropping the WS handshake.
- `--no-cpu-throttling` (CPU always allocated): required so the background
  compose+evaluate work kicked off by the `pagehide` → `/kickoff-finalize`
  beacon can finish after the 202 response returns. Without it, the container
  may be paused mid-work when a candidate closes the tab.
- `PROXY_HEADER` (env) **must equal** the `VITE_PROXY_HEADER` baked into the image.
- After deploy, add the Cloud Run URL to Firebase Auth *Authorized domains*.

## 4. Smoke test the deployment

1. Open the Cloud Run URL → sign in with Google.
2. Create an interview (paste a JD → Extract skills) → Publish → copy the link.
3. Open the link in an incognito window → pick language → run a short interview.
4. Back in the dashboard, open the session → confirm the evaluation + recording.
