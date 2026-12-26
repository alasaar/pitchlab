/**
 * PitchLab on-device ball vision — REAL by default.
 *
 * Pipeline (no worker, no tokens, zero setup):
 *   1. D-FINE-Nano COCO (ICLR 2025, Apache-2.0, 15.4 MB fp32 ONNX) runs via
 *      onnxruntime-web (WebGPU behind a numerics canary -> WASM SIMD
 *      fallback, self-hosted /ort). Decode verified against the shipped
 *      example clips: 0.84-0.94 confidence sports-ball detections with RGB
 *      [0,1] input, logits 300x80 + pred_boxes 300x4 (cxcywh) and a sigmoid
 *      DETR decode.
 *   2. ADAPTIVE detection. A lock-and-predict crop-zoom pass re-detects the
 *      ball at native resolution inside a window around its predicted
 *      position — on wide/4K clips the full-frame letterbox shrinks the ball
 *      to a few pixels, while the crop keeps it large at the 640 input
 *      (validated: conf 0.94 in-crop vs 0.84 full-frame, impostors gone).
 *      Fallbacks: full frame, then a plant-foot zoom seeded from the pose
 *      landmarks near the strike (the ball rests beside the plant foot).
 *   3. Chain-clustering with CONFIDENCE GATES. Real balls run 0.84-0.94;
 *      impostors (shoes, lines, far players) hug the 0.25 output threshold
 *      and teleport across the frame — they can no longer seed or chain
 *      into a track.
 *   4. fitLaunch() measures real launch physics off the winning track: exit
 *      speed (km/h, est:false), launch angle, projected carry and a measured
 *      contact frame — gated to the pose contact window so a spurious
 *      velocity jump far from the strike can never win.
 *
 * Honest degradation: no lock -> engine:"none", everything null; the UI keeps
 * the pose-based estimate and labels it. Never fakes a ball.
 */

import { clamp } from "@/lib/utils";
import { LM, type Frame, type Side } from "@/lib/types";
import { onceSeeked, probeVideo } from "@/lib/analysis/pose";

/* ------------------------------------------------------------------ */
/* types                                                               */
/* ------------------------------------------------------------------ */

/** One sports-ball detection, normalized to the ORIGINAL frame (cxcywh). */
export interface BallDet {
  cx: number;
  cy: number;
  w: number;
  h: number;
  conf: number;
}

/** A per-frame ball position on the final track (normalized to the frame). */
export interface BallPoint {
  i: number;
  t: number;
  x: number;
  y: number;
  /** normalized radius (fraction of frame width) */
  r: number;
  conf: number;
  src: "det" | "interp";
}

export interface LaunchFit {
  speed_kmh: number | null;
  launch_deg: number | null;
  /** flat-ground projectile projection of the measured speed+angle (m) */
  carry_m: number | null;
  /** frame index where the ball first leaves its rest position (null = not measured) */
  contactIdx: number | null;
  /** normalized [x, y] ball position AT the measured contact frame — the true
   *  strike point (the plant-offset cue measures against this, superseding the
   *  kick-toe proxy whenever a launch was measured). */
  ballPosAtContact: [number, number] | null;
  /** post-contact samples the fit used */
  samples: number;
  /** true when the ball was verifiably still before the strike (a moving
   *  ball — juggled, dropped, dribbled — cannot be measured this way) */
  restStable: boolean;
}

export interface BallPassResult {
  engine: "dfine" | "none";
  /** Execution provider actually used. ALWAYS "wasm" since the WebGPU EP was
   *  hard-disabled (silent kernel mis-compiles corrupted detections); kept
   *  in the payload only because legacy stored analyses may say "webgpu". */
  ep: "wasm" | "none";
  /** per-frame track (sparse: only frames the cluster covers) */
  track: BallPoint[];
  seed: BallDet | null;
  /** the detection closest to the measured/pose contact frame — the right
   *  seed for pixel-mask tracking of the STRUCK ball (not the first det). */
  contactDet: BallDet | null;
  launch: LaunchFit;
  ms: number;
  framesWithDet: number;
}

export interface BallPassOptions {
  /** pose-extracted frames — the ball pass visits these exact timestamps */
  frames: Frame[];
  fps: number;
  width: number;
  height: number;
  /** pose-derived contact frame: gates the strike search + dense sampling */
  contactIdx: number | null;
  /** kicker side from the pose contact estimate — anchors the plant-foot zoom */
  kicker?: Side | null;
  /** body scale from biomech (cm per pixel) */
  cmPerPx: number;
  onProgress?: (done: number, total: number) => void;
}

/* ------------------------------------------------------------------ */
/* D-FINE-Nano detector (onnxruntime-web)                              */
/* ------------------------------------------------------------------ */

const MODEL_URL = "/models/ball/dfine_nano_coco.onnx";
const INPUT = 640;
const BALL_CLASS = 32; // COCO "sports ball"
const MIN_CONF = 0.25;

type OrtTensor = { data: Float32Array; dims: number[] };

interface OrtLike {
  env: {
    wasm: { wasmPaths: string; numThreads?: number };
    /** "verbose" | "info" | "warning" | "error" | "fatal" */
    logLevel?: string;
  };
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create: (
      model: string,
      opts: { executionProviders: string[] },
    ) => Promise<{
      run: (feeds: Record<string, unknown>) => Promise<{ logits: OrtTensor; pred_boxes: OrtTensor }>;
    }>;
  };
}

let ortPromise: Promise<OrtLike> | null = null;
let sessionPromise: Promise<{ run: (feeds: Record<string, unknown>) => Promise<{ logits: OrtTensor; pred_boxes: OrtTensor }> } & { ep: "wasm" }> | null = null;

/** Lazy-load the ORT ESM bundle (code-split; nothing heavy until analyze). */
function loadOrt(): Promise<OrtLike> {
  if (!ortPromise) {
    ortPromise = import("onnxruntime-web").then((m) => {
      const ort = m as unknown as OrtLike;
      ort.env.wasm.wasmPaths = "/ort/";
      // keep the console clean: ORT's EP-fallback notices read like errors.
      try {
        ort.env.logLevel = "error";
      } catch {
        /* older builds: ignore */
      }
      // threads only work under cross-origin isolation (set via next.config);
      // clamp conservatively so low-core devices stay responsive.
      const cores = (navigator.hardwareConcurrency ?? 4) | 0;
      if (typeof SharedArrayBuffer !== "undefined" && cores > 1) {
        ort.env.wasm.numThreads = clamp(cores - 1, 1, 4);
      } else {
        ort.env.wasm.numThreads = 1;
      }
      return ort;
    });
  }
  return ortPromise;
}

/** Prefetch the model file on studio mount so the first analyze is faster. */
export function warmupBallModel(): void {
  if (typeof window === "undefined") return;
  void fetch(MODEL_URL, { cache: "force-cache" }).catch(() => undefined);
}

/* --- preprocessing canvas (module singleton, reused per frame) ------- */
let workCanvas: HTMLCanvasElement | null = null;
let workCtx: CanvasRenderingContext2D | null = null;

function getWork() {
  if (!workCanvas) {
    workCanvas = document.createElement("canvas");
    workCanvas.width = INPUT;
    workCanvas.height = INPUT;
    workCtx = workCanvas.getContext("2d", { willReadFrequently: true });
  }
  return { canvas: workCanvas, ctx: workCtx! };
}

/** Normalized crop rectangle over the ORIGINAL frame (all values 0..1). */
interface CropRect {
  x0: number;
  y0: number;
  w: number;
  h: number;
}

/**
 * Letterbox either the full frame or a crop region into the 640x640 work
 * canvas (114 gray pad, identical to the validated preprocessing).
 */
function letterboxInto(video: HTMLVideoElement, crop: CropRect | null) {
  const { ctx } = getWork();
  const w = video.videoWidth;
  const h = video.videoHeight;
  let sx = 0;
  let sy = 0;
  let sw = w;
  let sh = h;
  if (crop) {
    sx = clamp(crop.x0, 0, 1) * w;
    sy = clamp(crop.y0, 0, 1) * h;
    sw = clamp(crop.w, 0, 1 - clamp(crop.x0, 0, 1)) * w;
    sh = clamp(crop.h, 0, 1 - clamp(crop.y0, 0, 1)) * h;
  }
  const scale = INPUT / Math.max(1, sw, sh);
  const nw = Math.max(1, Math.round(sw * scale));
  const nh = Math.max(1, Math.round(sh * scale));
  const px = (INPUT - nw) >> 1;
  const py = (INPUT - nh) >> 1;
  ctx.fillStyle = "#727272"; // 114 gray pad
  ctx.fillRect(0, 0, INPUT, INPUT);
  ctx.drawImage(video, sx, sy, sw, sh, px, py, nw, nh);
  return { scale, px, py, sw, sh };
}

/** CHW float32 [0,1] tensor data from the work canvas. */
function toTensorData(ctx: CanvasRenderingContext2D): Float32Array {
  const img = ctx.getImageData(0, 0, INPUT, INPUT).data;
  const plane = INPUT * INPUT;
  const out = new Float32Array(3 * plane);
  for (let y = 0; y < INPUT; y++) {
    const row = y * INPUT;
    for (let x = 0; x < INPUT; x++) {
      const i4 = (row + x) * 4;
      out[row + x] = img[i4] / 255; // R
      out[plane + row + x] = img[i4 + 1] / 255; // G
      out[2 * plane + row + x] = img[i4 + 2] / 255; // B
    }
  }
  return out;
}

/**
 * Raw DETR decode: argmax over the 80 raw logits per query, sigmoid the
 * winner, map cxcywh boxes from the 640 canvas back to ORIGINAL-frame
 * normalized coords (crop-aware). Validated against the on-disk model.
 */
function decodeOut(
  out: { logits: OrtTensor; pred_boxes: OrtTensor },
  geo: { scale: number; px: number; py: number; sw: number; sh: number },
  crop: CropRect | null,
): BallDet[] {
  const logits = out.logits.data; // 300 * 80
  const boxes = out.pred_boxes.data; // 300 * 4
  const Q = Math.floor(logits.length / 80);
  const dets: BallDet[] = [];
  for (let q = 0; q < Q; q++) {
    // argmax over raw logits, then sigmoid the winner (monotonic, cheap)
    let best = 0;
    let bestRaw = -Infinity;
    for (let c = 0; c < 80; c++) {
      const raw = logits[q * 80 + c];
      if (raw > bestRaw) {
        bestRaw = raw;
        best = c;
      }
    }
    if (best !== BALL_CLASS) continue;
    const conf = 1 / (1 + Math.exp(-bestRaw));
    if (conf < MIN_CONF) continue;
    // boxes are cxcywh normalized to the letterboxed 640 canvas
    const cx = boxes[q * 4] * INPUT - geo.px;
    const cy = boxes[q * 4 + 1] * INPUT - geo.py;
    const bw = boxes[q * 4 + 2] * INPUT;
    const bh = boxes[q * 4 + 3] * INPUT;
    // -> normalized within the letterboxed rect (crop or frame) ...
    const u = cx / (geo.scale * geo.sw);
    const v = cy / (geo.scale * geo.sh);
    const uw = bw / (geo.scale * geo.sw);
    const vh = bh / (geo.scale * geo.sh);
    // ... -> normalized within the ORIGINAL frame
    const nx = crop ? crop.x0 + u * crop.w : u;
    const ny = crop ? crop.y0 + v * crop.h : v;
    const nw = crop ? uw * crop.w : uw;
    const nh = crop ? vh * crop.h : vh;
    dets.push({
      cx: clamp(nx, 0, 1),
      cy: clamp(ny, 0, 1),
      w: clamp(nw, 0.002, 1),
      h: clamp(nh, 0.002, 1),
      conf,
    });
  }
  dets.sort((a, b) => b.conf - a.conf);
  return dets.slice(0, 6);
}

async function runSession(
  feeds: Record<string, unknown>,
): Promise<{ logits: OrtTensor; pred_boxes: OrtTensor }> {
  const session = await getSession();
  return session.run(feeds);
}

/**
 * Create the inference session once.
 *
 * DETERMINISTIC WASM SIMD — deliberately NOT the WebGPU execution provider.
 * Field reports (Dec 2026) showed the WebGPU EP producing catastrophically
 * wrong detections on some drivers (silent kernel mis-compiles that a gray-pad
 * numerics canary could not catch), which corrupted every downstream cue.
 * D-FINE-Nano is small enough that WASM SIMD (up to 4 threads under
 * cross-origin isolation) handles the sparse sampling (~15 fps + a dense
 * contact window) with correct, reproducible numbers on every machine.
 * Correctness beats the ~10-20x speedup here; the EdgeTAM mask pass keeps
 * using MediaPipe's own WebGPU runtime, which is a different code path.
 */
function getSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await loadOrt();
      const s = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ["wasm"] });
      return {
        run: (feeds: Record<string, unknown>) => s.run(feeds),
        ep: "wasm" as const,
      };
    })().catch((e) => {
      sessionPromise = null;
      throw e;
    });
  }
  return sessionPromise;
}

/**
 * Detect the sports ball on the current video frame (full frame).
 * Returns detections in ORIGINAL-frame normalized coords (cxcywh).
 */
export async function detectBall(video: HTMLVideoElement): Promise<BallDet[]> {
  const geo = letterboxInto(video, null);
  const data = toTensorData(getWork().ctx);
  const ort = await loadOrt();
  const feeds = { pixel_values: new ort.Tensor("float32", data, [1, 3, INPUT, INPUT]) };
  const out = await runSession(feeds);
  return decodeOut(out, geo, null);
}

/**
 * Crop-zoom detection: letterbox the CROP region into 640 (the ball stays
 * large at the model input), decode, map boxes back to full-frame coords.
 * Validated: sub-0.001 positional error vs full-frame ground truth.
 */
export async function detectBallInCrop(video: HTMLVideoElement, crop: CropRect): Promise<BallDet[]> {
  const geo = letterboxInto(video, crop);
  const data = toTensorData(getWork().ctx);
  const ort = await loadOrt();
  const feeds = { pixel_values: new ort.Tensor("float32", data, [1, 3, INPUT, INPUT]) };
  const out = await runSession(feeds);
  return decodeOut(out, geo, crop);
}

/* ------------------------------------------------------------------ */
/* clustering + smoothing                                              */
/* ------------------------------------------------------------------ */

interface ClusterDet {
  i: number;
  det: BallDet;
}

interface Cluster {
  dets: ClusterDet[];
}

/**
 * Confidence-gated chain clustering.
 *
 * Measured on real clips: the struck ball detects at 0.84-0.94 while
 * impostors (shoes, pitch lines, far players) hug the 0.25 output threshold
 * and teleport across the frame. Gates:
 *   - only detections >= MEMBER_CONF may join a cluster
 *   - only detections >= SEED_CONF may start one
 *   - the spatial gate is tight and grows with the frame gap (a struck
 *     ball's displacement is bounded by physics, not by 14% of the frame).
 */
const SEED_CONF = 0.55;
const MEMBER_CONF = 0.45;

function clusterDetections(byIndex: Map<number, BallDet[]>, stride: number, wPx: number, hPx: number): Cluster[] {
  const indices = [...byIndex.keys()].sort((a, b) => a - b);
  const clusters: Cluster[] = [];
  for (const i of indices) {
    for (const det of byIndex.get(i) ?? []) {
      if (det.conf < MEMBER_CONF) continue;
      let placed = false;
      for (const cl of clusters) {
        const last = cl.dets[cl.dets.length - 1];
        const gapFrames = i - last.i;
        if (gapFrames <= 0 || gapFrames > stride * 2 + 3) continue;
        const dx = Math.abs(det.cx - last.det.cx) * wPx;
        const dy = Math.abs(det.cy - last.det.cy) * hPx;
        const dPx = Math.hypot(dx, dy);
        const sizePx = Math.max(det.w, last.det.w) * wPx;
        const gapScale = clamp(gapFrames / Math.max(1, stride), 1, 3);
        const gatePx = (0.085 * wPx + sizePx * 2.0) * gapScale;
        if (dPx <= gatePx) {
          cl.dets.push({ i, det });
          placed = true;
          break;
        }
      }
      if (!placed && det.conf >= SEED_CONF) {
        clusters.push({ dets: [{ i, det }] });
      }
    }
  }
  return clusters;
}

/**
 * Pick the ball cluster and measure it. The struck ball is identified by the
 * features that impostors cannot fake together:
 *   - D-FINE confidence (real ball: 0.84+; impostors hug the threshold)
 *   - >= 2 confident members (0.70+) or no measured launch is even attempted
 *   - A STRIKE EVENT near the pose contact frame: a velocity discontinuity
 *     far from the strike is an impostor and is heavily penalized
 *   - Early presence + plausible size + persistence as minor tie-breakers
 */
function pickBallCluster(
  clusters: Cluster[],
  frames: Frame[],
  opts: { fps: number; width: number; height: number; contactIdx: number | null; cmPerPx: number },
): { cluster: Cluster; track: BallPoint[]; launch: LaunchFit; contactDet: BallDet | null; score: number } | null {
  if (!clusters.length) return null;
  const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const noLaunch: LaunchFit = {
    speed_kmh: null,
    launch_deg: null,
    carry_m: null,
    contactIdx: null,
    ballPosAtContact: null,
    samples: 0,
    restStable: false,
  };

  const candidates = clusters
    .filter((c) => c.dets.length >= 2)
    .map((c) => {
      const track = buildTrack(c, frames);
      const strong = c.dets.filter((d) => d.det.conf >= 0.7).length;
      // impostor guard: without confident members there is nothing that can
      // vouch for a measured launch
      const launch = strong >= 2
        ? fitLaunch(track, {
            fps: opts.fps,
            width: opts.width,
            height: opts.height,
            contactIdx: opts.contactIdx,
            cmPerPx: opts.cmPerPx,
          })
        : noLaunch;
      const meanConf = mean(c.dets.map((d) => d.det.conf));
      const meanW = mean(c.dets.map((d) => d.det.w));
      const firstI = c.dets[0].i;
      const spans = opts.contactIdx !== null ? firstI <= opts.contactIdx + 2 : true;
      const plausibleSize = meanW >= 0.012 && meanW <= 0.2;
      const contactNear =
        opts.contactIdx !== null &&
        launch.contactIdx !== null &&
        Math.abs(launch.contactIdx - opts.contactIdx) <= Math.max(3, Math.round(0.3 * opts.fps));
      const score =
        meanConf * 45 +
        (launch.speed_kmh !== null ? (contactNear ? 60 : opts.contactIdx === null ? 25 : -120) : 0) +
        (spans ? 10 : 0) +
        Math.min(c.dets.length, 10) * 2.5 +
        (plausibleSize ? 6 : 0) +
        (firstI <= 30 ? 4 : 0);
      // the det closest to the strike is the right pixel-mask seed
      const target = launch.contactIdx ?? opts.contactIdx;
      let contactDet: BallDet | null = null;
      if (target !== null) {
        let bd = Infinity;
        for (const d of c.dets) {
          const dd = Math.abs(d.i - target);
          if (dd < bd) {
            bd = dd;
            contactDet = d.det;
          }
        }
      }
      return { cluster: c, track, launch, contactDet, score };
    })
    .sort((a, b) => b.score - a.score);
  return candidates[0] ?? null;
}

/** Gap-fill + smooth the chosen cluster into a per-frame track. */
function buildTrack(cluster: Cluster, frames: Frame[]): BallPoint[] {
  const dets = cluster.dets;
  const radii = dets.map((d) => (d.det.w + d.det.h) / 4).sort((a, b) => a - b);
  const r = radii[Math.floor(radii.length / 2)] || 0.02;

  const byIdx = new Map<number, BallDet>();
  for (const d of dets) byIdx.set(d.i, d.det);
  const measured = dets.map((d) => d.i);
  const firstI = measured[0];
  const lastI = measured[measured.length - 1];

  const out: BallPoint[] = [];
  for (let i = firstI; i <= lastI; i++) {
    const det = byIdx.get(i);
    if (det) {
      out.push({ i, t: frames[i].t, x: det.cx, y: det.cy, r, conf: det.conf, src: "det" });
      continue;
    }
    // gap between measured detections: linear interpolation, confidence decays
    let pi = -1;
    let ni = -1;
    for (const m of measured) {
      if (m < i) pi = m;
      else if (m > i) {
        ni = m;
        break;
      }
    }
    if (pi === -1 || ni === -1) continue;
    // never bridge more than 3 missing samples — a long gap is an honest
    // hole, not a straight line the ball never flew
    if (ni - pi > 4) continue;
    const a = byIdx.get(pi);
    const b = byIdx.get(ni);
    if (!a || !b) continue;
    const alpha = (i - pi) / (ni - pi);
    out.push({
      i,
      t: frames[i].t,
      x: a.cx + (b.cx - a.cx) * alpha,
      y: a.cy + (b.cy - a.cy) * alpha,
      r,
      conf: Math.min(a.conf, b.conf) * 0.75,
      src: "interp",
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* launch physics                                                      */
/* ------------------------------------------------------------------ */

/**
 * Measure the strike off the ball track via its VELOCITY DISCONTINUITY.
 *
 * A strike is an acceleration event: the ball's velocity jumps the moment
 * the boot meets it. This finds the segment pair with the largest adjacent
 * velocity increase — constrained to the POSE CONTACT WINDOW when the pose
 * engine vouches for a contact frame (global searches without that anchor
 * face a much stricter dominance test, since a distant velocity jump is an
 * impostor signature, not a strike). The exit velocity is then fitted
 * (conf-weighted LSQ) over the following third of a second.
 *
 * restStable reports a slow pre-strike ball (< 0.35 m/s) — the caller uses
 * it to place the plant-offset measurement at the ball position.
 */
export function fitLaunch(
  track: BallPoint[],
  opts: {
    fps: number;
    width: number;
    height: number;
    contactIdx: number | null;
    cmPerPx: number;
  },
): LaunchFit {
  const none: LaunchFit = {
    speed_kmh: null,
    launch_deg: null,
    carry_m: null,
    contactIdx: null,
    ballPosAtContact: null,
    samples: 0,
    restStable: false,
  };
  const { width, height, cmPerPx } = opts;
  if (track.length < 4 || cmPerPx <= 0) return none;

  // adjacent-segment velocities in px/s (gap segments are excluded)
  interface Seg {
    i0: number;
    i1: number;
    vx: number;
    vy: number;
    ms: number;
  }
  const segs: Seg[] = [];
  for (let k = 1; k < track.length; k++) {
    const a = track[k - 1];
    const b = track[k];
    const dt = b.t - a.t;
    if (dt <= 0.001 || dt > 0.25) continue; // gap: not an adjacent pair
    const vx = ((b.x - a.x) * width) / dt;
    const vy = ((b.y - a.y) * height) / dt;
    segs.push({
      i0: a.i,
      i1: b.i,
      vx,
      vy,
      ms: (Math.hypot(vx, vy) * cmPerPx) / 100,
    });
  }
  if (segs.length < 2) return none;

  // the pose contact window: when the pose engine vouches for a contact
  // frame, only strikes near it are credible; a global search (no anchor)
  // must clear a much stricter dominance bar.
  const winFrames = opts.contactIdx !== null ? Math.max(3, Math.round(0.3 * opts.fps)) : null;
  const domMul = winFrames !== null ? 1.5 : 2.2;
  const domAdd = winFrames !== null ? 0.8 : 1.5;

  // find the strongest adjacent accelerations (strike candidates), then verify
  // each winner: a real launch KEEPS MOVING after the strike. A detector that
  // TELEPORTS onto a different object (a second ball, a shoe, a shadow) shows
  // the exact opposite — one huge jump, then a stationary cluster. Candidates
  // are scored and verified best-first, so an impostor never masks the strike.
  interface Cand {
    k: number;
    score: number;
    preMs: number;
  }
  const cands: Cand[] = [];
  for (let k = 0; k < segs.length - 1; k++) {
    if (segs[k].i1 !== segs[k + 1].i0) continue; // must be adjacent in time
    const strikeI = segs[k + 1].i0;
    if (winFrames !== null && opts.contactIdx !== null && Math.abs(strikeI - opts.contactIdx) > winFrames) {
      continue; // velocity jump far from the strike: impostor
    }
    const vPre = segs[k].ms;
    const vPost = segs[k + 1].ms;
    // the strike must dominate: reject bounces (|v| preserved), rolls and
    // decelerations; require a real exit speed (> 2 m/s ≈ 7.2 km/h)
    if (vPost < 2) continue;
    // physical exit-speed ceiling: even an elite volley stays < ~40 m/s
    // (144 km/h); beyond that this is a detector teleport, not a football
    if (vPost > 40) continue;
    if (vPost < vPre * domMul + domAdd) continue;
    cands.push({ k, score: vPost - vPre, preMs: vPre });
  }
  cands.sort((a, b) => b.score - a.score);

  /** Post-strike continuity (anti-teleport): look at the samples AFTER the
   *  strike inside the fit window. A struck ball KEEPS MOVING — the median
   *  step between consecutive post samples must exceed ~4 cm. A detector that
   *  teleported onto a different object shows one huge jump and then a
   *  STATIONARY cluster (median step ≈ 0) — rejected, whoever far it sits. */
  const postVerified = (k: number): boolean => {
    const strikeEnd = segs[k + 1].i1;
    const strikeT = track.find((p) => p.i === segs[k + 1].i0)?.t ?? 0;
    const after = track.filter((p) => p.i > strikeEnd && p.t - strikeT <= 0.35);
    if (after.length < 2) return true; // too few samples to verify — trust the fit
    const steps: number[] = [];
    for (let s = 1; s < after.length; s++) {
      const a = after[s - 1];
      const b = after[s];
      if (b.i - a.i > 4) continue; // a gap, not a step
      steps.push((Math.hypot((b.x - a.x) * width, (b.y - a.y) * height) * cmPerPx) / 100);
    }
    if (!steps.length) return true;
    steps.sort((x, y) => x - y);
    const median = steps[Math.floor(steps.length / 2)];
    return median >= 0.04;
  };

  let bestK = -1;
  let preMs = 0;
  for (const cand of cands) {
    if (postVerified(cand.k)) {
      bestK = cand.k;
      preMs = cand.preMs;
      break;
    }
  }
  if (bestK === -1) return none;

  const strikeSeg = segs[bestK + 1];
  const contactIdxMeas = strikeSeg.i0; // displacement away starts here
  // the true strike point: where the ball was when the launch began
  const strikePt = track.find((p) => p.i === strikeSeg.i0) ?? null;
  const ballPosAtContact: [number, number] | null = strikePt
    ? [strikePt.x, strikePt.y]
    : null;

  // exit velocity: conf-weighted LSQ over up to 0.35 s from the strike
  // (the ball may leave the frame — the fit stops at the last sample)
  const launchStart = track.findIndex((p) => p.i === strikeSeg.i0);
  if (launchStart === -1) return { ...none, contactIdx: contactIdxMeas, ballPosAtContact };
  const pts: BallPoint[] = [];
  for (let k = launchStart; k < track.length; k++) {
    if (track[k].t - track[launchStart].t > 0.35) break;
    pts.push(track[k]);
  }
  if (pts.length < 3) return { ...none, contactIdx: contactIdxMeas, ballPosAtContact };
  const ts = pts.map((p) => p.t);
  const xs = pts.map((p) => p.x * width);
  const ys = pts.map((p) => p.y * height);
  const ws = pts.map((p) => Math.max(0.1, p.conf));
  const dt = ts[ts.length - 1] - ts[0];
  if (dt <= 0.04) return { ...none, contactIdx: contactIdxMeas, ballPosAtContact };

  const vx = slope(ts, xs, ws); // px/s
  const vy = slope(ts, ys, ws);
  const vPx = Math.hypot(vx, vy);
  if (!Number.isFinite(vPx) || vPx <= 0) return { ...none, contactIdx: contactIdxMeas, ballPosAtContact };

  const ms = (vPx * cmPerPx) / 100;
  const kmh = ms * 3.6;
  // plausible strike range: below ~8 km/h it is a touch, not a strike
  if (kmh < 8 || kmh > 160) return { ...none, contactIdx: contactIdxMeas, ballPosAtContact };

  const launchDeg = clamp((Math.atan2(-vy, vx) * 180) / Math.PI, -30, 85);
  const rad = (launchDeg * Math.PI) / 180;
  const carry =
    rad > 0 && rad < (75 * Math.PI) / 180
      ? Math.round(((ms * ms * Math.sin(2 * rad)) / 9.81) * 10) / 10
      : null;

  return {
    speed_kmh: Math.round(kmh * 10) / 10,
    launch_deg: Math.round(launchDeg),
    carry_m: carry,
    contactIdx: contactIdxMeas,
    ballPosAtContact,
    samples: pts.length,
    restStable: preMs < 0.35,
  };
}

/** Weighted least-squares slope of y over t. */
function slope(ts: number[], ys: number[], ws: number[]): number {
  let sw = 0;
  let st = 0;
  let sy = 0;
  let stt = 0;
  let sty = 0;
  for (let i = 0; i < ts.length; i++) {
    const w = ws[i];
    sw += w;
    st += w * ts[i];
    sy += w * ys[i];
    stt += w * ts[i] * ts[i];
    sty += w * ts[i] * ys[i];
  }
  const det = sw * stt - st * st;
  if (Math.abs(det) < 1e-9) return 0;
  return (sw * sty - st * sy) / det;
}

/* ------------------------------------------------------------------ */
/* EdgeTAM agreement check                                             */
/* ------------------------------------------------------------------ */

/**
 * Do the EdgeTAM pixel-mask centroids agree with the D-FINE measurement of
 * record? EdgeTAM can drift onto a lookalike once the ball blurs or leaves
 * the frame; when the two disagree the D-FINE track wins and the edge
 * payload is dropped (honest, not catastrophic).
 */
export function edgeAgreesWithTrack(
  edge: { i: number; x: number; y: number }[],
  track: BallPoint[],
): boolean {
  const measured = track.filter((p) => p.src === "det");
  if (measured.length < 4 || edge.length < 4) return false;
  const byI = new Map(edge.map((e) => [e.i, e]));
  const errs: number[] = [];
  for (const p of measured) {
    const e = byI.get(p.i);
    if (e) errs.push(Math.hypot(e.x - p.x, e.y - p.y));
  }
  if (errs.length < 4) return false;
  errs.sort((a, b) => a - b);
  const med = errs[Math.floor(errs.length / 2)];
  const p75 = errs[Math.floor(errs.length * 0.75)];
  return med <= 0.055 && p75 <= 0.09;
}

/* ------------------------------------------------------------------ */
/* the pass                                                            */
/* ------------------------------------------------------------------ */

/** Neutral result used when the pass fails outright (never fakes data). */
export function emptyBallPass(): BallPassResult {
  return {
    engine: "none",
    ep: "none",
    track: [],
    seed: null,
    contactDet: null,
    launch: { speed_kmh: null, launch_deg: null, carry_m: null, contactIdx: null, ballPosAtContact: null, samples: 0, restStable: false },
    ms: 0,
    framesWithDet: 0,
  };
}

/** Velocity-locked ball state for the predictive crop pass. */
interface LockState {
  x: number;
  y: number;
  /** frame-width fractions / second */
  vx: number;
  /** frame-height fractions / second */
  vy: number;
  r: number;
  i: number;
  t: number;
  misses: number;
}

/**
 * Run the on-device ball pass over a clip: adaptive detect (predictive
 * crop-zoom -> full frame -> plant-foot zoom), cluster with confidence
 * gates, pick the ball, build the track and fit the launch. Never throws
 * for "no ball found" — returns engine:"none" so callers degrade honestly.
 */
export async function runBallPass(file: File, opts: BallPassOptions): Promise<BallPassResult> {
  const started = performance.now();
  const none: BallPassResult = {
    engine: "none",
    ep: "none",
    track: [],
    seed: null,
    contactDet: null,
    launch: { speed_kmh: null, launch_deg: null, carry_m: null, contactIdx: null, ballPosAtContact: null, samples: 0, restStable: false },
    ms: 0,
    framesWithDet: 0,
  };
  const n = opts.frames.length;
  if (n < 4) return { ...none, ms: performance.now() - started };

  const ep: "wasm" | "none" = await getSession()
    .then((s) => s.ep)
    .catch(() => "none" as const);
  if (ep === "none") return { ...none, ms: performance.now() - started };

  const probe = await probeVideo(file);
  const { video } = probe;
  const fps = opts.fps || probe.fps || 30;
  const W = opts.width || probe.width || 640;
  const H = opts.height || probe.height || 480;

  // ---- sampling: sparse everywhere, DENSE around the pose contact -----
  // the strike is where every measured number comes from; the rest of the
  // clip only needs the track shape.
  const stride = clamp(Math.round(fps / 15), 1, 3);
  const sampleSet = new Set<number>();
  for (let i = 0; i < n; i += stride) sampleSet.add(i);
  sampleSet.add(n - 1);
  if (opts.contactIdx !== null) {
    const wFrames = Math.round(0.45 * fps);
    const lo = clamp(opts.contactIdx - wFrames, 0, n - 1);
    const hi = clamp(opts.contactIdx + wFrames, 0, n - 1);
    for (let i = lo; i <= hi; i++) sampleSet.add(i);
  }
  const indices = [...sampleSet].sort((a, b) => a - b);

  const byIndex = new Map<number, BallDet[]>();
  let lock: LockState | null = null;

  try {
    let done = 0;
    for (const i of indices) {
      const t = opts.frames[i].t;
      video.currentTime = Math.min(Math.max(0, t), Math.max(0, probe.durSec - 1 / fps));
      await onceSeeked(video);

      let det: BallDet | null = null;

      // (1) predictive crop-zoom around the locked ball
      if (lock) {
        const dt = Math.max(1e-3, t - lock.t);
        const predX = clamp(lock.x + lock.vx * dt, 0, 1);
        const predY = clamp(lock.y + lock.vy * dt, 0, 1);
        const vPx = Math.hypot(lock.vx * W, lock.vy * H);
        let winPx = clamp(Math.max(lock.r * W * 4, 0.1 * W) + vPx * dt * 0.8, 0.1 * W, 0.45 * W);
        if (winPx >= W || winPx >= H) {
          winPx = Math.min(W, H);
        }
        const cxPx = clamp(predX * W, winPx / 2, W - winPx / 2);
        const cyPx = clamp(predY * H, winPx / 2, H - winPx / 2);
        const crop: CropRect = {
          x0: (cxPx - winPx / 2) / W,
          y0: (cyPx - winPx / 2) / H,
          w: winPx / W,
          h: winPx / H,
        };
        try {
          const dets = await detectBallInCrop(video, crop);
          if (dets.length && dets[0].conf >= 0.5) det = dets[0];
        } catch {
          // crop pass must never kill the run
        }
      }

      // (2) full frame (high bar when unlocked — impostors hover at 0.25)
      if (!det) {
        const dets = await detectBall(video);
        const best = dets[0] ?? null;
        if (best && best.conf >= 0.62) det = best;
        else if (best && best.conf >= 0.48 && best.w >= 0.008 && best.w <= 0.25) det = best;
      }

      // (3) plant-foot zoom near the strike: the ball rests beside the
      // plant foot — crop around its landmark at native resolution
      if (!det && opts.kicker) {
        const nearStrike =
          opts.contactIdx !== null
            ? i >= opts.contactIdx - Math.round(1.0 * fps) && i <= opts.contactIdx + Math.round(0.15 * fps)
            : i <= Math.round(n * 0.5);
        if (nearStrike) {
          const plantIdx = opts.kicker === "right" ? LM.lAnk : LM.rAnk;
          const kp = opts.frames[i].p[plantIdx];
          if (kp && (kp[2] ?? 0) >= 0.5) {
            const winW = 0.42; // square-in-pixels window around the plant foot
            const winH = (winW * W) / H;
            const crop: CropRect = {
              x0: clamp(kp[0] - winW / 2, 0, 1 - winW),
              y0: clamp(kp[1] - winH / 2, 0, 1 - winH),
              w: winW,
              h: winH,
            };
            try {
              const dets = await detectBallInCrop(video, crop);
              if (dets.length && dets[0].conf >= 0.55) det = dets[0];
            } catch {
              // never fatal
            }
          }
        }
      }

      if (det) {
        const prev = byIndex.get(i);
        if (!prev || det.conf > prev[0].conf) byIndex.set(i, [det]);
        // velocity lock update (smoothed)
        if (lock && i > lock.i) {
          const dt = Math.max(1e-3, t - lock.t);
          const vx = (det.cx - lock.x) / dt;
          const vy = (det.cy - lock.y) / dt;
          lock.vx = 0.35 * lock.vx + 0.65 * vx;
          lock.vy = 0.35 * lock.vy + 0.65 * vy;
          lock.x = det.cx;
          lock.y = det.cy;
          lock.r = Math.max(det.w, det.h) / 2;
          lock.i = i;
          lock.t = t;
          lock.misses = 0;
        } else if (!lock) {
          lock = {
            x: det.cx,
            y: det.cy,
            vx: 0,
            vy: 0,
            r: Math.max(det.w, det.h) / 2,
            i,
            t,
            misses: 0,
          };
        }
      } else if (lock) {
        lock.misses++;
        if (lock.misses >= 3) lock = null; // re-acquire from scratch
      }

      done++;
      opts.onProgress?.(done, indices.length);
      // yield to the macrotask queue so the progress UI paints even when the
      // WASM EP runs the inference on the main thread
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    video.pause();
    URL.revokeObjectURL(probe.url);
  }

  const framesWithDet = byIndex.size;
  if (!framesWithDet) return { ...none, ep, ms: performance.now() - started };

  const clusters = clusterDetections(byIndex, stride, W, H);
  const winner = pickBallCluster(clusters, opts.frames, {
    fps,
    width: W,
    height: H,
    contactIdx: opts.contactIdx,
    cmPerPx: opts.cmPerPx,
  });
  if (!winner || winner.cluster.dets.length < 2) {
    return { ...none, ep, ms: performance.now() - started, framesWithDet };
  }

  return {
    engine: "dfine",
    ep,
    track: winner.track,
    seed: winner.cluster.dets[0].det,
    contactDet: winner.contactDet ?? winner.cluster.dets[0].det,
    launch: winner.launch,
    ms: performance.now() - started,
    framesWithDet,
  };
}
