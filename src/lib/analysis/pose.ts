/**
 * MediaPipe Pose engine wrapper + frame-extraction pipeline (client-only).
 *
 * - Dynamic `import("@mediapipe/tasks-vision")` so nothing heavy loads until
 *   the user actually analyzes a clip.
 * - GPU delegate with automatic CPU fallback.
 * - Seek-loop extraction per the shipped pipeline spec (fps estimate, seek,
 *   detect on the video element, collect normalized + world landmarks,
 *   60 s cap, progress callback, 5-frame soft-QA sampling).
 */

import type { Frame } from "@/lib/types";
import { brightnessMean, laplacianVariance } from "@/lib/analysis/biomech";

export type PoseModel = "lite" | "full";

export type Delegate = "GPU" | "CPU";

export interface PoseDetectResult {
  landmarks: { x: number; y: number; z: number; visibility: number }[];
  worldLandmarks: { x: number; y: number; z: number; visibility: number }[];
}

export interface ExtractProgress {
  stage: "model" | "probe" | "extract" | "done";
  done: number;
  total: number;
}

export interface ExtractOptions {
  model?: PoseModel;
  onProgress?: (p: ExtractProgress) => void;
  /** cap in seconds (spec: 60) */
  maxDurSec?: number;
}

export interface ExtractResult {
  frames: Frame[];
  worldFrames: Frame[];
  fps: number;
  width: number;
  height: number;
  durSec: number;
  qa: { blurVar: number; brightness: number };
  delegate: Delegate;
}

/* ------------------------------------------------------------------ */
/* PoseEngine                                                          */
/* ------------------------------------------------------------------ */

type LandmarkerLike = {
  detectForVideo: (
    video: HTMLVideoElement,
    timestampMs: number,
  ) => { landmarks?: PosLm[][]; worldLandmarks?: PosLm[][] };
};

interface PosLm {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

const MODEL_PATH: Record<PoseModel, string> = {
  lite: "/models/pose_landmarker_lite.task",
  full: "/models/pose_landmarker_full.task",
};

function r4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export class PoseEngine {
  private model: PoseModel;
  private landmarker: LandmarkerLike | null = null;
  private loading: Promise<void> | null = null;
  delegate: Delegate = "GPU";

  constructor(model: PoseModel = "lite") {
    this.model = model;
  }

  get isLoaded(): boolean {
    return this.landmarker !== null;
  }

  /** Load WASM + the .task model. Safe to call repeatedly. GPU → CPU fallback. */
  async load(): Promise<void> {
    if (this.landmarker) return;
    if (!this.loading) {
      this.loading = (async () => {
        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks("/mediapipe/wasm");
        const options = (delegate: "GPU" | "CPU") =>
          ({
            baseOptions: { modelAssetPath: MODEL_PATH[this.model], delegate },
            runningMode: "VIDEO" as const,
            numPoses: 1,
            minPoseDetectionConfidence: 0.5,
            minTrackingConfidence: 0.5,
          }) as const;
        try {
          this.landmarker = (await vision.PoseLandmarker.createFromOptions(
            fileset,
            options("GPU"),
          )) as unknown as LandmarkerLike;
          this.delegate = "GPU";
        } catch {
          this.landmarker = (await vision.PoseLandmarker.createFromOptions(
            fileset,
            options("CPU"),
          )) as unknown as LandmarkerLike;
          this.delegate = "CPU";
        }
      })();
    }
    await this.loading;
  }

  /** Detect one pose on the given video element at timestamp `tsMs` (VIDEO mode). */
  async detect(videoEl: HTMLVideoElement, tsMs: number): Promise<PoseDetectResult> {
    await this.load();
    const res = this.landmarker!.detectForVideo(videoEl, tsMs);
    const lms = res.landmarks?.[0] ?? [];
    const world = res.worldLandmarks?.[0] ?? [];
    return {
      landmarks: lms.map((l) => ({
        x: l.x,
        y: l.y,
        z: l.z,
        visibility: l.visibility ?? 0,
      })),
      worldLandmarks: world.map((l) => ({
        x: l.x,
        y: l.y,
        z: l.z,
        visibility: l.visibility ?? 1,
      })),
    };
  }

  /** Fresh engine per model — call before load() when the model changes. */
  static forModel(model: PoseModel): PoseEngine {
    return new PoseEngine(model);
  }
}

/* ------------------------------------------------------------------ */
/* Video helpers                                                       */
/* ------------------------------------------------------------------ */

/** Wait for the next `seeked` event, with a timeout so extraction never stalls. */
export function onceSeeked(video: HTMLVideoElement, timeoutMs = 600): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener("seeked", finish);
      resolve();
    };
    video.addEventListener("seeked", finish);
    setTimeout(finish, timeoutMs);
  });
}

/**
 * Estimate fps: play muted at 2x for ~200 ms and count decoded video frames
 * (getVideoPlaybackQuality), fallback 30. Spec-approved simplification.
 */
async function estimateFps(video: HTMLVideoElement): Promise<number> {
  try {
    if (typeof video.getVideoPlaybackQuality !== "function") return 30;
    const prevRate = video.playbackRate;
    video.muted = true;
    video.playbackRate = 2;
    await video.play();
    const f0 = video.getVideoPlaybackQuality().totalVideoFrames;
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, 200));
    const f1 = video.getVideoPlaybackQuality().totalVideoFrames;
    const dt = (performance.now() - t0) / 1000;
    video.pause();
    video.playbackRate = prevRate;
    const fps = (f1 - f0) / dt / 2; // playback ran at 2x
    if (Number.isFinite(fps) && fps >= 8 && fps <= 70) return Math.round(fps);
    return 30;
  } catch {
    return 30;
  }
}

export interface Probe {
  video: HTMLVideoElement;
  url: string;
  durSec: number;
  width: number;
  height: number;
  fps: number;
}

/** Create a hidden video element and probe metadata + fps (shared by the pose,
 *  ball and matting passes so every pipeline visits identical timestamps). */
export async function probeVideo(file: File): Promise<Probe> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous"; // object URLs are same-origin; this is safe
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Could not read the video file.")), 8000);
    video.onloadedmetadata = () => {
      clearTimeout(t);
      resolve();
    };
    video.onerror = () => {
      clearTimeout(t);
      reject(new Error("This file could not be decoded. Use MP4/H.264 or WebM."));
    };
  });
  const fps = await estimateFps(video);
  video.currentTime = 0;
  await onceSeeked(video, 300);
  return {
    video,
    url,
    durSec: Number.isFinite(video.duration) ? video.duration : 0,
    width: video.videoWidth,
    height: video.videoHeight,
    fps,
  };
}

/* ------------------------------------------------------------------ */
/* Soft-QA sampling (Laplacian blur + brightness)                      */
/* ------------------------------------------------------------------ */

function sampleQa(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  w: number,
  h: number,
): { blurVar: number; brightness: number } | null {
  ctx.drawImage(video, 0, 0, w, h);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
  const gray = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return {
    blurVar: laplacianVariance(gray, w, h),
    brightness: brightnessMean(gray),
  };
}

/* ------------------------------------------------------------------ */
/* extractKeypoints — the seek-loop pipeline                           */
/* ------------------------------------------------------------------ */

/**
 * Extract a pose-keypoint series from a video File.
 *
 * Pipeline: objectURL → <video> → probe (duration/w/h + fps estimate) →
 * seek loop stepping 1/fps → PoseLandmarker.detectForVideo on the video
 * element → collect normalized + world landmarks per frame (capped at 60 s),
 * sampling 5 frames for the soft-QA gate along the way.
 */
export async function extractKeypoints(
  file: File,
  opts: ExtractOptions = {},
): Promise<ExtractResult> {
  const { onProgress, model = "lite", maxDurSec = 60 } = opts;

  onProgress?.({ stage: "model", done: 0, total: 1 });
  const engine = new PoseEngine(model);
  await engine.load();

  onProgress?.({ stage: "probe", done: 0, total: 1 });
  const probe = await probeVideo(file);
  const { video } = probe;
  const durSec = probe.durSec;
  if (!durSec || !probe.width || !probe.height) {
    URL.revokeObjectURL(probe.url);
    throw new Error("Could not read the video's dimensions. Try re-exporting it.");
  }

  const effDur = Math.min(durSec, maxDurSec);
  const fps = probe.fps;
  const n = Math.max(2, Math.round(effDur * fps));

  // QA sampler canvas (<= 360px wide keeps getImageData cheap).
  const qaW = Math.min(360, probe.width);
  const qaH = Math.round((qaW / probe.width) * probe.height);
  const qaCanvas = document.createElement("canvas");
  qaCanvas.width = qaW;
  qaCanvas.height = qaH;
  const qaCtx = qaCanvas.getContext("2d", { willReadFrequently: true });

  // 5 evenly spaced sample indexes (spec).
  const qaIdx = new Set<number>();
  const sampleCount = Math.min(5, n);
  for (let s = 0; s < sampleCount; s++) {
    qaIdx.add(Math.min(n - 1, Math.round((s * (n - 1)) / Math.max(1, sampleCount - 1))));
  }

  const frames: Frame[] = [];
  const worldFrames: Frame[] = [];
  const qaResults: { blurVar: number; brightness: number }[] = [];

  try {
    for (let i = 0; i < n; i++) {
      const t = Math.min(i / fps, Math.max(0, effDur - 1 / fps));
      if (Math.abs(video.currentTime - t) > 1e-4) {
        video.currentTime = t;
        await onceSeeked(video);
      }
      const det = await engine.detect(video, i * (1000 / fps));
      frames.push({
        t: r4(i / fps),
        p: det.landmarks.map((l) => [r4(l.x), r4(l.y), r4(l.visibility ?? 0)]),
      });
      // world series: only frames where a person was actually detected.
      // Empty frames (player off-screen / occluded) would freeze the 3D Lab
      // body mid-replay — the timeline stays honest through the `t` stamps.
      if (det.worldLandmarks.length > 0) {
        worldFrames.push({
          t: r4(i / fps),
          // world frames carry z instead of visibility (see types.ts)
          p: det.worldLandmarks.map((l) => [r4(l.x), r4(l.y), r4(l.z)]),
        });
      }
      if (qaCtx && qaIdx.has(i)) {
        const q = sampleQa(qaCtx, video, qaW, qaH);
        if (q) qaResults.push(q);
      }
      onProgress?.({ stage: "extract", done: i + 1, total: n });
    }
  } finally {
    video.pause();
    URL.revokeObjectURL(probe.url);
  }

  const blurVar = qaResults.length
    ? qaResults.reduce((a, q) => a + q.blurVar, 0) / qaResults.length
    : 250; // no samples → assume sharp
  const brightness = qaResults.length
    ? qaResults.reduce((a, q) => a + q.brightness, 0) / qaResults.length
    : 128;

  onProgress?.({ stage: "done", done: n, total: n });

  return {
    frames,
    worldFrames,
    fps,
    width: probe.width,
    height: probe.height,
    durSec,
    qa: { blurVar, brightness },
    delegate: engine.delegate,
  };
}

/* ------------------------------------------------------------------ */
/* Poster/thumbnail capture                                            */
/* ------------------------------------------------------------------ */

/** Grab a JPEG dataURL poster at `timeSec` (used for clip thumbs and the
 *  full-resolution contact frame sent to the SAM 3D Body mesh fit). */
export function capturePoster(
  url: string,
  timeSec: number,
  maxW = 360,
  quality = 0.72,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
    };
    video.onloadeddata = () => {
      video.currentTime = Math.max(0, Math.min(timeSec, (video.duration || 1) - 0.05));
    };
    video.onseeked = () => {
      try {
        const w = Math.min(maxW, video.videoWidth || maxW);
        const h = Math.round((w / (video.videoWidth || maxW)) * (video.videoHeight || 1));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        ctx.drawImage(video, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        cleanup();
        resolve(dataUrl);
      } catch (e) {
        cleanup();
        reject(e instanceof Error ? e : new Error("Poster capture failed"));
      }
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("Could not load the video for a thumbnail."));
    };
  });
}
