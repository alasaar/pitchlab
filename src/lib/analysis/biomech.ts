/**
 * PitchLab biomechanics engine — faithful TypeScript port of the shipped
 * Python engine (do not invent formulas). Pure functions only: safe to import
 * on the server (session aggregation) and in the browser (studio).
 *
 * Landmarks (MediaPipe Pose, 33): l_sh 11, r_sh 12, l_hip 23, r_hip 24,
 * l_knee 25, r_knee 26, l_ank 27, r_ank 28, l_heel 29, r_heel 30,
 * l_toe 31, r_toe 32.
 */

import { clamp, mean, round, stdev } from "@/lib/utils";
import { LM, type Attrs, type BallEst, type ClipAnalysis, type Frame, type Metric, type PhaseBounds, type Side, type Verdict } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Cue definitions (exact spec table)                                   */
/* ------------------------------------------------------------------ */

export interface CueDef {
  id: string;
  label: string;
  unit: string;
  /** [lo, hi]; hi=null means no upper bound (kneevel). */
  range: [number, number | null];
  cueEn: string;
  cueAr: string;
}

export const CUES: CueDef[] = [
  {
    id: "approach",
    label: "Approach angle",
    unit: "deg",
    range: [25, 50],
    cueEn: "Angle the run-up 30-45 deg to the ball.",
    cueAr: "زاوي الاقتراب ٣٠-٤٥ درجة.",
  },
  {
    id: "plant",
    label: "Plant offset",
    unit: "cm",
    range: [5, 18],
    cueEn: "Plant beside the ball, toes to the target.",
    cueAr: "ثبّت القدم بجانب الكرة.",
  },
  {
    id: "backswing",
    label: "Backswing knee",
    unit: "deg",
    range: [85, 125],
    cueEn: "Load the strike: heel toward glutes.",
    cueAr: "حمّل الضربة: الكعب للخلف.",
  },
  {
    id: "kneevel",
    label: "Knee snap",
    unit: "deg/s",
    range: [1000, null],
    cueEn: "Snap the lower leg through faster.",
    cueAr: "رجّح الساق اسرع.",
  },
  {
    id: "ankle",
    label: "Ankle lock",
    unit: "deg",
    range: [15, 90],
    cueEn: "Toes down, ankle locked.",
    cueAr: "اقفل الكاحل والاصابع لاسفل.",
  },
  {
    id: "follow",
    label: "Follow-through",
    unit: "deg",
    range: [0, 35],
    cueEn: "Follow through toward the target.",
    cueAr: "تابع نحو الهدف.",
  },
];

export const KICK_DETECT_ERROR =
  "Could not find the kick - film the strike side-on with the whole body in frame.";

/** Thrown when the clip cannot yield a kick detection. */
export class KickDetectError extends Error {
  constructor(message = KICK_DETECT_ERROR) {
    super(message);
    this.name = "KickDetectError";
  }
}

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

/**
 * 100 when v inside [lo,hi]; otherwise linear fall-off reaching 0 at a
 * distance of max(hi*0.55, 1) beyond the nearest edge (kneevel: fall-off
 * below lo uses lo*0.55). Returns null for null values.
 */
export function rangeScore(v: number | null, lo: number, hi: number | null): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  if (hi === null) {
    if (v >= lo) return 100;
    const fall = Math.max(lo * 0.55, 1);
    return clamp(100 * (1 - (lo - v) / fall), 0, 100);
  }
  if (v >= lo && v <= hi) return 100;
  const fall = Math.max(hi * 0.55, 1);
  const d = v < lo ? lo - v : v - hi;
  return clamp(100 * (1 - d / fall), 0, 100);
}

/** Verdict bands: >=75 good, >=45 warn, else bad; null value -> "n/a". */
export function verdictFor(score: number | null): Verdict {
  if (score === null) return "n/a";
  if (score >= 75) return "good";
  if (score >= 45) return "warn";
  return "bad";
}

/* ------------------------------------------------------------------ */
/* Soft quality gate (soft_qa port)                                    */
/* ------------------------------------------------------------------ */

export interface QaInput {
  fps: number;
  durSec: number;
  /** Laplacian variance on 5 sampled frames. */
  blurVar: number;
  /** Mean brightness 0-255. */
  brightness: number;
}

/** Warn strings exactly as the Python engine emits them. */
export function softQa(q: QaInput): string[] {
  const out: string[] = [];
  if (q.fps < 20) out.push("Low frame rate - smooth replays need 30fps or more.");
  if (q.durSec < 1) out.push("Very short clip: 2-10 s captures the full kick better.");
  if (q.durSec > 60) out.push("Long clip: only the first 60 s are analysed.");
  if (q.blurVar < 45)
    out.push("The video looks blurry: clean the lens, add light, or hold the phone still.");
  if (q.brightness < 40 || q.brightness > 235)
    out.push("Lighting looks off - record with the sun behind the camera.");
  return out;
}

/**
 * Laplacian variance (3x3 kernel, [[0,1,0],[1,-4,1],[0,1,0]]) over a
 * grayscale buffer — blur metric for soft_qa.
 */
export function laplacianVariance(gray: Float32Array | Uint8Array, w: number, h: number): number {
  if (w < 3 || h < 3) return 0;
  let sum = 0;
  let sum2 = 0;
  let cnt = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap =
        4 * gray[i] - gray[i - w] - gray[i + w] - gray[i - 1] - gray[i + 1];
      sum += lap;
      sum2 += lap * lap;
      cnt++;
    }
  }
  if (!cnt) return 0;
  const m = sum / cnt;
  return sum2 / cnt - m * m;
}

/** Mean of a grayscale buffer (0-255). */
export function brightnessMean(gray: Float32Array | Uint8Array): number {
  if (!gray.length) return 128;
  let s = 0;
  for (let i = 0; i < gray.length; i++) s += gray[i];
  return s / gray.length;
}

/* ------------------------------------------------------------------ */
/* Series helpers                                                      */
/* ------------------------------------------------------------------ */

interface Pt {
  x: number;
  y: number;
}

/**
 * Extract a landmark as a pixel-space series with linear interpolation over
 * gaps: invalid frames (visibility < 0.5) are interpolated between the nearest
 * valid neighbors; leading/trailing gaps extend the nearest valid value.
 */
function pxSeries(frames: Frame[], idx: number, w: number, h: number): { pts: Pt[]; valid: boolean[] } {
  const raw: (Pt | null)[] = [];
  const valid: boolean[] = [];
  for (const f of frames) {
    const l = f.p[idx];
    if (l && l.length >= 3 && l[2] >= 0.5) {
      raw.push({ x: l[0] * w, y: l[1] * h });
      valid.push(true);
    } else {
      raw.push(null);
      valid.push(false);
    }
  }
  const pts: Pt[] = raw.map((p) => (p ? { ...p } : { x: 0, y: 0 }));
  const n = pts.length;
  let lastValid = -1;
  for (let i = 0; i < n; i++) {
    if (raw[i]) {
      if (lastValid >= 0 && i - lastValid > 1) {
        const a = raw[lastValid]!;
        const b = raw[i]!;
        for (let j = lastValid + 1; j < i; j++) {
          const t = (j - lastValid) / (i - lastValid);
          pts[j] = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        }
      }
      lastValid = i;
    }
  }
  // constant extension at the edges
  const firstValid = valid.findIndex(Boolean);
  if (firstValid > 0) {
    const a = pts[firstValid];
    for (let i = 0; i < firstValid; i++) pts[i] = { ...a };
  } else if (firstValid === -1) {
    return { pts: pts.map(() => ({ x: w / 2, y: h / 2 })), valid };
  }
  if (lastValid >= 0 && lastValid < n - 1) {
    const a = pts[lastValid];
    for (let i = lastValid + 1; i < n; i++) pts[i] = { ...a };
  }
  return { pts, valid };
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Interior angle at `b` for the joint a→b→c, degrees (0-180).
 * Unit-safe: works in any consistent space (px or normalized).
 */
function jointAngle(a: Pt, b: Pt, c: Pt): number {
  const u = { x: a.x - b.x, y: a.y - b.y };
  const v = { x: c.x - b.x, y: c.y - b.y };
  const nu = Math.hypot(u.x, u.y);
  const nv = Math.hypot(v.x, v.y);
  if (nu < 1e-6 || nv < 1e-6) return 180;
  const dot = clamp((u.x * v.x + u.y * v.y) / (nu * nv), -1, 1);
  return (Math.acos(dot) * 180) / Math.PI;
}

/** Angle between two vectors, degrees (0-180); null when either is ~zero. */
function angleBetween(u: Pt, v: Pt): number | null {
  const nu = Math.hypot(u.x, u.y);
  const nv = Math.hypot(v.x, v.y);
  if (nu < 1e-6 || nv < 1e-6) return null;
  const dot = clamp((u.x * v.x + u.y * v.y) / (nu * nv), -1, 1);
  return (Math.acos(dot) * 180) / Math.PI;
}

/** Mean velocity vector (px/s) of a series over an inclusive frame window. */
function meanVelocity(pts: Pt[], from: number, to: number, fps: number): Pt | null {
  const list: Pt[] = [];
  for (let i = Math.max(0, from); i < Math.min(to, pts.length - 1); i++) {
    list.push({ x: (pts[i + 1].x - pts[i].x) * fps, y: (pts[i + 1].y - pts[i].y) * fps });
  }
  if (!list.length) return null;
  const mx = mean(list.map((p) => p.x));
  const my = mean(list.map((p) => p.y));
  if (mx === null || my === null) return null;
  return { x: mx, y: my };
}

/* ------------------------------------------------------------------ */
/* Kick detection + analysis                                           */
/* ------------------------------------------------------------------ */

export interface AnalyzeInput {
  frames: Frame[];
  /** world landmarks series aligned with `frames` (stored for the 3D Lab). */
  worldFrames?: Frame[];
  fps: number;
  width: number;
  height: number;
  durSec: number;
  qa: { blurVar: number; brightness: number };
  /** athlete height for cm calibration (default 175) */
  heightCm?: number;
  /** engine id stored with the analysis */
  engine?: string;
  /** remote vision technique score (0-100) blended 0.55/0.45 when present */
  techniqueScore?: number | null;
  /* ---- real-by-default on-device ball pass (D-FINE track) ---- */
  /** measured ball data from the on-device ball pass: est:false in the output */
  ballMeasured?: {
    speed_kmh: number | null;
    launch_deg: number | null;
    /** frame index where the ball leaves its rest position (measured contact) */
    contactIdx: number | null;
    /** normalized resting ball position (replaces the toe-proxy) */
    ballPosAtContact?: [number, number] | null;
  } | null;
}

function idxFor(kicker: Side, part: "ank" | "toe" | "knee" | "hip"): number {
  const right: Record<string, number> = {
    ank: LM.rAnk,
    toe: LM.rToe,
    knee: LM.rKnee,
    hip: LM.rHip,
  };
  const left: Record<string, number> = {
    ank: LM.lAnk,
    toe: LM.lToe,
    knee: LM.lKnee,
    hip: LM.lHip,
  };
  return (kicker === "right" ? right : left)[part];
}

/**
 * Body scale (cm per px) from the athlete height — the same estimate the
 * Python engine ships: person pixel height = (lowest valid ankle y - highest
 * valid shoulder y) * 1.18, taken at the best frame around `aroundIdx`.
 * Exported so the on-device ball pass measures launch speed on the identical
 * scale the biomech cues use.
 */
export function estimateCmPerPx(
  frames: Frame[],
  width: number,
  height: number,
  heightCm: number,
  aroundIdx: number | null = null,
): number {
  const n = frames.length;
  if (!n || !width || !height) return 0;
  const w = width;
  const h = height;
  const lShS = pxSeries(frames, LM.lSh, w, h);
  const rShS = pxSeries(frames, LM.rSh, w, h);
  const left = pxSeries(frames, LM.lAnk, w, h);
  const right = pxSeries(frames, LM.rAnk, w, h);
  const spanAt = (i: number): number => {
    const ankleYs: number[] = [];
    if (left.valid[i]) ankleYs.push(left.pts[i].y);
    if (right.valid[i]) ankleYs.push(right.pts[i].y);
    const shYs: number[] = [];
    if ((frames[i].p[LM.lSh]?.[2] ?? 0) >= 0.5) shYs.push(lShS.pts[i].y);
    if ((frames[i].p[LM.rSh]?.[2] ?? 0) >= 0.5) shYs.push(rShS.pts[i].y);
    if (!ankleYs.length || !shYs.length) return 0;
    return (Math.max(...ankleYs) - Math.min(...shYs)) * 1.18;
  };
  let bodyPx = 0;
  const c = aroundIdx ?? Math.floor(n / 2);
  for (let i = Math.max(0, c - 3); i <= Math.min(n - 1, c + 3); i++) {
    bodyPx = Math.max(bodyPx, spanAt(i));
  }
  if (bodyPx <= 0) {
    for (let i = 0; i < n; i++) bodyPx = Math.max(bodyPx, spanAt(i));
  }
  return bodyPx > 0 ? heightCm / bodyPx : 0;
}

/**
 * Pose-side contact estimate: the frame after the kick ankle's velocity
 * peak (the same signal analyzeKick uses) plus the detected kicker side.
 * Exported so the on-device ball pass can (a) sample densely around the
 * strike, (b) gate its launch search to the pose contact window and
 * (c) aim the plant-foot zoom — all BEFORE the full biomech run.
 */
export function estimateContactFrame(
  frames: Frame[],
  width: number,
  height: number,
  fps: number,
): { idx: number; kicker: Side } | null {
  const n = frames.length;
  if (!n || !width || !height || !(fps > 0)) return null;
  const left = pxSeries(frames, LM.lAnk, width, height);
  const right = pxSeries(frames, LM.rAnk, width, height);
  if (left.valid.filter(Boolean).length < 5 || right.valid.filter(Boolean).length < 5) return null;
  const travel = (s: { pts: Pt[]; valid: boolean[] }): number => {
    let t = 0;
    for (let i = 0; i < s.pts.length - 1; i++) {
      if (s.valid[i] && s.valid[i + 1]) t += dist(s.pts[i], s.pts[i + 1]);
    }
    return t;
  };
  const kicker: Side = travel(left) > travel(right) ? "left" : "right";
  const kick = kicker === "right" ? right : left;
  if (kick.pts.length < 4) return null;
  const rawVel: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    rawVel.push(dist(kick.pts[i], kick.pts[i + 1]) * fps);
  }
  const smVel: number[] = rawVel.map((_, i) => {
    const a = rawVel[Math.max(0, i - 1)];
    const b = rawVel[i];
    const c = rawVel[Math.min(rawVel.length - 1, i + 1)];
    return (a + b + c) / 3;
  });
  let peakIdx = 0;
  for (let i = 1; i < smVel.length; i++) if (smVel[i] > smVel[peakIdx]) peakIdx = i;
  return { idx: clamp(peakIdx + 1, 0, n - 1), kicker };
}

/**
 * The full port: detect the kick, bound the phases, measure the six cues,
 * score them, map FIFA attributes, estimate the ball and pick "one thing".
 */
export function analyzeKick(input: AnalyzeInput): ClipAnalysis {
  const { frames, fps, width, height, durSec, qa, heightCm = 175 } = input;
  const engine = input.engine ?? "mediapipe-full";
  const n = frames.length;
  if (!n || !width || !height) throw new KickDetectError();

  const w = width;
  const h = height;

  // --- ankle validity gate ------------------------------------------------
  const left = pxSeries(frames, LM.lAnk, w, h);
  const right = pxSeries(frames, LM.rAnk, w, h);
  const leftValidCount = left.valid.filter(Boolean).length;
  const rightValidCount = right.valid.filter(Boolean).length;
  if (leftValidCount < 5 || rightValidCount < 5) throw new KickDetectError();

  // --- kicker = larger total ankle travel over valid frames ---------------
  const travel = (s: { pts: Pt[]; valid: boolean[] }): number => {
    let t = 0;
    for (let i = 0; i < s.pts.length - 1; i++) {
      if (s.valid[i] && s.valid[i + 1]) t += dist(s.pts[i], s.pts[i + 1]);
    }
    return t;
  };
  const travelL = travel(left);
  const travelR = travel(right);
  const kicker: Side = travelL > travelR ? "left" : "right";
  const kick = kicker === "right" ? right : left;
  const plantSide: Side = kicker === "right" ? "left" : "right";
  const plant = plantSide === "right" ? right : left;

  // --- kick ankle velocity series (px/s, 3-frame moving average) ----------
  const rawVel: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    rawVel.push(dist(kick.pts[i], kick.pts[i + 1]) * fps);
  }
  const smVel: number[] = rawVel.map((_, i) => {
    const a = rawVel[Math.max(0, i - 1)];
    const b = rawVel[i];
    const c = rawVel[Math.min(rawVel.length - 1, i + 1)];
    return (a + b + c) / 3;
  });
  if (!smVel.length) throw new KickDetectError();

  // contact = frame after the velocity peak's index
  let peakIdx = 0;
  for (let i = 1; i < smVel.length; i++) if (smVel[i] > smVel[peakIdx]) peakIdx = i;
  let c = Math.min(n - 1, peakIdx + 1);
  let contactSrc: ClipAnalysis["contactSrc"] = "foot-speed";

  // measured contact (on-device ball pass): when the ball is tracked and its
  // launch frame agrees with the pose contact, the measured frame wins — it
  // is the physically observed strike moment. The window matches fitLaunch's
  // own pose-anchor gate (± 0.3 s): a pose peak that lags the swing by a few
  // frames (tracker smoothing) used to reject the true ball-measured contact
  // and poison every downstream phase window.
  const measC = input.ballMeasured?.contactIdx ?? null;
  if (measC !== null && Math.abs(measC - c) <= Math.max(1, Math.round(0.3 * fps))) {
    c = clamp(measC, 0, n - 1);
    contactSrc = "ball";
  }

  // --- phase bounds (seconds relative to contact, clamped to [0, n-1]) -----
  const at = (sec: number): number => Math.round(c + sec * fps);
  const win = (a: number, b: number): [number, number] => {
    const lo = clamp(Math.min(a, b), 0, n - 1);
    const hi = clamp(Math.max(a, b), lo, n - 1);
    return [lo, hi];
  };
  const phaseBounds: PhaseBounds = {
    approach: win(at(-2.0), at(-0.45)),
    plant: win(at(-0.45), at(-0.12)),
    backswing: win(at(-0.4), at(-0.05)),
    contact: win(c, c),
    follow: win(at(0.05), at(0.6)),
  };

  // --- interpolated joint series for the kick leg -------------------------
  const kneeAngles = kneeAngleSeries(frames, kicker, w, h);
  const kAnk = pxSeries(frames, idxFor(kicker, "ank"), w, h);
  const kToe = pxSeries(frames, idxFor(kicker, "toe"), w, h);

  // --- body scale: cm per px from athlete height ---------------------------
  // person pixel height = (lowest valid ankle y - highest valid shoulder y) * 1.18
  const lShS = pxSeries(frames, LM.lSh, w, h);
  const rShS = pxSeries(frames, LM.rSh, w, h);
  const lHipS = pxSeries(frames, LM.lHip, w, h);
  const rHipS = pxSeries(frames, LM.rHip, w, h);
  const spanAt = (i: number): number => {
    const ankleYs: number[] = [];
    if (left.valid[i]) ankleYs.push(left.pts[i].y);
    if (right.valid[i]) ankleYs.push(right.pts[i].y);
    const shYs: number[] = [];
    if ((frames[i].p[LM.lSh]?.[2] ?? 0) >= 0.5) shYs.push(lShS.pts[i].y);
    if ((frames[i].p[LM.rSh]?.[2] ?? 0) >= 0.5) shYs.push(rShS.pts[i].y);
    if (!ankleYs.length || !shYs.length) return 0;
    return (Math.max(...ankleYs) - Math.min(...shYs)) * 1.18;
  };
  let bodyPx = 0;
  for (let i = Math.max(0, c - 3); i <= Math.min(n - 1, c + 3); i++) {
    bodyPx = Math.max(bodyPx, spanAt(i));
  }
  if (bodyPx <= 0) {
    // fall back to the largest span anywhere in the clip
    for (let i = 0; i < n; i++) bodyPx = Math.max(bodyPx, spanAt(i));
  }
  const cmPerPx = bodyPx > 0 ? heightCm / bodyPx : 0;

  // --- cue values ----------------------------------------------------------
  // backswing: min knee angle during the backswing window
  let backswing: number | null = null;
  {
    const [a, b] = phaseBounds.backswing;
    const vals = kneeAngles.slice(a, b + 1);
    const m = vals.length ? Math.min(...vals) : null;
    backswing = m !== null && Number.isFinite(m) ? round(m, 1) : null;
  }

  // kneevel: max |d(kneeAngle)/dt| over [-0.15, 0] s before contact
  let kneevel: number | null = null;
  {
    const from = clamp(c - Math.round(0.15 * fps), 0, n - 1);
    let best = 0;
    let seen = false;
    for (let i = from; i < c; i++) {
      const d = Math.abs(kneeAngles[i + 1] - kneeAngles[i]) * fps;
      if (Number.isFinite(d)) {
        seen = true;
        if (d > best) best = d;
      }
    }
    kneevel = seen ? round(best, 0) : null;
  }

  // ankle lock at contact: toes-down angle (image y is down, so positive = toes down)
  let ankle: number | null = null;
  {
    const toe = kToe.pts[c];
    const ank = kAnk.pts[c];
    const dx = Math.abs(toe.x - ank.x);
    const dy = toe.y - ank.y;
    if (dx > 1e-6 || Math.abs(dy) > 1e-6) {
      ankle = round((Math.atan2(dy, dx) * 180) / Math.PI, 1);
    }
  }

  // kick direction: mean kick-foot velocity over [0.07, 0.3] s after contact
  const kickDir = meanVelocity(kick.pts, at(0.07), at(0.3) + 1, fps);

  // approach: angle between mean COM velocity (approach window) and kick dir
  const comPts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    comPts.push({
      x: (lShS.pts[i].x + rShS.pts[i].x + lHipS.pts[i].x + rHipS.pts[i].x) / 4,
      y: (lShS.pts[i].y + rShS.pts[i].y + lHipS.pts[i].y + rHipS.pts[i].y) / 4,
    });
  }
  let approach: number | null = null;
  {
    const comVel = meanVelocity(comPts, phaseBounds.approach[0], phaseBounds.approach[1], fps);
    // a real run-up moves the body: below ~0.35 m/s the COM is noise around a
    // standing/juggling player and the angle is meaningless — report N/A
    // instead of a random direction.
    const comMs = comVel ? (Math.hypot(comVel.x, comVel.y) * cmPerPx) / 100 : 0;
    if (comVel && kickDir && comMs >= 0.35) {
      const a = angleBetween(comVel, kickDir);
      approach = a !== null ? round(a, 1) : null;
    }
  }

  // follow: angle between mean kick-foot velocity (follow window) and kick dir
  let follow: number | null = null;
  {
    const footVel = meanVelocity(kick.pts, phaseBounds.follow[0], phaseBounds.follow[1], fps);
    if (footVel && kickDir) {
      const a = angleBetween(footVel, kickDir);
      follow = a !== null ? round(a, 1) : null;
    }
  }

  // plant: distance (cm) between plant ankle at contact and the ball position.
  // With a measured launch this is the ball's position AT the strike frame
  // (the launch fit reports it — works for still AND moving balls: place
  // kicks, volleys, juggles); the last-resort fallback is the kick toe ~0.15 s
  // before contact (the ball sits still there in a place kick).
  let plantCm: number | null = null;
  let ballProxy: [number, number] | null = null;
  const measPos = input.ballMeasured?.ballPosAtContact ?? null;
  if (measPos) {
    ballProxy = [round(measPos[0], 4), round(measPos[1], 4)];
    const d = dist(plant.pts[c], { x: measPos[0] * w, y: measPos[1] * h });
    if (cmPerPx > 0) plantCm = round(d * cmPerPx, 1);
  } else {
    const proxyFrame = clamp(c - Math.round(0.15 * fps), 0, n - 1);
    const proxyPx = kToe.pts[proxyFrame];
    ballProxy = [round(proxyPx.x / w, 4), round(proxyPx.y / h, 4)];
    const d = dist(plant.pts[c], proxyPx);
    if (cmPerPx > 0) plantCm = round(d * cmPerPx, 1);
  }

  // --- metric scoring ------------------------------------------------------
  const valueFor: Record<string, number | null> = {
    approach,
    plant: plantCm,
    backswing,
    kneevel,
    ankle,
    follow,
  };

  const metrics: Metric[] = CUES.map((cue) => {
    const value = valueFor[cue.id] ?? null;
    const score = rangeScore(value, cue.range[0], cue.range[1]);
    return {
      id: cue.id,
      name: cue.label,
      unit: cue.unit,
      value,
      score: score !== null ? Math.round(score) : null,
      verdict: verdictFor(score !== null ? Math.round(score) : null),
      cue_en: cue.cueEn,
      cue_ar: cue.cueAr,
    };
  });

  const cueScore = (id: string): number | null =>
    metrics.find((m) => m.id === id)?.score ?? null;
  const availableScores = metrics.map((m) => m.score).filter((s): s is number => s !== null);
  const biomechScore = availableScores.length
    ? Math.round(availableScores.reduce((a, b) => a + b, 0) / availableScores.length)
    : 0;

  // final score: remote VLM technique blend when provided, else biomech
  const score =
    typeof input.techniqueScore === "number"
      ? Math.round(0.55 * input.techniqueScore + 0.45 * biomechScore)
      : biomechScore;

  // --- ball ---------------------------------------------------------------
  // MEASURED (on-device ball pass / remote engine): est:false, no proxy math.
  // Estimate fallback, in priority order:
  //   a) WORLD-landmark kick-ankle speed (true meters — immune to px jitter
  //      and cm/px calibration drift; the 2D-px estimate read 3-4x too high
  //      on small-in-frame players because one tracker jump is hundreds of px):
  //      speed_kmh = robustPeak_ms * 1.12 * 3.6, clamped [3, 140]. The robust
  //      peak = median of the (up to) 3 fastest samples in the contact window,
  //      so a single noisy spike cannot invent speed.
  //   b) legacy 2D-px peak (only when no usable world series exists).
  let ball: BallEst = { speed_kmh: null, launch_deg: null, est: true };
  const measured = input.ballMeasured ?? null;
  if (measured && measured.speed_kmh !== null) {
    ball = {
      speed_kmh: measured.speed_kmh,
      launch_deg: measured.launch_deg,
      est: false,
      proxy: ballProxy,
    };
  } else {
    const tC = c / fps; // contact time in seconds
    const wAnkIdx = kicker === "right" ? LM.rAnk : LM.lAnk;
    const wf = input.worldFrames ?? [];
    const wSpd: { ms: number; vx: number; vy: number; t: number }[] = [];
    for (let i = 1; i < wf.length; i++) {
      const a = wf[i - 1];
      const b = wf[i];
      const dt = b.t - a.t;
      if (dt <= 0.001 || dt > 0.25) continue;
      if (b.t < tC - 0.12 || b.t > tC + 0.12) continue;
      const pa = a.p[wAnkIdx];
      const pb = b.p[wAnkIdx];
      if (!pa || !pb) continue;
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const dz = pb[2] - pa[2];
      wSpd.push({ ms: Math.hypot(dx, dy, dz) / dt, vx: dx / dt, vy: dy / dt, t: b.t });
    }
    let speedKmh: number | null = null;
    let launch: number | null = null;
    if (wSpd.length >= 2) {
      // physical cap: no human foot exceeds ~11 m/s (elite instep ~10.5) —
      // single-frame world-landmark teleports are clipped out of existence.
      const capped = wSpd.map((s) => ({ ...s, ms: Math.min(s.ms, 11) }));
      // window MEDIAN of the capped speeds: a swing ramp occupies most of
      // the window, while jitter spikes are a minority — the median follows
      // the true foot, never a 2-3 frame tracker blip.
      capped.sort((x, y) => x.ms - y.ms);
      const med = capped[Math.floor(capped.length / 2)].ms;
      const kmhRaw = med * 1.12 * 3.6;
      speedKmh = kmhRaw >= 3 && kmhRaw <= 140 ? round(kmhRaw, 1) : null;
      // launch direction from the fastest CAPPED segment (MediaPipe world y
      // points DOWN, hence the sign flip)
      const seg = capped[capped.length - 1];
      if (Math.hypot(seg.vx, seg.vy) > 1e-6) {
        launch = clamp(round((Math.atan2(-seg.vy, seg.vx) * 180) / Math.PI, 0), -45, 90);
      }
    } else if (cmPerPx > 0) {
      const from = clamp(c - Math.round(0.1 * fps), 0, smVel.length - 1);
      const to = clamp(c + Math.round(0.1 * fps), from, smVel.length - 1);
      let peak = 0;
      let peakI = from;
      for (let i = from; i <= to; i++) {
        if (smVel[i] > peak) {
          peak = smVel[i];
          peakI = i;
        }
      }
      const peakMs = (peak * cmPerPx) / 100; // px/s -> cm/s -> m/s
      const kmhRaw = peakMs * 1.12 * 3.6;
      speedKmh = kmhRaw >= 3 && kmhRaw <= 140 ? round(kmhRaw, 1) : null;
      const li = Math.min(peakI, kick.pts.length - 2);
      if (li >= 0 && kickDir) {
        const vx = kick.pts[li + 1].x - kick.pts[li].x;
        const vy = kick.pts[li + 1].y - kick.pts[li].y;
        if (Math.hypot(vx, vy) > 1e-6) {
          launch = clamp(round((Math.atan2(-vy, vx) * 180) / Math.PI, 0), -45, 90);
        }
      }
    }
    ball = { speed_kmh: speedKmh, launch_deg: launch, est: true, proxy: ballProxy };
  }

  // --- FIFA attributes (missing cue score counts 50) ------------------------
  const attrOf = (id: string): number => {
    const s = cueScore(id);
    return s !== null ? s : 50;
  };
  const attrs: Attrs = {
    PACE: clamp(Math.round(attrOf("kneevel")), 0, 100),
    POWER: (() => {
      const bs = attrOf("backswing");
      if (ball.speed_kmh !== null) {
        const ballSpeedScore = clamp(((ball.speed_kmh - 25) / 70) * 100, 5, 100);
        return clamp(Math.round((bs + ballSpeedScore) / 2), 0, 100);
      }
      return bs;
    })(),
    TECHNIQUE: clamp(Math.round((attrOf("plant") + attrOf("ankle")) / 2), 0, 100),
    BALANCE: attrOf("follow"),
    AGILITY: attrOf("approach"),
  };

  // --- one thing to fix -----------------------------------------------------
  const worst = metrics
    .filter((m) => m.value !== null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];
  const oneThing = worst
    ? {
        cueId: worst.id,
        text: `Your weakest measured skill: ${worst.name} (${worst.value} ${worst.unit}). ${worst.cue_en}`,
      }
    : null;

  const warnings = softQa({ fps, durSec, blurVar: qa.blurVar, brightness: qa.brightness });

  return {
    engine,
    kicker,
    contactFrame: c,
    contactSrc,
    fps,
    width,
    height,
    durSec,
    phaseBounds,
    metrics,
    biomechScore,
    score,
    ball,
    attrs,
    ballProxy,
    kneeAngles,
    warnings,
    oneThing,
    frames,
    worldFrames: input.worldFrames ?? [],
  };
}

/* ------------------------------------------------------------------ */
/* Storage down-sampling                                               */
/* ------------------------------------------------------------------ */

function roundFrame(f: Frame): Frame {
  return {
    t: Math.round(f.t * 1000) / 1000,
    p: f.p.map((pt) => pt.map((v) => Math.round(v * 10000) / 10000)),
  };
}

/** Downsample a keypoint series to <= `maxFps` for storage (coords 4 dp). */
export function downsampleFrames(frames: Frame[], fps: number, maxFps = 15): Frame[] {
  if (frames.length <= 1) return frames.map(roundFrame);
  const step = Math.max(1, Math.ceil(fps / maxFps));
  const out: Frame[] = [];
  for (let i = 0; i < frames.length; i += step) out.push(roundFrame(frames[i]));
  return out;
}

/* ------------------------------------------------------------------ */
/* Session aggregation                                                 */
/* ------------------------------------------------------------------ */

export interface AggregationItem {
  score: number | null;
  ball: BallEst | null;
  attrs: Attrs | null;
  metrics: Metric[];
}

export interface SessionAggregates {
  overall: number | null;
  consistency: number | null;
  attrs: Attrs | null;
  ballBestKmh: number | null;
  oneThing: string | null;
}

/** Which phase a frame index falls into — exported for timelines. */
export { phaseAt } from "@/lib/analysis/draw";

/**
 * Knee-angle series (degrees) of the kicking leg across frames — used by the
 * overlay arc and recomputed for stored (review) analyses.
 */
export function kneeAngleSeries(frames: Frame[], kicker: Side, w: number, h: number): number[] {
  const hipIdx = kicker === "right" ? LM.rHip : LM.lHip;
  const kneeIdx = kicker === "right" ? LM.rKnee : LM.lKnee;
  const ankIdx = kicker === "right" ? LM.rAnk : LM.lAnk;
  const hip = pxSeries(frames, hipIdx, w, h).pts;
  const knee = pxSeries(frames, kneeIdx, w, h).pts;
  const ank = pxSeries(frames, ankIdx, w, h).pts;
  const out: number[] = [];
  for (let i = 0; i < frames.length; i++) out.push(jointAngle(hip[i], knee[i], ank[i]));
  return out;
}

/** Derive the "one thing to fix" from a metric list (worst measured cue). */
export function oneThingFromMetrics(
  metrics: Metric[],
): { cueId: string; text: string } | null {
  const worst = metrics
    .filter((m) => m.value !== null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];
  if (!worst) return null;
  return {
    cueId: worst.id,
    text: `Your weakest measured skill: ${worst.name} (${worst.value} ${worst.unit}). ${worst.cue_en}`,
  };
}

/**
 * Session HQ aggregation:
 *  - overall = round(mean clip scores)
 *  - consistency = round(clamp(100 - 2.5 * stdev, 0, 100)), null when 1 clip
 *  - attrs = per-key mean
 *  - ballBestKmh = max ball estimate
 *  - oneThing = the single worst cue across clips (or engine mistake upstream)
 */
export function aggregateSession(items: AggregationItem[]): SessionAggregates {
  const scores = items.map((i) => i.score).filter((s): s is number => s !== null);
  const overall = scores.length ? Math.round((mean(scores) as number)) : null;
  const sd = stdev(scores);
  const consistency = sd !== null ? Math.round(clamp(100 - 2.5 * sd, 0, 100)) : null;

  const attrRows = items.map((i) => i.attrs).filter((a): a is Attrs => a !== null);
  let attrs: Attrs | null = null;
  if (attrRows.length) {
    const keys: (keyof Attrs)[] = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"];
    attrs = {} as Attrs;
    for (const k of keys) {
      attrs[k] = Math.round((mean(attrRows.map((a) => a[k])) as number) || 0);
    }
  }

  const balls = items
    .map((i) => i.ball?.speed_kmh)
    .filter((b): b is number => typeof b === "number" && Number.isFinite(b));
  const ballBestKmh = balls.length ? Math.max(...balls) : null;

  // worst cue across clips by score (value must be measured)
  let worst: { name: string; value: number; unit: string; score: number; cue_en: string } | null =
    null;
  for (const item of items) {
    for (const m of item.metrics ?? []) {
      if (m.value === null || m.score === null) continue;
      if (!worst || m.score < worst.score) {
        worst = { name: m.name, value: m.value, unit: m.unit, score: m.score, cue_en: m.cue_en };
      }
    }
  }
  const oneThing = worst
    ? `Your weakest measured skill: ${worst.name} (${worst.value} ${worst.unit}). ${worst.cue_en}`
    : null;

  return { overall, consistency, attrs, ballBestKmh, oneThing };
}
