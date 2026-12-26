/**
 * TRUE-3D metrics from MediaPipe world landmarks (the 3D Lab's right panel).
 *
 * World landmarks are hip-centered, in meters, with x right, y DOWN and z
 * toward the camera flipped (MediaPipe convention). Angles and speeds are
 * invariant to those axis flips, so the metric functions below work on the
 * raw coordinates. The RENDERER (components/motion3d) applies the orientation
 * fix documented there; these functions stay in raw landmark space.
 *
 * Everything here is real computation on stored worldKeypoints — no sim.
 */

import { LM, type Frame, type Side } from "@/lib/types";
import { clamp, round } from "@/lib/utils";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Raw world point of a landmark (p entries are [x, y, z] — see types.ts). */
export function worldPoint(frame: Frame, idx: number): Vec3 | null {
  const p = frame.p[idx];
  if (!p || p.length < 3) return null;
  return { x: p[0], y: p[1], z: p[2] };
}

/** Stored fps of a down-sampled series, derived from frame timestamps. */
export function storedSeriesFps(frames: { t: number }[]): number {
  if (frames.length >= 2) {
    const dt = frames[frames.length - 1].t - frames[0].t;
    if (dt > 0.01) return (frames.length - 1) / dt;
  }
  return 15;
}

/** Map an original-fps frame index onto the stored (down-sampled) series.
 *  Time-based nearest match: the stored series may have holes where no person
 *  was detected (frames are dropped at extraction), so a uniform-fps index
 *  scale would drift across the gaps. */
export function storedIndex(origIdx: number, origFps: number, frames: { t: number }[]): number {
  if (!frames.length) return 0;
  const t = origIdx / (origFps || 30);
  let best = 0;
  let bestErr = Infinity;
  for (let i = 0; i < frames.length; i++) {
    const err = Math.abs(frames[i].t - t);
    if (err < bestErr) {
      bestErr = err;
      best = i;
      if (err < 1e-4) break;
    } else if (frames[i].t > t) {
      break; // sorted by t — no closer frame ahead
    }
  }
  return clamp(best, 0, frames.length - 1);
}

export interface KickIndices {
  hip: number;
  knee: number;
  ank: number;
  toe: number;
}

export function kickIndices3d(kicker: Side): KickIndices {
  return kicker === "right"
    ? { hip: LM.rHip, knee: LM.rKnee, ank: LM.rAnk, toe: LM.rToe }
    : { hip: LM.lHip, knee: LM.lKnee, ank: LM.lAnk, toe: LM.lToe };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function norm(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

/** Interior angle at point b for the joint a-b-c, in degrees (3D). */
export function angleAt3d(a: Vec3, b: Vec3, c: Vec3): number {
  const u = sub(a, b);
  const v = sub(c, b);
  const nu = norm(u);
  const nv = norm(v);
  if (nu < 1e-9 || nv < 1e-9) return 180;
  const cos = clamp((u.x * v.x + u.y * v.y + u.z * v.z) / (nu * nv), -1, 1);
  return round((Math.acos(cos) * 180) / Math.PI, 1);
}

export interface Metrics3D {
  /** knee angle (hip-knee-ankle) at contact, degrees */
  kneeAngle3d: number | null;
  /** hip flexion: torso (hip->shoulder) vs thigh (hip->knee) at contact, degrees */
  hipFlexion3d: number | null;
  /** peak kick-foot speed around contact, m/s */
  footSpeedMs: number | null;
  /** peak kick-foot speed around contact, km/h */
  footSpeedKmh: number | null;
  /** the 2D-projected knee angle at contact for the 3D-vs-2D chips, degrees */
  kneeAngle2d: number | null;
  contactT: number | null;
}

/** The 2D knee angle at a frame (normalized coords — aspect-projected). */
function kneeAngle2dAt(frame: Frame, idx: KickIndices): number | null {
  const hip = frame.p[idx.hip];
  const knee = frame.p[idx.knee];
  const ank = frame.p[idx.ank];
  if (!hip || !knee || !ank) return null;
  const u = { x: hip[0] - knee[0], y: hip[1] - knee[1] };
  const v = { x: ank[0] - knee[0], y: ank[1] - knee[1] };
  const nu = Math.hypot(u.x, u.y);
  const nv = Math.hypot(v.x, v.y);
  if (nu < 1e-9 || nv < 1e-9) return null;
  const cos = clamp((u.x * v.x + u.y * v.y) / (nu * nv), -1, 1);
  return round((Math.acos(cos) * 180) / Math.PI, 1);
}

/**
 * Compute the 3D Lab metric set.
 * @param worldFrames stored world landmark series (down-sampled)
 * @param keypoints  stored 2D landmark series (for the 2D comparison chip)
 * @param kicker     kicking side
 * @param contactFrame ORIGINAL-fps contact index (analysis.contactFrame)
 * @param origFps    the clip's original fps
 */
export function computeMetrics3d(
  worldFrames: Frame[],
  keypoints: Frame[],
  kicker: Side,
  contactFrame: number,
  origFps: number,
): Metrics3D {
  const empty: Metrics3D = {
    kneeAngle3d: null,
    hipFlexion3d: null,
    footSpeedMs: null,
    footSpeedKmh: null,
    kneeAngle2d: null,
    contactT: null,
  };
  if (worldFrames.length < 2) return empty;

  const idx = kickIndices3d(kicker);
  const cIdx = storedIndex(contactFrame, origFps, worldFrames);
  const contact = worldFrames[cIdx];
  const contactT = contact?.t ?? null;

  // --- 3D knee angle at contact ------------------------------------------
  let kneeAngle3d: number | null = null;
  let hipFlexion3d: number | null = null;
  if (contact) {
    const hip = worldPoint(contact, idx.hip);
    const knee = worldPoint(contact, idx.knee);
    const ank = worldPoint(contact, idx.ank);
    const sh = worldPoint(contact, kicker === "right" ? LM.lSh : LM.rSh);
    if (hip && knee && ank) kneeAngle3d = angleAt3d(hip, knee, ank);
    if (hip && knee && sh) hipFlexion3d = angleAt3d(sh, hip, knee);
  }

  // --- peak kick-foot speed over [contact-0.1, contact+0.1] s -------------
  let footSpeedMs: number | null = null;
  if (contactT !== null) {
    let peak = 0;
    for (let i = 1; i < worldFrames.length; i++) {
      const a = worldFrames[i - 1];
      const b = worldFrames[i];
      if (b.t < contactT - 0.12 || b.t > contactT + 0.12) continue;
      const pa = worldPoint(a, idx.ank);
      const pb = worldPoint(b, idx.ank);
      if (!pa || !pb) continue;
      const dt = b.t - a.t;
      if (dt <= 0) continue;
      const v = norm(sub(pb, pa)) / dt;
      if (v > peak) peak = v;
    }
    if (peak > 0) {
      // sanity band: world-landmark noise spikes beyond ~40 m/s are rejected
      footSpeedMs = peak > 40 ? null : round(peak, 2);
    }
  }

  // --- 2D knee angle at contact for the comparison chips ------------------
  let kneeAngle2d: number | null = null;
  if (keypoints.length) {
    const kIdx = storedIndex(contactFrame, origFps, keypoints);
    const kFrame = keypoints[Math.min(kIdx, keypoints.length - 1)];
    if (kFrame) kneeAngle2d = kneeAngle2dAt(kFrame, idx);
  }

  return {
    kneeAngle3d,
    hipFlexion3d,
    footSpeedMs,
    footSpeedKmh: footSpeedMs !== null ? round(footSpeedMs * 3.6, 1) : null,
    kneeAngle2d,
    contactT,
  };
}

/* ------------------------------------------------------------------ */
/* Renderer helpers — orientation fix happens here, once               */
/* ------------------------------------------------------------------ */

/**
 * Map a raw MediaPipe world landmark into the 3D Lab scene.
 *
 * MediaPipe world landmarks: hip-centered origin, meters, x pointing right
 * from the camera's view, y pointing DOWN, z pointing toward the camera with
 * the sign flipped (smaller/negative z = closer to the camera).
 *
 * Choice (documented per spec): scene.x = +x (right stays right), scene.y = -y
 * (up), scene.z = -z (larger z = farther from the camera). This yields a
 * right-handed scene where the figure stands on y=0 and, for a normally
 * filmed side-on clip, faces roughly -z — the "Front" camera looks at them
 * from +z, the "Side" camera from +x, consistently for every clip.
 *
 * After the axis flip the whole figure is shifted so the lowest ankle across
 * the entire series sits at y = 0 (the ground).
 */
export function makeSceneMapper(worldFrames: Frame[]): (p: Vec3) => Vec3 {
  // ground = lowest ankle across the series, after the y flip (lowest = min -y)
  let minY = Infinity;
  for (const f of worldFrames) {
    for (const i of [LM.lAnk, LM.rAnk]) {
      const p = worldPoint(f, i);
      if (!p) continue;
      minY = Math.min(minY, -p.y);
    }
  }
  const lift = Number.isFinite(minY) ? -minY : 0;
  return (p: Vec3): Vec3 => ({ x: p.x, y: -p.y + lift, z: -p.z });
}

/** Scene-space point for a landmark in a frame (null when missing). */
export function scenePoint(frame: Frame, idx: number, map: (p: Vec3) => Vec3): Vec3 | null {
  const raw = worldPoint(frame, idx);
  return raw ? map(raw) : null;
}

/** Connections drawn in the 3D Lab (torso, arms, legs, feet; face dots skipped). */
export const CONNECTIONS_3D: [number, number][] = [
  [11, 12], // shoulders
  [11, 23],
  [12, 24], // torso sides
  [23, 24], // hips
  [11, 13],
  [13, 15], // left arm
  [12, 14],
  [14, 16], // right arm
  [23, 25],
  [25, 27], // left leg
  [24, 26],
  [26, 28], // right leg
  [27, 29],
  [29, 31],
  [27, 31], // left foot
  [28, 30],
  [30, 32],
  [28, 32], // right foot
];
