/**
 * PitchLab 3 — HuggingFace Space definitions for one-click engine deploys.
 *
 * This module is PURE (no Node APIs): the provision route uses it to build the
 * files it commits to the Space, and the Engine Hub UI imports the same defs
 * for hardware options and guidance. One source of truth.
 *
 * WHY ONE UNIFIED ADVANCED SPACE (December 2026 HF policy):
 *   HuggingFace moved the free tier: free personal accounts can host Static
 *   Spaces and up to 2 Gradio Spaces on ZeroGPU; Gradio/Docker Spaces on
 *   cpu-basic now require a PRO subscription ($9/mo) — creating one without
 *   it fails with HTTP 402. ZeroGPU also beats cpu-basic for our engines: a
 *   shared 48 GB GPU. The advanced capabilities — SAM 3.1 (video concept
 *   masks) and SAM 3D Body (MHR mesh) — are PIPELINE STAGES of one advanced
 *   engine, so they ship as ONE Space exposing two queue APIs (/segment,
 *   /pose): one deploy, one token, and the 2 free ZeroGPU slots still cover
 *   the PitchLab Engine too. Every Space this app deploys is a
 *   PUBLIC, token-gated Gradio app (SDK "gradio", hardware "zero-a10g"):
 *   inference endpoints check the ENGINE_TOKEN secret, and callers may send
 *   their own HF token (Authorization) so ZeroGPU usage counts against their
 *   own daily quota.
 *
 * Licensing: the committed files contain ONLY our own worker code and Gradio
 * glue. Gated model weights are never committed — they are downloaded at Space
 * runtime with the HF token stored as a Space secret, under the deploying
 * user's own license acceptance.
 */

import type { EngineId } from "@/lib/types";

/** The two engines that can be provisioned as Spaces. */
export type SpaceEngineId = Extract<EngineId, "pitchlab-engine" | "advanced">;

export const SPACE_ENGINE_IDS: readonly SpaceEngineId[] = [
  "pitchlab-engine",
  "advanced",
];

/** SDK + runtime pins for the generated Spaces. ZeroGPU officially supports
 *  Python 3.10.13 and 3.12.12; the advanced worker needs 3.12+ because the
 *  sam3 package requires it (Python 3.12+, torch 2.7+, CUDA 12.6+). */
export const SPACE_SDK = "gradio" as const;
export const SPACE_GRADIO_VERSION = "6.33.0";
export const SPACE_PYTHON_VERSION = "3.10";

/** Default local worker ports (README quick-start / deploy snippets). */
export const LOCAL_PORTS: Record<SpaceEngineId, number> = {
  "pitchlab-engine": 7861,
  advanced: 7862,
};

/**
 * Hardware flavors surfaced in the UI. `zero-a10g` (ZeroGPU) is the only
 * flavor a free account can create; paid GPU flavors need billing, cpu-basic
 * needs PRO.
 */
export const HARDWARE_OPTIONS = [
  {
    value: "zero-a10g",
    label: "ZeroGPU — free",
    note: "Shared 48 GB GPU, free for HF accounts 30+ days old (up to 2 ZeroGPU Spaces, ~60 s per call). SAM 3.1 + SAM 3D Body fly on this.",
    free: true,
  },
  {
    value: "cpu-basic",
    label: "CPU basic — needs PRO",
    note: "HF requires a PRO subscription ($9/mo) for cpu-basic Gradio Spaces. Fine for the PitchLab Engine if you have PRO; the advanced models need the GPU anyway.",
    pro: true,
  },
  {
    value: "t4-small",
    label: "T4 small — paid",
    note: "16 GB dedicated GPU, billed by the minute (needs a payment method + prepaid credits).",
    billing: true,
  },
  {
    value: "l4x1",
    label: "L4 — paid",
    note: "24 GB dedicated GPU, billed by the minute.",
    billing: true,
  },
  {
    value: "a10g-small",
    label: "A10G small — paid",
    note: "24 GB dedicated GPU, billed by the minute.",
    billing: true,
  },
] as const;

export type HardwareFlavor = (typeof HARDWARE_OPTIONS)[number]["value"];

export interface SpaceDef {
  id: SpaceEngineId;
  /** default Space repo name (under the deploying user's namespace) */
  spaceName: string;
  /** README title shown on HF */
  title: string;
  /** README front-matter emoji — MUST be a real emoji character: the Hub
   *  validates it on commit against /\p{Extended_Pictographic}/u and answers
   *  400 (Zod-style "fails to match the required pattern") otherwise. */
  emoji: string;
  /** worker file in public/engine, committed verbatim into the Space */
  workerFile: string;
  /** extra engine files from public/engine committed VERBATIM into the Space
   *  (the vendored pitchlab engine — removes the pip-package dependency that
   *  broke the first deploy: `pip install pitchlab` resolved to nothing on
   *  PyPI and the whole image build died at requirements.txt). */
  vendorFiles?: string[];
  /** apt packages written to packages.txt (HF installs them BEFORE pip) —
   *  e.g. libgl1/libglib2.0-0 for opencv-python's import on slim images. */
  aptPackages?: string[];
  /** pip requirements (gradio/spaces/torch are appended automatically) */
  requirements: string[];
  /** true when the engine runs torch on the GPU (adds torch + spaces + @spaces.GPU) */
  usesTorch: boolean;
  /** Space secrets set at deploy time */
  secrets: { key: string; from: "hfToken" | "engineToken" }[];
  /** Space variables set at deploy time */
  variables: { key: string; value: string }[];
  defaultHardware: HardwareFlavor;
  gpuRecommended: boolean;
  /** shown in the deploy UI when the user picks CPU hardware */
  cpuNote: string;
  /** python_version pinned in the README front-matter (ZeroGPU: 3.10 or 3.12) */
  pythonVersion: string;
  /* ---- Gradio app generation ---- */
  /** queue-API endpoint names the web app calls (health is always added) */
  apis: ("analyze" | "segment" | "pose")[];
  /** short markdown intro rendered in the Space UI */
  blurb: string;
}

export const SPACE_DEFS: Record<SpaceEngineId, SpaceDef> = {
  "pitchlab-engine": {
    id: "pitchlab-engine",
    spaceName: "pitchlab-engine",
    title: "PitchLab Engine",
    emoji: "\u26bd",
    workerFile: "engine_server.py",
    // the user's own engine (github.com/alasaar/pitchlab, MIT), VENDORED into
    // the Space — one deploy, zero external repo dependencies.
    vendorFiles: ["pitchlab.py"],
    aptPackages: ["libgl1", "libglib2.0-0"],
    // torch stack comes with the ZeroGPU image; ultralytics brings opencv.
    // rtmlib's onnxruntime stays CPU-side (its wheels have no CUDA EP) —
    // the watchdog inside pitchlab.py falls back automatically.
    requirements: ["fastapi", "uvicorn", "python-multipart", "numpy", "ultralytics", "rtmlib", "onnxruntime"],
    usesTorch: true,
    secrets: [{ key: "ENGINE_TOKEN", from: "engineToken" }],
    variables: [
      { key: "PITCHLAB_VLM", value: "0" },
      // overlay/reel rendering is wasted work on the Space (the web app has
      // its own overlay canvas) — PITCHLAB_NO_MEDIA=1 skips it in the
      // vendored engine.
      { key: "PITCHLAB_NO_MEDIA", value: "1" },
    ],
    defaultHardware: "zero-a10g",
    gpuRecommended: true,
    cpuNote:
      "Runs, but slowly: YOLO26n detection moves to CPU and every frame of a 10 s clip takes ~100 ms. ZeroGPU (free) keeps it fast — the analyze call runs under @spaces.GPU.",
    pythonVersion: SPACE_PYTHON_VERSION,
    apis: ["analyze"],
    blurb:
      "Remote kick analysis with the pitchlab engine (github.com/alasaar/pitchlab, MIT) — vendored into this Space. YOLO26 person+ball detection on the GPU, RTMW 133-keypoint pose, six measured cues and real ball speed, mapped onto the PitchLab 3 web contract.",
  },
  advanced: {
    id: "advanced",
    spaceName: "pitchlab-advanced",
    title: "PitchLab Advanced Engine",
    emoji: "\u26bd",
    workerFile: "advanced_worker.py",
    // sam3 installs from its pip-installable GitHub repo (the SAM 3.1 video
    // predictor); decord/psutil are its video extras. sam-3d-body is cloned
    // at Space startup by the worker (the repo is not a pip package), then
    // imported from the checkout.
    // pkg_resources (imported by sam3.model_builder) ships in setuptools —
    // absent from the py3.12 images, its ModuleNotFoundError killed every
    // /segment call until setuptools was pinned into the image build.
    requirements: [
      "setuptools",
      "fastapi",
      "uvicorn",
      "python-multipart",
      "opencv-python-headless",
      "numpy",
      "pillow",
      "huggingface_hub",
      "sam3 @ git+https://github.com/facebookresearch/sam3.git",
      "decord",
      "psutil",
    ],
    usesTorch: true,
    secrets: [
      { key: "HF_TOKEN", from: "hfToken" },
      { key: "ENGINE_TOKEN", from: "engineToken" },
    ],
    variables: [],
    defaultHardware: "zero-a10g",
    gpuRecommended: true,
    cpuNote:
      "The advanced models are GPU-only (torch 2.7+, CUDA 12.6+). ZeroGPU is the free path; a CPU host cannot run them.",
    pythonVersion: "3.12",
    apis: ["segment", "pose"],
    blurb:
      "One Space, two Meta SOTA models: SAM 3.1 segments 'player' and 'football' across the clip (queue API `segment`) and SAM 3D Body fits a full-body MHR mesh to the contact frame (queue API `pose`). Gated weights download at runtime with this Space's HF_TOKEN secret, under the deploying user's own license acceptance.",
  },
};

/** Validate a Space name the same way the Hub does. */
export function validSpaceName(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9-_]{0,95}$/.test(name);
}

/** The *.hf.space app subdomain for a repo (namespace-name, lowercased). */
export function spaceSubdomain(namespace: string, name: string): string {
  return `${namespace}-${name}`
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-");
}

export function spaceUrls(repoId: string) {
  const [ns, name] = repoId.split("/");
  const sub = ns && name ? spaceSubdomain(ns, name) : "";
  return {
    repoUrl: `https://huggingface.co/spaces/${repoId}`,
    settingsUrl: `https://huggingface.co/spaces/${repoId}/settings`,
    filesUrl: `https://huggingface.co/spaces/${repoId}/blob/main`,
    appUrl: sub ? `https://${sub}.hf.space` : "",
  };
}

export interface SpaceFile {
  path: string;
  content: string;
  encoding: "utf-8" | "base64";
}

/* ------------------------------------------------------------------ */
/* Generated files: README.md / app.py / requirements.txt              */
/* ------------------------------------------------------------------ */

/** Build the README.md with the Gradio Space front-matter. */
function readmeFile(def: SpaceDef): SpaceFile {
  return {
    path: "README.md",
    encoding: "utf-8",
    content: `---
title: ${def.title}
emoji: ${def.emoji}
colorFrom: green
colorTo: indigo
sdk: ${SPACE_SDK}
sdk_version: ${SPACE_GRADIO_VERSION}
python_version: "${def.pythonVersion}"
app_file: app.py
pinned: false
---

# ${def.title}

Self-hosted PitchLab 3 engine worker, deployed from the PitchLab Engine Hub.

- This is a **public, token-gated** Space: the UI and every inference endpoint
  require this Space's ENGINE_TOKEN secret (sent as the \`token\` argument).
  No tokens or weights are stored in this repository.
- Sending your own HF token as \`Authorization: Bearer ...\` on queue calls
  makes ZeroGPU usage count against **your** daily quota instead of the
  anonymous pool.
- Gated model weights (if any) are downloaded at runtime with this Space's
  HF_TOKEN secret, under the deploying user's own license acceptance.
- Health: queue endpoint \`health\` (or GET /gradio_api/info).
`,
  };
}

/** Python source of the Gradio app wrapping the worker module. */
function appPyFile(def: SpaceDef): SpaceFile {
  const module = def.workerFile.replace(/\.py$/, "");
  const gpuBlock = def.usesTorch
    ? `try:
    import spaces  # ZeroGPU client package; effect-free on non-ZeroGPU hardware

    _GPU = spaces.GPU
except Exception:  # running outside HF / package missing: plain passthrough
    def _GPU(fn=None, **_):
        return fn if fn is not None else (lambda f: f)


`
    : "";

  let fnDefs = "";
  let blocksBody = "";
  if (def.id === "pitchlab-engine") {
    const gpuCall = def.usesTorch
      ? [
          "@_GPU",
          "def _gpu_analyze(video: str) -> Dict[str, Any]:",
          "    return worker.map_report(worker.run_engine(video))",
          "",
          "",
        ].join("\n")
      : "";
    const analyzeBody = def.usesTorch
      ? "        return _gpu_analyze(video)"
      : ["        raw = worker.run_engine(video)", "        return worker.map_report(raw)"].join("\n");
    fnDefs = `${gpuCall}def analyze(video: Optional[str], token: str) -> Dict[str, Any]:
    err = _gate(token)
    if err:
        return err
    if not video:
        return {"error": "upload a kick clip (mp4/webm, 2-10 s) first"}
    try:
${analyzeBody}
    except Exception as exc:
        traceback.print_exc()
        return {"error": str(exc)}`;
    blocksBody = `    with gr.Row():
        video_in = gr.Video(label="Kick clip (mp4/webm)")
        token_in = gr.Textbox(label="Engine token", type="password")
    run_btn = gr.Button("Run", variant="primary")
    out = gr.JSON(label="Result")
    run_btn.click(analyze, inputs=[video_in, token_in], outputs=out, api_name="analyze")`;
  } else {
    // advanced: ONE Space serving SAM 3.1 (/segment) and SAM 3D Body (/pose)
    fnDefs = `@_GPU
def _gpu_segment(video: str, timestamps: Optional[List[float]]) -> Dict[str, Any]:
    return worker.segment_video(video, timestamps)


@_GPU
def _gpu_pose(image_bytes: bytes) -> Dict[str, Any]:
    return worker.pose_image(image_bytes)


def segment(video: Optional[str], timestamps: str, token: str) -> Dict[str, Any]:
    err = _gate(token)
    if err:
        return err
    if not video:
        return {"error": "upload a kick clip first"}
    ts: Optional[List[float]] = None
    if timestamps and timestamps.strip():
        try:
            parsed = json.loads(timestamps)
        except json.JSONDecodeError:
            return {"error": "timestamps must be a JSON array like [0.0, 0.5, 1.0]"}
        if isinstance(parsed, list):
            ts = [float(t) for t in parsed][:600]
    try:
        return _gpu_segment(video, ts)
    except Exception as exc:
        traceback.print_exc()
        return {"error": str(exc)}


def pose(image: Optional[str], token: str) -> Dict[str, Any]:
    err = _gate(token)
    if err:
        return err
    if not image:
        return {"error": "upload the contact-frame image first"}
    try:
        with open(image, "rb") as fh:
            data = fh.read()
        return _gpu_pose(data)
    except Exception as exc:
        traceback.print_exc()
        return {"error": str(exc)}`;
    blocksBody = `    gr.Markdown("### SAM 3.1 - segment the clip (queue API 'segment')")
    with gr.Row():
        video_in = gr.Video(label="Kick clip (mp4/webm)")
        ts_in = gr.Textbox(label="Timestamps JSON", placeholder='[0.0, 0.5, 1.0]  (empty = all frames @30 fps)')
        token_in = gr.Textbox(label="Engine token", type="password")
    run_btn = gr.Button("Segment", variant="primary")
    out = gr.JSON(label="Result")
    run_btn.click(segment, inputs=[video_in, ts_in, token_in], outputs=out, api_name="segment")
    gr.Markdown("### SAM 3D Body - fit the mesh (queue API 'pose')")
    with gr.Row():
        image_in = gr.Image(label="Contact frame", type="filepath")
        pose_token_in = gr.Textbox(label="Engine token", type="password")
    pose_btn = gr.Button("Fit mesh", variant="primary")
    pose_out = gr.JSON(label="Mesh")
    pose_btn.click(pose, inputs=[image_in, pose_token_in], outputs=pose_out, api_name="pose")`;
  }
  const content = `#!/usr/bin/env python3
# Auto-generated by the PitchLab 3 Engine Hub - one-click deploy. Do not edit.
"""
${def.title} - the committed ${def.workerFile} served as a Gradio app.

Why a Gradio app: HuggingFace hosts Gradio Spaces on ZeroGPU for free
accounts (up to 2), while Docker Spaces and cpu-basic Gradio Spaces require
a PRO subscription. This file exposes the worker over the Gradio queue API
so the Space qualifies for ZeroGPU's shared 48 GB GPU.

Queue-API contract (same JSON payloads as the standalone FastAPI worker):
  POST /gradio_api/upload           multipart "files"  -> ["/tmp/.../file"]
${def.apis.map((a) => `  POST /gradio_api/call/${a}      {"data": [args]}   -> {"event_id": ...}
  GET  /gradio_api/call/${a}/{id} SSE -> event: complete, data: [result]`).join("\n")}
  POST /gradio_api/call/health      -> the worker's health payload
  GET  /gradio_api/info             -> API schema

Every inference endpoint takes this Space's ENGINE_TOKEN secret as the
\`token\` argument. Callers may also send their own HF token as
"Authorization: Bearer ..." so ZeroGPU usage counts against their quota.
"""
from __future__ import annotations

import json
import os
import traceback
from typing import Any, Dict, List, Optional

import gradio as gr

import ${module} as worker

ENGINE_TOKEN = os.environ.get("ENGINE_TOKEN", "").strip()

${gpuBlock}def _gate(token: str) -> Optional[Dict[str, Any]]:
    if ENGINE_TOKEN and token != ENGINE_TOKEN:
        return {"error": "unauthorized - pass this Space's ENGINE_TOKEN as the token argument"}
    return None


${fnDefs}


def health() -> Dict[str, Any]:
    return worker.health()


with gr.Blocks(title="${def.title}") as demo:
    gr.Markdown(
        """
# ${def.title}

${def.blurb}

Public, token-gated Space: **every call needs the ENGINE_TOKEN** (the
\`token\` argument). ZeroGPU calls are capped around 60 s per request.
        """.strip()
    )
${blocksBody}
    health_btn = gr.Button("Health check", variant="secondary")
    health_out = gr.JSON(label="Health")
    health_btn.click(health, inputs=[], outputs=health_out, api_name="health")

demo.launch(server_name="0.0.0.0", server_port=7860)
`;
  return { path: "app.py", encoding: "utf-8", content };
}

/** requirements.txt: worker deps + gradio (+ torch/spaces for GPU engines). */
function requirementsFile(def: SpaceDef, hardware: string): SpaceFile {
  const reqs = [...def.requirements];
  if (def.usesTorch) {
    reqs.push(
      hardware.startsWith("cpu")
        ? "--extra-index-url https://download.pytorch.org/whl/cpu\ntorch"
        : "torch",
    );
    reqs.push("spaces");
  }
  reqs.push(`gradio==${SPACE_GRADIO_VERSION}`);
  return { path: "requirements.txt", encoding: "utf-8", content: `${reqs.join("\n")}\n` };
}

/** packages.txt: apt packages the Space image installs BEFORE pip (HF
 *  convention). Required for opencv-python (pulled by ultralytics/rtmlib) to
 *  import on slim images: libGL.so.1 / libglib. */
function packagesFile(def: SpaceDef): SpaceFile | null {
  if (!def.aptPackages?.length) return null;
  return { path: "packages.txt", encoding: "utf-8", content: `${def.aptPackages.join("\n")}\n` };
}

/**
 * All files to commit for a deploy. `workerContent` is read from
 * public/engine on the server (kept out of this module so it stays pure),
 * `vendor` carries the same for the def's vendorFiles (the vendored engine).
 */
export function buildSpaceFiles(
  def: SpaceDef,
  opts: { workerContent: string; hardware: string; vendor?: Record<string, string> },
): SpaceFile[] {
  const files: SpaceFile[] = [
    readmeFile(def),
    appPyFile(def),
    requirementsFile(def, opts.hardware),
  ];
  const pkgs = packagesFile(def);
  if (pkgs) files.push(pkgs);
  files.push({ path: def.workerFile, content: opts.workerContent, encoding: "utf-8" as const });
  for (const vf of def.vendorFiles ?? []) {
    files.push({ path: vf, content: opts.vendor?.[vf] ?? "", encoding: "utf-8" as const });
  }
  return files;
}
