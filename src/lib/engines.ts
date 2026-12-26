"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { EngineConfig, EngineCatalogEntry, EngineId } from "@/lib/types";

/**
 * Static metadata for the Engine Hub cards. Run 3 renders cards from this
 * catalog: gates badges, unlock chips, the integration accordion (contract +
 * deploy snippet) and the worker-code dialog.
 */
export const ENGINE_CATALOG: Record<EngineId, EngineCatalogEntry> = {
  mediapipe: {
    id: "mediapipe",
    name: "On-Device Vision Pack",
    tagline:
      "MediaPipe pose + matting, D-FINE-Nano ball detection and EdgeTAM pixel masks. All real, all local.",
    gated: false,
    unlocks: [
      "33-point 3D pose + six-cue biomechanics (MediaPipe)",
      "Real player matting + follow cam (244 KB segmenter)",
      "Ball detection, track and measured exit speed (D-FINE-Nano, ICLR 2025)",
      "Pixel-perfect ball masks (Meta EdgeTAM in MediaPipe, WebGPU)",
      "Works fully offline after the first model load",
    ],
    docs: "Runs entirely in this browser: MediaPipe tasks-vision 1.5.0 (self-hosted WASM, GPU delegate) for pose and matting, D-FINE-Nano COCO (Apache-2.0, 15.4 MB ONNX) via onnxruntime-web 1.31 WASM SIMD (deterministic - the WebGPU execution provider is deliberately disabled after it produced garbage detections on some drivers) for the ball, and EdgeTAM-S512 (36.7 MB, WebGPU) for ball pixel masks. No setup, no account, no tokens - the real pipeline is the default.",
    local: true,
    gates: ["ON-DEVICE", "NO SETUP", "REAL BY DEFAULT"],
  },
  "pitchlab-engine": {
    id: "pitchlab-engine",
    name: "PitchLab Engine (Python/GPU)",
    tagline: "Remote ball tracking, real ball speed and a VLM technique score.",
    gated: true,
    unlocks: [
      "True ball speed and launch angle (est off)",
      "VLM technique score blended 55/45 into the score",
      "Per-kick coaching narration",
    ],
    docs: "FastAPI wrapper around your own pitchlab engine: POST the clip, get the report. GPU recommended for the VLM.",
    local: false,
    gates: ["GPU", "SELF-HOSTED"],
    repo: "github.com/alasaar/pitchlab (MIT)",
    workerFile: "engine_server.py",
    deploySnippet: "python engine_server.py --host 0.0.0.0 --port 7861",
    integration:
      "Run the engine_server.py worker next to your existing pitchlab install (local GPU box or Kaggle notebook), or one-click a free ZeroGPU Space from the Make-it-real panel. It exposes GET /health and POST /analyze (multipart video) and maps your engine's report onto the PitchLab web contract below. Paste the worker URL here, add your bearer token, test the connection, then pick 'PitchLab Engine (remote)' in the Kick Lab.",
    contract: {
      request: `POST {endpoint}/analyze   (multipart/form-data)
Authorization: Bearer <token>
video: <file>              # mp4/webm, 2-10 s side-on kick`,
      response: `{
  "contact_frame": 41,
  "kicker": "right",
  "phases": { "approach": [0, 18], "plant": [19, 29],
              "backswing": [20, 39], "contact": [41, 41],
              "follow": [43, 59] },
  "metrics": [ { "id": "approach", "name": "Approach angle",
                 "unit": "deg", "value": 38.2, "score": 100,
                 "verdict": "good" }, ... ],
  "biomech_score": 78,
  "score": 81,
  "ball":   { "speed_kmh": 96.4, "launch_deg": 14, "est": false },
  "attrs":  { "PACE": 82, "POWER": 90, "TECHNIQUE": 74,
              "BALANCE": 66, "AGILITY": 88 },
  "vision": { "narration_en": "...", "narration_ar": "...",
              "technique_score": 84, "mistakes": ["..."] },
  "meta":   { "fps": 30, "w": 540, "h": 960, "n": 63 }
}`,
    },
  },
  advanced: {
    id: "advanced",
    name: "Advanced Engine — SAM 3.1 + SAM 3D Body",
    tagline: "One deploy, two Meta SOTA models: concept segmentation in video + the MHR body mesh. They form the advanced engine together.",
    gated: true,
    unlocks: [
      "SAM 3.1 concept masks + tracks: 'player' and 'football' segmented across the whole clip (Mar 2026 checkpoints)",
      "SAM 3D Body full-body mesh (Nov 2025) rendered in the 3D Lab — Momentum Human Rig, the successor of SMPL-X",
      "Your captured MediaPipe pose keypoints prompt the mesh fit (higher accuracy, no separate detector needed)",
      "One Space, one engine token — both models run as one pipeline behind it",
      "No manual weight uploads: the Space downloads the gated checkpoints under your own license acceptance",
    ],
    docs:
      "Gated HF repos facebook/sam3 (SAM 3.1, released 2026-03-27) and facebook/sam-3d-body-dinov3 (SAM 3D Body, released 2025-11-19). ONE ZeroGPU Space serves both queue APIs: /segment (SAM 3.1 video predictor over the clip) and /pose (SAM 3D Body over the contact frame, optionally keypoint-prompted). SAM 3D Body outputs the Momentum Human Rig (MHR) — Meta's parametric body that supersedes SMPL-X — so nothing is uploaded by hand, ever.",
    local: false,
    gates: ["GATED HF REPOS", "LICENSED", "GPU"],
    repo: "facebook/sam3 + facebook/sam-3d-body-dinov3",
    workerFile: "advanced_worker.py",
    deploySnippet: "HF_TOKEN=hf_xxx python advanced_worker.py --port 7862",
    integration:
      "Accept the license on BOTH model pages (facebook/sam3 and facebook/sam-3d-body-dinov3), then one-click the free ZeroGPU Space from the Make-it-real panel — your HF token becomes a Space secret and the weights download inside your own Space at startup. Deploy ONCE and share the endpoint + engine token with the whole team (each card's endpoint fields); teammates never deploy anything. Two models, one Space: analyzing a clip upgrades the overlay masks in the background via SAM 3.1, and the 3D Lab's 'Send contact frame' button fits the SAM 3D Body mesh. Or run advanced_worker.py on any CUDA 12.6 GPU box (Python 3.12+, torch 2.7+).",
    contract: {
      request: `POST {endpoint}/segment   (multipart/form-data)
Authorization: Bearer <token>
video: <file>              # the kick clip
timestamps: [0.0, 0.5, 1.0]  # <=60 sampled frames

POST {endpoint}/pose      (JSON)
Authorization: Bearer <token>
{ "image": "data:image/jpeg;base64,...",   # contact frame
  "keypoints": [[x, y, z], ...] }          # optional MediaPipe prompt`,
      response: `// /segment
{ "frames": [ { "t": 0.0,
                "player_bbox": [x, y, w, h],
                "ball": { "x": 0.51, "y": 0.72, "r": 0.02 },
                "mask_rle": "..." } ],
  "ball_track": [ { "t": 0.0, "x": 0.51, "y": 0.72 } ] }

// /pose
{ "vertices": [[x, y, z], ...],   // MHR mesh, float32, meters
  "faces":    [[a, b, c], ...],
  "joints":   [[x, y, z], ...],
  "source":   "sam3d" }`,
    },
  },
};

function defaultEngine(id: EngineId): EngineConfig {
  if (id === "mediapipe")
    return { enabled: true, endpoint: "", token: "", status: "ready" };
  return { enabled: false, endpoint: "", token: "", status: "unconfigured" };
}

interface EnginesState {
  engines: Record<EngineId, EngineConfig>;
  /** Run 5: the user's HuggingFace token (localStorage only) — used by the
   *  Engine Hub to provision Spaces and to reach private ones. */
  hfToken: string;
  setEngine: (id: EngineId, patch: Partial<EngineConfig>) => void;
  resetEngine: (id: EngineId) => void;
  setHfToken: (t: string) => void;
}

/** Per-engine configuration, persisted to localStorage ("pitchlab-engines"). */
export const useEngineStore = create<EnginesState>()(
  persist(
    (set) => ({
      engines: {
        mediapipe: defaultEngine("mediapipe"),
        "pitchlab-engine": defaultEngine("pitchlab-engine"),
        advanced: defaultEngine("advanced"),
      },
      hfToken: "",
      setEngine: (id, patch) =>
        set((s) => ({ engines: { ...s.engines, [id]: { ...s.engines[id], ...patch } } })),
      resetEngine: (id) => set((s) => ({ engines: { ...s.engines, [id]: defaultEngine(id) } })),
      setHfToken: (t) => set({ hfToken: t.slice(0, 300) }),
    }),
    {
      name: "pitchlab-engines",
      /* Storage migration: browsers that ran the old sam3/sam3d/smplx builds
       * carry a persisted engines record with retired keys. Rebuild from the
       * current defaults, overlaying only the fields that still exist — a
       * stale `sam3`/`sam3d` endpoint (old, pre-unification Space) is NOT
       * carried into `advanced`, because the unified Space must be deployed
       * once and re-registered. */
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<{ engines?: Record<string, unknown>; hfToken?: unknown }>;
        const engines = { ...current.engines };
        const prev = p.engines ?? {};
        for (const id of Object.keys(engines) as EngineId[]) {
          const src = prev[id] as Partial<EngineConfig> | undefined;
          if (!src || typeof src !== "object") continue;
          engines[id] = {
            enabled: src.enabled === true,
            endpoint: typeof src.endpoint === "string" ? src.endpoint.slice(0, 300) : "",
            token: typeof src.token === "string" ? src.token.slice(0, 300) : "",
            status: src.status === "ready" || src.status === "error" ? src.status : "unconfigured",
            ...(typeof src.routeToken === "string" ? { routeToken: src.routeToken.slice(0, 300) } : {}),
          };
        }
        return {
          ...current,
          engines,
          hfToken: typeof p.hfToken === "string" ? p.hfToken.slice(0, 300) : current.hfToken,
        };
      },
    },
  ),
);

/** Sidebar footer dot: green = local simulator ready, amber = remote engine configured. */
export function engineDotColor(engines: Record<EngineId, EngineConfig>): "green" | "amber" {
  const remoteConfigured = (
    Object.keys(engines) as EngineId[]
  ).some((id) => id !== "mediapipe" && engines[id].enabled && engines[id].endpoint);
  return remoteConfigured ? "amber" : "green";
}

/** Status dot state for an Engine Hub card. */
export function engineCardStatus(
  id: EngineId,
  cfg: EngineConfig,
): { label: string; tone: "lime" | "amber" | "gray" | "danger" } {
  if (id === "mediapipe") return { label: "Ready", tone: "lime" };
  if (cfg.status === "error") return { label: "Error", tone: "danger" };
  if (cfg.enabled && cfg.endpoint && cfg.status === "ready") return { label: "Connected", tone: "lime" };
  if (cfg.endpoint) return { label: "Not tested", tone: "amber" };
  return { label: "Not configured", tone: "gray" };
}

/* ------------------------------------------------------------------ */
/* Run 5 — "make it real": two-tier auth, health cache, Auto mode      */
/* ------------------------------------------------------------------ */

/**
 * Auth headers for every engine proxy call.
 *
 * Local/public workers: Authorization = the engine token (unchanged).
 * Private HF Spaces: Authorization = the HF token (router auth) and
 * X-Engine-Token = the engine token (the worker's own secret).
 */
export function engineFetchHeaders(cfg: EngineConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  if (cfg.routeToken) {
    headers.Authorization = `Bearer ${cfg.routeToken}`;
    if (cfg.token) headers["X-Engine-Token"] = cfg.token;
  } else if (cfg.token) {
    headers.Authorization = `Bearer ${cfg.token}`;
  }
  return headers;
}

/** Configured = enabled with a non-empty endpoint. */
export function engineConfigured(cfg: EngineConfig): boolean {
  return cfg.enabled && !!cfg.endpoint.trim();
}

export interface EngineHealth {
  ok: boolean;
  latencyMs: number;
  at: number;
  error?: string;
}

const healthCache: Partial<Record<EngineId, EngineHealth>> = {};
const HEALTH_TTL_MS = 45_000;

/** Last known health without probing (null when never checked). */
export function cachedHealth(id: EngineId): EngineHealth | null {
  return healthCache[id] ?? null;
}

/**
 * Probe {endpoint}/health through the server proxy, cached for 45 s so the
 * Auto mode adds at most one fast round-trip per minute. 8 s hard timeout.
 */
export async function checkEngineHealth(
  id: EngineId,
  cfg: EngineConfig,
  opts: { force?: boolean } = {},
): Promise<EngineHealth> {
  if (id === "mediapipe") return { ok: true, latencyMs: 0, at: Date.now() };
  const cached = healthCache[id];
  if (!opts.force && cached && Date.now() - cached.at < HEALTH_TTL_MS) return cached;
  if (!engineConfigured(cfg)) {
    const entry = { ok: false, latencyMs: 0, at: Date.now(), error: "not configured" };
    healthCache[id] = entry;
    return entry;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const started = Date.now();
    const res = await fetch(`/api/engines/${id}/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...engineFetchHeaders(cfg) },
      body: JSON.stringify({ endpoint: cfg.endpoint }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    const entry: EngineHealth = {
      ok: data?.ok === true,
      latencyMs: Date.now() - started,
      at: Date.now(),
      error: data?.ok === true ? undefined : data?.error ?? "health check failed",
    };
    healthCache[id] = entry;
    return entry;
  } catch (e) {
    const entry: EngineHealth = {
      ok: false,
      latencyMs: 0,
      at: Date.now(),
      error: e instanceof Error && e.name === "AbortError" ? "engine did not respond in time" : "health check failed",
    };
    healthCache[id] = entry;
    return entry;
  } finally {
    clearTimeout(timer);
  }
}

/** Auto-mode resolution: remote PitchLab Engine when healthy, else on-device. */
export async function resolveAutoEngine(
  cfgs: Record<EngineId, EngineConfig>,
): Promise<{ mode: "remote" | "local"; health: EngineHealth | null }> {
  const remote = cfgs["pitchlab-engine"];
  if (engineConfigured(remote)) {
    const health = await checkEngineHealth("pitchlab-engine", remote);
    if (health.ok) return { mode: "remote", health };
    return { mode: "local", health };
  }
  return { mode: "local", health: null };
}
