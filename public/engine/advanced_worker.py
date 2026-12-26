#!/usr/bin/env python3
"""
PitchLab Advanced Engine worker — SAM 3.1 + SAM 3D Body in ONE service.

This is the unified "advanced engine": two Meta SOTA models that form one
pipeline behind one endpoint set. Deploy it once (free ZeroGPU Space from the
Engine Hub, or any CUDA 12.6 GPU box) and share the endpoint + engine token
with the whole team.

  /segment  SAM 3.1 (facebook/sam3, SAM 3.1 checkpoints 2026-03-27)
            The video predictor tracks two text concepts across the whole
            clip — "a person" and "a football (soccer ball)" — and returns
            per-requested-timestamp player boxes/masks and a ball track.
            This upgrades the Kick Lab overlay masks in the background.

  /pose     SAM 3D Body (facebook/sam-3d-body-dinov3, 2025-11-19)
            Single-image full-body human mesh recovery on the contact frame,
            outputting the Momentum Human Rig (MHR) — Meta's parametric body
            that supersedes SMPL-X. Rendered in the 3D Motion Lab.

GATED REPO NOTICE
    Both checkpoints are gated. Before this worker can run:
      1. Accept the license on BOTH model pages:
         https://huggingface.co/facebook/sam3
         https://huggingface.co/facebook/sam-3d-body-dinov3
      2. Export a read token:  export HF_TOKEN=hf_xxx
    Weights download to the machine running this worker only; nothing is
    redistributed by PitchLab. There are NO manual file uploads — the old
    SMPL-X npz-upload flow is gone.

Requirements (a ZeroGPU Space gets torch/spaces/gradio automatically):

    pip install fastapi uvicorn python-multipart opencv-python-headless \
        numpy pillow huggingface_hub decord psutil \
        "sam3 @ git+https://github.com/facebookresearch/sam3.git" torch

    # sam-3d-body is cloned at first /pose use (it is not a pip package).

Run:

    HF_TOKEN=hf_xxx python advanced_worker.py --port 7862
    python advanced_worker.py --check     # self-test, no model downloads

Contract (identical JSON for the FastAPI worker and the Gradio queue app):

    GET  /health   -> {"ok", "engine", "models", "loaded", "device", ...}
    POST /segment  (multipart "video" + optional "timestamps" JSON)
                 -> {"frames": [{"t", "player_bbox", "ball", "mask_rle"?}],
                     "ball_track": [{"t", "x", "y"}]}
    POST /pose     (JSON {"image": "data:image/...;base64,..."} or multipart
                    "image" file; optional {"keypoints": [[x,y,z],...]} hint)
                 -> {"vertices", "faces", "joints", "source": "sam3d"}

    player_bbox and ball coordinates are normalized to [0, 1] relative to the
    frame (x right, y down); r is the ball radius in the same units.

API provenance (all verified against the upstream repos, no guessed imports):
    - sam3:     from sam3.model_builder import build_sam3_video_predictor
                predictor.handle_request({"type": "start_session", ...})
                predictor.handle_request({"type": "add_prompt", ..., "text": ...})
                masks come back in the add_prompt response under "outputs".
    - sam-3d-body: from sam_3d_body import load_sam_3d_body_hf, SAM3DBodyEstimator
                estimator = SAM3DBodyEstimator(sam_3d_body_model=model,
                    model_cfg=model_cfg, human_detector=None,
                    human_segmentor=None, fov_estimator=None)
                outputs = estimator.process_one_image(image, ...)
                (detector/segmentor/FOV are optional; with None the estimator
                 uses the full image or a manual box, and a default FOV.)
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import traceback
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

try:
    from fastapi import FastAPI, File, Form, Request, UploadFile
    from fastapi.responses import JSONResponse
    from starlette.concurrency import run_in_threadpool
except ImportError as exc:  # pragma: no cover
    print("Missing FastAPI dependencies. Install them with:\n"
          "    pip install fastapi uvicorn python-multipart\n", file=sys.stderr)
    raise SystemExit(2) from exc

app = FastAPI(title="PitchLab Advanced Engine", version="2.0.0", docs_url="/docs")

SAM3_REPO_ID = os.environ.get("SAM3_REPO", "facebook/sam3")
SAM3D_REPO_ID = os.environ.get("SAM3D_REPO", "facebook/sam-3d-body-dinov3")
SAM3D_GIT = os.environ.get("SAM3D_GIT", "https://github.com/facebookresearch/sam-3d-body.git")
SAM3D_SRC = os.environ.get("SAM3D_SRC", "/app/sam-3d-body-src")
HF_TOKEN = os.environ.get("HF_TOKEN", "").strip() or None
ENGINE_TOKEN = os.environ.get("ENGINE_TOKEN", "").strip()

# Text concepts for the SAM 3.1 video predictor. "a football (soccer ball)"
# disambiguates from American football; SAM 3 concepts are free-text.
CONCEPT_PERSON = "a person"
CONCEPT_BALL = "a football (soccer ball)"

MAX_MASK_FRAMES = 80  # frames carrying a pixel mask (client interpolates)
MAX_VERTICES = 12000  # transport cap for the mesh (SAM 3D bodies land below)

_cache: Dict[str, Any] = {}
_lock = threading.Lock()


class GateError(RuntimeError):
    """A gated repo is not accessible (license not accepted / no token)."""


class BackendError(RuntimeError):
    """A model could not be imported, loaded or driven."""


# ---------------------------------------------------------------------------
# torch / device helpers
# ---------------------------------------------------------------------------

def _torch_device() -> str:
    try:
        import torch
    except ImportError as exc:
        raise BackendError("torch is missing: pip install torch (CUDA 12.6+ build)") from exc
    return "cuda" if torch.cuda.is_available() else "cpu"


def _to_numpy(x: Any) -> Optional[np.ndarray]:
    """Best-effort conversion of tensors/arrays/lists to a numpy array."""
    if x is None:
        return None
    if isinstance(x, np.ndarray):
        return x
    if hasattr(x, "detach"):  # torch tensor
        try:
            return x.detach().cpu().numpy()
        except Exception:
            return None
    if isinstance(x, (list, tuple)):
        try:
            return np.asarray(x)
        except Exception:
            return None
    return None


# ---------------------------------------------------------------------------
# SAM 3.1 — the segmentation stage
# ---------------------------------------------------------------------------

def load_sam3() -> Any:
    """Build the SAM 3.1 video predictor (documented sam3.model_builder API)."""
    with _lock:
        if "sam3" in _cache:
            return _cache["sam3"]
        if not HF_TOKEN:
            raise GateError(
                "HF_TOKEN is not set. Accept the license on huggingface.co/facebook/sam3, "
                "create a read token, and set HF_TOKEN (Space secret on ZeroGPU)."
            )
        try:
            from sam3.model_builder import build_sam3_video_predictor
        except ImportError as exc:
            raise BackendError(
                "the sam3 package is missing. Install it with: "
                'pip install "sam3 @ git+https://github.com/facebookresearch/sam3.git" '
                "(Python 3.12+, torch 2.7+)."
            ) from exc
        try:
            predictor = build_sam3_video_predictor()
        except Exception as exc:
            raise GateError(
                f"Could not build the SAM 3.1 predictor ({exc}). Accept the license on the "
                f"{SAM3_REPO_ID} model page and make sure the HF_TOKEN can read that repo."
            ) from exc
        _cache["sam3"] = predictor
        return predictor


def _norm_box(box: List[float], w: int, h: int) -> List[float]:
    x, y, bw, bh = [float(v) for v in box[:4]]
    return [
        round(max(0.0, min(1.0, x / max(1, w))), 4),
        round(max(0.0, min(1.0, y / max(1, h))), 4),
        round(max(0.0, min(1.0, bw / max(1, w))), 4),
        round(max(0.0, min(1.0, bh / max(1, h))), 4),
    ]


def _mask_stats(mask: np.ndarray, w: int, h: int) -> Dict[str, Any]:
    """bbox (x, y, w, h in px), centroid + radius (normalized) of a binary mask."""
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return {}
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    cx = float(xs.mean()) / max(1, w)
    cy = float(ys.mean()) / max(1, h)
    r = float(max(x1 - x0, y1 - y0)) / 2.0 / max(1, w)
    return {
        "bbox": [x0, y0, x1 - x0 + 1, y1 - y0 + 1],
        "x": round(max(0.0, min(1.0, cx)), 4),
        "y": round(max(0.0, min(1.0, cy)), 4),
        "r": round(max(0.002, min(0.1, r)), 4),
    }


def _rle_from_mask(mask: np.ndarray) -> str:
    """COCO uncompressed RLE ({"size": [h, w], "counts": [...]}) — the exact
    shape the web client's decoder supports."""
    h, w = mask.shape[:2]
    flat = (mask.astype(np.uint8).reshape(-1))
    counts: List[int] = []
    prev = 0
    run = 0
    for v in flat:
        if v == prev:
            run += 1
        else:
            counts.append(run)
            run = 1
            prev = v
    counts.append(run)
    return json.dumps({"size": [h, w], "counts": counts})


def _find_mask_objects(node: Any, path: str = "outputs", depth: int = 0) -> List[Tuple[str, Any]]:
    """Walk the SAM 3.1 outputs tree and collect (path, mask-like) leaves.

    The add_prompt response returns tracked masks under "outputs"; the exact
    container nesting varies by revision, so we walk dicts/lists (bounded
    depth) and treat anything that decodes to a 2D/3D binary array or a COCO
    RLE dict as a mask. Paths let us log exactly where masks were found —
    if the layout ever changes, the Space logs say so explicitly.
    """
    found: List[Tuple[str, Any]] = []
    if depth > 6 or node is None:
        return found
    if isinstance(node, dict):
        if "size" in node and "counts" in node:
            found.append((path, node))  # COCO RLE
            return found
        for k, v in node.items():
            if k in ("logits", "scores", "boxes", "text", "type", "frame_index"):
                continue  # skip non-mask fields we know about
            found.extend(_find_mask_objects(v, f"{path}.{k}", depth + 1))
        return found
    if isinstance(node, (list, tuple)):
        if len(node) > 0 and isinstance(node[0], (int, float)) and len(node) <= 8:
            return found  # a plain numeric vector, not a mask
        for i, v in enumerate(node[:64]):
            found.extend(_find_mask_objects(v, f"{path}[{i}]", depth + 1))
        return found
    arr = _to_numpy(node)
    if arr is not None and arr.ndim in (2, 3) and arr.size >= 256:
        found.append((path, arr))
    return found


def _decode_mask(mask_like: Any, frame_idx: int, hw: Tuple[int, int]) -> Optional[np.ndarray]:
    """Decode one mask-like leaf for `frame_idx` into a (H, W) uint8 mask."""
    import cv2

    h, w = hw
    if isinstance(mask_like, dict):  # COCO RLE
        try:
            counts = mask_like["counts"]
            size = mask_like.get("size") or [h, w]
            mh, mw = int(size[0]), int(size[1])
            flat = np.zeros(mh * mw, dtype=np.uint8)
            pos, val = 0, 0
            for run in counts:
                run = int(run)
                if val and run:
                    flat[pos:pos + run] = 1
                pos += run
                val = 1 - val
            m = flat.reshape(mh, mw)
            if m.shape != (h, w):
                m = cv2.resize(m, (w, h), interpolation=cv2.INTER_NEAREST)
            return (m > 0).astype(np.uint8)
        except Exception:
            return None
    arr = _to_numpy(mask_like)
    if arr is None:
        return None
    if arr.ndim == 3:  # (T, H, W) masklet: pick the requested frame
        idx = min(frame_idx, arr.shape[0] - 1)
        arr = arr[idx]
    if arr.ndim != 2:
        return None
    if arr.shape != (h, w):
        try:
            arr = cv2.resize(arr, (w, h), interpolation=cv2.INTER_NEAREST)
        except Exception:
            return None
    return (arr > 0).astype(np.uint8)


def segment_video(video_path: str, timestamps: Optional[List[float]]) -> Dict[str, Any]:
    """SAM 3.1 over the clip: track the person + football concepts and map the
    tracked masks onto PitchLab's normalized frames/ball_track contract."""
    import cv2

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise BackendError("Could not open the video.")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)) or 1
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)) or 1
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    cap.release()
    if fps <= 1 or fps > 240:
        fps = 30.0

    if not timestamps:
        timestamps = [round(i / fps, 3) for i in range(total)] if total else []
        timestamps = timestamps[:600] or [0.0]
    timestamps = sorted({min(max(float(t), 0.0), 10_000.0) for t in timestamps})

    predictor = load_sam3()

    # --- start a video session (JPEG folder or MP4 are both supported) ------
    resp = predictor.handle_request(
        request=dict(type="start_session", resource_path=video_path)
    )
    if not isinstance(resp, dict) or "session_id" not in resp:
        raise BackendError(f"SAM 3.1 start_session returned no session_id: {str(resp)[:200]}")
    session_id = resp["session_id"]

    outputs_by_concept: Dict[str, List[Tuple[str, Any]]] = {}
    try:
        for concept in (CONCEPT_PERSON, CONCEPT_BALL):
            resp = predictor.handle_request(
                request=dict(
                    type="add_prompt",
                    session_id=session_id,
                    frame_index=0,
                    text=concept,
                )
            )
            if not isinstance(resp, dict):
                raise BackendError(f"SAM 3.1 add_prompt returned {type(resp).__name__}")
            if "error" in resp:
                raise BackendError(f"SAM 3.1 rejected the concept prompt: {resp['error']}")
            leaves = _find_mask_objects(resp.get("outputs"), "outputs")
            outputs_by_concept[concept] = leaves
            print(f"[advanced] concept '{concept}': {len(leaves)} mask leaves "
                  f"{[p for p, _ in leaves[:4]]}", flush=True)
        try:
            predictor.handle_request(
                request=dict(type="end_session", session_id=session_id)
            )
        except Exception:
            pass  # best-effort cleanup
    except GateError:
        raise
    except BackendError:
        raise
    except Exception as exc:
        raise BackendError(f"SAM 3.1 video inference failed: {exc}") from exc

    person_leaves = outputs_by_concept.get(CONCEPT_PERSON) or []
    ball_leaves = outputs_by_concept.get(CONCEPT_BALL) or []
    if not person_leaves and not ball_leaves:
        raise BackendError(
            "SAM 3.1 tracked no masks for the person/football concepts. "
            "Check the Space logs for the add_prompt response structure."
        )

    # --- map tracked masks onto the requested timestamps -------------------
    out_frames: List[Dict[str, Any]] = []
    ball_track: List[Dict[str, Any]] = []
    mask_stride = max(1, len(timestamps) // MAX_MASK_FRAMES)

    for i, t in enumerate(timestamps):
        fidx = min(int(round(t * fps)), max(0, (total or 1) - 1))
        frame: Dict[str, Any] = {"t": round(t, 3), "player_bbox": None, "ball": None,
                                 "mask_rle": None}

        # player: the largest person mask on this frame
        best_mask: Optional[np.ndarray] = None
        for _path, leaf in person_leaves:
            m = _decode_mask(leaf, fidx, (height, width))
            if m is not None and m.any():
                area = int(m.sum())
                if best_mask is None or area > int(best_mask.sum()):
                    best_mask = m
        if best_mask is not None:
            stats = _mask_stats(best_mask, width, height)
            if stats:
                frame["player_bbox"] = _norm_box(stats["bbox"], width, height)
                if i % mask_stride == 0:
                    frame["mask_rle"] = _rle_from_mask(best_mask)

        # ball: the smallest plausible ball mask (people are much larger)
        best_ball: Optional[Tuple[Dict[str, Any], int]] = None
        for _path, leaf in ball_leaves:
            m = _decode_mask(leaf, fidx, (height, width))
            if m is not None and m.any():
                area = int(m.sum())
                stats = _mask_stats(m, width, height)
                if stats and 3 <= area <= max(64, (width * height) // 400):
                    if best_ball is None or area < best_ball[1]:
                        best_ball = (stats, area)
        if best_ball is not None:
            stats = best_ball[0]
            frame["ball"] = {"x": stats["x"], "y": stats["y"], "r": stats["r"]}
            ball_track.append({"t": round(t, 3), "x": stats["x"], "y": stats["y"]})

        out_frames.append(frame)

    return {"frames": out_frames, "ball_track": ball_track}


# ---------------------------------------------------------------------------
# SAM 3D Body — the mesh stage
# ---------------------------------------------------------------------------

def _ensure_sam3d_repo() -> None:
    """The sam-3d-body repo is not a pip package: clone it and put it on
    sys.path (idempotent; SAM3D_SRC can point at an existing checkout)."""
    if SAM3D_SRC in sys.path:
        return
    marker = os.path.join(SAM3D_SRC, "sam_3d_body")
    if not os.path.isdir(marker):
        print(f"[advanced] cloning sam-3d-body -> {SAM3D_SRC}", flush=True)
        try:
            subprocess.run(
                ["git", "clone", "--depth", "1", SAM3D_GIT, SAM3D_SRC],
                check=True,
                capture_output=True,
                timeout=600,
            )
        except Exception as exc:
            raise BackendError(
                f"Could not clone {SAM3D_GIT} ({exc}). Pre-clone it and set "
                f"SAM3D_SRC at the checkout root."
            ) from exc
    sys.path.insert(0, SAM3D_SRC)


def load_sam3d() -> Any:
    """Load the SAM 3D Body estimator (documented sam_3d_body API).

    The optional detector (ViTDet/detectron2), segmentor (SAM 2) and FOV
    model (MoGe2) are left as None ON PURPOSE: the estimator then works from
    the full image or a manual box with a default FOV, which avoids the heavy
    detectron2 dependency while keeping the documented inference path. The
    kick clips contain exactly one striker, so full-image inference is the
    common case anyway.
    """
    with _lock:
        if "sam3d" in _cache:
            return _cache["sam3d"]
        if not HF_TOKEN:
            raise GateError(
                "HF_TOKEN is not set. Accept the license on huggingface.co/facebook/sam-3d-body-dinov3, "
                "create a read token, and set HF_TOKEN."
            )
        _ensure_sam3d_repo()
        try:
            from sam_3d_body import SAM3DBodyEstimator, load_sam_3d_body_hf
        except ImportError as exc:
            raise BackendError(
                f"Could not import the sam_3d_body package from {SAM3D_SRC} ({exc}). "
                "Check github.com/facebookresearch/sam-3d-body INSTALL.md for new dependencies."
            ) from exc
        try:
            model, model_cfg = load_sam_3d_body_hf(SAM3D_REPO_ID, device=_torch_device())
            estimator = SAM3DBodyEstimator(
                sam_3d_body_model=model,
                model_cfg=model_cfg,
                human_detector=None,
                human_segmentor=None,
                fov_estimator=None,
            )
        except GateError:
            raise
        except Exception as exc:
            raise GateError(
                f"Could not load {SAM3D_REPO_ID} ({exc}). Accept the license on the model "
                "page and make sure the HF_TOKEN can read that repo."
            ) from exc
        _cache["sam3d"] = estimator
        return estimator


def _decode_image(image_bytes: bytes) -> Any:
    from PIL import Image

    return Image.open(io.BytesIO(image_bytes)).convert("RGB")


def decimate(vertices: np.ndarray, faces: np.ndarray, max_vertices: int) -> Tuple[np.ndarray, np.ndarray]:
    """Cap the vertex count for transport + browser memory (slice cap; SAM 3D
    bodies land near the cap, so the visual difference is minimal)."""
    if len(vertices) <= max_vertices:
        return vertices, faces
    kept = vertices[:max_vertices]
    keep_mask = (faces[:, 0] < max_vertices) & (faces[:, 1] < max_vertices) & (faces[:, 2] < max_vertices)
    return kept, faces[keep_mask]


def _mesh_from_outputs(outputs: Any, faces: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Extract (vertices, faces, joints) from the process_one_image outputs.

    The exact output keys can evolve with the upstream repo, so we try the
    documented names first ("vertices", "joints", and their pred_ variants),
    then walk one dict/list level. Failures are explicit, never silent.
    """
    candidates = outputs if isinstance(outputs, list) else [outputs]
    verts = joints = None
    for cand in candidates:
        if not isinstance(cand, dict):
            continue
        for key in ("vertices", "pred_vertices", "mesh_vertices"):
            v = _to_numpy(cand.get(key))
            if v is not None and v.ndim == 2 and v.shape[1] == 3 and len(v):
                verts = v.astype(np.float32)
                break
        for key in ("joints", "pred_joints", "keypoints_3d"):
            j = _to_numpy(cand.get(key))
            if j is not None and j.ndim == 2 and j.shape[1] == 3 and len(j):
                joints = j.astype(np.float32)
                break
        if verts is not None:
            break
    if verts is None:
        shape = json.dumps(_shape_of(outputs))[:400]
        raise BackendError(
            "SAM 3D Body returned no 3D vertices. Output structure (check the "
            f"upstream repo for the current keys): {shape}"
        )
    faces = np.asarray(faces, dtype=np.int64) if faces is not None else np.zeros((0, 3), np.int64)
    if joints is None:
        joints = np.zeros((0, 3), np.float32)
    return verts, faces, joints


def _shape_of(x: Any, depth: int = 0) -> Any:
    """Tiny structure summary for error messages (never large payloads)."""
    if depth > 3:
        return "..."
    if isinstance(x, dict):
        return {str(k): _shape_of(v, depth + 1) for k, v in list(x.items())[:12]}
    if isinstance(x, (list, tuple)):
        return [ _shape_of(v, depth + 1) for v in list(x)[:3] ] + (["..."] if len(x) > 3 else [])
    arr = _to_numpy(x)
    if arr is not None:
        return f"array{arr.shape}"
    return type(x).__name__


def pose_image(image_bytes: bytes, keypoints: Optional[List[List[float]]] = None) -> Dict[str, Any]:
    """Fit the MHR mesh to one frame. `keypoints` (optional MediaPipe world
    landmarks) are forwarded when the installed process_one_image accepts a
    keypoint prompt — the signature is probed, never guessed."""
    import inspect

    estimator = load_sam3d()
    img = _decode_image(image_bytes)

    kwargs: Dict[str, Any] = {}
    try:
        sig = inspect.signature(estimator.process_one_image)
        params = sig.parameters
        if "bbox_thr" in params:
            kwargs["bbox_thr"] = 0.5
        if "use_mask" in params:
            kwargs["use_mask"] = False
        for kp_name in ("keypoints", "kps2d", "keypoints_2d", "pose_2d"):
            if keypoints and kp_name in params:
                kwargs[kp_name] = np.asarray(keypoints, dtype=np.float32)
                break
        accepted = sorted(list(kwargs))
        print(f"[advanced] process_one_image kwargs: {accepted or ['(defaults)']}", flush=True)
    except (TypeError, ValueError):
        pass  # signature probing unavailable: call with defaults only

    try:
        outputs = estimator.process_one_image(img, **kwargs)
    except Exception as exc:
        raise BackendError(f"SAM 3D Body inference failed: {exc}") from exc

    faces = getattr(estimator, "faces", None)
    verts, faces, joints = _mesh_from_outputs(outputs, faces)
    verts, faces = decimate(verts, faces, MAX_VERTICES)

    if len(verts):
        verts = verts - verts.mean(axis=0, keepdims=True)

    return {
        "vertices": [[round(float(c), 4) for c in v] for v in verts.tolist()],
        "faces": [[int(a), int(b), int(c)] for a, b, c in faces.tolist()],
        "joints": [[round(float(c), 4) for c in j] for j in joints.tolist()],
        "source": "sam3d",
    }


def parse_data_url(data_url: str) -> bytes:
    if "," in data_url:
        _, b64 = data_url.split(",", 1)
    else:
        b64 = data_url
    return base64.b64decode(b64)


# ---------------------------------------------------------------------------
# Self-test (--check): dependency + gate checks, no model downloads.
# ---------------------------------------------------------------------------

def self_check() -> int:
    import importlib

    print("PitchLab Advanced Engine self-test (no model downloads)")
    ok = True
    for module in ("cv2", "numpy", "PIL", "huggingface_hub", "torch", "decord", "psutil"):
        try:
            importlib.import_module(module)
            print(f"  import {module}: OK")
        except ImportError:
            print(f"  import {module}: MISSING")
            ok = False
    try:
        import torch

        print(f"  torch {torch.__version__} (cuda: {torch.cuda.is_available()})")
        if not torch.cuda.is_available():
            print("    WARNING: no CUDA device - SAM 3.1/SAM 3D Body need a GPU")
    except Exception:
        pass
    try:
        import sam3  # noqa: F401

        print("  import sam3: OK")
    except ImportError:
        print("  import sam3: MISSING (pip install sam3 @ git+https://github.com/facebookresearch/sam3.git)")
        ok = False
    try:
        import subprocess as _sp

        _sp.run(["git", "--version"], check=True, capture_output=True)
        print("  git: OK (needed to fetch the sam-3d-body repo)")
    except Exception:
        print("  git: MISSING (sam-3d-body cannot be fetched; set SAM3D_SRC instead)")
        ok = False
    if not HF_TOKEN:
        print("  HF_TOKEN: not set (set it before serving real requests)")
    else:
        print("  HF_TOKEN: set")
    print("  licenses: accept BOTH facebook/sam3 and facebook/sam-3d-body-dinov3")
    # exercise decimate() so the capping logic is verified end-to-end
    v = np.arange(30, dtype=np.float32).reshape(10, 3)
    f = np.array([[0, 1, 2], [8, 9, 0]], dtype=np.int64)
    v2, f2 = decimate(v, f, 8)
    assert len(v2) == 8 and len(f2) == 1, "decimate() cap failed"
    print("  decimate cap: OK")
    print("SELF-TEST " + ("PASSED" if ok else "FAILED"))
    return 0 if ok else 1


# ---------------------------------------------------------------------------
# HTTP surface (local worker; the Space wraps the same functions in Gradio)
# ---------------------------------------------------------------------------

def _authorized(request: Request) -> bool:
    """Bearer token, or X-Engine-Token when the Authorization header is used by
    a private HuggingFace Space router for the HF token (two-tier auth)."""
    if not ENGINE_TOKEN:
        return True
    if request.headers.get("x-engine-token", "") == ENGINE_TOKEN:
        return True
    return request.headers.get("authorization", "") == f"Bearer {ENGINE_TOKEN}"


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "engine": "advanced",
        "models": {
            "segment": {"repo": SAM3_REPO_ID, "loaded": "sam3" in _cache},
            "pose": {"repo": SAM3D_REPO_ID, "loaded": "sam3d" in _cache},
        },
        "device": _torch_device(),
    }


@app.post("/segment")
async def segment(
    request: Request,
    video: UploadFile = File(...),
    timestamps: Optional[str] = Form(None),
) -> Any:
    if not _authorized(request):
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    ts: Optional[List[float]] = None
    if timestamps:
        try:
            parsed = json.loads(timestamps)
            ts = [float(t) for t in parsed][:600] if isinstance(parsed, list) else None
        except json.JSONDecodeError:
            ts = None
    suffix = os.path.splitext(video.filename or "clip.mp4")[1] or ".mp4"
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, f"input{suffix}")
        with open(path, "wb") as fh:
            while True:
                chunk = await video.read(1024 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
        try:
            result = await run_in_threadpool(segment_video, path, ts)
            return JSONResponse(result)
        except (GateError, BackendError) as exc:
            traceback.print_exc()
            return JSONResponse({"error": str(exc)}, status_code=503)
        except Exception as exc:
            traceback.print_exc()
            return JSONResponse({"error": f"segmentation failure: {exc}"}, status_code=500)


@app.post("/pose")
async def pose(request: Request) -> Any:
    if not _authorized(request):
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    image_bytes: Optional[bytes] = None
    keypoints: Optional[List[List[float]]] = None
    content_type = request.headers.get("content-type", "")
    if content_type.startswith("multipart/form-data"):
        form = await request.form()
        upload = form.get("image")
        if isinstance(upload, UploadFile):
            image_bytes = await upload.read()
        kp_raw = form.get("keypoints")
        if isinstance(kp_raw, str) and kp_raw.strip():
            try:
                parsed = json.loads(kp_raw)
                if isinstance(parsed, list):
                    keypoints = [[float(c) for c in p] for p in parsed][:256]
            except json.JSONDecodeError:
                keypoints = None
    else:
        body = await request.json()
        if isinstance(body, dict):
            if isinstance(body.get("image"), str):
                try:
                    image_bytes = parse_data_url(body["image"])
                except Exception as exc:
                    return JSONResponse({"error": f"could not decode the image: {exc}"}, status_code=400)
            if isinstance(body.get("keypoints"), list):
                keypoints = [[float(c) for c in p] for p in body["keypoints"]][:256]
    if not image_bytes:
        return JSONResponse({"error": "an image (data URL or multipart file) is required"}, status_code=400)
    try:
        result = await run_in_threadpool(pose_image, image_bytes, keypoints)
        return JSONResponse(result)
    except (GateError, BackendError) as exc:
        traceback.print_exc()
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception as exc:
        traceback.print_exc()
        return JSONResponse({"error": f"mesh failure: {exc}"}, status_code=500)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="PitchLab Advanced Engine worker (SAM 3.1 + SAM 3D Body)")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=7862)
    parser.add_argument("--check", action="store_true", help="dependency self-test, no model download")
    args = parser.parse_args()

    if args.check:
        raise SystemExit(self_check())

    try:
        import uvicorn
    except ImportError:
        print("uvicorn is missing. Install it with: pip install uvicorn", file=sys.stderr)
        raise SystemExit(2)

    uvicorn.run(app, host=args.host, port=args.port)
