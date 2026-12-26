/**
 * PitchLab 3 — real SAM 3.1 segmentation pipeline (client).
 *
 * After an on-device analysis, the Kick Lab posts the clip to the configured
 * Advanced Engine (SAM 3.1 stage) through the /api/engines/advanced/call
 * proxy (multipart passthrough, down-sampled timestamps so a CPU worker is
 * not drowned). The returned frames + ball track live in
 * Analysis.vision.sam3 (historical field name), and the overlay renderer
 * upgrades the SIM mask / follow-cam / ball ghost to real data.
 *
 * The RLE decoder supports both COCO shapes — {"size":[h,w],"counts":[...]}
 * (uncompressed) and {"size":[h,w],"counts":"..."} (pycocotools char coding) —
 * and returns null on anything else, in which case the renderer falls back to
 * the real bounding box (still SAM 3.1 data, just not pixel-precise).
 */

import { engineFetchHeaders } from "@/lib/engines";
import type {
  ClipAnalysis,
  EngineConfig,
  Frame,
  OnDeviceVision,
  Sam3SegmentData,
} from "@/lib/types";
import { asOnDevice, asSam3Segment } from "@/lib/types";

/** Evenly down-sampled frame timestamps for the worker (<= 60 samples). */
export function segmentTimestamps(frames: Frame[], max = 60): number[] {
  if (!frames.length) return [];
  const stride = Math.max(1, Math.ceil(frames.length / max));
  const ts: number[] = [];
  for (let i = 0; i < frames.length; i += stride) ts.push(Number(frames[i].t.toFixed(3)));
  const lastT = Number(frames[frames.length - 1].t.toFixed(3));
  if (ts[ts.length - 1] !== lastT) ts.push(lastT);
  return ts;
}

/** POST the clip to the configured Advanced Engine (SAM 3.1 stage) via the
 *  server proxy. The SAME unified Space also serves /pose (SAM 3D Body). */
export async function runSam3Segment(
  file: File,
  frames: Frame[],
  cfg: EngineConfig,
): Promise<Sam3SegmentData> {
  const form = new FormData();
  form.append("endpoint", cfg.endpoint);
  form.append("path", "/segment");
  form.append("timestamps", JSON.stringify(segmentTimestamps(frames)));
  form.append("video", file, file.name || "kick.mp4");

  const res = await fetch("/api/engines/advanced/call", {
    method: "POST",
    headers: engineFetchHeaders(cfg),
    body: form,
  });
  const data = (await res.json().catch(() => null)) as
    | (Sam3SegmentData & { frames?: unknown; error?: string })
    | null;
  if (!res.ok || !data || typeof data !== "object") {
    throw new Error((data as { error?: string } | null)?.error ?? `Advanced Engine responded ${res.status}`);
  }
  if (!Array.isArray(data.frames) || data.frames.length === 0) {
    throw new Error((data as { error?: string }).error ?? "Advanced Engine returned no frames");
  }
  return data;
}

/** Extract the stored segment data from an analysis (null when absent). */
export function getSam3(analysis: Pick<ClipAnalysis, "vision">): Sam3SegmentData | null {
  if (!analysis.vision) return null;
  return asSam3Segment((analysis.vision as Record<string, unknown>).sam3);
}

/** Extract the stored ON-DEVICE real vision data (null when absent). */
export function getOnDevice(analysis: Pick<ClipAnalysis, "vision">): OnDeviceVision | null {
  if (!analysis.vision) return null;
  return asOnDevice((analysis.vision as Record<string, unknown>).ondevice);
}

/** A dense time-series point on any real ball track. */
export interface TrackPoint {
  t: number;
  x: number;
  y: number;
  r?: number;
}

/**
 * Interpolate a track at time `t` (seconds). Returns null when `t` sits
 * before the first sample, after the last, or in a gap wider than 0.35 s.
 */
export function trackAtTime(track: TrackPoint[], t: number): { x: number; y: number; r: number } | null {
  if (!track.length) return null;
  if (t < track[0].t - 0.02) return null;
  if (t > track[track.length - 1].t + 0.02) return null;
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    if (t >= a.t && t <= b.t) {
      if (b.t - a.t > 0.35) return null; // track gap: no fake interpolation
      const alpha = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return {
        x: a.x + (b.x - a.x) * alpha,
        y: a.y + (b.y - a.y) * alpha,
        r: a.r ?? 0.02,
      };
    }
  }
  const last = track[track.length - 1];
  return { x: last.x, y: last.y, r: last.r ?? 0.02 };
}

export interface DecodedMask {
  data: Uint8Array;
  w: number;
  h: number;
}

/** Nearest-neighbor resample so the mask matches the canvas size. */
function resampleMask(mask: Uint8Array, mw: number, mh: number, w: number, h: number): DecodedMask {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(mh - 1, Math.floor((y * mh) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(mw - 1, Math.floor((x * mw) / w));
      out[y * w + x] = mask[sy * mw + sx];
    }
  }
  return { data: out, w, h };
}

/** pycocotools rleFrString: char-coded LEB128-ish counts -> run lengths. */
function decodeCharCounts(s: string): number[] | null {
  try {
    const out: number[] = [];
    let p = 0;
    while (p < s.length) {
      let x = 0;
      let k = 0;
      let more = true;
      while (more) {
        if (p >= s.length) return null;
        const c = s.charCodeAt(p) - 48;
        x |= (c & 0x1f) << (5 * k);
        more = (c & 0x20) !== 0;
        p += 1;
        k += 1;
        if (!more && c & 0x10) x |= -1 << (5 * k);
      }
      if (out.length > 2) x += out[out.length - 2];
      if (!Number.isFinite(x)) return null;
      out.push(x);
    }
    return out;
  } catch {
    return null;
  }
}

/** Decode a COCO-style RLE string into a binary mask (0/1, row-major). */
export function decodeRle(rle: string, fallbackW: number, fallbackH: number): DecodedMask | null {
  let parsed: { size?: unknown; counts?: unknown };
  try {
    parsed = JSON.parse(rle) as { size?: unknown; counts?: unknown };
  } catch {
    return null;
  }
  if (!parsed || parsed.counts === undefined) return null;
  const size = Array.isArray(parsed.size) ? parsed.size.map(Number) : null;
  const mw = size && size[1] > 0 ? size[1] : fallbackW;
  const mh = size && size[0] > 0 ? size[0] : fallbackH;
  let counts: number[] | null;
  if (Array.isArray(parsed.counts)) {
    counts = parsed.counts.map((n) => (typeof n === "number" && Number.isFinite(n) ? n : 0));
  } else if (typeof parsed.counts === "string") {
    counts = decodeCharCounts(parsed.counts);
  } else {
    counts = null;
  }
  if (!counts || !counts.length) return null;

  const total = mw * mh;
  const mask = new Uint8Array(total);
  let pos = 0;
  let val = 0;
  for (const run of counts) {
    if (run <= 0) continue;
    if (val === 1 && pos + run <= total) mask.fill(1, pos, pos + run);
    pos += run;
    val = 1 - val;
    if (pos > total) break;
  }
  if (mw !== fallbackW || mh !== fallbackH) {
    return resampleMask(mask, mw, mh, fallbackW, fallbackH);
  }
  return { data: mask, w: mw, h: mh };
}

/**
 * Find the SAM 3 data closest in time to `t`: pixel mask when the nearest
 * sampled frame carries one (decoded once and cached by the caller), bbox and
 * ball otherwise. Returns null when no frame is near (< 0.35 s tolerance).
 */
export interface Sam3AtTime {
  frame: Sam3SegmentData["frames"][number];
  index: number;
}

export function sam3At(data: Sam3SegmentData, t: number, tolSec = 0.35): Sam3AtTime | null {
  const frames = data.frames;
  if (!frames.length) return null;
  let bestI = 0;
  let bestD = Infinity;
  for (let i = 0; i < frames.length; i++) {
    const d = Math.abs(frames[i].t - t);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  return bestD <= tolSec ? { frame: frames[bestI], index: bestI } : null;
}
