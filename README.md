# Pitch Presenter

A mobile-first (iPad Safari) web app for presenting a PDF deck **one slide at a
time** with a live, **background-removed cutout of your head and shoulders**
floating over the slide. Screen-share the page in Google Meet and the audience
sees the slide *and* your face inside the shared content.

Built with **Next.js (App Router) + TypeScript**, **Supabase Storage** (private
bucket, server-side only), **pdfjs-dist** for rendering, and **MediaPipe Tasks
Vision `ImageSegmenter`** (selfie model, GPU delegate) for the head cutout.

## Features

- **Password gate** — single shared password (`APP_PASSWORD`), HMAC-signed
  (`SESSION_SECRET`) httpOnly + Secure + SameSite=Lax session cookie.
  `middleware.ts` protects every route; failed logins are throttled.
- **Deck library** — private Supabase bucket `pitch-decks`. Uploads bypass
  Vercel's ~4.5 MB body limit via a **signed upload URL** (client uploads the
  PDF straight to Supabase). Opening a deck uses a short-lived **signed download
  URL**. Delete removes the object. The service role key never leaves the server.
- **Slide viewer** — pdfjs renders each page to a `<canvas>`, fit-to-viewport
  with letterboxing. Swipe / tap thirds / arrow keys to navigate; neighbours are
  pre-rendered for instant transitions.
- **Floating head** — front camera → MediaPipe person mask → transparent cutout
  composited onto an overlay canvas with a feathered edge. The overlay is
  **draggable** (one finger) and **scalable** (pinch); those gestures
  `stopPropagation` so they never change slides. Position/scale persist in
  localStorage.
- **Clean present mode** — no visible chrome; a minimal control tray (Back /
  Hide-Show head / slide counter) is revealed by tapping the corner “•” handle or
  a two-finger tap, and auto-hides. A **screen wake lock** keeps the iPad awake.

## Environment variables (server-only — never commit real values)

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | `https://vmhedyuhncshbkriawsx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key (bypasses RLS; server only) |
| `APP_PASSWORD` | Single shared login password (use a long random string) |
| `SESSION_SECRET` | HMAC secret for the session cookie (long random string) |

Copy `.env.local.example` → `.env.local` for local development.

## Supabase

Project `pitch-presenter` (ref `vmhedyuhncshbkriawsx`) with a **private** storage
bucket `pitch-decks` (`public: false`). All access is server-side via the service
role key; the client only ever receives short-lived signed URLs. Deck objects are
stored flat as `decks/<id>__<base64url(name)>.pdf`, so no extra DB table is needed.

## Local development

```bash
cp .env.local.example .env.local   # fill in the four values
npm install                        # also copies the pdfjs worker into /public
npm run dev
```

Camera access requires HTTPS (or `localhost`). On iPad, use the deployed HTTPS URL.

## Deploy (Vercel)

1. Import this GitHub repo at https://vercel.com/new.
2. Add the four environment variables above in **Project → Settings →
   Environment Variables** (Production + Preview).
3. Add the custom domain **`pitch.equityadvance.com`** under **Settings →
   Domains**, then create the CNAME record Vercel shows you at GoDaddy
   (typically `pitch` → `cname.vercel-dns.com`).
