# PitchLab 3 - The AI Football Lab

A dark, cinematic web app where a player uploads or records short kick clips and gets
biomechanics analysis, FIFA-style attributes, coaching, progress tracking, printable
reports, 3D motion rebuilds and a tactics board. The kick analyzer is one module of a
12-module platform.

**On-device and REAL by default — with optional SOTA up-tiers one click away.**
Pose tracking, player matting, ball detection with a MEASURED exit speed
(D-FINE-Nano, ICLR 2025, via onnxruntime-web WASM SIMD — deterministic on every
driver), EdgeTAM pixel ball
masks (Meta CVPR 2025 inside MediaPipe), the biomechanics engine, scoring,
overlays, the 3D athlete rebuild and all storage run in your browser + your own
SQLite file — no worker, no tokens, no setup. The Engine Hub can then deploy
the Advanced Engine (SAM 3.1 + SAM 3D Body in ONE Space) and the PitchLab
Engine as your own HuggingFace
Spaces straight from the browser (paste your HF token, press
Deploy), or register workers you run locally. Auto mode always picks the best
healthy engine, and cloud-quality masks, VLM narration and mesh upgrades land
on top of the on-device real data the moment they are live. You run the workers,
you keep the keys.

---

## Modules

| Module | Route | What it does |
| --- | --- | --- |
| Dashboard | `/` | Hero, XP level, totals, 12-module grid, recent sessions |
| Kick Lab | `/studio` | Drop a clip, on-device pose extraction, six measured cues, score ring, FIFA attributes, MEASURED ball speed/launch angle (D-FINE), real matting overlay + follow cam, EdgeTAM pixel ball masks, overlay player, save to a session. SAM 3.1 upgrades the overlays in the background when connected |
| Session HQ | `/sessions` | Run sessions, aggregate scores/consistency/attrs, coaching report, printable export |
| Live Coach | `/live` | Webcam rep counter with live form meter, voice feedback, record clips straight into the Kick Lab |
| Compare Studio | `/compare` | Two stored analyses side by side, shared transport synced on contact, per-cue diff table, alignment score |
| 3D Motion Lab | `/motion3d` | World landmarks drive a skinned articulated athlete body in three.js/R3F, orbit cameras, ghost poses, measured ball flight arc, true-3D metrics, PNG export |
| Card Studio | `/cards` | FIFA-style player cards (Obsidian/Emerald/Chrome), rarity tiers, PNG download |
| Progress Hub | `/progress` | Score/ball/attribute trends, radar, consistency, 12-week activity heatmap, badges and PRs |
| Clip Vault | `/vault` | Search, filter, favorite, tag, rename, inspect every saved clip and analysis |
| Tactics Board | `/tactics` | Full-pitch SVG board, 22 draggable tokens, formations, arrows and run paths, save/load plays, PNG export |
| Drills Library | `/drills` | 18 kick-focused drills with filters and per-day completion logs, plus a generated 7-day plan targeting your weakest attributes |
| Engine Hub | `/engines` | One-click deploy of the unified Advanced Engine (SAM 3.1 + SAM 3D Body) and the PitchLab Engine to your own HuggingFace Spaces, localhost worker scan, or manual endpoints |

Supporting pages: `/athletes` (athlete manager with height calibration) and
`/report/[id]` (printable session report). Every page is responsive with a mobile
bottom tab bar; the UI is English, dark-only, no emojis.

## Architecture

```
                    PitchLab 3  (Next.js 16 App Router, port 3000)
  ┌──────────────────────────────────────────────────────────────────┐
  │  YOUR BROWSER - the default engine, nothing leaves it            │
  │   MediaPipe Pose (WASM + GPU)  -> 33 landmarks + world landmarks │
  │   Biomechanics port (biomech.ts) -> 6 cues, score, FIFA attrs,   │
  │     ball-speed estimate, phases, soft QA                         │
  │   Overlay player - R3F 3D Lab - tactics SVG - charts - cards     │
  │   localStorage: engine endpoints + tokens (stored ONLY here)     │
  └──────────────┬───────────────────────────────────────────────────┘
                 |  same-origin API routes (server proxy; tokens are
                 |  forwarded as Bearer headers, never logged/stored)
                 v
  ┌──────────────────────────────────────────────────────────────────┐
  │  OPTIONAL CLOUD ENGINES - you run them, you own them             │
  │   public/engine/engine_server.py  PitchLab Engine   :7861        │
  │     real ball speed/launch (est off) + VLM technique score       │
  │   public/engine/advanced_worker.py  Advanced Engine :7862        │
  │     /segment  SAM 3.1: player masks, follow cam, ball track      │
  │     /pose     SAM 3D Body: MHR body mesh from the contact frame  │
  │     (one Space, one token — two pipeline stages, one deploy)     │
  └──────────────┬───────────────────────────────────────────────────┘
                 v
  SQLite via Prisma: Athlete, Session, Clip, Analysis, Play, DrillLog,
  Achievement (XP + badges)
```

## Quick start

Requirements: Node 20+ (Node 22 recommended) and npm.

```bash
npm install
# point the database somewhere local (default .env value is fine for the sandbox)
echo 'DATABASE_URL="file:../db/custom.db"' > .env
npx prisma db push      # create the SQLite schema
npm run dev             # http://localhost:3000
```

Production build:

```bash
npm run build && npm run start
```

Self-hosted MediaPipe models and WASM glue ship in `public/models` and
`public/mediapipe/wasm`, the D-FINE-Nano ball detector ships in
`public/models/ball`, and the onnxruntime-web WASM runtime ships in
`public/ort` (re-sync it after upgrading onnxruntime-web with
`npm run sync:ort`), so the Kick Lab works fully offline. Three real example
kick clips are bundled at `public/examples/example_kick_{1,2,3}.mp4`. The
EdgeTAM pixel-mask model (`public/models/mask`) activates automatically on
browsers with a real (hardware) WebGPU adapter.

## Engine Hub - make it real

Open `/engines`. Three ways to bring the real engines online:

1. **One-click cloud deploy** - paste your HuggingFace token (write access; stored
   in your browser's localStorage only), press Verify, pick Space hardware, press
   Deploy on any engine. The app creates a **public, token-gated Gradio Space** on
   **ZeroGPU** (the free tier since HF's late-2026 hosting policy: free
   accounts in good standing - verified email, 30+ days old - host up to 2
   ZeroGPU Spaces; Gradio/Docker on cpu-basic needs PRO), commits the
   generated `app.py` + worker + requirements, sets the `HF_TOKEN` / `ENGINE_TOKEN`
   secrets and hardware, polls the build, then registers the live endpoint
   automatically. Gated weights are downloaded inside your own Space under your
   own license acceptance - nothing is redistributed, and nothing is ever
   uploaded by hand. ZeroGPU hands the advanced models a shared 48 GB GPU for
   free (calls cap at ~60 s; the app samples <= 60 frames so it fits). The
   Advanced Engine bundles SAM 3.1 + SAM 3D Body into ONE Space, so the two
   free ZeroGPU slots cover everything. Deploy once, share the Space URL +
   engine token with the team - teammates paste them into the endpoint fields
   and never deploy anything.
2. **Local workers** - press "Scan localhost" to auto-discover workers on ports
   7861-7862, or paste any endpoint per engine card.
3. **Auto mode** - the Kick Lab engine select defaults to **Auto - best available**:
   it uses the remote PitchLab Engine whenever it is healthy (real ball speed, launch
   angle, VLM technique score) and silently falls back on-device otherwise. The
   Advanced Engine's SAM 3.1 stage is called automatically after an on-device
   analysis - the overlay upgrades to **SAM 3.1 LIVE** (real player mask, follow
   cam on the real player box, measured ball track) the moment the data lands,
   without blocking the analysis.

Spaces are public but every inference call is gated: the engine token is checked
by the worker (Space deploys pass it as the queue-API `token` argument; local
workers take `Authorization: Bearer` or `X-Engine-Token`). Requests to a Space
may also carry your HF token as `Authorization` - HuggingFace uses it to attribute
your ZeroGPU daily quota (free accounts get ~5 min/day per user), so teammates
should connect with their own HF token.

- **PitchLab Engine**: Auto mode picks it automatically whenever it is healthy
  (or choose it explicitly). Keypoints stay null in remote mode; the report carries
  real ball data and the VLM technique score fuses into the final score
  (0.55 VLM + 0.45 biomech).
- **Advanced Engine - SAM 3.1 stage**: the Kick Lab calls `/segment` automatically
  after an on-device analysis and stores the result on the analysis (`vision.sam3`):
  real player mask (pixel RLE when provided, real bounding box otherwise), follow
  cam tracking the real player box, and measured ball positions.
- **Advanced Engine - SAM 3D Body stage**: the 3D Lab gains a "Send contact frame"
  button (it sends the full-resolution contact frame stored with the analysis); the
  returned Momentum Human Rig mesh - Meta's parametric body that supersedes
  SMPL-X - is stored on the analysis and rendered as a static reconstruction of
  the contact frame, with the articulated athlete available for replay.

### Running the workers

Each worker is a single FastAPI file served from `/engine/<file>` by the app itself -
open "View worker code" in the Engine Hub or copy it from `public/engine/`. Run them
on your own machine, a Kaggle notebook, or a Hugging Face Space (one-click
ZeroGPU Gradio Space from the Engine Hub; standalone you can also run the worker
file behind any FastAPI host). The workers default to the ports below locally.

| Worker | Default port | Run command | Needs |
| --- | --- | --- | --- |
| `engine_server.py` | 7861 | `python engine_server.py --host 0.0.0.0 --port 7861` | next to `pitchlab.py` (vendored in this repo / your existing `pip install pitchlab`); `pip install fastapi uvicorn python-multipart numpy ultralytics rtmlib onnxruntime`; optional `PITCHLAB_VLM=1`, `ENGINE_TOKEN` |
| `advanced_worker.py` | 7862 | `HF_TOKEN=hf_xxx python advanced_worker.py --port 7862` | Python 3.12+, torch 2.7+ (CUDA 12.6+), git, `setuptools` (sam3 imports `pkg_resources`); gated `facebook/sam3` + `facebook/sam-3d-body-dinov3` licenses accepted + HF token |

All workers accept the engine token via `Authorization: Bearer` **or**
`X-Engine-Token`. Deployed Spaces instead speak the Gradio queue API
(`/gradio_api/upload` + `/gradio_api/call/...` + SSE) with the token as the last
argument - the server proxy auto-detects `*.hf.space` endpoints and switches
transport (and falls back to the plain worker contract on older Spaces). Every
worker has `--check` (dependency/self-test, no model download) and a `GET /health`
endpoint the Engine Hub probes. Public URLs (Kaggle/HF Spaces) should set `ENGINE_TOKEN=<secret>` on the
worker and the same token in the Engine Hub card - requests then carry it through
the server proxy.

### JSON contracts

| Engine | Request | Response (essentials) |
| --- | --- | --- |
| PitchLab Engine | `POST {endpoint}/analyze` - multipart `video` | `{contact_frame, kicker, phases{approach,plant,backswing,contact,follow}, metrics[{id,name,unit,value,score,verdict}], biomech_score, score, ball{speed_kmh,launch_deg,est:false}, attrs{PACE,POWER,TECHNIQUE,BALANCE,AGILITY}, vision{narration_en,narration_ar,technique_score,mistakes[]}, meta{fps,w,h,n}}` |
| Advanced `/segment` (SAM 3.1) | `POST {endpoint}/segment` - multipart `video` (+ optional `timestamps` JSON) | `{frames[{t, player_bbox, ball{x,y,r}|null, mask_rle?}], ball_track[{t,x,y}]}` (stored as `Analysis.vision.sam3`, rendered live) |
| Advanced `/pose` (SAM 3D Body) | `POST {endpoint}/pose` - `{"image": "data:image/jpeg;base64,..."}` | `{vertices[[x,y,z]] (<=12k, 4dp), faces[[a,b,c]], joints[[x,y,z]], source:"sam3d"}` |

The proxy routes are allow-listed to the engine ids: `/api/engines/[engine]/test`,
`/api/engines/[engine]/call` (JSON or multipart passthrough),
`/api/engines/pitchlab-engine/analyze`, `/api/engines/advanced/pose`, plus
`/api/engines/provision` (whoami / deploy / status against huggingface.co only).
Tokens live in your browser's localStorage and are forwarded verbatim - never logged,
never stored server-side.

## Deploy

**Vercel** - import the repo, set `DATABASE_URL` (a persistent SQLite volume works for
single-region hobby use; switch the provider in `prisma/schema.prisma` for anything
bigger), and deploy. Prisma and Next.js run out of the box.

**Hugging Face Space (or any Docker host)** - the repo ships a `Dockerfile` using the
Next.js standalone output:

```dockerfile
FROM node:22-slim
...
EXPOSE 3000
CMD ["node", ".next/standalone/server.js"]
```

Create a **Docker** Space, point it at this repo, and it builds and serves on port
3000. The SQLite file is created on first boot (`npx prisma db push` runs in the
build); mount a volume at `/app/db` to persist data across restarts.

## Privacy and licensing

- Clips, keypoints and analyses stay in your own database; analysis runs on-device by
  default. Nothing is uploaded unless you connect a remote engine and pick it in the
  Kick Lab.
- MediaPipe Pose is Apache-2.0; the self-hosted task files and WASM glue are bundled
  unmodified.
- The reference PitchLab engine (`github.com/alasaar/pitchlab`) is MIT - bring your
  own install.
- SAM 3.1 and SAM 3D Body are gated artifacts under Meta's SAM license. This
  repo never redistributes them: you accept their licenses, and the Space/worker
  downloads them at runtime with your own HF token. The old SMPL-X path (manual
  `SMPLX_NEUTRAL.npz` upload) was removed - SAM 3D Body's Momentum Human Rig
  supersedes it with zero manual weight handling.

## Project structure

```
pitchlab-web/
  public/
    models/                  self-hosted MediaPipe pose task files
    mediapipe/wasm/          self-hosted MediaPipe WASM glue
    examples/                three bundled example kick clips
    engine/                  reference workers (engine_server, advanced) + the
                             VENDORED pitchlab.py engine (committed into Spaces
                             by one-click deploys — no pip package, the build
                             can never fail on an external repo)
  prisma/schema.prisma       SQLite schema (Athlete, Session, Clip, Analysis, Play,
                             DrillLog, Achievement)
  db/                        the SQLite database file
  scripts/test_provision.mjs mock-Hub + mock-worker end-to-end test (77/77)
  scripts/test_motion_math.ts analysis-math regressions (15/15):
                             teleport-proof launch fits, contact fusion window,
                             world-speed estimates, series-hole index mapping
  src/
    app/                     one route per module + /api/* (athletes, sessions, clips,
                             analyses, plays, drills, stats, xp, engines, provision,
                             health)
    components/
      shell/                 sidebar, topbar, command palette, mobile tab bar
      studio/                uploader, analyzer stepper, overlay player, cue cards,
                             score ring, attrs row, save dialog
      compare/ motion3d/ tactics/ engines/ drills/ cards/ vault/ progress/
      live/ sessions/ report/ athletes/ dashboard/ shared/
      engines/ProvisionPanel one-click HF Space deploys + localhost scan
    lib/
      analysis/pose.ts       MediaPipe loader + frame extraction pipeline
      analysis/biomech.ts    the biomechanics engine port (cues, phases, scoring,
                             attributes, session aggregation, soft QA)
      analysis/draw.ts       overlay painter (skeleton, trail, ball ghost, HUD,
                             SIM hull + REAL SAM 3 mask/ball)
      analysis/segment.ts    SAM 3 segment client + RLE decoding + nearest-frame lookup
      analysis/review.ts     stored -> viewer rescaling for keypoint replays
      motion3d/metrics3d.ts  true-3D metrics + scene orientation fix
      engines.ts             engine catalog + config store + health cache + Auto mode
      space-defs.ts          per-engine Space templates (shared by server + UI)
      engines-report.ts      remote engine report -> PitchLab analysis mapping
      drills.ts              18-drill library + 7-day plan generator
      report.ts              shared report/drill helpers
      store.ts draft.ts      app preferences (Auto engine default), session draft,
                             pending-file handover
      server/                prisma-safe helpers (sessions, xp, engine proxy, hf client)
      db.ts types.ts utils.ts xp.ts speech.ts modules.ts
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | dev server on port 3000 |
| `npm run build` / `npm run start` | production build / serve (standalone output enabled) |
| `npm run lint` | ESLint |
| `npx prisma db push` | apply the schema to the SQLite file |
