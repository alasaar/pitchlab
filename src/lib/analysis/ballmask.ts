/**
 * PitchLab on-device ball pixel masks — Meta EdgeTAM via MediaPipe MaskTracker.
 *
 * EdgeTAM (CVPR 2025, "on-device Track Anything") was packaged by Google into
 * the MediaPipe tasks-vision runtime we already self-host, so this layer adds
 * ONE 36.7 MB Apache-2.0 model file and zero new runtimes. The tracker is
 * seeded automatically from the D-FINE detection box (no user scribbles),
 * then produces per-frame bbox + pixel mask + score for the ball — the
 * dense, mask-accurate trajectory that detection alone can't give through
 * contact and flight.
 *
 * Policy: WebGPU delegate only (the CPU path is too slow to be a good
 * default). No WebGPU -> {available:false} and the Kick Lab keeps the
 * honest D-FINE detection track. Never fakes.
 */

import { clamp } from "@/lib/utils";
import type { Frame } from "@/lib/types";
import type { BallDet, BallPoint } from "@/lib/analysis/ball";
import { onceSeeked, probeVideo } from "@/lib/analysis/pose";

const MODEL_URL = "/models/mask/edgetam_s512_m2_fp16.task";
const MAX_SIDE = 720; // draw surface bound (tracker resizes internally)
const MASK_STORE = 128;
const MASK_STRIDE = 2; // store a mask RLE every N frames

export interface EdgePoint {
  i: number;
  t: number;
  x: number;
  y: number;
  r: number;
  score: number;
}

export interface EdgeResult {
  available: boolean;
  reason?: "no-webgpu" | "slow-device" | "load-failed" | "no-seed" | "empty" | "drift" | "lost";
  points: EdgePoint[];
  masks: { t: number; rle: string }[];
  ms: number;
}

interface MaskLike {
  width: number;
  height: number;
  getAsUint8Array(): Uint8Array;
}

interface TrackedLike {
  score: number;
  boundingBox: { left: number; top: number; right: number; bottom: number };
  mask?: MaskLike;
}

interface TrackerLike {
  addObject(id: number, selection: { box?: { left: number; top: number; right: number; bottom: number } }): void;
  updateObject(id: number, selection: { box?: { left: number; top: number; right: number; bottom: number } }): void;
  removeObject(id: number): void;
  trackForVideo(image: HTMLCanvasElement, timestampMs: number): Promise<{ objects: TrackedLike[] }>;
  close(): void;
}

/* ------------------------------------------------------------------ */
/* RLE (shared encoding with matting.ts — kept local to stay independent) */
/* ------------------------------------------------------------------ */

function encodeRle(bin: Uint8Array): string {
  const counts: number[] = [];
  let pos = 0;
  let val = 0;
  while (pos < bin.length) {
    let run = 0;
    while (pos + run < bin.length && bin[pos + run] === val) run++;
    counts.push(run);
    pos += run;
    val = val ? 0 : 1;
  }
  return JSON.stringify(counts);
}

/* ------------------------------------------------------------------ */
/* tracker singleton (GPU only)                                        */
/* ------------------------------------------------------------------ */

let trackerPromise: Promise<TrackerLike> | null = null;

/** Real hardware WebGPU only — SwiftShader/software adapters are excluded
 *  (EdgeTAM on software rendering is slower than the detector track it
 *  would refine). */
async function hasRealWebGpu(): Promise<boolean> {
  try {
    const gpu = (
      navigator as {
        gpu?: {
          requestAdapter(): Promise<
            | {
                info?: { type?: string };
                requestAdapterInfo?: () => Promise<{ type?: string }>;
              }
            | null
          >;
        };
      }
    ).gpu;
    if (!gpu) return false;
    const adapter = await gpu.requestAdapter();
    if (!adapter) return false;
    let type: string | undefined;
    try {
      type = adapter.info?.type ?? (await adapter.requestAdapterInfo?.())?.type;
    } catch {
      /* older API without adapter info: treat as hardware */
    }
    return type !== "cpu";
  } catch {
    return false;
  }
}

function getTracker(): Promise<TrackerLike> {
  if (!trackerPromise) {
    trackerPromise = (async () => {
      if (!(await hasRealWebGpu())) {
        throw new Error("no-webgpu");
      }
      const vision = await import("@mediapipe/tasks-vision");
      const fileset = await vision.FilesetResolver.forVisionTasks("/mediapipe/wasm");
      const tracker = (await vision.MaskTracker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
        maskType: "OBJECT_MASKS",
      } as never)) as unknown as TrackerLike;
      return tracker;
    })().catch((e) => {
      trackerPromise = null;
      throw e;
    });
  }
  return trackerPromise;
}

/** True when the pixel-mask layer could run at all (real WebGPU present). */
export async function edgeTameAvailable(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("gpu" in navigator)) return false;
  try {
    await getTracker();
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* the pass                                                            */
/* ------------------------------------------------------------------ */

export interface EdgeOptions {
  frames: Frame[];
  fps: number;
  /** the ball cluster seed (normalized cxcywh) + the frame index it belongs to */
  seed: { det: BallDet; index: number };
  /** D-FINE track points, used to re-seed when the tracker loses the ball */
  detections: BallPoint[];
  onProgress?: (done: number, total: number) => void;
}

/**
 * Pixel-track the ball from the seed frame to the end of the clip.
 * Non-fatal by design: any failure returns {available:false, reason}.
 */
export async function runBallMaskPass(file: File, opts: EdgeOptions): Promise<EdgeResult> {
  const started = performance.now();
  const fail = (reason: NonNullable<EdgeResult["reason"]>, ms = 0): EdgeResult => ({
    available: false,
    reason,
    points: [],
    masks: [],
    ms,
  });
  if (!(await hasRealWebGpu())) {
    return fail("no-webgpu");
  }

  let tracker: TrackerLike;
  try {
    tracker = await getTracker();
  } catch {
    return fail("load-failed", performance.now() - started);
  }

  const { frames, seed } = opts;
  const seedI = clamp(seed.index, 0, frames.length - 1);
  const total = frames.length - seedI;
  if (total < 2) return fail("no-seed", performance.now() - started);

  const probe = await probeVideo(file);
  const { video } = probe;
  const drawW = Math.min(MAX_SIDE, probe.width || MAX_SIDE);
  const drawH = Math.round((drawW / (probe.width || drawW)) * (probe.height || drawW));
  const canvas = document.createElement("canvas");
  canvas.width = drawW;
  canvas.height = drawH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    URL.revokeObjectURL(probe.url);
    return fail("load-failed", performance.now() - started);
  }

  const points: EdgePoint[] = [];
  const masks: { t: number; rle: string }[] = [];
  const detByIndex = new Map<number, BallPoint>();
  for (const p of opts.detections) detByIndex.set(p.i, p);

  // TIME-BOX: a hardware-GPU EdgeTAM tracks a frame in well under a second.
  // If the FIRST tracked frame exceeds 3 s (software adapter / weak device),
  // or the pass blows a 30 s budget, we stop honestly and keep what we have.
  const FRAME_MS_LIMIT = 3000;
  const PASS_MS_LIMIT = 30_000;

  try {
    // seed: normalized box prompt at the detection frame
    const pad = Math.max(seed.det.w, seed.det.h) * 0.3;
    const box = {
      left: clamp(seed.det.cx - seed.det.w / 2 - pad, 0, 1),
      top: clamp(seed.det.cy - seed.det.h / 2 - pad, 0, 1),
      right: clamp(seed.det.cx + seed.det.w / 2 + pad, 0, 1),
      bottom: clamp(seed.det.cy + seed.det.h / 2 + pad, 0, 1),
    };
    tracker.removeObject(1);
    tracker.addObject(1, { box });

    let done = 0;
    let lowScoreRun = 0;
    let lostRun = 0;
    let ts = 0;
    for (let i = seedI; i < frames.length; i++) {
      const frameMsStart = performance.now();
      const t = frames[i].t;
      video.currentTime = Math.min(Math.max(0, t), Math.max(0, probe.durSec - 0.02));
      await onceSeeked(video);
      ctx.drawImage(video, 0, 0, drawW, drawH);
      ts += 40; // monotonic ms, independent of wall clock
      const res = await tracker.trackForVideo(canvas, ts);
      const frameMs = performance.now() - frameMsStart;
      if (frameMs > FRAME_MS_LIMIT && points.length < 3) {
        return fail("slow-device", performance.now() - started);
      }
      if (performance.now() - started > PASS_MS_LIMIT) {
        break; // keep the real points tracked so far
      }
      const obj = res.objects?.find((o) => o) ?? null;

      // HONESTY GATE: once the ball blurs or leaves the frame the tracker
      // latches onto lookalikes with tiny scores — those points would draw
      // a confident-looking catastrophic trail. Only confident masks become
      // points; lost frames try one D-FINE re-seed, then the pass stops
      // after a sustained loss.
      if (!obj || obj.score < 0.25) {
        lostRun++;
        const det = detByIndex.get(i);
        if (det) {
          const dPad = det.r * 0.6;
          tracker.updateObject(1, {
            box: {
              left: clamp(det.x - det.r - dPad, 0, 1),
              top: clamp(det.y - det.r - dPad, 0, 1),
              right: clamp(det.x + det.r + dPad, 0, 1),
              bottom: clamp(det.y + det.r + dPad, 0, 1),
            },
          });
        }
        if (lostRun >= 8) {
          break; // ball gone (or tracker lost): keep the real points so far
        }
      } else {
        lostRun = 0;
      }

      let x: number | null = null;
      let y: number | null = null;
      let r = seed.det.w / 2;
      if (obj && obj.score >= 0.25) {
        const m = obj.mask;
        if (m && m.width > 0 && m.height > 0) {
          const raw = m.getAsUint8Array();
          const plane = raw.length >= m.width * m.height * 4 ? 4 : 1; // RGBA or single-channel
          let sx = 0;
          let sy = 0;
          let n = 0;
          for (let py = 0; py < m.height; py++) {
            for (let pxi = 0; pxi < m.width; pxi++) {
              const v = raw[(py * m.width + pxi) * plane];
              if (v > 127) {
                sx += pxi;
                sy += py;
                n++;
              }
            }
          }
          if (n > 8) {
            x = sx / n / m.width;
            y = sy / n / m.height;
            r = Math.max(4, Math.sqrt(n / Math.PI)) / m.width;
            if ((i - seedI) % MASK_STRIDE === 0) {
              // store at 128 grid for the shared RLE decoder
              const bin = new Uint8Array(MASK_STORE * MASK_STORE);
              for (let gy = 0; gy < MASK_STORE; gy++) {
                const my = Math.min(m.height - 1, Math.floor((gy * m.height) / MASK_STORE));
                for (let gx = 0; gx < MASK_STORE; gx++) {
                  const mx = Math.min(m.width - 1, Math.floor((gx * m.width) / MASK_STORE));
                  bin[gy * MASK_STORE + gx] = raw[(my * m.width + mx) * plane] > 127 ? 1 : 0;
                }
              }
              masks.push({ t: frames[i].t, rle: encodeRle(bin) });
            }
          }
        }
        if (x === null) {
          const bb = obj.boundingBox;
          const bw = bb.right - bb.left;
          const bh = bb.bottom - bb.top;
          x = (bb.left + bb.right) / 2;
          y = (bb.top + bb.bottom) / 2;
          r = Math.max(bw, bh) / 2;
        }
        points.push({
          i,
          t: frames[i].t,
          x: clamp(x ?? 0, 0, 1),
          y: clamp(y ?? 0, 0, 1),
          r: clamp(r, 0.004, 0.2),
          score: obj.score,
        });
        // re-seed from D-FINE when the track degrades
        if (obj.score < 0.35) {
          lowScoreRun++;
          const det = detByIndex.get(i);
          if (lowScoreRun >= 2 && det) {
            const dPad = det.r * 0.6;
            tracker.updateObject(1, {
              box: {
                left: clamp(det.x - det.r - dPad, 0, 1),
                top: clamp(det.y - det.r - dPad, 0, 1),
                right: clamp(det.x + det.r + dPad, 0, 1),
                bottom: clamp(det.y + det.r + dPad, 0, 1),
              },
            });
            lowScoreRun = 0;
          }
        } else {
          lowScoreRun = 0;
        }
      }
      done++;
      opts.onProgress?.(done, total);
      // macrotask yield: keeps the progress UI painting during the pass
      await new Promise((r) => setTimeout(r, 0));
    }
    tracker.removeObject(1);
  } catch {
    return fail("empty", performance.now() - started);
  } finally {
    // keep the tracker singleton alive for the next pass (one WebGPU device)
    video.pause();
    URL.revokeObjectURL(probe.url);
  }

  if (!points.length) return fail("empty", performance.now() - started);
  return { available: true, points, masks, ms: performance.now() - started };
}
