/**
 * PitchLab 3 — shared types.
 *
 * JSON fields coming out of Prisma are loosely typed; the `as*` helpers below
 * cast them defensively (never trust raw Json). Kept free of runtime imports so
 * both server routes and client components can use it.
 */

export type Side = "left" | "right";

/** MediaPipe Pose landmark (33 points). Indices used by the engine are inlined below. */
export interface Landmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

/** Landmark indices (MediaPipe Pose, 33 pts). */
export const LM = {
  nose: 0,
  lSh: 11,
  rSh: 12,
  lHip: 23,
  rHip: 24,
  lKnee: 25,
  rKnee: 26,
  lAnk: 27,
  rAnk: 28,
  lHeel: 29,
  rHeel: 30,
  lToe: 31,
  rToe: 32,
} as const;

/**
 * One stored frame of keypoints.
 * `p` is a compact array: p[i] = [x, y, visibility] for landmark i (normalized coords, 4 decimals).
 * `t` is the frame time in seconds.
 */
export interface Frame {
  t: number;
  p: number[][];
}

/** Phase window bounds as inclusive frame indices. */
export type PhaseBounds = {
  approach: [number, number];
  plant: [number, number];
  backswing: [number, number];
  contact: [number, number];
  follow: [number, number];
};

export type Verdict = "good" | "warn" | "bad" | "n/a";

/** A single measured cue. Exact shape persisted in Analysis.metrics. */
export interface Metric {
  id: string;
  name: string;
  unit: string;
  value: number | null;
  score: number | null;
  verdict: Verdict;
  cue_en: string;
  cue_ar: string;
}

/** Ball estimate (est=true until a remote engine provides real ball data). */
export interface BallEst {
  speed_kmh: number | null;
  launch_deg: number | null;
  est: boolean;
  /** normalized ball-proxy position [x,y] used by the overlay ghost */
  proxy?: [number, number] | null;
}

/** FIFA-style attributes, 0-100. */
export interface Attrs {
  PACE: number;
  POWER: number;
  TECHNIQUE: number;
  BALANCE: number;
  AGILITY: number;
}

/** Soft quality-gate warnings from the shipped `soft_qa` port. */
export type QaWarning = string;

/** Full client-side analysis result for one clip (before storage down-sampling). */
export interface ClipAnalysis {
  engine: string;
  kicker: Side;
  contactFrame: number;
  contactSrc: "foot-speed" | "ball" | "engine";
  fps: number;
  width: number;
  height: number;
  durSec: number;
  phaseBounds: PhaseBounds;
  metrics: Metric[];
  biomechScore: number;
  score: number;
  ball: BallEst;
  attrs: Attrs;
  /** Ball proxy position (normalized) used by the overlay ghost. */
  ballProxy: [number, number] | null;
  /** Per-frame knee angle of the kicking leg, degrees (aligned with `frames`). */
  kneeAngles: number[];
  warnings: QaWarning[];
  oneThing: { cueId: string; text: string } | null;
  frames: Frame[];
  worldFrames: Frame[];
  /* ---- run 3 (Engine Hub): narration/technique payload from a remote engine ---- */
  vision?: Record<string, unknown> | null;
}

/** Analysis as persisted/returned by the API (Prisma row shape, Json already cast). */
export interface StoredAnalysis {
  id: string;
  clipId: string;
  engine: string;
  kicker: Side;
  contactFrame: number;
  contactSrc: string;
  phaseBounds: PhaseBounds;
  metrics: Metric[];
  biomechScore: number | null;
  score: number | null;
  ball: BallEst;
  attrs: Attrs;
  vision: Record<string, unknown> | null;
  keypoints: Frame[];
  worldKeypoints: Frame[];
  createdAt: string;
}

/** Clip row as returned by the API. */
export interface ClipWithAnalysis {
  id: string;
  sessionId: string | null;
  athleteId: string | null;
  name: string;
  thumb: string;
  durSec: number;
  fps: number;
  width: number;
  height: number;
  favorite: boolean;
  tags: string;
  source: string;
  createdAt: string;
  session?: { id: string; title: string } | null;
  analysis: StoredAnalysis | null;
}

export interface AthleteDTO {
  id: string;
  name: string;
  dominantFoot: Side;
  heightCm: number | null;
  avatarSeed: string;
  createdAt: string;
}

/** Session row for list views. */
export interface SessionSummary {
  id: string;
  athleteId: string | null;
  athlete: { id: string; name: string } | null;
  title: string;
  focus: string;
  engine: string;
  overall: number | null;
  consistency: number | null;
  ballBestKmh: number | null;
  oneThing: string | null;
  attrs: Attrs | null;
  notes: string;
  createdAt: string;
  clipsCount: number;
  bestScore: number | null;
}

/** Session detail (includes clips with their analyses). */
export interface SessionDetail extends SessionSummary {
  clips: ClipWithAnalysis[];
}

export interface StatsResponse {
  sessions: number;
  clips: number;
  analyzed: number;
  bestScore: number | null;
  avgBallKmh: number | null;
  attrsMean: Attrs | null;
  xp: { xp: number; level: number; xpForNext: number; xpIntoLevel: number };
  recentSessions: SessionSummary[];
  recentClips: {
    id: string;
    name: string;
    thumb: string;
    score: number | null;
    ballKmh: number | null;
    createdAt: string;
  }[];
  /* ---- Progress Hub additions (run 2, additive) ---- */
  /** Every session (oldest first) with the values needed by the trend charts. */
  series?: SessionSeriesPoint[];
  /** Clips per day for the last 84 days ({date: YYYY-MM-DD, count}), oldest first. */
  perDay?: { date: string; count: number }[];
  /** Personal records + streak + badge unlock rows (computed server-side). */
  prs?: ProgressPRs;
}

/** One point of the session trend series (Progress Hub). */
export interface SessionSeriesPoint {
  id: string;
  date: string;
  overall: number | null;
  ballBest: number | null;
  consistency: number | null;
  attrs: Attrs | null;
}

/** Personal records / streak / badges for the Progress Hub. */
export interface ProgressPRs {
  bestScore: { value: number; sessionId: string | null; date: string } | null;
  bestBall: { value: number; sessionId: string | null; date: string } | null;
  bestConsistency: { value: number; sessionId: string | null; date: string } | null;
  totalClips: number;
  totalSessions: number;
  streakDays: number;
  xp: number;
  level: number;
  badges: { key: string; unlockedAt: string }[];
}

/* ------------------------------ engines ------------------------------ */

/** mediapipe = the always-on on-device pack; pitchlab-engine = the remote
 *  Python analysis engine; advanced = the unified SAM 3.1 + SAM 3D Body Space
 *  (one deployment, two capabilities: video concept masks + MHR body mesh). */
export type EngineId = "mediapipe" | "pitchlab-engine" | "advanced";

export type EngineStatus = "unconfigured" | "ready" | "error";

export interface EngineConfig {
  enabled: boolean;
  endpoint: string;
  token: string;
  status: EngineStatus;
  /**
   * Run 5 (make it real): for private HuggingFace Spaces, the HF token used
   * to authenticate past the Space router. Sent as Authorization, while
   * `token` travels as X-Engine-Token (the worker's own secret).
   */
  routeToken?: string;
}

/* ---- run 5: real SAM 3.1 segmentation data (Analysis.vision.sam3) ----
 *    The storage field keeps its historical name `sam3`; it is written by
 *    the unified Advanced Engine (SAM 3.1) after an on-device analysis. */

/** One frame of real SAM 3.1 segmentation (normalized coords, x/y down). */
export interface Sam3Frame {
  t: number;
  player_bbox: [number, number, number, number] | null;
  ball: { x: number; y: number; r: number; score?: number } | null;
  mask_rle?: string | null;
}

export interface Sam3SegmentData {
  frames: Sam3Frame[];
  ball_track: { t: number; x: number; y: number }[];
}

/** Defensive cast for Analysis.vision.sam3 coming out of raw Json. */
export function asSam3Segment(v: unknown): Sam3SegmentData | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (!Array.isArray(r.frames) || r.frames.length === 0) return null;
  const bbox = (b: unknown): [number, number, number, number] | null =>
    Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number" && Number.isFinite(n))
      ? [b[0] as number, b[1] as number, b[2] as number, b[3] as number]
      : null;
  const frames: Sam3Frame[] = [];
  for (const f of r.frames) {
    if (!f || typeof f !== "object") continue;
    const fr = f as Record<string, unknown>;
    if (typeof fr.t !== "number") continue;
    const ballRaw = fr.ball as Record<string, unknown> | null | undefined;
    frames.push({
      t: fr.t,
      player_bbox: bbox(fr.player_bbox),
      ball:
        ballRaw && typeof ballRaw === "object" && typeof (ballRaw as { x?: unknown }).x === "number"
          ? {
              x: (ballRaw as { x: number }).x,
              y: typeof ballRaw.y === "number" ? ballRaw.y : 0,
              r: typeof ballRaw.r === "number" ? ballRaw.r : 0.01,
              score: typeof ballRaw.score === "number" ? ballRaw.score : undefined,
            }
          : null,
      mask_rle: typeof fr.mask_rle === "string" ? fr.mask_rle : null,
    });
  }
  const ballTrack = Array.isArray(r.ball_track)
    ? (r.ball_track as unknown[])
        .filter(
          (b): b is { t: number; x: number; y: number } =>
            !!b && typeof b === "object" &&
            typeof (b as { t?: unknown }).t === "number" &&
            typeof (b as { x?: unknown }).x === "number",
        )
        .map((b) => ({ t: b.t, x: b.x, y: typeof b.y === "number" ? b.y : 0 }))
    : [];
  return frames.length ? { frames, ball_track: ballTrack } : null;
}

/* ---- real-by-default on-device vision (Analysis.vision.ondevice) ---- */

/** Measured launch physics from the on-device ball pass. */
export interface OnDeviceLaunch {
  speed_kmh: number | null;
  launch_deg: number | null;
  carry_m: number | null;
  contactIdx: number | null;
  samples: number;
}

/** The full on-device ball payload (D-FINE track, EdgeTAM masks, launch fit). */
export interface OnDeviceBall {
  track: { i: number; t: number; x: number; y: number; r: number; conf: number; src: string }[];
  launch: OnDeviceLaunch;
  seed: { x: number; y: number; w: number; h: number; conf: number } | null;
  /** EdgeTAM pixel-mask centroids (denser than the detection track) */
  edge?: { i: number; t: number; x: number; y: number; r: number; score: number }[];
  /** EdgeTAM ball masks (128-grid RLE, every 2nd tracked frame) */
  masks?: { t: number; rle: string }[];
}

/**
 * The on-device real vision payload. Shape-compatible with Sam3SegmentData
 * (frames carry player_bbox / ball / mask_rle) so the overlay renderer treats
 * worker SAM 3.1 data and on-device data through the same path.
 */
export interface OnDeviceVision extends Sam3SegmentData {
  source: "dfine" | "dfine+edgetam" | "none";
  ball?: OnDeviceBall;
  meta?: {
    detector?: string;
    ep?: string;
    segmenter?: string;
    maskTracker?: string;
    cm_per_px?: number;
    width?: number;
    height?: number;
    ms?: number;
    [k: string]: unknown;
  };
}

function asOnDeviceBall(v: unknown): OnDeviceBall | null {
  const r = asRecord(v);
  if (!r || !Array.isArray(r.track) || !r.track.length) return null;
  const numOrNull = (x: unknown): number | null =>
    typeof x === "number" && Number.isFinite(x) ? x : null;
  const seedRaw = asRecord(r.seed);
  const track = (r.track as unknown[])
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
    .map((p) => ({
      i: typeof p.i === "number" ? p.i : 0,
      t: typeof p.t === "number" ? p.t : 0,
      x: typeof p.x === "number" ? p.x : 0,
      y: typeof p.y === "number" ? p.y : 0,
      r: typeof p.r === "number" ? p.r : 0.02,
      conf: typeof p.conf === "number" ? p.conf : 0,
      src: typeof p.src === "string" ? p.src : "det",
    }));
  const launchRaw = asRecord(r.launch);
  const edge = Array.isArray(r.edge)
    ? (r.edge as unknown[])
        .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
        .map((p) => ({
          i: typeof p.i === "number" ? p.i : 0,
          t: typeof p.t === "number" ? p.t : 0,
          x: typeof p.x === "number" ? p.x : 0,
          y: typeof p.y === "number" ? p.y : 0,
          r: typeof p.r === "number" ? p.r : 0.02,
          score: typeof p.score === "number" ? p.score : 0,
        }))
    : undefined;
  const masks = Array.isArray(r.masks)
    ? (r.masks as unknown[])
        .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
        .map((p) => ({ t: typeof p.t === "number" ? p.t : 0, rle: typeof p.rle === "string" ? p.rle : "" }))
        .filter((p) => p.rle)
    : undefined;
  return {
    track,
    launch: {
      speed_kmh: numOrNull(launchRaw?.speed_kmh),
      launch_deg: numOrNull(launchRaw?.launch_deg),
      carry_m: numOrNull(launchRaw?.carry_m),
      contactIdx: numOrNull(launchRaw?.contactIdx),
      samples: typeof launchRaw?.samples === "number" ? launchRaw.samples : 0,
    },
    seed: seedRaw
      ? {
          x: typeof seedRaw.x === "number" ? seedRaw.x : 0,
          y: typeof seedRaw.y === "number" ? seedRaw.y : 0,
          w: typeof seedRaw.w === "number" ? seedRaw.w : 0,
          h: typeof seedRaw.h === "number" ? seedRaw.h : 0,
          conf: typeof seedRaw.conf === "number" ? seedRaw.conf : 0,
        }
      : null,
    edge,
    masks,
  };
}

/** Defensive cast for Analysis.vision.ondevice (real on-device vision data). */
export function asOnDevice(v: unknown): OnDeviceVision | null {
  const r = asRecord(v);
  if (!r) return null;
  const base = asSam3Segment(v);
  const ball = asOnDeviceBall(r.ball);
  // frames are optional here (matting may be unavailable); the ball track is
  // the payload that matters
  if (!base && !ball) return null;
  const source =
    r.source === "dfine" || r.source === "dfine+edgetam" || r.source === "none"
      ? r.source
      : "dfine";
  const meta = asRecord(r.meta) ?? undefined;
  return {
    frames: base?.frames ?? [],
    ball_track: base?.ball_track ?? (ball ? ball.track.map((p) => ({ t: p.t, x: p.x, y: p.y })) : []),
    source,
    ball: ball ?? undefined,
    meta: meta as OnDeviceVision["meta"],
  };
}

export interface EngineCatalogEntry {
  id: EngineId;
  name: string;
  tagline: string;
  /** requires an API token / external service */
  gated: boolean;
  unlocks: string[];
  docs: string;
  local: boolean;
  /* ---- run 3 (Engine Hub) card metadata ---- */
  /** gate badges rendered on the card ("ON-DEVICE", "GATED HF REPO", ...) */
  gates?: string[];
  /** gated repository id, e.g. "facebook/sam3" */
  repo?: string;
  /** reference worker shipped under /engine/<file> (public/engine) */
  workerFile?: string;
  /** one-line deploy command quoted in the Integration accordion */
  deploySnippet?: string;
  /** 2-3 sentence integration explanation */
  integration?: string;
  /** JSON request/response contract shown in the Integration accordion */
  contract?: { request: string; response: string };
}

/** Body mesh stored in Analysis.vision.mesh by the Advanced Engine (SAM 3D
 *  Body / MHR). Legacy rows may still carry source "smplx" from the retired
 *  SMPL-X path and keep rendering through the same slot. */
export interface MeshData {
  vertices: [number, number, number][];
  faces: [number, number, number][];
  joints?: [number, number, number][];
  /** "sam3d" (SAM 3D Body / MHR) — legacy rows may say "smplx" */
  source?: string;
}

/** Defensive cast for Analysis.vision.mesh. */
export function asMesh(v: unknown): MeshData | null {
  const r = asRecord(v);
  if (!r || !Array.isArray(r.vertices) || !Array.isArray(r.faces)) return null;
  const trip = (a: unknown): [number, number, number] | null =>
    Array.isArray(a) && a.length === 3 && a.every((n) => typeof n === "number" && Number.isFinite(n))
      ? [a[0], a[1], a[2]]
      : null;
  const vertices = r.vertices.map(trip).filter((t): t is [number, number, number] => t !== null);
  const faces = r.faces.map(trip).filter((t): t is [number, number, number] => t !== null);
  if (!vertices.length || !faces.length) return null;
  return {
    vertices,
    faces,
    joints: Array.isArray(r.joints)
      ? r.joints.map(trip).filter((t): t is [number, number, number] => t !== null)
      : undefined,
    source: typeof r.source === "string" ? r.source : undefined,
  };
}

/* ------------------------------ xp ------------------------------ */

export interface BadgeInfo {
  key: string;
  label: string;
  description: string;
  unlockedAt?: string;
}

export interface XpState {
  xp: number;
  level: number;
  xpForNext: number;
  xpIntoLevel: number;
  badges: BadgeInfo[];
}

/* ------------------------------ plays (run 3) ------------------------------ */

/** One player token on the tactics board (pitch coords, 1050 x 680 viewBox). */
export interface PlayToken {
  team: "us" | "opp";
  x: number;
  y: number;
  n: number; // jersey 1-11
}

/** Saved play items (Prisma Play.items Json). */
export interface PlayItems {
  players: PlayToken[];
  ball: { x: number; y: number };
  arrows: { d: string; team: "us" | "opp" }[];
  paths: { d: string; team: "us" | "opp" }[];
}

export interface PlayDTO {
  id: string;
  name: string;
  formation: string;
  items: PlayItems;
  createdAt: string;
}

/* ------------------------------ drills (run 3) ------------------------------ */

export type AttributeKey = "PACE" | "POWER" | "TECHNIQUE" | "BALANCE" | "AGILITY";

export interface DrillDef {
  key: string;
  name: string;
  attribute: AttributeKey;
  /** 1 easy - 3 hard */
  difficulty: 1 | 2 | 3;
  minutes: number;
  equipment: string;
  description: string;
  steps: string[];
}

/* ------------------------ defensive Json casts ------------------------ */

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function asMetrics(v: unknown): Metric[] {
  if (!Array.isArray(v)) return [];
  return v.filter((m): m is Metric => {
    const r = asRecord(m);
    return !!r && typeof r.id === "string" && typeof r.name === "string";
  });
}

export function asAttrs(v: unknown): Attrs | null {
  const r = asRecord(v);
  if (!r) return null;
  const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return {
    PACE: num(r.PACE, 50),
    POWER: num(r.POWER, 50),
    TECHNIQUE: num(r.TECHNIQUE, 50),
    BALANCE: num(r.BALANCE, 50),
    AGILITY: num(r.AGILITY, 50),
  };
}

export function asBall(v: unknown): BallEst {
  const r = asRecord(v);
  if (!r)
    return {
      speed_kmh: null,
      launch_deg: null,
      est: true,
      proxy: null,
    };
  const proxy =
    Array.isArray(r.proxy) && r.proxy.length === 2 && typeof r.proxy[0] === "number" && typeof r.proxy[1] === "number"
      ? ([r.proxy[0], r.proxy[1]] as [number, number])
      : null;
  return {
    speed_kmh: typeof r.speed_kmh === "number" ? r.speed_kmh : null,
    launch_deg: typeof r.launch_deg === "number" ? r.launch_deg : null,
    est: r.est !== false,
    proxy,
  };
}

export function asPhaseBounds(v: unknown): PhaseBounds {
  const r = asRecord(v);
  const win = (x: unknown, fb: [number, number]): [number, number] => {
    if (Array.isArray(x) && x.length === 2 && typeof x[0] === "number" && typeof x[1] === "number")
      return [x[0], x[1]];
    return fb;
  };
  return {
    approach: win(r?.approach, [0, 0]),
    plant: win(r?.plant, [0, 0]),
    backswing: win(r?.backswing, [0, 0]),
    contact: win(r?.contact, [0, 0]),
    follow: win(r?.follow, [0, 0]),
  };
}

export function asFrames(v: unknown): Frame[] {
  if (!Array.isArray(v)) return [];
  const out: Frame[] = [];
  for (const f of v) {
    const r = asRecord(f);
    if (!r || !Array.isArray(r.p) || typeof r.t !== "number") continue;
    out.push({ t: r.t, p: r.p as number[][] });
  }
  return out;
}

/** Convert a Prisma analysis row into a typed StoredAnalysis. */
export function toStoredAnalysis(row: {
  id: string;
  clipId: string;
  engine: string;
  kicker: string;
  contactFrame: number;
  contactSrc: string;
  phaseBounds: unknown;
  metrics: unknown;
  biomechScore: number | null;
  score: number | null;
  ball: unknown;
  attrs: unknown;
  vision: unknown;
  keypoints: unknown;
  worldKeypoints: unknown;
  createdAt: Date;
}): StoredAnalysis {
  return {
    id: row.id,
    clipId: row.clipId,
    engine: row.engine,
    kicker: row.kicker === "left" ? "left" : "right",
    contactFrame: row.contactFrame,
    contactSrc: row.contactSrc,
    phaseBounds: asPhaseBounds(row.phaseBounds),
    metrics: asMetrics(row.metrics),
    biomechScore: row.biomechScore,
    score: row.score,
    ball: asBall(row.ball),
    attrs:
      asAttrs(row.attrs) ?? { PACE: 50, POWER: 50, TECHNIQUE: 50, BALANCE: 50, AGILITY: 50 },
    vision: asRecord(row.vision),
    keypoints: asFrames(row.keypoints),
    worldKeypoints: asFrames(row.worldKeypoints),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Convert a Prisma clip row (with optional analysis) into a ClipWithAnalysis. */
export function toClipDTO(
  row: {
    id: string;
    sessionId: string | null;
    athleteId: string | null;
    name: string;
    thumb: string;
    durSec: number;
    fps: number;
    width: number;
    height: number;
    favorite: boolean;
    tags: string;
    source: string;
    createdAt: Date;
    session?: { id: string; title: string } | null;
    analysis?: unknown;
  },
  includeAnalysis = true,
): ClipWithAnalysis {
  return {
    id: row.id,
    sessionId: row.sessionId,
    athleteId: row.athleteId,
    name: row.name,
    thumb: row.thumb,
    durSec: row.durSec,
    fps: row.fps,
    width: row.width,
    height: row.height,
    favorite: row.favorite,
    tags: row.tags,
    source: row.source,
    createdAt: row.createdAt.toISOString(),
    session: row.session ?? null,
    analysis:
      includeAnalysis && row.analysis
        ? toStoredAnalysis(
            row.analysis as {
              id: string;
              clipId: string;
              engine: string;
              kicker: string;
              contactFrame: number;
              contactSrc: string;
              phaseBounds: unknown;
              metrics: unknown;
              biomechScore: number | null;
              score: number | null;
              ball: unknown;
              attrs: unknown;
              vision: unknown;
              keypoints: unknown;
              worldKeypoints: unknown;
              createdAt: Date;
            },
          )
        : null,
  };
}
