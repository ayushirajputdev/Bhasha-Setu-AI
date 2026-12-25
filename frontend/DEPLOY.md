# BhashaSetu AI Frontend — Deployment & Verification Guide

This directory contains the offline-first **Next.js 16 (App Router) TypeScript PWA** for BhashaSetu AI.

---

## 1. Local Development & Production Check

```bash
cd frontend
cp .env.local.example .env.local
# Default backend URL: https://bhashasetu-ai-api.onrender.com
# For local backend testing: NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000

npm install
npm run dev
```

Before deploying, verify TypeScript, ESLint, and the production build (note: `/sw.js` registers automatically only in production builds so Next.js HMR stays fresh in dev):

```bash
cd frontend
npx tsc --noEmit && npm run lint && npm run build
```

---

## 2. Deploy `frontend/` to Vercel

1. **Import the GitHub repository** in [Vercel](https://vercel.com/new).
2. **Set Root Directory** to `frontend`.
3. **Framework Preset:** Next.js (auto-detected).
4. **Build & Output Settings:** Keep defaults (`next build`).
5. **Environment Variable:**
   - `NEXT_PUBLIC_API_BASE_URL` = `https://bhashasetu-ai-api.onrender.com`
6. Click **Deploy** and note your live production URL (e.g. `https://<app>.vercel.app`).

> **Note:** Zero-PII architecture — no student accounts, auth secrets, or personal data env vars are required on Vercel.

---

## 3. Update CORS on Render (`ALLOWED_ORIGINS`)

On your Render backend service (`bhashasetu-ai-api`):

1. Open **Environment** in the Render dashboard.
2. Append your live Vercel origin (exact origin, **no trailing slash**) to `ALLOWED_ORIGINS`, comma-separated if multiple:
   ```env
   ALLOWED_ORIGINS=https://<app>.vercel.app,http://localhost:3000
   ```
3. Save changes so Render redeploys with the updated CORS allowlist.

---

## 4. Verify Deployed Backend & CORS

Run the existing backend smoke test script against your live Render and Vercel origins:

```bash
cd backend
python scripts/smoke_test_deployed.py \
  --base-url https://bhashasetu-ai-api.onrender.com \
  --origin https://<app>.vercel.app \
  --run-live-tutor
```

Confirm:
- `GET /health` returns HTTP `200` (`status: "ok"`, `sarvamKeyConfigured: true`).
- CORS preflight allows `https://<app>.vercel.app`.
- Presets (`GET /api/chapters/presets`), binary Opus audio (`GET /api/chapters/{chapterId}/audio.opus`), and live tutor guardrails succeed.

---

## 5. End-to-End PWA Verification Checklist

Run these checks against your live `https://<app>.vercel.app` deployment (or local `npm run build && npm run start`):

1. **Manifest, Icons & Service Worker**
   - In Chrome DevTools → **Application**:
     - **Manifest** shows `BhashaSetu AI` (`BhashaSetu`), `display: standalone`, `theme_color: #0f766e`, `background_color: #fcfcfb`, and valid `192x192`, `512x512`, and `maskable` icons.
     - **Service Workers** shows `/sw.js` activated and running for scope `/`.
     - **Cache Storage** contains `bhashasetu-shell-v1` and `bhashasetu-assets-v1` — and **no** `/api/` calls or `.opus` audio blobs.

2. **Offline Caching & Reload (IndexedDB)**
   - Click **Save Offline** on a preset (e.g., `NCERT Physics: Laws of Motion` or `NPTEL CS: Recursion`).
   - Confirm IndexedDB database `bhashasetu-offline-db` holds:
     - `bundles`: `ChapterBundle` JSON keyed by `chapterId`
     - `audio`: binary `audio/ogg; codecs=opus` `Blob` keyed by `chapterId`
   - Confirm budget bar shows well under `2.00 MB` (e.g., `~480 KB`).
   - Toggle DevTools → **Network → Offline** and reload the page:
     - App shell loads from `/sw.js`.
     - Saved chapters open with Devanagari prose, KaTeX math, fenced code blocks, and searchable glossary.
     - **Audio Explainer** plays smoothly offline (`Offline Ready`).
     - **Offline mode active** banner appears and mic/tutor send buttons disable cleanly.

3. **Bloom Quiz & Zero-PII Local Persistence**
   - Answer several MCQs (remember/understand/apply), reload offline, and confirm selected answers and score persist in IndexedDB `preferences` (`quizProgress:*`) with zero network calls or PII.

4. **30-Second Voice Doubt Recorder (`MediaRecorder`)**
   - While online, tap **Ask by Voice (max 30s)** in **BhashaSetu Tutor**.
   - Verify the live countdown ticks down from `30s` and automatically stops at `0s` (or when tapping **Stop & Transcribe**).
   - Verify the `.webm` / `.ogg` clip (`<= 5 MB`) transcribes via `POST /api/speech/transcribe` with `chapter_id`, populating the editable textarea and detected language badge.

5. **Dual-Mode Tutor & `404` Recovery**
   - Test **Socratic Tutor** mode with a grounded question (clickable `{ section, page }` citations) and an out-of-syllabus question (amber `lowConfidence` teacher warning banner, no citations).
   - Test **Exam Coach** mode with a draft answer (`scoreOutOf5`, `usedTerms`, `missingTerms`, `hindiFeedback`, `improvedEnglishAnswer`).
   - For custom PDF uploads after a server restart (`404 CHAPTER_NOT_INDEXED`), verify the notice offers **Re-upload PDF** while leaving offline IndexedDB notes intact.
