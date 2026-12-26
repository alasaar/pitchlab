# PitchLab 3 — Build Conventions (READ FIRST, EVERY RUN)

Product: **PitchLab 3 — The AI Football Lab.** A dark, cinematic, bleeding-edge web app where a
player uploads/records short kick clips and gets biomechanics analysis, FIFA-style attributes,
coaching, progress tracking, and more. The kick analyzer is one module of a 12-module platform.
User-facing language: English. NO EMOJIS anywhere (use lucide-react icons).

## Stack (already scaffolded at /home/z/my-project/pitchlab-web)

- Next.js 16.5.3 App Router, React 19.3, TypeScript strict, Tailwind CSS v4.3 (@import "tailwindcss"), src/ dir
- Installed npm deps: zustand, motion, recharts, lucide-react, sonner, canvas-confetti, html-to-image,
  @mediapipe/tasks-vision, three, @react-three/fiber, @react-three/drei, cmdk, class-variance-authority,
  clsx, tailwind-merge, tw-animate-css, all needed @radix-ui/react-* primitives,
  prisma@6 + @prisma/client@6 (SQLite)
- shadcn CLI DOES NOT WORK in this sandbox. Hand-write shadcn-style components in `src/components/ui/*`
  (same APIs as shadcn/ui, e.g. `<Button variant="outline" size="sm">`, `<Card>`, `<Dialog>`, `<Tabs>`,
  `<Badge>`, `<Progress>`, `<Select>`, `<Tooltip>`, `<Sheet>`, `<Skeleton>`, `<Command>` on cmdk,
  `<DropdownMenu>`, `<Slider>`, `<Switch>`, `<Table>`, `<Accordion>`, `<Avatar>`, `<Popover>`,
  `<Separator>`, `<Label>`, `<ScrollArea>`). Use `cn()` from `src/lib/utils.ts` (clsx + tailwind-merge).
- Prisma singleton in `src/lib/db.ts` (globalThis pattern). DATABASE_URL env is preset by sandbox — do NOT touch .env.
- Self-hosted MediaPipe assets in `public/` (already downloaded):
  - `public/models/pose_landmarker_lite.task` (5.7MB), `public/models/pose_landmarker_full.task` (9.4MB)
  - `public/mediapipe/wasm/*` (use `FilesetResolver.forVisionTasks("/mediapipe/wasm")`)
  - `public/examples/example_kick_{1,2,3}.mp4` (real portrait kick clips, 540x960@30fps, 1.3-2.3s, H.264)
- NEVER import MediaPipe/three/R3F at top level of a shared layout — use `next/dynamic` with `ssr: false`
  for the 3D viewer, the analyzer engine module, and live-cam components.
- All fetches use relative URLs (`/api/...`). Everything runs behind port 3000.

## Database schema (prisma/schema.prisma — ALREADY PUSHED, do not migrate, may extend only if additive)

Athlete(id, name, dominantFoot, heightCm?, avatarSeed, timestamps) → sessions[], clips[]
Session(id, athleteId?, title, focus, engine, overall?, consistency?, ballBestKmh?, oneThing?, attrs? Json, notes, createdAt) → clips[]
Clip(id, sessionId?, athleteId?, name, thumb, durSec, fps, width, height, favorite, tags csv, source, createdAt) → analysis?
Analysis(id, clipId unique, engine, kicker, contactFrame, contactSrc, phaseBounds Json, metrics Json, biomechScore?, score?, ball Json, attrs Json, vision Json, keypoints Json, worldKeypoints Json)
Play(id, name, formation, items Json)  Achievement(key unique, meta Json, unlockedAt)  DrillLog(drillKey, date, unique[drillKey,date])

Existing API pattern: `src/app/api/<res>/route.ts` with GET/POST, `[id]/route.ts` with GET/PATCH/DELETE.
Validate with zod-style manual checks (no zod installed — keep it simple, hand-validate). Prisma Json
fields: cast with `as` / helpers in `src/lib/types.ts`. JSON responses: `NextResponse.json`.

## Design system (STRICT — the app must feel premium and consistent)

Dark stadium-night theme, dark-only:
- Background `#05060A`; elevated surfaces `#0B0D14` / `rgba(255,255,255,.03)`; borders `rgba(255,255,255,.08)`
- Primary accent: LIME `#A3E635` (CTAs, skeleton overlay, highlights; gradient lime→emerald `#22C55E` on key CTAs)
- Secondary: SKY `#38BDF8` (ball trail, info, 3D accents); AMBER `#FBBF24` (attribute numbers, warn); DANGER `#F43F5E` (bad verdicts); success `#34D399`
- Text: `#F5F7FA` primary, `#8B93A7` muted. Micro-labels: uppercase, tracking-widest, text-[11px]
- Radius: cards `rounded-2xl`, buttons `rounded-xl`. Shadows: subtle colored glows for primary CTAs (`shadow-[0_0_24px_rgba(163,230,53,.25)]`)
- Fonts: Geist Sans + Geist Mono via next/font (already configured in the scaffold layout — keep/extend).
  All metric numbers use Geist Mono with `tabular-nums`.
- Backgrounds may use a faint pitch-line SVG pattern or radial lime glow — keep subtle.
- Micro-interactions with `motion/react` (package name `motion`, import from "motion/react"): staggered
  fade-up lists, springy hovers (`whileHover={{y:-2}}`), count-up metric numbers, `canvas-confetti` on PRs/new cards.
- Toasts: `sonner` (position bottom-right, dark theme). Tooltips on icon buttons. Loading: Skeletons, never text-only spinners.
- Cards for metrics: icon + label + big mono number + delta chip (+/-) + mini context. Empty states: icon + one-line hint + CTA.
- Mobile: sidebar becomes bottom tab bar; pages stack responsively. Test with narrow layout logic (use Tailwind breakpoints, no JS media hacks).

## Layout shell (already created in Run 1)

Left sidebar (240px, dark, logo "PitchLab" + version chip "v3"), nav groups with lucide icons:
- Dashboard `/` (Gauge), Kick Lab `/studio` (Target), Session HQ `/sessions` (ClipboardList),
  Live Coach `/live` (Video), Compare `/compare` (Columns2), 3D Lab `/motion3d` (Boxes), Card Studio `/cards` (IdCard),
  Progress `/progress` (TrendingUp), Clip Vault `/vault` (LibraryBig), Tactics `/tactics` (PenTool), Drills `/drills` (Dumbbell),
  Engine Hub `/engines` (Cpu)
Topbar: athlete switcher (Avatar + name, dropdown), command palette trigger (⌘K, `Search` icon), XP chip.
Active route: lime left-border + lime text. Sidebar footer: engine status dot (green=simulator ready, amber=remote engine configured).

## Zustand store conventions (`src/lib/store.ts` — created in Run 1)

- `useAppStore`: activeAthleteId, poseModel ("lite"|"full"), overlay toggles {skeleton, trail, angles, phase, hud}, voiceOn, commandPaletteOpen — persisted via zustand/middleware persist to localStorage (name "pitchlab-app")
- `useEngineStore` (`src/lib/engines.ts`): per-engine config {enabled, endpoint, token, sim:true} persisted (name "pitchlab-engines"). Tokens NEVER leave localStorage except as `Authorization: Bearer` headers sent by server-side proxy routes.
- `useDraftStore` (`src/lib/draft.ts`): current session draft {queue of pending clips, results}

## The PitchLab biomechanics engine — PORT EXACTLY (src/lib/analysis/*)

This is a faithful TypeScript port of the shipped Python engine (do not invent new formulas).
MediaPipe Pose landmark indices (33): nose 0, l_sh 11, r_sh 12, l_hip 23, r_hip 24, l_knee 25, r_knee 26,
l_ank 27, r_ank 28, l_heel 29, r_heel 30, l_toe 31, r_toe 32.

Cues (id, label, unit, good-range [lo,hi], fix text EN, fix text AR):
- approach | "Approach angle" | deg | 25–50 | "Angle the run-up 30-45 deg to the ball." | "زاوي الاقتراب ٣٠-٤٥ درجة."
- plant | "Plant offset" | cm | 5–18 | "Plant beside the ball, toes to the target." | "ثبّت القدم بجانب الكرة."
- backswing | "Backswing knee" | deg | 85–125 | "Load the strike: heel toward glutes." | "حمّل الضربة: الكعب للخلف."
- kneevel | "Knee snap" | deg/s | 1000–Infinity | "Snap the lower leg through faster." | "رجّح الساق اسرع."
- ankle | "Ankle lock" | deg | 15–90 | "Toes down, ankle locked." | "اقفل الكاحل والاصابع لاسفل."
- follow | "Follow-through" | deg | 0–35 | "Follow through toward the target." | "تابع نحو الهدف."

Scoring: `rangeScore(v, lo, hi)`: 100 if inside [lo,hi]; else linear fall-off to 0 at distance max(hi*0.55, 1)
beyond the nearest edge. kneevel: lo=1000 only (no upper bound). Verdicts: score>=75 "good", >=45 "warn", else "bad"; null value → "n/a".
`biomechScore` = round(mean of available cue scores). Final `score` = biomech (or if a remote vision engine
returned technique_score: `round(0.55*vlm + 0.45*biomech)`).

FIFA attributes from cue scores (missing cue score counts 50):
- PACE = kneevel, POWER = mean(backswing, ballSpeedScore?) where ballSpeedScore = clamp((kmh-25)/70*100, 5, 100) if ball speed known,
  TECHNIQUE = mean(plant, ankle), BALANCE = follow, AGILITY = approach (round to int 0-100)

Kick detection (in-browser, no ball detector): foot-speed fallback from the Python engine —
compare total ankle travel (sum of consecutive L-ankle vs R-ankle distances over valid frames, valid = visibility>0.5);
kicker = side with larger travel; kick ankle velocity series (px/s at fps, 3-frame moving average);
contact frame c = frame after the velocity peak's index. If <5 valid frames on both ankles → error
"Could not find the kick - film the strike side-on with the whole body in frame."

Phases (seconds relative to contact c, fps = clip fps): approach [-2.0,-0.45], plant [-0.45,-0.12],
backswing [-0.40,-0.05], contact [c,c], follow [0.05, 0.6]. Clamp to [0,n]. Labels: APPROACH, PLANT, LOAD, CONTACT, FOLLOW.

Cue computations (2D normalized landmark coords, multiply by frame px for velocities; smooth series with linear interpolation over gaps):
- backswing = min knee angle (hip→knee→ankle interior angle) during backswing window
- kneevel = max |d(kneeAngle)/dt| over [-0.15, 0]s window (deg/s)
- ankle = atan2(toe.y - ank.y, |toe.x - ank.x|) in degrees at contact (toes down positive)
- approach = angle between mean COM velocity (COM = mean of shoulders+hips) during approach window and
  the kick direction vector (ball-less fallback: mean kick-foot velocity direction over [0.07,0.3]s after contact)
- follow = angle between mean kick-foot velocity during follow window and the same kick direction vector
- plant = distance in cm between plant ankle at contact and the ball proxy position = kick toe position
  at ~0.15s before contact (ball sits still there). Scale: cmPerPx = bodyScale: use athlete heightCm (default 175)
  over the person's pixel height (min ankle y minus max shoulder y span × 1.18); mark all plant/ball metrics `est`
- Ball estimate: `ball = {speed_kmh: round(peakFootSpeed_ms * 1.12 * 3.6, 1), launch_deg, est: true}`
  — peak foot speed over [contact-0.1, contact+0.1]s using cmPerPx scale, launch from foot direction. Clamp kmh to [3,140] else null.
  When a remote engine (PitchLab Engine / SAM 3) later provides real ball data it replaces these (est:false).

Quality gate (port `soft_qa`): warn if fps<20 ("Low frame rate - smooth replays need 30fps or more."),
dur<1s ("Very short clip: 2-10 s captures the full kick better."), dur>60s ("Long clip: only the first 60 s
are analysed."), blur check: Laplacian variance on 5 sampled frames < 45 → "The video looks blurry: clean the
lens, add light, or hold the phone still."; brightness mean outside [40,235] → "Lighting looks off - record
with the sun behind the camera." (JS: getImageData grayscale, 3x3 Laplacian kernel.)

Session aggregation (Session HQ): overall = round(mean clip scores); consistency = round(clamp(100 - 2.5*stdev, 0, 100))
(null if 1 clip); attrs = per-key mean; ballBestKmh = max; oneThing = the single worst cue across clips
("Your weakest measured skill: {name} ({value} {unit}). {fix_en}") or engine-provided mistake.
Session report sections (rendered, not markdown symbols): Overview; What you did well (good verdict cues);
What to fix first (oneThing + bad cues); Kick-by-kick notes (name, score, ball km/h, kicker); 7-day plan;
Drills to practice (Fence drill: plant foot beside the ball, freeze 2 s, strike; Towel drill: hit a hanging
towel with the laces, ankle locked).

XP/levels: +40 XP per analyzed clip, +60 per session, +100 per new PR; level = floor(sqrt(xp/150))+1;
badge unlocks tracked in Achievement table (keys: FIRST_KICK, FIRST_SESSION, SPEED_DEMON ball est >= 90,
CONSISTENT consistency>=80, LEVEL_5, VOLUME_50 clips).

## Frame extraction pipeline (src/lib/analysis/extract.ts)

Client-only. Given a File → objectURL → <video> element (muted, playsInline):
probe metadata (duration, w, h; fps: assume 30 unless measured via requestVideoFrameCallback sampling —
keep it simple: read `video.getVideoPlaybackQuality?.().totalVideoFrames` over 200ms while playing muted at
2x to estimate fps, fallback 30). Seek loop: for t in [0, dur) step 1/fps: video.currentTime = t, await
"seeked", drawImage to offscreen canvas (max 720p), `poseLandmarker.detectForVideo(video, frameIdx * (1000/fps))`;
collect `landmarks[0]` (normalized) + `worldLandmarks[0]` per frame with a visibility guard (all landmarks
always present in MediaPipe; use .visibility>=0.5 as valid). Cap 60s. Progress callback (frame i/n).
Wrap GPU delegate failure → retry with delegate CPU. Downsample storage to <=15fps, coords rounded 4 decimals.

## File map (final shape — your run builds its assigned parts)

```
src/lib/utils.ts            cn()
src/lib/db.ts               prisma singleton
src/lib/types.ts            shared TS types (Cue, Metric, PhaseBounds, ClipAnalysis, SessionSummary, EngineConfig...)
src/lib/analysis/pose.ts     MediaPipe loader (dynamic import), PoseEngine class (init/load/detect/extract)
src/lib/analysis/biomech.ts  port of the engine (cues, phases, scoring, attrs, session aggregation, soft_qa)
src/lib/analysis/draw.ts    overlay canvas painter (skeleton/trail/ball/HUD/phase) shared by Studio+Live+Compare
src/lib/store.ts            useAppStore (persist)
src/lib/engines.ts          useEngineStore + engine registry defs (in-browser + remote cards)
src/lib/draft.ts            session draft store
src/lib/xp.ts               xp/level/badge helpers (run 2)
src/lib/drills.ts           drill library data (run 3)
src/components/ui/*         shadcn-style primitives
src/components/shell/*      sidebar, topbar, command palette, mobile tabbar
src/components/studio/*     uploader, analyzer progress, overlay player, cue cards, score ring, attrs row, report block
src/components/live/*       webcam coach UI (run 2)
src/components/compare/*    dual viewer (run 3)
src/components/motion3d/*   R3F scene (run 3)
src/components/cards/*      card studio (run 2)
src/components/vault/*      clip library (run 2)
src/components/progress/*   charts (run 2)
src/components/tactics/*    board (run 3)
src/components/engines/*    engine hub cards (run 3)
src/app/layout.tsx          fonts, theme, shell, Toaster
src/app/page.tsx            dashboard
src/app/studio/page.tsx ... one dir per module ... /api/* routes
```

## Verification gate (EVERY run, before you declare done)

1. `cd /home/z/my-project/pitchlab-web && npx tsc --noEmit` — zero errors.
2. `npm run build` — zero errors (warnings acceptable). If it fails, fix and repeat.
3. Dev server runs detached on :3000 (it may already be running: check `tail /tmp/pitchlab-dev.log`;
   restart it only if it died: `cd /home/z/my-project/pitchlab-web && setsid nohup npm run dev > /tmp/pitchlab-dev.log 2>&1 < /dev/null &`).
4. `node /home/z/my-project/skills/fullstack-dev/scripts/preview-check.mjs --log /tmp/pitchlab-dev.log` → must print `{"status":"ready",...}`.
5. `curl -s http://localhost:3000/api/health` style smoke checks for your new routes (create a simple /api/health route returning {ok:true} in Run 1).
6. Grep your built pages for leftover "TODO", "XXX", "lorem", "undefined" — none allowed in rendered content.
7. Write your run's work summary to /agent-ctx/<run-id>.md (what you built, files touched, decisions, known gaps).

Do not create README.md yet (Run 3 does it). Do not modify prisma/schema.prisma destructively.
No placeholder text in the UI. Keep components reusable and typed.
