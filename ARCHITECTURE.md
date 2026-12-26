# PitchLab 3 — Architecture Deep Dive

This document is for **reviewers and new engineers**: it explains what PitchLab 3 is,
how every layer fits together, where the data flows, and how to extend it. Pair it
with `README.md` (product overview + quick start) and `CONVENTIONS.md` (code style).

The one-paragraph mental model:

> PitchLab 3 is a Next.js 16 App Router application where **the browser is the
> default analysis engine**. A short kick clip is decoded frame-by-frame in the
> browser, MediaPipe Pose extracts 33 landmarks per frame, a pure TypeScript port of
> the Python biomechanics engine turns those landmarks into six measured cues, a
> score, FIFA-style attributes and a measured ball speed — then everything is saved
> through same-origin API routes into a local SQLite database via Prisma. The
> **real pipeline runs on-device by default** — MediaPipe pose + matting,
> D-FINE-Nano ball detection with measured exit speed, and EdgeTAM pixel ball
> masks — no worker, no tokens, no setup. Optional SOTA up-tiers are one click
> away: the Engine Hub deploys the unified Advanced Engine (SAM 3.1 + SAM 3D
> Body in ONE Space) and the PitchLab Engine as **your own HuggingFace
> Spaces** straight from the browser
> (or registers local workers), and **Auto mode** always uses the best healthy
> engine — cloud-quality segmentation, VLM narration and mesh upgrades land on
> top of the on-device real data the moment they are live.

---

## 1. Technology stack (all current-generation, pinned)

| Layer | Choice | Version |
| --- | --- | --- |
| Framework | Next.js (App Router, Turbopack, `output: "standalone"`, `cacheComponents`) | 16.5.3 |
| UI | React, TypeScript (strict) | 19.3.1 / TS 5 |
| Styling | Tailwind CSS v4 (CSS-first config, `@tailwindcss/turbopack`) + `tw-animate-css` | 4.3.3 |
| Components | Radix UI primitives wrapped as shadcn-style components in `src/components/ui/` | radix-ui latest |
| State | Zustand with `persist` middleware (localStorage) | 5.1.1 |
| 3D | three.js via @react-three/fiber + drei | three 0.188, R3F 9.8 |
| Charts | Recharts | 3.11.3 |
| Animation | `motion` (Framer Motion successor) + canvas-confetti | 15.x |
| Pose (on-device) | `@mediapipe/tasks-vision`, **self-hosted** `.task` models + WASM glue (no CDN) | 1.5.0 |
| Ball detection (on-device) | **D-FINE-Nano COCO ONNX** (ICLR 2025, Apache-2.0) via `onnxruntime-web`, WebGPU → WASM SIMD, self-hosted `/ort` runtime | ORT 1.31.1 |
| Ball pixel masks (on-device) | **EdgeTAM-S512** (Meta CVPR 2025, Apache-2.0) as a MediaPipe `MaskTracker` `.task` | tasks-vision 1.5.0 |
| Player matting (on-device) | MediaPipe `ImageSegmenter` selfie_segmenter fp16 (244 KB, Apache-2.0) | tasks-vision 1.5.0 |
| Persistence | Prisma ORM + SQLite file | Prisma 6.19 |
| Extras | sonner (toasts), cmdk (command palette), html-to-image (card/report PNG), lucide-react icons | latest |

No secrets, no API keys, no model weights with restrictive licenses are committed
to this repository — by design (see §7).

---

## 2. System overview

```
                      PitchLab 3  (Next.js 16 App Router, port 3000)
  ┌────────────────────────────────────────────────────────────────────┐
  │  L1  BROWSER — the default engine                                   │
  │      MediaPipe Pose (WASM, GPU delegate → CPU fallback)             │
  │      → 33 normalized landmarks + 33 world landmarks per frame        │
  │      biomech.ts (pure TS port of the Python engine)                 │
  │      → phases, 6 cues, score, FIFA attrs, ball estimate, soft QA     │
  │      draw.ts overlay · R3F 3D Lab · tactics SVG · charts · cards     │
  │  L2  CLIENT STATE — zustand (+persist → localStorage)                │
  │      engine endpoints & tokens · prefs · session draft · handover    │
  └───────────────┬────────────────────────────────────────────────────┘
                  │ same-origin fetch (JSON / multipart)
  ┌───────────────▼────────────────────────────────────────────────────┐
  │  L3  API ROUTES — thin, typed, Prisma-safe                           │
  │      /api/athletes /sessions /clips /analyses /plays /drills         │
  │      /api/stats /api/xp /api/health                                  │
  │      /api/engines/[engine]/{test,call,analyze,pose} — proxy only      │
  └───────────────┬────────────────────────────────────────────────────┘
                  │ Prisma Client
  ┌───────────────▼────────────────────────────────────────────────────┐
  │  L4  PERSISTENCE — SQLite via Prisma                                │
  │      Athlete → Session → Clip → 1:1 Analysis · Play · DrillLog       │
  │      Achievement (XP + badges)                                       │
  └───────────────┬────────────────────────────────────────────────────┘
                  │ proxyFetch (allow-listed ids, Bearer pass-through)
  ┌───────────────▼────────────────────────────────────────────────────┐
  │  L5  SELF-HOSTED ENGINES - one click away (you own them)           │
  │      engine_server.py   PitchLab Engine   :7861  real ball + VLM      │
  │      advanced_worker.py Advanced Engine   :7862  SAM 3.1 /segment    │
  │                                                  SAM 3D Body /pose    │
  │      (ONE Space, one token — two pipeline stages, one deploy)        │
  │      (deployable as private HF Spaces from the Engine Hub, or       │
  │       discovered on localhost - /api/engines/provision talks to      │
  │       huggingface.co only, with your token, never storing it)        │
  └────────────────────────────────────────────────────────────────────┘
```

**Reviewer's guided tour** — read these eight files in order and you will have seen
~80% of the architecture:

1. `src/lib/modules.ts` — the 12-module platform map (single source of nav truth).
2. `src/lib/analysis/pose.ts` — on-device frame extraction pipeline.
3. `src/lib/analysis/biomech.ts` — the biomechanics engine (the scientific core).
4. `src/lib/analysis/draw.ts` — canvas overlay painter (skeleton, trail, HUD).
5. `src/lib/engines.ts` — engine catalog + persisted engine configuration.
6. `src/lib/server/engines.ts` — the security-sensitive proxy helpers.
7. `prisma/schema.prisma` — the data model.
8. `src/components/studio/StudioClient.tsx` — how a module wires it all together.

---

## 3. Layer 1 — the on-device analysis pipeline

### 3.1 Frame extraction (`src/lib/analysis/pose.ts`)

- `@mediapipe/tasks-vision` is **dynamic-imported**, so the heavy WASM only loads when
  the user actually runs an analysis.
- Models are self-hosted: `public/models/pose_landmarker_{lite,full}.task` with WASM
  glue in `public/mediapipe/wasm` — the Kick Lab works fully offline.
- The landmarker runs with the **GPU delegate and falls back to CPU** automatically
  (the used delegate is reported back to the UI).
- Extraction is a seek-loop over a `<video>` element: estimate fps → seek →
  `detectForVideo` → collect **normalized 2D landmarks + world landmarks** (meters,
  hip-centered, used by the 3D Lab). Clips are capped at 60 s; progress is reported
  in stages (`model → probe → extract → done`).
- A 5-frame **soft QA sample** (`brightnessMean`, `laplacianVariance` from
  `biomech.ts`) flags dark/blurry clips to the UI.

### 3.2 Biomechanics (`src/lib/analysis/biomech.ts`) — the scientific core

- A **faithful TypeScript port of the shipped Python engine**; pure functions only,
  which makes it safe to import both in the browser (Kick Lab) and on the server
  (session finalize aggregation). Formulas are not invented — the port is exact.
- Input: MediaPipe's 33 landmarks (knee-hip-ankle chain indices 23–32, shoulders
  11/12 are used for posture and the kicking-side detection).
- Outputs, in order:
  1. **Phase segmentation** — approach → plant → backswing → contact → follow.
  2. **Six measured cues** with target ranges and bilingual (EN/AR) coaching text:
     Approach angle 25–50°, Plant offset 5–18 cm, Backswing knee 85–125°,
     Knee snap ≥1000°/s, Ankle lock 15–90°, Follow-through.
  3. **Biomech score** (cue-weighted), then the final **score**.
  4. **FIFA-style attributes** — PACE, POWER, TECHNIQUE, BALANCE, AGILITY.
  5. **Ball-speed estimate** (kinematic, honestly labeled `est: true` until a real
     engine measures it).
- `analysis/review.ts` rescales stored normalized keypoints to any viewer size for
  replays (compare, sessions, vault). `motion3d/metrics3d.ts` computes true-3D
  metrics from world landmarks and fixes scene orientation for the R3F scene.

### 3.3 Presentation

- `analysis/draw.ts` paints the overlay canvas: skeleton, motion trail, ball ghost,
  HUD (score / ball line / phase chip / knee-angle readouts). All anchors are
  edge-padded and `measureText`-fitted so nothing ever clips.
- The 3D Lab (`components/motion3d/`) rebuilds the kick in three.js from world
  landmarks with orbit cameras, ghost poses and PNG export.

---

## 4. Layer 2 — client state

| Store | File | Persisted? | Holds |
| --- | --- | --- | --- |
| Engine config | `lib/engines.ts` | yes (localStorage) | per-engine endpoint URL + optional bearer token |
| App prefs | `lib/store.ts` | yes | theme-adjacent toggles, defaults |
| Session draft | `lib/draft.ts` | yes (or memory) | session being built, pending clip handover (Live Coach → Kick Lab) |

**Tokens for remote engines live only in the browser's localStorage.** They are
sent to our own same-origin API routes and forwarded as `Authorization: Bearer …`
headers to the user-configured worker — never written to the database, never logged.

---

## 5. Layer 3 — API surface

All routes are thin, typed `Request`/`NextRequest` handlers under `src/app/api/`.
CRUD routes validate and hand off to Prisma-safe helpers in `src/lib/server/`
(`sessions.ts`, `xp.ts`).

| Route | Verbs | Purpose |
| --- | --- | --- |
| `/api/health` | GET | liveness probe (`{status:"ok"}`) |
| `/api/athletes[/id]` | GET, POST · PATCH, DELETE | athlete manager (height feeds metric calibration) |
| `/api/sessions[/id]` | GET, POST · GET, PATCH, DELETE | training sessions |
| `/api/sessions/[id]/finalize` | POST | aggregate a session's clips → overall/consistency/attrs, coach report, XP |
| `/api/clips[/id]` | GET, POST · GET, PATCH, DELETE | clip vault (rename, favorite, tags) |
| `/api/analyses[/id]` | POST · GET, PATCH, DELETE | save / update an analysis (POST is saveAnalysis) |
| `/api/plays[/id]` | GET, POST · DELETE | tactics board saved plays |
| `/api/drills` | GET, POST | 18-drill library + per-day completion logs |
| `/api/stats` | GET | dashboard totals |
| `/api/xp` | GET, POST | XP level + achievement unlocks |
| `/api/engines/[engine]/test` | GET, POST | probe a worker's `/health` |
| `/api/engines/[engine]/analyze` | POST | multipart video → remote PitchLab Engine report |
| `/api/engines/[engine]/call` | POST | generic proxied worker call (JSON, or multipart passthrough for the Advanced Engine `/segment`) |
| `/api/engines/[engine]/pose` | POST | mesh request (Advanced Engine, SAM 3D Body stage) |
| `/api/engines/provision` | POST | `whoami` / `deploy` / `status` against huggingface.co (create public token-gated Gradio Space on ZeroGPU, commit worker files, set secrets + hardware, read runtime stage) |

### The engine proxy (`src/lib/server/engines.ts`)

This is the security-sensitive file. Its rules:

- `REMOTE_ENGINE_IDS` is a **compile-time allow-list**:
  `pitchlab-engine`, `advanced`. `[engine]` is validated against it —
  no arbitrary host can be proxied by id; hosts only come from the user's
  configured endpoint. (The retired `sam3`/`sam3d`/`smplx` ids fail validation
  with 404 — covered by the integration suite.)
- `safeEndpoint()` accepts only `http(s)` URLs with **no embedded credentials**
  and normalizes the origin+path.
- `bearerFrom()` normalizes the incoming `Authorization` header and forwards it
  **verbatim** to the worker; `engineAuthHeaders()` additionally forwards the
  `X-Engine-Token` header (the two-tier path: `Authorization` carries the caller's
  HF token — Space router auth + ZeroGPU quota attribution — `X-Engine-Token`
  carries the worker's own secret — workers accept either).
- `*.hf.space` endpoints switch to the **Gradio queue transport**
  (`isHfSpaceEndpoint` → `gradioUpload` + `gradioCall`: upload →
  `POST /gradio_api/call/{api}` → SSE until `complete`/`error`, heartbeats
  ignored). `gradioAuthFrom()` splits the two-tier headers: the HF token rides
  as `Authorization`, the engine token becomes the last queue argument. On 404
  (a Space predating the Gradio deploy) every route falls back to the plain
  FastAPI worker contract. `ENGINE_TEST_GRADIO_LOCAL=1` (dev/test only) makes
  `localhost` count as a Space so the transport is testable without DNS.
- `proxyFetch()` enforces a hard timeout (default 30 s), `cache: "no-store"`, and
  maps errors to `{error, status}` shapes for the client. Tokens are never logged.

---

## 6. Layer 4 — data model (`prisma/schema.prisma`, SQLite)

```
Athlete 1─┬─* Session 1─* Clip 1─1 Analysis
          └─* Clip
Play        DrillLog        Achievement
```

- **Athlete** — name, dominant foot, `heightCm` (calibrates cm-based cues),
  avatar seed.
- **Session** — title, focus, engine used, then after finalize: `overall`,
  `consistency`, `ballBestKmh`, `oneThing` (the single coaching takeaway),
  `attrs` JSON.
- **Clip** — name, tiny dataURL `thumb`, duration/fps/dimensions, favorite,
  CSV `tags`, `source` (`upload | live | example`).
- **Analysis** (1:1 with Clip, `clipId @unique`) — `engine`, kicking side,
  `contactFrame` + `contactSrc` (`ball | foot-speed | engine`), `phaseBounds`,
  `metrics` (the six cues with scores/verdicts/cues), `biomechScore`, `score`,
  `ball`, `attrs`, optional `vision` (engine narration), and the **downsampled
  landmark series** `keypoints` (normalized 2D) + `worldKeypoints` (3D) — these
  are what Compare / 3D Lab / report replays re-render from.
- **Play** — tactics board state as JSON (players, ball, arrows, formation).
- **DrillLog** — one row per drill per day (`@@unique([drillKey, date])`).
- **Achievement** — XP/badge unlocks keyed by `key`.

The SQLite file lives at `db/custom.db` (override `DATABASE_URL`); the file is
git-ignored and created by `npx prisma db push` — every reviewer starts pristine.

---

## 7. Layer 5 — the Engine Hub (make it real)

The Engine Hub page (`/engines`) renders cards from `ENGINE_CATALOG`
(`src/lib/engines.ts`): gates badges, unlock chips, the JSON contract, a deploy
snippet and a "View worker code" dialog. Four workers are single-file FastAPI apps
in `public/engine/` (also served at `/engine/<file>` by the app itself):

| Worker | Default port | Downloads | Requires (from **you**, never in the repo) |
| --- | --- | --- | --- |
| `engine_server.py` — PitchLab Engine | 7861 | — | your own `pip install pitchlab`; optional `PITCHLAB_VLM=1`, `ENGINE_TOKEN` |
| `advanced_worker.py` — Advanced Engine | 7862 | gated `facebook/sam3` (SAM 3.1, Mar 2026) + `facebook/sam-3d-body-dinov3` (Nov 2025) | Python 3.12+, torch 2.7+ CUDA 12.6+, git; both HF licenses accepted + `HF_TOKEN`. No manual weight uploads — the MHR (Momentum Human Rig) mesh supersedes the retired SMPL-X npz flow |

### 7.1 One-click provisioning (run 5)

`ProvisionPanel` (Engine Hub) + `src/lib/server/hf.ts` + `src/lib/space-defs.ts` +
`POST /api/engines/provision` implement infrastructure-from-the-browser:

1. **Verify** — `whoami` action checks the token via `GET /api/whoami-v2` (and
   passes HF's `isPro` / `canPay` through so the UI can size the free-tier hints).
2. **Deploy** — `POST /api/repos/create` with `sdk: gradio`, `hardware` and
   `visibility: "public"` **in the create call** (the Hub API replaced the
   legacy `private` boolean with `visibility`; since HF's late-2026 policy,
   creating a Gradio/Docker Space that resolves to cpu-basic fails with 402
   without PRO; `zero-a10g` is the free default and the SDK is immutable
   afterwards — an existing Docker-SDK Space is detected via
   `GET /api/spaces/{repo}` with a delete-and-redeploy instruction; a 400 that
   rejects the flavor auto-recovers by re-creating without it and re-applying
   via the `/hardware` endpoint). The commit API is the Hub's **NDJSON
   protocol** (one JSON object per line, `Content-Type: application/x-ndjson`,
   every file base64-encoded — exactly what `huggingface_hub`'s `_commit_api`
   sends; plain-JSON bodies are rejected with a body-less 400) and uploads `README.md` (gradio
   front-matter with a **real emoji** — the Hub validates `emoji:` against
   `/\p{Extended_Pictographic}/u` on commit and answers a Zod-shaped 400
   otherwise — `sdk_version`, `python_version`), the **generated `app.py`**
   (Gradio Blocks wrapping the worker: queue endpoints `analyze` / `segment` /
   `pose` + `health`, `@spaces.GPU` on the torch engines, `ENGINE_TOKEN` gate on
   every call), `requirements.txt` (worker deps + `gradio==6.33.0`, `torch`+
   `spaces` for GPU engines, cpu wheels on CPU flavors; `setuptools` for the
   advanced engine — sam3's `model_builder` imports `pkg_resources`, absent
   from the py3.12 images, and its `ModuleNotFoundError` killed every
   `/segment` call), `packages.txt` (apt `libgl1` + `libglib2.0-0` so
   ultralytics' `opencv-python` imports on slim images — installed BEFORE
   pip by the Hub) and the worker **verbatim from `public/engine/`** plus —
   for the PitchLab Engine — the **VENDORED `pitchlab.py` engine itself**: the
   first deploy died inside the image build because `pip install pitchlab`
   resolves to nothing on PyPI; the engine is now committed as a file (its
   only patch: `PITCHLAB_NO_MEDIA=1` skips overlay/reel rendering the web app
   never consumes) and requirements are `ultralytics` + `rtmlib` +
   `onnxruntime` (YOLO26n detector on the GPU, RTMW 133-keypoint pose on
   CPU — model weights auto-download from public CDNs, ZERO accounts
   needed) → secrets API sets `HF_TOKEN` (gated engines) +
   `ENGINE_TOKEN` (browser-generated random) → variables API sets
   `PITCHLAB_VLM` + `PITCHLAB_NO_MEDIA` → the hardware API re-applies the flavor
   (PRO/billing rejections degrade to a warning, never a failed deploy).
3. **Poll** — the `status` action reads `GET /api/spaces/{ns}/{repo}/runtime`
   (repo-info fallback) and maps stages to building / running / error.
4. **Register** — on RUNNING the endpoint (`https://<ns>-<name>.hf.space`), the
   engine token and the HF token (as `routeToken`, for ZeroGPU quota attribution)
   are written into the engine store and the card shows Connected. No
   post-deploy file uploads exist anymore — gated weights download inside the
   Space with its `HF_TOKEN` secret. Deploy failures surface HuggingFace's raw
   message next to the eligibility guidance (verified email, 30+ day account,
   max 2 ZeroGPU Spaces on the free tier).

The browser's "Scan localhost" button probes ports 7861-7864 through the existing
`/test` proxy and registers whatever answers.

### 7.2 Auto mode + the real SAM 3.1 loop

- The Kick Lab engine select defaults to **Auto** (`store.ts`, persisted with a v0→v1
  migration that upgrades the old implicit "local" default). At analysis time
  `resolveAutoEngine()` health-checks the remote PitchLab Engine (45 s cached,
  8 s timeout) and picks remote when healthy, on-device otherwise; explicit local /
  remote choices stay explicit, and remote failures still fall back automatically.
- After an **on-device** analysis, if SAM 3.1 is configured and healthy the Kick Lab
  fires a **non-blocking** `/segment` call (multipart passthrough on
  `/api/engines/sam3/call`, ≤ 60 down-sampled timestamps, 240 s timeout). The result
  is stored on the analysis as `vision.sam3` and the overlay upgrades instantly:
  `drawRealMask` (decoded COCO RLE pixels — both uncompressed and pycocotools
  char-coded counts — or a feathered real-bounding-box blob), `drawRealBall`
  (measured ball ring) and the follow-cam tracking the real player box. Stale runs
  are dropped via a run token when the user re-analyzes or loads a new clip.

### Real by default + honest degradation

Nothing is stubbed, and the REAL pipeline needs no worker and no tokens:

- **Ball tracking is measured on-device by default.** After the pose pass,
  `ball.ts` runs D-FINE-Nano COCO (ICLR 2025 Spotlight, Apache-2.0, 15.4 MB
  fp32 ONNX) via onnxruntime-web 1.31 (WebGPU behind a one-inference numerics
  canary — a driver returning garbage falls to WASM SIMD; self-hosted `/ort`
  runtime, COOP/COEP headers enable multi-threaded WASM). Detection is
  ADAPTIVE: a lock-and-predict crop-zoom pass re-detects the ball at native
  resolution around its predicted position (wide/4K clips keep the ball
  large at the 640 input), falling back to the full frame and, near the
  strike, to a plant-foot zoom seeded from the pose landmarks. Sampling is
  dense around the pose contact window, sparse elsewhere. Detections chain
  into clusters behind CONFIDENCE GATES (real balls run 0.84-0.94;
  threshold-hugging impostors can neither seed nor chain — measured on real
  clips), a cluster needs ≥2 confident members before a launch is even
  attempted, and `fitLaunch()` only accepts a velocity discontinuity INSIDE
  the pose contact window (global searches face a stricter dominance bar)
  before fitting the exit velocity / launch angle / projected carry through
  the same cm/px body scale the cues use. The analysis stores
  `vision.ondevice` (Prisma Json) and the ball turns `est:false` — the HUD
  prints `BALL 21.8 km/h` with no `est` tag.
- **EdgeTAM pixel ball masks** (`ballmask.ts`): Meta's EdgeTAM (CVPR 2025) as
  36.7 MB Apache-2.0 `.task` inside the SAME MediaPipe tasks-vision 1.5.0
  runtime, seeded automatically from the D-FINE box prompt. Real-WebGPU-only
  and time-boxed (first frame > 3 s or a 30 s budget → honest skip) so a
  software adapter can never wedge the app. Honesty gates: masks below 0.25
  score never become track points, a sustained loss stops the pass, and a
  DRIFT GUARD (`edgeAgreesWithTrack`) drops the whole edge payload when its
  centroids disagree with the D-FINE measurement of record.
- **Player matting** (`matting.ts`): MediaPipe ImageSegmenter (244 KB fp16,
  Apache-2.0) produces real per-keyframe person masks (stored as 128-grid
  COCO-uncompressed RLE) for the mask overlay and the follow-cam crop.
- **3D Lab body**: a bespoke 23-bone SkinnedMesh athlete (light-gray crash-test
  styling, lime accents) is posed per frame by the captured world landmarks
  (hierarchical world-space placement + minimal aim rotation, **per-bone
  resilience** — a dropped ear occludes one bone, never the whole replay).
  Hardened after the "static body" reports, all three layers verified by live
  browser pixel-diffs on real clips: (1) the skeleton's bone inverses are
  computed from the A-pose (`updateMatrixWorld(true)` before `new THREE.Skeleton`)
  instead of relying on `SkinnedMesh.bind()` side effects; (2) the mesh is a
  DECLARATIVE `<skinnedMesh geometry material skeleton>` — the old imperative
  `<primitive object={mesh}>` under React 19 StrictMode double-mounts could
  leave an orphaned instance that the pose effect updated while a stale
  bind-pose mesh kept rendering; (3) empty world frames (person off-screen)
  are dropped at extraction, and `storedIndex` maps by TIME so series holes
  cannot drift the contact anchor. The Advanced
  Engine's SAM 3D Body stage upgrades the SURFACE through the same `vision.mesh`
  slot (a static MHR reconstruction of the full-resolution contact frame; the
  articulated athlete stays available for replay).
- Fallbacks stay honest: no ball lock → the pose foot-speed estimate, labeled
  `est`; no mask keyframe → the pose landmark hull (labeled as a hull);
  EdgeTAM unavailable → the D-FINE detection track (real positions, no masks);
  worker SAM 3.1 connected → its masks/ball win over the on-device pack.
- With the remote PitchLab Engine selected, keypoints stay null (the remote report
  can't replay landmarks) but real ball data arrives and the VLM technique score
  fuses into the final score (0.55 VLM + 0.45 biomech) via `lib/engines-report.ts`.

---

## 8. Data-flow walkthroughs

### A. Default path — a clip's journey, fully on-device

1. User drops a 2–10 s side-on clip in the **Kick Lab** (`/studio`) — or records one
   in the **Live Coach** (`/live`), which hands the file over via the draft store.
2. `pose.ts` loads MediaPipe (self-hosted), extracts per-frame normalized + world
   landmarks with progress; soft QA warns on dark/blurry input.
3. **Real vision passes** (each degrades honestly, none can kill the analysis):
   `ball.ts` (D-FINE-Nano detection → cluster → strike fit), `matting.ts`
   (person masks), `ballmask.ts` (EdgeTAM pixel ball masks, WebGPU-only).
4. `biomech.ts` segments phases, measures the six cues — the plant cue uses the
   measured ball position when the ball was at rest — computes the score, FIFA
   attributes, and the MEASURED ball speed (`est:false`) when the strike fit
   locks; the measured contact frame is adopted when it agrees with the pose
   contact (±0.15 s).
5. `draw.ts` paints the overlay (mask pixels, skeleton, ball ring + measured
   trail, phase chip, honest HUD); `ScoreRing`, `CueCards`, `AttrsRow`, and
   `PhaseTimeline` render the verdict. The user saves → `POST /api/clips` +
   `POST /api/analyses` (clip metadata + thumb + downsampled keypoints +
   `vision.ondevice`).
6. **Session HQ** aggregates clips; `finalize` re-runs the aggregation server-side
   (pure `biomech.ts` functions), writes the coaching report, awards XP/badges.
7. **Compare** replays two stored analyses with synced transports; the **3D Lab**
   rebuilds world landmarks into the articulated athlete body + measured ball
   flight arc; **Progress Hub** charts trends; the **Card Studio**
   renders FIFA-style cards; the printable `/report/[id]` exports a session.

### B. Engine-augmented path

1. **Auto** (the default) health-checks the remote PitchLab Engine through the
   server proxy (45 s cache) and resolves to remote or on-device before the
   analysis starts; every UI badge and toast says which one ran.
2. You run a worker (one-click Space deploy, or `HF_TOKEN=… python advanced_worker.py
   --port 7862` locally — "Scan localhost" finds it) and the Engine Hub registers
   its URL (+ optional tokens); "Test connection" probes `/health`.
3. In the Kick Lab, calls go through `/api/engines/<id>/call|analyze|pose|segment`;
   the server validates the id against the allow-list, attaches the Authorization /
   X-Engine-Token headers from the request, and `proxyFetch`es the worker.
4. Advanced-Engine segmentation (SAM 3.1) lands **after** the on-device
   analysis (non-blocking) and is stored as `Analysis.vision.sam3`; other
   results flow through the same contract
   mappers (`engines-report.ts`) into the standard `Analysis` shape, so every
   downstream module keeps working unchanged.

---

## 9. Security & privacy model

- **On-device by default.** Clips, landmarks and analyses never leave the machine
  unless a remote engine is explicitly configured and selected.
- **Bring your own keys.** HuggingFace tokens (Space provisioning + gated
  SAM 3.1 / SAM 3D Body downloads) are the user's own, accepted under their own
  licenses. The repo contains **no gated weights and no tokens** —
  redistribution would violate the licenses. Every teammate who wants the gated
  engines accepts the licenses with their own HF account and runs the workers (or
  their own Space) with their own token.
- **Tokens live in localStorage only**, are forwarded verbatim by the proxy, are
  never logged, never stored server-side, never committed. The provision route uses
  the HF token solely against huggingface.co (hardcoded base, overridable only via
  server env) and sanitizes error messages; `scripts/test_provision.mjs` asserts
  the token never appears in any response.
- `safeEndpoint()` blocks non-HTTP(S) schemes and URLs with embedded credentials;
  the proxy allow-list prevents SSRF-by-config to arbitrary ids.

---

## 10. Performance & deployment

- `next.config.ts`: `output: "standalone"` (Docker/HF Spaces run
  `.next/standalone/server.js`), `cacheComponents` + `partialPrefetching`,
  Turbopack CSS pipeline, dev indicators off.
- `Dockerfile`: node:22-slim → `npm ci` → `prisma generate` + `db push` → build →
  copies `public/` and `.next/static` into the standalone bundle; SQLite at
  `/app/db/custom.db` (mount a volume to persist). Exposes 3000.
- **Vercel**: import the repo, set `DATABASE_URL`; Prisma runs out of the box.
- **Hugging Face Space**: Docker Space pointed at this repo; Space port 7860 is
  mapped by the platform, the container serves on 3000. (Note: HF's late-2026
  hosting policy requires PRO for Docker Spaces too — Vercel or your own box is
  the free path for hosting the app itself. ZeroGPU only applies to the engine
  Spaces the Engine Hub deploys.)
- Heaviest client assets are the self-hosted MediaPipe task files + WASM
  (`public/models`, `public/mediapipe/wasm`), the D-FINE-Nano ONNX
  (`public/models/ball`) and the onnxruntime-web WASM (`public/ort`, synced via
  `npm run sync:ort` after `npm install`); they load lazily and enable the
  fully-offline real default engine.

---

## 11. How the build was verified (as of the shipped commit)

- `npx tsc --noEmit` — 0 errors. `npm run build` — exit 0, 38 routes (incl.
  `/api/engines/provision`). `npm run lint` — 38 findings (28 errors, 10
  warnings), all the documented pre-existing React Compiler `set-state-in-effect`
  / `refs` data-loading patterns in list clients (the app is verified working in
  the browser; none are in files this deploy-protocol fix touched).
- `scripts/test_provision.mjs` — **77/77** against a mock HuggingFace Hub + mock
  Advanced Engine Space: whoami / deploy / status contracts (exact Space creation
  payload with the current `visibility` key, the **official NDJSON commit
  protocol** which the mock now enforces like the real Hub, committed file set
  incl. the verbatim worker, secrets + variables + hardware calls, CPU-vs-GPU
  torch resolution), allow-lists and input validation, plain-text-400
  raw-error surfacing, the **README front-matter emoji rule** (the mock rejects
  a non-emoji `emoji:` exactly like the Hub, and a regression replays the
  Zod-shaped 400 of the `emoji: soccer` incident end-to-end), flavor-reject
  auto-recovery, two-tier header forwarding,
  multipart `/segment` passthrough, auth rejection, and token-hygiene (the HF
  token never appears in any response body).
- `scripts/test_motion_math.ts` — **15/15** analysis-math regressions (bun):
  teleport-proof launch fits (the clip-3 failure shape: a detector jump onto
  a stationary lookalike can never read as a strike), `ballPosAtContact`
  reporting (plant-offset cue measures against the true strike point), the
  measured-contact fusion window (0.30 s, matching fitLaunch's own anchor
  gate), world-landmark ball estimates (physical 11 m/s per-sample cap +
  window median — a 2D-pixel peak read 3x too high on small players), and
  time-based `storedIndex` mapping across series holes.
- Headless-browser pass on the live dev server (mock Hub): token Verify →
  Deploy → building badge → live + registered badge → auto-registration into the
  engine store → persistent `connected` chip; Kick Lab Auto select default →
  Example analysis → background SAM 3.1 → **SAM 3.1 LIVE** badge → canvas pixel scan
  confirms real mask/ball rendering (9.7k lime samples); 390×844 mobile check:
  zero horizontal overflow, content clears the fixed tab bar. VLM critiques of the
  QA screenshots (2 documented false positives disproven by DOM geometry:
  "header/card overlap" — cue card top 531px vs header bottom 56px; "row under the
  tab bar" — row clears nav by ~680px after full scroll).

Re-verify yourself in ~2 minutes:

```bash
npm install && echo 'DATABASE_URL="file:./db/custom.db"' > .env
npx prisma db push && npm run build && npm run start   # then curl :3000/api/health
```

### Real-by-default run (Dec 2026)

- **Offline model gate (python, before any app code):** D-FINE-Nano ONNX
  validated against all three shipped example clips — sports-ball detections at
  0.90-0.94 confidence with the documented RGB-[0,1] + sigmoid-DETR decode
  (`scripts/validate_ball_model.py`, `scripts/diag_dfine.py`).
- `npx tsc --noEmit` — 0 errors. `npm run build` — exit 0, 38 routes.
  `npm run lint` — the pre-existing app-wide findings only; the new modules
  (`ball.ts`, `matting.ts`, `ballmask.ts`, `AthleteBody.tsx`, `balltrack3d.ts`)
  lint clean.
- **Headless end-to-end (real browser, WASM path):** Example 2 analyzed →
  stepper ran the six real stages → measured **21.8 km/h at 76° launch**
  (`est:false`, HUD without the est tag, "Ball measured" + "REAL · ON-DEVICE"
  badges) — matching an independent python estimate of the same clip
  (~20-25 km/h at ~70°). VLM inspection of the screenshot confirmed the real
  matting mask, the ball ring on the ball and the phase chip; a juggled-ball
  clip (Example 1) honestly falls back to the labeled estimate; EdgeTAM
  time-boxes itself off on software WebGPU adapters.
- **3D Lab:** saved clip reopened → articulated athlete body + measured flight
  arc + moving ball rendered, "REAL 3D BODY" and "measured flight" badges
  confirmed visually.

---

## 12. Extending the app

**Add a module (page):** create `src/app/<route>/page.tsx` + a client component in
`src/components/<route>/`, register it in `src/lib/modules.ts` (nav, dashboard grid
and command palette all derive from it). API needs: add a route folder under
`src/app/api/` and, if persistent, a Prisma model + `db push`.

**Add a remote engine:**
1. Write a single-file FastAPI worker with `GET /health` (see `public/engine/` for
   reference implementations, including `--check` self-tests).
2. Add its id to `RemoteEngineId` in `lib/server/engines.ts` (allow-list),
   `EngineId`/`ENGINE_CATALOG` in `lib/engines.ts` (card, gates, contract,
   `workerFile`, `deploySnippet`) **and** `SPACE_DEFS` in `lib/space-defs.ts` if it
   should be one-click deployable (Space name, requirements, secrets, hardware
   guidance).
3. Map its response onto the `Analysis` shape in `lib/engines-report.ts` if it
   should enrich the Kick Lab, or expose it through `/api/engines/<id>/call`.
4. Design an honest local fallback for when it is not connected (label it, never fake it).

**Port the biomech engine elsewhere:** it is pure TypeScript with no DOM
dependencies — the same functions run in the browser and on the server, which is
exactly how session finalize re-uses the studio's math.

---

## 13. Publishing / sharing this repo

```bash
./push_to_github.sh https://github.com/<you>/pitchlab.git
```

The script creates the initial commit (with your local git identity), prompts for
your GitHub token if `GH_TOKEN` is not exported, and pushes using a one-time
authenticated URL — **the token is never written to `.git/config`, the remote stays
clean**. Never commit `.env`, tokens, or gated model weights; `.gitignore` already
excludes `.env*` (except `.env.example`) and `db/*.db`.

Teammates: `git clone` → `npm install` → `npx prisma db push` → `npm run dev` —
the default on-device engine works immediately, no accounts needed. Gated engines
require each person's own HF license acceptance + token (§7, §9).
