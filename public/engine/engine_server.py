#!/usr/bin/env python3
"""
PitchLab Engine server - a FastAPI wrapper around YOUR local pitchlab install.

pitchlab (github.com/alasaar/pitchlab, MIT) already ships the kick-analysis
engine: pose backend, ball tracking and an optional VLM narrator. This worker
exposes it over HTTP in the exact contract the PitchLab 3 web app expects, so
you can run it on your own GPU box, a Kaggle notebook or a HF Space and paste
the URL into Engine Hub.

Requirements (install next to your existing pitchlab checkout):

    pip install fastapi uvicorn python-multipart
    pip install pitchlab            # standalone use; Spaces deployed from the
                                    # Engine Hub VENDOR the engine (pitchlab.py
                                    # is committed to the Space — no pip dep)
    # optional: enable the VLM narrator you already have and set PITCHLAB_VLM=1

Environment variables:

    PITCHLAB_POSE_BACKEND   pose backend label reported by /health (default: mediapipe)
    PITCHLAB_VLM            "1" if a VLM narrator is wired into your engine
    ENGINE_TOKEN            if set, requests must carry "Authorization: Bearer <token>"

Run:

    python engine_server.py                              # serve on 0.0.0.0:7861
    python engine_server.py --host 0.0.0.0 --port 7861   # explicit
    python engine_server.py --check                      # self-test, no engine needed

Contract (what the web app consumes):

    GET  /health   -> {"ok": true, "engine": "pitchlab", "pose_backend": "...", "vlm": bool}
    POST /analyze  (multipart "video" field) -> the JSON report below

    {
      "contact_frame": 41, "kicker": "right",
      "phases": {"approach": [0, 18], "plant": [19, 29], "backswing": [20, 39],
                 "contact": [41, 41], "follow": [43, 59]},
      "metrics": [{"id": "approach", "name": "Approach angle", "unit": "deg",
                    "value": 38.2, "score": 100, "verdict": "good"}, ...],
      "biomech_score": 78, "score": 81,
      "ball": {"speed_kmh": 96.4, "launch_deg": 14, "est": false},
      "attrs": {"PACE": 82, "POWER": 90, "TECHNIQUE": 74, "BALANCE": 66, "AGILITY": 88},
      "vision": {"narration_en": "...", "narration_ar": "...", "technique_score": 84,
                 "mistakes": ["..."]},
      "meta": {"fps": 30, "w": 540, "h": 960, "n": 63}
    }
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import tempfile
import traceback
from typing import Any, Dict, List, Optional, Tuple

try:
    from fastapi import FastAPI, File, Form, Request, UploadFile
    from fastapi.responses import JSONResponse
    from starlette.concurrency import run_in_threadpool
except ImportError as exc:  # pragma: no cover - startup guard with a clear message
    print("Missing FastAPI dependencies. Install them with:\n"
          "    pip install fastapi uvicorn python-multipart\n", file=sys.stderr)
    raise SystemExit(2) from exc

app = FastAPI(title="PitchLab Engine", version="1.0.0", docs_url="/docs")

POSE_BACKEND = os.environ.get("PITCHLAB_POSE_BACKEND", "mediapipe")
VLM_ENABLED = os.environ.get("PITCHLAB_VLM", "0") == "1"
ENGINE_TOKEN = os.environ.get("ENGINE_TOKEN", "").strip()


class EngineUnavailable(RuntimeError):
    """Raised when the local pitchlab install cannot be imported or run."""


# ---------------------------------------------------------------------------
# Engine adapter: call whatever entry point your pitchlab version exposes.
# pitchlab's public API has moved between releases; the adapter tries the
# known candidates in order and reports exactly what it tried.
# ---------------------------------------------------------------------------

ENTRY_POINTS = ("run_clip", "analyze", "analyze_video", "run")


def _load_pitchlab():
    try:
        # When deployed from the PitchLab Engine Hub the engine is VENDORED into
        # this Space (pitchlab.py sits next to this file — no pip package, no
        # external repo dependency, the build can never fail on it). Running
        # standalone next to your own checkout also works as before.
        import pitchlab
        return pitchlab
    except ImportError as exc:
        raise EngineUnavailable(
            "Could not import pitchlab. Deploy from the PitchLab Engine Hub (the engine is "
            "vendored into the Space), or install it next to this worker:\n"
            "    pip install git+https://github.com/alasaar/pitchlab.git"
        ) from exc


def _coerce_dict(result: Any) -> Optional[Dict[str, Any]]:
    if isinstance(result, dict):
        return result
    if isinstance(result, str):
        try:
            parsed = json.loads(result)
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None
    if hasattr(result, "model_dump"):  # pydantic-style result object
        try:
            dump = result.model_dump()
            return dump if isinstance(dump, dict) else None
        except Exception:
            return None
    if hasattr(result, "dict"):
        try:
            dump = result.dict()
            return dump if isinstance(dump, dict) else None
        except Exception:
            return None
    return None


def run_engine(video_path: str) -> Dict[str, Any]:
    """Run the user's pitchlab engine on a local video file and return its raw dict."""
    pitchlab = _load_pitchlab()
    attempts: List[str] = []
    for name in ENTRY_POINTS:
        fn = getattr(pitchlab, name, None)
        if fn is None:
            continue
        try:
            if name == "run_clip" and "use_vlm" in (fn.__code__.co_varnames or []):
                # engine-side VLM switch: on the Space PITCHLAB_VLM=0 keeps the
                # transformers stack (GBs of weights) entirely out of the loop
                raw = fn(video_path, use_vlm=VLM_ENABLED)
            else:
                raw = fn(video_path)
        except TypeError:
            # some versions accept keyword form run_clip(path=...)
            try:
                raw = fn(path=video_path)
            except Exception as exc:
                attempts.append(f"{name}() failed: {exc}")
                continue
        except Exception as exc:
            attempts.append(f"{name}() failed: {exc}")
            continue
        as_dict = _coerce_dict(raw)
        if as_dict is not None:
            return as_dict
        attempts.append(f"{name}() returned {type(raw).__name__}, expected a dict/JSON")
    raise EngineUnavailable(
        "pitchlab was imported but no known entry point produced a report dict. "
        "Tried: " + "; ".join(attempts)
    )


# ---------------------------------------------------------------------------
# Contract mapping: raw engine dict -> PitchLab 3 web contract.
# The web app already knows the cue table, scoring bands and the 0.55/0.45
# VLM blend; this mapping only normalizes key names and fills the gaps.
# ---------------------------------------------------------------------------

CUE_RANGES: Dict[str, Tuple[float, Optional[float]]] = {
    "approach": (25, 50),
    "plant": (5, 18),
    "backswing": (85, 125),
    "kneevel": (1000, None),  # lower bound only
    "ankle": (15, 90),
    "follow": (0, 35),
}

CUE_TEXT: Dict[str, Tuple[str, str]] = {
    "approach": ("Angle the run-up 30-45 deg to the ball.", "زاوي الاقتراب ٣٠-٤٥ درجة."),
    "plant": ("Plant beside the ball, toes to the target.", "ثبّت القدم بجانب الكرة."),
    "backswing": ("Load the strike: heel toward glutes.", "حمّل الضربة: الكعب للخلف."),
    "kneevel": ("Snap the lower leg through faster.", "رجّح الساق اسرع."),
    "ankle": ("Toes down, ankle locked.", "اقفل الكاحل والاصابع لاسفل."),
    "follow": ("Follow through toward the target.", "تابع نحو الهدف."),
}

CUE_LABELS = {
    "approach": "Approach angle",
    "plant": "Plant offset",
    "backswing": "Backswing knee",
    "kneevel": "Knee snap",
    "ankle": "Ankle lock",
    "follow": "Follow-through",
}
CUE_UNITS = {
    "approach": "deg",
    "plant": "cm",
    "backswing": "deg",
    "kneevel": "deg/s",
    "ankle": "deg",
    "follow": "deg",
}


def _pick(d: Dict[str, Any], *keys: str, default: Any = None) -> Any:
    """Return the first present, non-None value among candidate key names."""
    for key in keys:
        if key in d and d[key] is not None:
            return d[key]
    return default


def _num(value: Any) -> Optional[float]:
    try:
        if value is None:
            return None
        result = float(value)
        return result if result == result else None  # NaN guard
    except (TypeError, ValueError):
        return None


def range_score(value: Optional[float], lo: float, hi: Optional[float]) -> Optional[int]:
    """The shipped scoring curve: 100 inside the band, linear fall-off outside."""
    if value is None:
        return None
    if hi is not None:
        if lo <= value <= hi:
            return 100
        dist = value - hi if value > hi else lo - value
        reach = max(hi * 0.55, 1.0)
        return max(0, round(100 - (dist / reach) * 100))
    # kneevel: lower bound only
    if value >= lo:
        return 100
    reach = max(lo * 0.55, 1.0)
    return max(0, round(100 - ((lo - value) / reach) * 100))


def verdict_for(score: Optional[int]) -> str:
    if score is None:
        return "n/a"
    if score >= 75:
        return "good"
    if score >= 45:
        return "warn"
    return "bad"


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def _metric_from_raw(entry: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    cue_id = str(_pick(entry, "id", "cue", "key", default="") or "")
    value = _num(_pick(entry, "value", "val"))
    score = _num(_pick(entry, "score"))
    if cue_id not in CUE_RANGES and value is None:
        return None
    if cue_id in CUE_RANGES:
        lo, hi = CUE_RANGES[cue_id]
        if score is None:
            score = range_score(value, lo, hi)
    return {
        "id": cue_id or "custom",
        "name": str(_pick(entry, "name", default=CUE_LABELS.get(cue_id, cue_id or "custom"))),
        "unit": str(_pick(entry, "unit", default=CUE_UNITS.get(cue_id, ""))),
        "value": round(value, 1) if value is not None else None,
        "score": int(_clamp(score, 0, 100)) if score is not None else None,
        "verdict": str(_pick(entry, "verdict", default="") or verdict_for(int(score) if score is not None else None)),
    }


def map_report(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize the raw engine result into the PitchLab 3 web contract."""
    meta = _pick(raw, "meta", "video_meta", default={}) or {}
    fps = _num(_pick(meta, "fps", "frame_rate", default=30)) or 30.0
    width = int(_num(_pick(meta, "w", "width", default=720)) or 720)
    height = int(_num(_pick(meta, "h", "height", default=1280)) or 1280)
    n_frames = int(_num(_pick(meta, "n", "frames", "frame_count", default=0)) or 0)
    if n_frames <= 0:
        n_frames = int(_pick(raw, "n_frames", default=0) or 0)

    # phases: accept either [a, b] pairs or the engine's own labels
    phases_raw = _pick(raw, "phases", "phase_bounds", default={}) or {}

    # contact frame: top-level first, then the engine's contact phase pair
    # (pitchlab reports the strike window inside `phases.contact`)
    contact_frame = _num(_pick(raw, "contact_frame", "contact", "impact_frame"))
    if contact_frame is None:
        contact_pair = phases_raw.get("contact")
        if isinstance(contact_pair, (list, tuple)) and len(contact_pair) >= 2:
            contact_frame = _num(contact_pair[1]) or _num(contact_pair[0])
    contact_frame = 0 if contact_frame is None else int(_clamp(contact_frame, 0, max(0, n_frames - 1)))
    kicker = str(_pick(raw, "kicker", "kicking_foot", "foot", default="right") or "right")
    kicker = "left" if kicker.lower().startswith("l") else "right"

    n_max = max(0, n_frames - 1)

    def _win(names: Tuple[str, ...], fallback: Tuple[int, int]) -> List[int]:
        found = _pick(phases_raw, *names)
        if isinstance(found, (list, tuple)) and len(found) == 2:
            a = int(_clamp(_num(found[0]) or fallback[0], 0, n_max))
            b = int(_clamp(_num(found[1]) or fallback[1], 0, n_max))
            return [min(a, b), max(a, b)]
        return [int(_clamp(fallback[0], 0, n_max)), int(_clamp(fallback[1], 0, n_max))]

    phases = {
        "approach": _win(("approach", "run_up", "runup"), (0, contact_frame)),
        "plant": _win(("plant", "plant_phase"), (contact_frame, contact_frame)),
        "backswing": _win(("backswing", "load", "back_swing"), (contact_frame, contact_frame)),
        "contact": [contact_frame, contact_frame],
        "follow": _win(("follow", "follow_through", "followthrough"), (contact_frame, n_max)),
    }

    # metrics: engine list if provided, else synthesize placeholders with values only
    metrics: List[Dict[str, Any]] = []
    raw_metrics = _pick(raw, "metrics", "cues", default=[])
    if isinstance(raw_metrics, list):
        for entry in raw_metrics:
            if isinstance(entry, dict):
                mapped = _metric_from_raw(entry)
                if mapped:
                    metrics.append(mapped)
            elif isinstance(entry, (list, tuple)) and len(entry) >= 2:
                cue_id, value = str(entry[0]), _num(entry[1])
                mapped = _metric_from_raw({"id": cue_id, "value": value})
                if mapped:
                    metrics.append(mapped)

    scores = [m["score"] for m in metrics if m["score"] is not None]
    biomech_raw = _num(_pick(raw, "biomech_score", "biomech"))
    biomech_score = int(_clamp(biomech_raw, 0, 100)) if biomech_raw is not None else (
        int(round(sum(scores) / len(scores))) if scores else 0
    )

    # vision payload: narration + VLM technique score + mistakes
    vision_raw = _pick(raw, "vision", "vlm", "narration", default={}) or {}
    if isinstance(vision_raw, str):
        vision_raw = {"narration_en": vision_raw}
    technique = _num(_pick(vision_raw, "technique_score", "score", default=None))
    narration_en = _pick(vision_raw, "narration_en", "narration", "text", "en")
    narration_ar = _pick(vision_raw, "narration_ar", "ar")
    mistakes_raw = _pick(vision_raw, "mistakes", "issues", default=[])
    mistakes = [str(m) for m in mistakes_raw if isinstance(m, (str, int, float))][:8]
    vision = {
        "narration_en": str(narration_en) if narration_en else None,
        "narration_ar": str(narration_ar) if narration_ar else None,
        "technique_score": int(_clamp(technique, 0, 100)) if technique is not None else None,
        "mistakes": mistakes,
    }

    # final score: 0.55 * VLM technique + 0.45 * biomech (the engine's fusion rule)
    score_raw = _num(_pick(raw, "score", "final_score"))
    if technique is not None:
        score = int(round(0.55 * _clamp(technique, 0, 100) + 0.45 * biomech_score))
    elif score_raw is not None:
        score = int(_clamp(score_raw, 0, 100))
    else:
        score = biomech_score

    # ball: real tracking (est false) when the engine measured it
    ball_raw = _pick(raw, "ball", "ball_track", "ball_speed", default={}) or {}
    if isinstance(ball_raw, (int, float)):
        ball_raw = {"speed_kmh": ball_raw}
    speed = _num(_pick(ball_raw, "speed_kmh", "speed", "kmh", "velocity_kmh"))
    launch = _num(_pick(ball_raw, "launch_deg", "launch", "angle"))
    ball = {
        "speed_kmh": round(speed, 1) if speed is not None else None,
        "launch_deg": int(round(launch)) if launch is not None else None,
        "est": bool(_pick(ball_raw, "est", default=(speed is None))),
    }

    # attrs: engine values, else derived from cue scores per the web convention
    attrs_raw = _pick(raw, "attrs", "attributes", default={}) or {}
    by_id = {m["id"]: m["score"] for m in metrics}

    def _attr(name: str, cue_id: Optional[str], default: int = 50) -> int:
        raw_val = _num(_pick(attrs_raw, name, name.lower(), default=None))
        if raw_val is not None:
            return int(_clamp(raw_val, 0, 100))
        if cue_id and by_id.get(cue_id) is not None:
            return int(by_id[cue_id])
        return default

    power_extra = None
    if ball["speed_kmh"] is not None:
        power_extra = _clamp((ball["speed_kmh"] - 25) / 70 * 100, 5, 100)
    power = _attr("POWER", "backswing")
    if power_extra is not None:
        power = int(round((power + power_extra) / 2))
    attrs = {
        "PACE": _attr("PACE", "kneevel"),
        "POWER": power,
        "TECHNIQUE": int(round((_attr("TECHNIQUE", "plant") + _attr("TECHNIQUE_ANKLE", "ankle")) / 2)),
        "BALANCE": _attr("BALANCE", "follow"),
        "AGILITY": _attr("AGILITY", "approach"),
    }

    return {
        "contact_frame": contact_frame,
        "kicker": kicker,
        "phases": phases,
        "metrics": metrics,
        "biomech_score": biomech_score,
        "score": score,
        "ball": ball,
        "attrs": attrs,
        "vision": vision,
        "meta": {"fps": fps, "w": width, "h": height, "n": n_frames},
    }


# ---------------------------------------------------------------------------
# Self-test backend (--check): a fake engine that exercises the full mapping
# without needing pitchlab, torch or a GPU.
# ---------------------------------------------------------------------------

def fake_backend_report() -> Dict[str, Any]:
    """Synthetic raw report shaped like a pitchlab result, for --check."""
    return {
        "contact_frame": 41,
        "kicker": "right",
        "phases": {
            "approach": [0, 18],
            "plant": [19, 29],
            "backswing": [20, 39],
            "follow": [43, 59],
        },
        "metrics": [
            {"id": "approach", "value": 38.2},
            {"id": "plant", "value": 12.0},
            {"id": "backswing", "value": 96.0},
            {"id": "kneevel", "value": 1180.0},
            {"id": "ankle", "value": 42.0},
            {"id": "follow", "value": 18.0},
        ],
        "biomech_score": 78,
        "ball": {"speed_kmh": 96.4, "launch_deg": 14, "est": False},
        "attrs": {"PACE": 82, "POWER": 90, "TECHNIQUE": 74, "BALANCE": 66, "AGILITY": 88},
        "vision": {
            "narration_en": "Clean strike. Chamber loads well; plant foot stable through contact.",
            "narration_ar": "ضربة نظيفة.",
            "technique_score": 84,
            "mistakes": ["Finish steps across the ball - keep the follow-through toward goal."],
        },
        "meta": {"fps": 30, "w": 540, "h": 960, "n": 63},
    }


def self_check() -> int:
    print("PitchLab Engine self-test (fake backend, no GPU needed)")
    mapped = map_report(fake_backend_report())
    required = ["contact_frame", "kicker", "phases", "metrics", "biomech_score",
                "score", "ball", "attrs", "vision", "meta"]
    missing = [key for key in required if key not in mapped]
    assert not missing, f"missing contract keys: {missing}"
    assert mapped["kicker"] in ("left", "right")
    assert isinstance(mapped["phases"]["contact"], list) and len(mapped["phases"]["contact"]) == 2
    assert mapped["ball"]["est"] is False and mapped["ball"]["speed_kmh"] == 96.4
    # VLM fusion: 0.55 * 84 + 0.45 * 78 = 81.3 -> 81
    assert mapped["score"] == 81, f"unexpected fused score {mapped['score']}"
    assert mapped["meta"]["n"] == 63
    print(json.dumps(mapped, indent=2)[:1200])
    print("... mapping OK (score fusion, ball est=false, phases and attrs all present)")
    try:
        _load_pitchlab()
        print("pitchlab import: OK (real engine available)")
    except EngineUnavailable as exc:
        print(f"pitchlab import: SKIPPED ({exc})")
    print("SELF-TEST PASSED")
    return 0


# ---------------------------------------------------------------------------
# HTTP surface
# ---------------------------------------------------------------------------

def _authorized(request: Request) -> bool:
    """Bearer token, or X-Engine-Token when the Authorization header is used by
    a private HuggingFace Space router for the HF token (two-tier auth)."""
    if not ENGINE_TOKEN:
        return True
    if request.headers.get("x-engine-token", "") == ENGINE_TOKEN:
        return True
    header = request.headers.get("authorization", "")
    return header == f"Bearer {ENGINE_TOKEN}"


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "engine": "pitchlab",
        "pose_backend": POSE_BACKEND,
        "vlm": VLM_ENABLED,
    }


@app.post("/analyze")
async def analyze(
    request: Request,
    video: UploadFile = File(...),
    token: Optional[str] = Form(None),
) -> Any:
    if not _authorized(request):
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    suffix = os.path.splitext(video.filename or "kick.mp4")[1] or ".mp4"
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, f"input{suffix}")
        with open(path, "wb") as fh:
            while True:
                chunk = await video.read(1024 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
        try:
            raw = await run_in_threadpool(run_engine, path)
            report = map_report(raw)
            return JSONResponse(report)
        except EngineUnavailable as exc:
            return JSONResponse({"error": str(exc)}, status_code=503)
        except Exception as exc:  # engine bugs should surface as JSON, not a 500 page
            traceback.print_exc()
            return JSONResponse({"error": f"engine failure: {exc}"}, status_code=500)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="PitchLab Engine server (FastAPI)")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=7861)
    parser.add_argument("--check", action="store_true", help="run the self-test with a fake backend and exit")
    args = parser.parse_args()

    if args.check:
        raise SystemExit(self_check())

    try:
        import uvicorn
    except ImportError:
        print("uvicorn is missing. Install it with: pip install uvicorn", file=sys.stderr)
        raise SystemExit(2)

    # Kaggle/HF Spaces only expose one port; 7861 avoids the common 7860 default.
    uvicorn.run(app, host=args.host, port=args.port)
