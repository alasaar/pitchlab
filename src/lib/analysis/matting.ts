/**
 * PitchLab on-device person matting — REAL by default.
 *
 * MediaPipe ImageSegmenter (selfie_segmenter, 244 KB fp16, Apache-2.0) runs
 * in the same self-hosted tasks-vision runtime as the pose engine and
 * produces a per-keyframe person mask. The mask feeds:
 *   - the Kick Lab player-mask overlay (real pixels, not the landmark hull)
 *   - the auto-crop follow cam (real mask bbox)
 *   - the stored vision.ondevice frames (COCO-uncompressed RLE, 128 px)
 *
 * Never throws for "no person": returns an empty list and the overlay
 * degrades to the honest pose-guided fallback.
 */

import type { Frame } from "@/lib/types";
import { onceSeeked, probeVideo } from "@/lib/analysis/pose";

const MODEL_URL = "/models/segmenter/selfie_segmenter.tflite";

/** One matting keyframe, all normalized to the frame. */
export interface MatKeyframe {
  i: number;
  t: number;
  /** person bbox [x, y, w, h] normalized */
  bbox: [number, number, number, number];
  /** person area fraction (0..1) of the frame */
  area: number;
  /** COCO-uncompressed RLE of the 128x128 binary mask (row-major, 1=person) */
  rle: string;
}

export interface MattingResult {
  frames: MatKeyframe[];
  delegate: "GPU" | "CPU" | "none";
  ms: number;
}

/* ------------------------------------------------------------------ */
/* segmenter singleton                                                 */
/* ------------------------------------------------------------------ */

interface SegMaskLike {
  width: number;
  height: number;
  getAsFloat32Array(): Float32Array;
}

interface SegmenterLike {
  segment(image: HTMLCanvasElement): { confidenceMasks: SegMaskLike[] };
  close(): void;
}

let segmenterPromise: Promise<{ seg: SegmenterLike; delegate: "GPU" | "CPU" }> | null = null;

function getSegmenter() {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const vision = await import("@mediapipe/tasks-vision");
      const fileset = await vision.FilesetResolver.forVisionTasks("/mediapipe/wasm");
      const options = (delegate: "GPU" | "CPU") =>
        ({
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: "IMAGE" as const,
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        }) as const;
      // NOTE: do not create MediaPipe tasks concurrently with another task's
      // createFromOptions (shared Emscripten loader global).
      try {
        const seg = (await vision.ImageSegmenter.createFromOptions(
          fileset,
          options("GPU"),
        )) as unknown as SegmenterLike;
        return { seg, delegate: "GPU" as const };
      } catch {
        const seg = (await vision.ImageSegmenter.createFromOptions(
          fileset,
          options("CPU"),
        )) as unknown as SegmenterLike;
        return { seg, delegate: "CPU" as const };
      }
    })().catch((e) => {
      segmenterPromise = null;
      throw e;
    });
  }
  return segmenterPromise;
}

/* ------------------------------------------------------------------ */
/* RLE (COCO uncompressed)                                             */
/* ------------------------------------------------------------------ */

/** Encode a binary row-major mask as COCO-style uncompressed RLE counts. */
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
/* the pass                                                            */
/* ------------------------------------------------------------------ */

const MASK_STORE = 128; // stored mask resolution (aspect-follows frame)

export interface MattingOptions {
  frames: Frame[];
  fps: number;
  /** keyframe stride in frames (default 3 -> ~10 masks/sec) */
  stride?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Neutral result used when the pass fails outright (never fakes data). */
export function emptyMattingResult(): MattingResult {
  return { frames: [], delegate: "none", ms: 0 };
}

/**
 * Matte the person at keyframes across the clip. Returns an empty result
 * (never throws) when the segmenter or the person is unavailable.
 */
export async function runMattingPass(file: File, opts: MattingOptions): Promise<MattingResult> {
  const started = performance.now();
  const none: MattingResult = { frames: [], delegate: "none", ms: 0 };
  const { frames } = opts;
  if (frames.length < 2) return { ...none, ms: performance.now() - started };

  let engine: { seg: SegmenterLike; delegate: "GPU" | "CPU" };
  try {
    engine = await getSegmenter();
  } catch {
    return { ...none, ms: performance.now() - started };
  }

  const probe = await probeVideo(file);
  const { video } = probe;
  const stride = Math.max(1, opts.stride ?? 3);
  const indices: number[] = [];
  for (let i = 0; i < frames.length; i += stride) indices.push(i);
  if (indices[indices.length - 1] !== frames.length - 1) indices.push(frames.length - 1);

  // draw surface: 128 wide keeps mask math aligned with storage
  const canvas = document.createElement("canvas");
  canvas.width = MASK_STORE;
  canvas.height = MASK_STORE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const out: MatKeyframe[] = [];
  try {
    let done = 0;
    for (const i of indices) {
      if (!ctx) break;
      const t = frames[i].t;
      video.currentTime = Math.min(Math.max(0, t), Math.max(0, probe.durSec - 0.02));
      await onceSeeked(video);
      ctx.drawImage(video, 0, 0, MASK_STORE, MASK_STORE);
      let masks: SegMaskLike[];
      try {
        masks = engine.seg.segment(canvas).confidenceMasks;
      } catch {
        break; // segmenter unusable mid-run: keep what we have
      }
      const person = masks.length > 1 ? masks[1] : masks[0];
      if (person) {
        const raw = person.getAsFloat32Array();
        // downsample the model mask (256x256) to the 128 store grid
        const mw = person.width;
        const mh = person.height;
        const bin = new Uint8Array(MASK_STORE * MASK_STORE);
        let minX = MASK_STORE;
        let minY = MASK_STORE;
        let maxX = -1;
        let maxY = -1;
        let area = 0;
        for (let y = 0; y < MASK_STORE; y++) {
          const sy = Math.min(mh - 1, Math.floor((y * mh) / MASK_STORE));
          for (let x = 0; x < MASK_STORE; x++) {
            const sx = Math.min(mw - 1, Math.floor((x * mw) / MASK_STORE));
            const on = raw[sy * mw + sx] > 0.5 ? 1 : 0;
            bin[y * MASK_STORE + x] = on;
            if (on) {
              area++;
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (area > 24) {
          const n = MASK_STORE;
          out.push({
            i,
            t: frames[i].t,
            bbox: [
              minX / n,
              minY / n,
              Math.max(1, maxX - minX + 1) / n,
              Math.max(1, maxY - minY + 1) / n,
            ],
            area: area / (n * n),
            rle: encodeRle(bin),
          });
        }
      }
      done++;
      opts.onProgress?.(done, indices.length);
      // macrotask yield: keeps the progress UI painting during the pass
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    video.pause();
    URL.revokeObjectURL(probe.url);
  }

  return {
    frames: out,
    delegate: out.length ? engine.delegate : "none",
    ms: performance.now() - started,
  };
}
