# Voice preview clips

The template editor's **Voice → Preview** button plays `/voice-samples/{Voice}.wav`
for the selected prebuilt Gemini Live voice.

These clips are **generated**, not committed by hand. Generate (or refresh) them with:

```bash
node --env-file=backend/.env.local backend/scripts/generateVoiceSamples.js
```

Requires `GOOGLE_CLOUD_PROJECT` / `GOOGLE_CLOUD_LOCATION` and Application Default
Credentials (`gcloud auth application-default login`). One `{Voice}.wav` is written
here per entry in `PREBUILT_VOICES` (frontend/types/interview.ts).
