/**
 * Map the measured 2D ball track into the 3D Lab scene (side-plane projection).
 *
 * The ball track is in image space; the world-landmark scene is hip-relative
 * per frame. The honest reconstruction places the arc on the z=0 side plane:
 *   x = (ball.x - playerHipX) * widthPx  * cmPerPx / 100   (meters)
 *   y = (groundY - ball.y)   * heightPx * cmPerPx / 100    (meters above ground)
 * where playerHipX comes from the stored 2D keypoints at the same timestamp
 * and groundY is the lowest ankle across the clip. Labeled in the UI as a
 * side-plane projection of the measured track — no invented depth.
 */

import { LM, type Frame, type OnDeviceVision } from "@/lib/types";

export interface BallArc3D {
  /** scene-space arc points [x, y, z] */
  points: [number, number, number][];
  /** timestamps aligned with `points` (stored-series seconds) */
  ts: number[];
  /** projected landing point on the ground (for the marker ring) */
  landing: [number, number, number] | null;
  /** measured launch values for the HUD chips */
  speedKmh: number | null;
  launchDeg: number | null;
  carryM: number | null;
}

function hipXAt(keypoints: Frame[], t: number): number | null {
  // nearest stored 2D frame by timestamp
  let best: Frame | null = null;
  let bestD = Infinity;
  for (const f of keypoints) {
    const d = Math.abs(f.t - t);
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  if (!best || bestD > 0.4) return null;
  const lh = best.p[LM.lHip];
  const rh = best.p[LM.rHip];
  if (!lh || !rh) return null;
  return (lh[0] + rh[0]) / 2;
}

export function mapBallTrackToScene(
  onDevice: OnDeviceVision,
  keypoints: Frame[],
  width: number,
  height: number,
): BallArc3D | null {
  const meta = onDevice.meta ?? {};
  const cmPerPx = typeof meta.cm_per_px === "number" ? meta.cm_per_px : 0;
  if (!cmPerPx || !keypoints.length) return null;

  const track =
    onDevice.ball && onDevice.ball.edge && onDevice.ball.edge.length
      ? onDevice.ball.edge
      : (onDevice.ball?.track ?? onDevice.ball_track);
  if (!track || track.length < 3) return null;

  // ground line: lowest (max-y) ankle across the stored 2D frames
  let groundY = 0;
  let seen = false;
  for (const f of keypoints) {
    for (const i of [LM.lAnk, LM.rAnk]) {
      const p = f.p[i];
      if (p && (p[2] ?? 0) >= 0.4 && p[1] > groundY) {
        groundY = p[1];
        seen = true;
      }
    }
  }
  if (!seen) return null;

  const mPerPx = cmPerPx / 100;

  const points: [number, number, number][] = [];
  const ts: number[] = [];
  for (const p of track) {
    const hipX = hipXAt(keypoints, p.t);
    if (hipX === null) continue;
    // p.x / hipX / groundY are normalized [0,1]; scale per axis into meters
    const x = (p.x - hipX) * (width || 1) * mPerPx;
    const y = Math.max(0.035, (groundY - p.y) * (height || 1) * mPerPx);
    points.push([x, y, 0]);
    ts.push(p.t);
  }
  if (points.length < 3) return null;

  // landing: last arc point that descends after the peak, else the end
  let landing: [number, number, number] | null = null;
  let peakI = 0;
  for (let i = 1; i < points.length; i++) if (points[i][1] > points[peakI][1]) peakI = i;
  for (let i = points.length - 1; i > peakI; i--) {
    if (points[i][1] <= points[i - 1][1] + 1e-6) {
      landing = [points[i][0], 0.001, 0];
      break;
    }
  }

  return {
    points,
    ts,
    landing,
    speedKmh: onDevice.ball?.launch.speed_kmh ?? null,
    launchDeg: onDevice.ball?.launch.launch_deg ?? null,
    carryM: onDevice.ball?.launch.carry_m ?? null,
  };
}

/** Interpolate the arc at a stored-series timestamp (null outside the arc). */
export function arcAtTime(arc: BallArc3D, t: number): [number, number, number] | null {
  const { ts, points } = arc;
  if (!ts.length) return null;
  if (t < ts[0] || t > ts[ts.length - 1]) return null;
  for (let i = 1; i < ts.length; i++) {
    if (t >= ts[i - 1] && t <= ts[i]) {
      const a = ts[i] - ts[i - 1] < 1e-6 ? 0 : (t - ts[i - 1]) / (ts[i] - ts[i - 1]);
      const pa = points[i - 1];
      const pb = points[i];
      return [
        pa[0] + (pb[0] - pa[0]) * a,
        pa[1] + (pb[1] - pa[1]) * a,
        pa[2] + (pb[2] - pa[2]) * a,
      ];
    }
  }
  return points[points.length - 1];
}
