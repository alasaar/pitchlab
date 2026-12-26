/**
 * Converts a stored (down-sampled) analysis into the viewer format used by
 * OverlayPlayer. Stored analyses reference the ORIGINAL frame indices; the
 * stored keypoints are down-sampled to <=15 fps, so frame indices (contact,
 * phase bounds) are scaled by the down-sampling step k = origFps / storedFps.
 */

import { kneeAngleSeries, oneThingFromMetrics } from "@/lib/analysis/biomech";
import type { ClipAnalysis, StoredAnalysis } from "@/lib/types";

export interface ReviewClipMeta {
  fps: number;
  width: number;
  height: number;
  durSec: number;
}

/** Stored fps of the down-sampled series, derived from frame timestamps. */
function storedFps(frames: { t: number }[]): number {
  if (frames.length >= 2) {
    const dt = frames[frames.length - 1].t - frames[0].t;
    if (dt > 0.01) return (frames.length - 1) / dt;
  }
  return 15;
}

export function storedToViewer(a: StoredAnalysis, clip: ReviewClipMeta): ClipAnalysis {
  const sFps = storedFps(a.keypoints);
  const k = sFps > 0 ? clip.fps / sFps : 1;
  const scale = (i: number) => Math.max(0, Math.round(i / (k || 1)));
  const scaleWin = (w: [number, number]): [number, number] => [scale(w[0]), scale(w[1])];

  return {
    engine: a.engine,
    kicker: a.kicker,
    contactFrame: scale(a.contactFrame),
    contactSrc: a.contactSrc === "ball" || a.contactSrc === "engine" ? a.contactSrc : "foot-speed",
    fps: sFps,
    width: clip.width || 720,
    height: clip.height || 1280,
    durSec: clip.durSec,
    phaseBounds: {
      approach: scaleWin(a.phaseBounds.approach),
      plant: scaleWin(a.phaseBounds.plant),
      backswing: scaleWin(a.phaseBounds.backswing),
      contact: scaleWin(a.phaseBounds.contact),
      follow: scaleWin(a.phaseBounds.follow),
    },
    metrics: a.metrics,
    biomechScore: a.biomechScore ?? 0,
    score: a.score ?? 0,
    ball: a.ball,
    attrs: a.attrs ?? { PACE: 50, POWER: 50, TECHNIQUE: 50, BALANCE: 50, AGILITY: 50 },
    ballProxy: a.ball.proxy ?? null,
    kneeAngles: kneeAngleSeries(
      a.keypoints,
      a.kicker,
      clip.width || 720,
      clip.height || 1280,
    ),
    warnings: [],
    oneThing: oneThingFromMetrics(a.metrics),
    frames: a.keypoints,
    worldFrames: a.worldKeypoints,
  };
}
