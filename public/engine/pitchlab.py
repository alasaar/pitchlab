# ---------------------------------------------------------------------------
# VENDORED into the PitchLab 3 Engine Hub Space (auto-committed by a deploy).
# Upstream: github.com/alasaar/pitchlab (MIT) — update by re-vendoring from the
# repo. Local patches, kept as small as possible:
#   * render_media is optional (PITCHLAB_NO_MEDIA=1 skips it; render failures
#     degrade gracefully — see the PATCH note inside run_clip).
# Everything else is verbatim upstream code.
# ---------------------------------------------------------------------------
"""PitchLab v2 - biomechanics engine.

Two-pass streaming analysis (never holds all frames in RAM):
  pass 1  detect person + ball (YOLO26n), track pose (rtmlib WholeBody 133kp
          primary, ultralytics yolo26n-pose 17kp fallback) + Kalman ball track
  pass 2  render H.264 overlay + slow-mo reel around contact only
6 continuous CUES (approach / plant / backswing / knee snap / ankle lock /
follow-through) + ball speed km/h + launch angle, FIFA-style attributes,
multi-clip sessions, history, bundled examples. VLM coaching lives in
coach_vlm and is optional everywhere.
"""
import base64
import json
import math
import os
import re
import urllib.request
import warnings
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

# ----------------------------------------------------------------------------- paths
if Path("/kaggle/working").exists():
    WORK = Path("/kaggle/working/pitchlab_work")
else:
    WORK = Path.cwd() / "pitchlab_work"
for _d in ("reports", "history", "clips", "voice", "samples"):
    (WORK / _d).mkdir(parents=True, exist_ok=True)
HIST = WORK / "history" / "sessions.jsonl"

MAX_ANALYZE_S = 60.0          # analyse at most the first minute of a clip
MAX_OVERLAY_S = 2.5           # overlay window half-width around contact
REEL_PRE_S, REEL_POST_S = 0.9, 1.1
BALL_DIA_M = 0.22             # size-5 football

# ----------------------------------------------------------------------------- joints
RTM_IDX = {"nose": 0, "l_sh": 5, "r_sh": 6, "l_hip": 11, "r_hip": 12,
           "l_knee": 13, "r_knee": 14, "l_ank": 15, "r_ank": 16,
           "l_toe": 17, "r_toe": 20, "l_heel": 19, "r_heel": 22}
ULTRA_IDX = {"nose": 0, "l_sh": 5, "r_sh": 6, "l_hip": 11, "r_hip": 12,
             "l_knee": 13, "r_knee": 14, "l_ank": 15, "r_ank": 16}
BODY_LINKS = [("l_sh", "r_sh"), ("l_sh", "l_hip"), ("r_sh", "r_hip"),
              ("l_hip", "r_hip"), ("l_sh", "l_knee"), ("l_knee", "l_ank"),
              ("r_sh", "r_knee"), ("r_knee", "r_ank"),
              ("l_ank", "l_toe"), ("r_ank", "r_toe")]

CUES = {
    "approach": ("Approach angle", "deg", 25, 50,
                 "Angle the run-up 30-45 deg to the ball.", "زاوي الاقتراب ٣٠-٤٥ درجة."),
    "plant": ("Plant offset", "cm", 5, 18,
              "Plant beside the ball, toes to the target.", "ثبّت القدم بجانب الكرة."),
    "backswing": ("Backswing knee", "deg", 85, 125,
                  "Load the strike: heel toward glutes.", "حمّل الضربة: الكعب للخلف."),
    "kneevel": ("Knee snap", "deg/s", 1000, 1e9,
                "Snap the lower leg through faster.", "رجّح الساق اسرع."),
    "ankle": ("Ankle lock", "deg", 15, 90,
              "Toes down, ankle locked.", "اقفل الكاحل والاصابع لاسفل."),
    "follow": ("Follow-through", "deg", 0, 35,
              "Follow through toward the target.", "تابع نحو الهدف."),
}

# ----------------------------------------------------------------------------- backends
BACKEND = None          # injectable fake (tests / --check); None -> real models
det_model = None
pose_kind = None
rtm_wb = None
ultra_pose = None


class _RealBackend:
    def __init__(self):
        global det_model, pose_kind, rtm_wb, ultra_pose
        # person + sports-ball detector (COCO 0 / 32)
        try:
            from ultralytics import YOLO
            for n in ("yolo26n.pt", "yolo12n.pt", "yolo11n.pt"):
                try:
                    det_model = YOLO(n)
                    self.det_name = n
                    break
                except Exception:
                    det_model = None
        except Exception:
            det_model = None
        if det_model is None:
            print("[det] WARNING: no YOLO detector - ball metrics disabled")
            self.det_name = None
        # pose: rtmlib WholeBody (133 kp incl. toes/heels) primary -
        # guarded by a watchdog so a stalled model download can never hang the app
        rtm_wb = None
        if os.environ.get("PITCHLAB_SKIP_RTMLIB") != "1":
            try:
                from rtmlib import Wholebody
                import threading
                for dev in (("cuda", "cpu") if os.environ.get("PITCHLAB_FORCE_CPU") != "1"
                            else ("cpu",)):
                    box = {}
                    th = threading.Thread(
                        target=lambda d=dev, b=box: b.__setitem__(
                            "m", Wholebody(device=d)) if not b.get("e") else None,
                        daemon=True)
                    try:
                        th.start()
                        th.join(240)
                    except Exception:
                        pass
                    if box.get("m") is not None:
                        rtm_wb = box["m"]
                        break
                    if th.is_alive():
                        print(f"[pose] rtmlib load stalled on {dev} - falling back")
                        break
            except Exception as _e:
                rtm_wb = None
        if rtm_wb is not None:
            pose_kind = "rtmlib"
            print("[pose] rtmlib WholeBody (133 kp) ready")
        else:
            try:
                from ultralytics import YOLO
                for n in ("yolo26n-pose.pt", "yolo11n-pose.pt", "yolov8n-pose.pt"):
                    try:
                        ultra_pose = YOLO(n)
                        pose_kind = "ultralytics"
                        print(f"[pose] ultralytics {n} (17 kp) ready")
                        break
                    except Exception:
                        ultra_pose = None
            except Exception:
                pass
        if pose_kind is None:
            print("[pose] WARNING: no pose backend - biomechanics disabled (VLM still narrates)")
        self.pose_name = pose_kind

    # ---- API: detect(img) -> (person_box, ball_det) ----
    def detect(self, img):
        if det_model is None:
            return None, None
        try:
            res = det_model.predict(img, classes=[0, 32], conf=0.25, verbose=False)[0]
        except Exception:
            return None, None
        person = ball = None
        try:
            for b in res.boxes:
                cls, conf = int(b.cls[0]), float(b.conf[0])
                x1, y1, x2, y2 = b.xyxy[0].cpu().numpy()
                if cls == 0 and (person is None or conf > person[0]):
                    person = (conf, (x1, y1, x2, y2))
                if cls == 32 and (ball is None or conf > ball[0]):
                    ball = (conf, ((x1 + x2) / 2, (y1 + y2) / 2, (x2 - x1) / 2))
        except Exception:
            pass
        pbox = person[1] if person else None
        bdet = (ball[1][0], ball[1][1], ball[1][2]) if ball else None
        return pbox, bdet

    # ---- API: pose(img, box) -> {joint: (x, y, conf)} | None ----
    def pose(self, img, box):
        if pose_kind == "rtmlib" and rtm_wb is not None:
            crop = img
            off = np.array([0, 0], np.float32)
            if box is not None:
                x1, y1, x2, y2 = box
                mx, my = (x2 - x1) * .15, (y2 - y1) * .15
                X1, Y1 = max(0, int(x1 - mx)), max(0, int(y1 - my))
                X2 = min(img.shape[1], int(x2 + mx))
                Y2 = min(img.shape[0], int(y2 + my))
                if X2 - X1 < 24 or Y2 - Y1 < 24:
                    return None
                crop = img[Y1:Y2, X1:X2]
                off = np.array([X1, Y1], np.float32)
            try:
                k, s = rtm_wb(crop)
                k = np.asarray(k, np.float32)
                s = np.asarray(s, np.float32)
                if k.ndim == 2:
                    k, s = k[None], s[None]
                if len(k) == 0:
                    return None
                best = int(np.nanmean(s, axis=1).argmax())
                kk = k[best] + off
                return {j: (float(kk[i, 0]), float(kk[i, 1]),
                           float(s[best][i]) if s.ndim == 2 else 0.5)
                        for j, i in RTM_IDX.items()}
            except Exception:
                return None
        if pose_kind == "ultralytics" and ultra_pose is not None:
            try:
                r = ultra_pose.predict(img, imgsz=480, conf=0.3, verbose=False)[0]
                if (r.keypoints is None or r.keypoints.conf is None
                        or len(r.keypoints.conf) == 0):
                    return None
                areas = ((r.boxes.xyxy[:, 2] - r.boxes.xyxy[:, 0])
                         * (r.boxes.xyxy[:, 3] - r.boxes.xyxy[:, 1]))
                pi = int(areas.argmax())
                xy = r.keypoints.xy[pi].cpu().numpy()
                cf = r.keypoints.conf[pi].cpu().numpy()
                return {j: (float(xy[i, 0]), float(xy[i, 1]), float(cf[i]))
                        for j, i in ULTRA_IDX.items()}
            except Exception:
                return None
        return None


def get_backend():
    """Real singleton backend unless a fake was injected (tests / --check)."""
    global BACKEND
    if BACKEND is None:
        BACKEND = _RealBackend()
    return BACKEND


# ----------------------------------------------------------------------------- ball Kalman
class Ball:
    def __init__(self):
        kf = cv2.KalmanFilter(4, 2)
        kf.measurementMatrix = np.eye(2, 4, dtype=np.float32)
        kf.transitionMatrix = np.array([[1, 0, 1, 0], [0, 1, 0, 1],
                                        [0, 0, 1, 0], [0, 0, 0, 1]], np.float32)
        kf.processNoiseCov = np.eye(4, dtype=np.float32) * 1e-2
        kf.measurementNoiseCov = np.eye(2, dtype=np.float32) * 4
        self.kf, self.init, self.miss, self.r = kf, False, 0, None

    def step(self, det):
        if det:
            x, y, r = det
            if not self.init:
                self.kf.statePost = np.array([[x], [y], [0], [0]], np.float32)
                self.init = True
            self.kf.correct(np.array([[x], [y]], np.float32))
            self.miss, self.r = 0, r
            return (x, y, r)
        self.miss += 1
        if self.init and self.miss < 6:
            q = self.kf.statePost[:2].ravel()
            return (q[0], q[1], self.r)
        return None


# ----------------------------------------------------------------------------- math
def ang(a, b, c):
    ba, bc = np.asarray(a, float) - np.asarray(b, float), np.asarray(c, float) - np.asarray(b, float)
    ca = np.dot(ba, bc) / ((np.linalg.norm(ba) * np.linalg.norm(bc)) + 1e-9)
    return math.degrees(math.acos(np.clip(ca, -1, 1)))


def between(u, v):
    cu = np.dot(u, v) / ((np.linalg.norm(u) * np.linalg.norm(v)) + 1e-9)
    return math.degrees(math.acos(np.clip(cu, -1, 1)))


def range_score(v, lo, hi):
    """Continuous 0-100 score for v within [lo, hi]; falls off to 0 at ~55% out."""
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return None
    if lo <= v <= hi:
        return 100.0
    edge, span = (lo, lo) if v < lo else (hi, max(hi * 0.55, 1.0))
    d = abs(v - edge)
    return max(0.0, 100.0 * (1.0 - d / max(span, 1e-6)))


def _window(c, fps, n, a, b):
    return slice(max(0, c + int(a * fps)), min(n, c + int(b * fps) + 1))


# ----------------------------------------------------------------------------- probe
def probe(path):
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise ValueError(f"Could not open '{Path(path).name}' as a video "
                         "(supported: mp4, mov, webm, avi, mkv).")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w, h = int(cap.get(3)), int(cap.get(4))
    cap.release()
    if n <= 0 or w <= 0:
        raise ValueError(f"'{Path(path).name}' has no readable frames.")
    return dict(fps=fps, n=n, w=w, h=h, dur=n / fps)


# ----------------------------------------------------------------------------- per-clip pass 1
def _scan(video_path, meta, progress=None):
    """Stream the clip once. Returns arrays + per-frame joint dicts summary."""
    fps, n = meta["fps"], meta["n"]
    cap = cv2.VideoCapture(str(video_path))
    back = get_backend()
    if hasattr(back, "reset"):
        try:
            back.reset()
        except Exception:
            pass
    ball = Ball()
    K = []            # list of {joint: np.array([x, y])} or None (pose-only, small)
    balls = []        # (x, y, r) or None per frame
    boxes = []
    i = 0
    nmax = min(n, int(MAX_ANALYZE_S * fps))
    while i < nmax:
        ok, f = cap.read()
        if not ok:
            break
        pbox, bdet = back.detect(f)
        boxes.append(pbox)
        balls.append(ball.step(bdet))
        K.append(back.pose(f, pbox))
        if progress and i % 15 == 0:
            progress(f"scoring frame {i}/{nmax}...")
        i += 1
    cap.release()
    return K, balls, boxes, i


def _joints(K, name):
    out = np.full((len(K), 2), np.nan, np.float32)
    conf = np.zeros(len(K), np.float32)
    for i, row in enumerate(K):
        if row and name in row and row[name][2] > 0.3:
            out[i] = row[name][:2]
            conf[i] = row[name][2]
    return out, conf


# ----------------------------------------------------------------------------- analysis core
def analyze_biomech(meta, K, balls):
    """Contact frame, kick side, phase values, cue scores, ball speed/launch."""
    fps, n = meta["fps"], len(K)
    l_ank, _ = _joints(K, "l_ank")
    r_ank, _ = _joints(K, "r_ank")
    l_knee, _ = _joints(K, "l_knee")
    r_knee, _ = _joints(K, "r_knee")
    l_hip, _ = _joints(K, "l_hip")
    r_hip, _ = _joints(K, "r_hip")
    l_sh, _ = _joints(K, "l_sh")
    r_sh, _ = _joints(K, "r_sh")
    l_toe, _ = _joints(K, "l_toe")
    r_toe, _ = _joints(K, "r_toe")

    bp = np.array([[b[0], b[1]] if b else [np.nan, np.nan] for b in balls],
                  np.float32) if balls else np.full((n, 2), np.nan, np.float32)
    br = np.array([b[2] if b else np.nan for b in balls], np.float32) if balls \
        else np.full(n, np.nan, np.float32)
    ball_seen = int(np.sum(~np.isnan(bp[:, 0])))
    radii = br[~np.isnan(br)]
    mpp = BALL_DIA_M / (2 * np.median(radii)) if len(radii) >= 3 else None

    # ---- contact + side ----
    ok_l = ~np.isnan(l_ank[:, 0]) & ~np.isnan(bp[:, 0])
    ok_r = ~np.isnan(r_ank[:, 0]) & ~np.isnan(bp[:, 0])
    dL = np.linalg.norm(l_ank - bp, axis=1) if ball_seen >= 3 else None
    dR = np.linalg.norm(r_ank - bp, axis=1) if ball_seen >= 3 else None
    contact_src = "ball"
    if dL is not None and (ok_l.any() or ok_r.any()):
        ml = np.nanmin(dL[ok_l]) if ok_l.any() else 1e9
        mr = np.nanmin(dR[ok_r]) if ok_r.any() else 1e9
        side = "l" if ml <= mr else "r"
        d = dL if side == "l" else dR
        okm = (ok_l if side == "l" else ok_r)
        c = int(np.argmin(np.where(okm, d, 1e9)))
    else:
        # fallback: peak kicking-foot speed (ball hidden or never detected)
        contact_src = "foot-speed"
        def travel(a):
            v = np.diff(a, axis=0)
            v = v[np.isfinite(v[:, 0])]
            return float(np.sum(np.linalg.norm(v, axis=1))) if len(v) else 0.0
        side = "l" if travel(l_ank) >= travel(r_ank) else "r"
        ank = l_ank if side == "l" else r_ank
        okf = ~np.isnan(ank[:, 0])
        if okf.sum() < 5:
            return None
        idx = np.where(okf)[0]
        pts = ank[idx]
        vel = np.linalg.norm(np.diff(pts, axis=0), axis=1) / np.maximum(np.diff(idx), 1) * fps
        if len(vel) < 3:
            return None
        vel = np.convolve(vel, np.ones(3) / 3, mode="same")
        c = int(idx[1 + int(np.argmax(vel))])

    ka = l_ank if side == "l" else r_ank
    kp = l_knee if side == "l" else r_knee
    hp = l_hip if side == "l" else r_hip
    plant_ank = r_ank if side == "l" else l_ank
    toe = l_toe if side == "l" else r_toe
    plant_knee = r_knee if side == "l" else l_knee

    phases = {"approach": _window(c, fps, n, -2.0, -0.45),
              "plant": _window(c, fps, n, -0.45, -0.12),
              "backswing": _window(c, fps, n, -0.40, -0.05),
              "contact": slice(c, c + 1),
              "follow": _window(c, fps, n, 0.05, 0.6)}

    # COM velocity (shoulders + hips)
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", category=RuntimeWarning)
        com = np.nanmean(np.stack([l_sh, r_sh, l_hip, r_hip]), axis=0) \
            if not np.all(np.isnan(l_sh[:, 0])) else np.full((n, 2), np.nan, np.float32)
    cv_ = np.gradient(com, axis=0) * fps
    bv = np.gradient(bp, axis=0) * fps

    # ball direction after contact (for approach + follow angles)
    tgt = None
    if ball_seen >= 3:
        wa = _window(c, fps, n, 0.07, 0.3)
        seg = bv[wa]
        if np.isfinite(seg).any() and len(seg):
            tgt = np.nanmean(seg, axis=0)
    app = None
    if phases["approach"].stop - phases["approach"].start >= 2:
        seg = cv_[phases["approach"]]
        if np.isfinite(seg).any():
            app = np.nanmean(seg, axis=0)

    # knee angle series (kick side)
    knee = np.full(n, np.nan, np.float32)
    ok = (~np.isnan(hp[:, 0])) & (~np.isnan(kp[:, 0])) & (~np.isnan(ka[:, 0]))
    for i in np.where(ok)[0]:
        knee[i] = ang(hp[i], kp[i], ka[i])
    # interpolate short gaps so the gradient is not NaN-poisoned
    knee_f = knee.copy()
    vi = np.where(np.isfinite(knee_f))[0]
    if len(vi) >= 3:
        knee_f = np.float32(np.interp(np.arange(n), vi, knee_f[vi]))
    kvel = np.gradient(knee_f) * fps

    def nanmin_over(w):
        seg = knee[w]
        seg = seg[np.isfinite(seg)]
        return float(np.min(seg)) if len(seg) else None

    def kneevel_over(w):
        seg = kvel[w]
        seg = seg[np.isfinite(seg)]
        return float(np.max(np.abs(seg))) if len(seg) else None

    vals = {}
    vals["approach"] = between(app, tgt) if (app is not None and tgt is not None
                                            and np.linalg.norm(app) > 1
                                            and np.linalg.norm(tgt) > 1) else None
    if mpp and not np.isnan(bp[c, 0]) and not np.isnan(plant_ank[c, 0]):
        vals["plant"] = float(np.linalg.norm(plant_ank[c] - bp[c]) * mpp * 100)
    else:
        vals["plant"] = None
    vals["backswing"] = nanmin_over(phases["backswing"])
    vals["kneevel"] = kneevel_over(_window(c, fps, n, -0.15, 0.0))
    if not np.isnan(toe[c, 0]) and not np.isnan(ka[c, 0]):
        vals["ankle"] = float(np.degrees(np.arctan2(toe[c, 1] - ka[c, 1],
                                                   np.abs(toe[c, 0] - ka[c, 0]) + 1e-9)))
    else:
        vals["ankle"] = None
    vals["follow"] = None
    if phases["follow"].stop - phases["follow"].start >= 2:
        seg = np.gradient(ka, axis=0) * fps
        seg = seg[phases["follow"]]
        seg = seg[np.isfinite(seg[:, 0])]
        fv = np.mean(seg, axis=0) if len(seg) else None
        vals["follow"] = between(fv, tgt) if (fv is not None and tgt is not None
                                             and np.linalg.norm(fv) > 1
                                             and np.linalg.norm(tgt) > 1) else None

    # ---- ball speed + launch (honest estimates) ----
    ball_kmh = launch = None
    if mpp and ball_seen >= 3 and tgt is not None:
        w = _window(c, fps, n, 0.03, 0.2)
        seg = np.linalg.norm(bv[w], axis=1) * mpp * 3.6
        seg = seg[np.isfinite(seg)]
        # physical plausibility: a struck football travels 3-140 km/h; anything
        # else is a tracking artifact and is reported as unavailable
        seg = seg[(seg >= 3.0) & (seg <= 140.0)]
        if len(seg) >= 2:
            ball_kmh = round(float(np.median(seg)), 1)
            launch = round(float(-math.degrees(math.atan2(tgt[1], tgt[0]))), 1)

    # ---- cue scoring ----
    metrics, subs = [], []
    for k, (name, unit, lo, hi, ce, ca) in CUES.items():
        v = vals[k]
        s = range_score(v, lo, hi)
        if s is None:
            verdict = "n/a"
        else:
            verdict = "good" if s >= 75 else ("warn" if s >= 45 else "bad")
            subs.append(s)
        metrics.append(dict(id=k, name=name, unit=unit,
                            value=(round(float(v), 1) if v is not None else None),
                            score=(round(s, 0) if s is not None else None),
                            verdict=verdict, cue_en=ce, cue_ar=ca))
    biomech = round(float(np.mean(subs)), 0) if subs else None
    return dict(c=c, side=side, phases=phases, metrics=metrics, biomech=biomech,
                ball_kmh=ball_kmh, launch=launch, ball_seen=ball_seen,
                contact_src=contact_src, mpp=mpp)


# ----------------------------------------------------------------------------- attrs
def attrs_from(report):
    """FIFA-style 0-100 attributes from continuous cue scores."""
    sc = {m["id"]: (m["score"] if m["score"] is not None else 50.0)
          for m in report["metrics"]}
    bs = report.get("ball", {}).get("speed_kmh")
    ball_s = float(np.clip((bs - 25) / 70 * 100, 5, 100)) if bs else None
    power = [sc["backswing"]] + ([ball_s] if ball_s is not None else [])
    tech = [sc["plant"]] + ([sc["ankle"]] if sc["ankle"] is not None else [])
    return {
        "PACE": round(sc["kneevel"], 0),
        "POWER": round(float(np.mean(power)), 0),
        "TECHNIQUE": round(float(np.mean(tech)), 0),
        "BALANCE": round(sc["follow"], 0),
        "AGILITY": round(sc["approach"], 0),
    }


def fuse(biomech, vlm_score):
    if biomech is not None and vlm_score is not None:
        return int(round(0.55 * vlm_score + 0.45 * biomech))
    if vlm_score is not None:
        return int(vlm_score)
    if biomech is not None:
        return int(biomech)
    return None


# ----------------------------------------------------------------------------- rendering (pass 2)
def _ffmpeg_h264(src, dst):
    import subprocess
    try:
        r = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
                             "-c:v", "libx264", "-pix_fmt", "yuv420p",
                             "-movflags", "+faststart", str(dst)],
                            capture_output=True, text=True, timeout=180)
        if r.returncode == 0 and Path(dst).exists() and Path(dst).stat().st_size > 0:
            Path(src).unlink(missing_ok=True)
            return str(dst)
    except Exception:
        pass
    return str(src)  # keep mp4v version (plays in VLC; browsers vary)


def render_media(video_path, meta, an, report, tag):
    """Overlay (H.264) + slow-mo reel around contact. Returns (overlay, reel)."""
    fps = meta["fps"]
    n = min(meta["n"], int(MAX_ANALYZE_S * fps))
    c = an["c"]
    phases = an["phases"]
    f0 = max(0, int((c / fps - MAX_OVERLAY_S) * fps))
    f1 = min(n - 1, int((c / fps + MAX_OVERLAY_S) * fps))
    cap = cv2.VideoCapture(str(video_path))
    W, H = int(cap.get(3)), int(cap.get(4))
    if W <= 0:
        cap.release()
        return None, None
    tmp = WORK / "clips" / f"{tag}_overlay_tmp.mp4"
    out_ov = WORK / "clips" / f"{tag}_overlay.mp4"
    out_rl = WORK / "clips" / f"{tag}_reel.mp4"
    ovw = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"mp4v"), fps, (W, H))
    rlw = cv2.VideoWriter(str(out_rl), cv2.VideoWriter_fourcc(*"mp4v"),
                          max(6, fps / 3), (W, H))
    K, balls = report["_K"], report["_balls"]
    score = report.get("score") or 0
    kmh = report.get("ball", {}).get("speed_kmh")
    hud = f"SCORE {score}" + (f"  |  BALL {kmh} km/h" if kmh else "")
    i = -1
    while True:
        ok, f = cap.read()
        if not ok:
            break
        i += 1
        if i < f0 or i > f1:
            continue
        row = K[i] if i < len(K) else None
        if row:
            pts = {j: np.asarray(v[:2], np.float32)
                   for j, v in row.items() if v[2] > 0.3}
            for a, b in BODY_LINKS:
                if a in pts and b in pts:
                    cv2.line(f, tuple(pts[a].astype(int)), tuple(pts[b].astype(int)),
                             (120, 255, 120), 2)
            for p in pts.values():
                cv2.circle(f, tuple(p.astype(int)), 4, (0, 0, 255), -1)
        b = balls[i] if i < len(balls) else None
        if b:
            # ball + trail
            for t in range(max(0, i - 8), i):
                bt = balls[t] if t < len(balls) else None
                if bt:
                    cv2.circle(f, (int(bt[0]), int(bt[1])), 5, (0, 220, 255), 1)
            cv2.circle(f, (int(b[0]), int(b[1])), int(max(4, b[2])), (0, 220, 255), 2)
        # phase label
        t_s = i / fps
        label = None
        for name, w in (("APPROACH", phases["approach"]), ("PLANT", phases["plant"]),
                         ("LOAD", phases["backswing"]), ("CONTACT", phases["contact"]),
                         ("FOLLOW", phases["follow"])):
            if w.start <= i < w.stop:
                label = name
                break
        cv2.putText(f, "PITCHLAB", (W - 150, 30), cv2.FONT_HERSHEY_SIMPLEX,
                    0.7, (40, 40, 40), 4)
        cv2.putText(f, "PITCHLAB", (W - 150, 30), cv2.FONT_HERSHEY_SIMPLEX,
                    0.7, (120, 255, 120), 2)
        cv2.putText(f, hud, (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 0, 0), 3)
        cv2.putText(f, hud, (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
        if label:
            cv2.putText(f, label, (20, 76), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 0), 3)
            cv2.putText(f, label, (20, 76), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 220, 255), 2)
        ovw.write(f)
        if (c - int(0.9 * fps)) <= i <= (c + int(1.1 * fps)):
            rlw.write(f)
    ovw.release(); rlw.release(); cap.release()
    overlay = None
    if Path(tmp).stat().st_size > 1000:
        overlay = _ffmpeg_h264(tmp, out_ov)
    else:
        Path(tmp).unlink(missing_ok=True)
    reel = str(out_rl) if out_rl.stat().st_size > 1000 else None
    return overlay, reel


def grab_vlm_frames(video_path, meta, c, k=3):
    """Save k JPEGs around contact for the vision coach. Returns paths."""
    fps = meta["fps"]
    n = min(meta["n"], int(MAX_ANALYZE_S * fps))
    picks = sorted(set(np.clip(
        [c, c - int(0.5 * fps), min(n - 1, c + int(0.4 * fps))], 0, n - 1)))
    d = WORK / "clips" / "vlm_frames"
    d.mkdir(parents=True, exist_ok=True)
    paths = []
    cap = cv2.VideoCapture(str(video_path))
    for i, fi in enumerate(picks):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, f = cap.read()
        if not ok:
            continue
        if f.shape[1] > 640:
            f = cv2.resize(f, (640, int(f.shape[0] * 640 / f.shape[1])),
                           interpolation=cv2.INTER_AREA)
        p = d / f"{Path(video_path).stem[:20]}_{fi:05d}_{i}.jpg"
        cv2.imwrite(str(p), f, [cv2.IMWRITE_JPEG_QUALITY, 86])
        paths.append(str(p))
    cap.release()
    return paths


# ----------------------------------------------------------------------------- quality gate (cheap)
def soft_qa(meta, video_path=None):
    warns = []
    if meta["fps"] < 20:
        warns.append("Low frame rate - smooth replays need 30fps or more.")
    if meta["dur"] < 1.0:
        warns.append("Very short clip: 2-10 s captures the full kick better.")
    if meta["dur"] > 60:
        warns.append("Long clip: only the first 60 s are analysed.")
    if video_path:
        try:
            cap = cv2.VideoCapture(str(video_path))
            blurs, brights = [], []
            for fi in np.linspace(0, meta["n"] - 1, 5).astype(int):
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
                ok, f = cap.read()
                if not ok:
                    continue
                f = cv2.resize(f, (min(480, f.shape[1]),
                                   int(f.shape[0] * min(480, f.shape[1]) / f.shape[1])))
                g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
                blurs.append(float(cv2.Laplacian(g, cv2.CV_64F).var()))
                brights.append(float(g.mean()))
            cap.release()
            if blurs and float(np.median(blurs)) < 45:
                warns.append("The video looks blurry: clean the lens, add light, "
                             "or hold the phone still.")
            if brights and not (40 <= float(np.mean(brights)) <= 235):
                warns.append("Lighting looks off - record with the sun behind the camera.")
        except Exception:
            pass
    return warns


# ----------------------------------------------------------------------------- per-clip runner
def run_clip(video_path, focus="", language="English", use_vlm=True, gate=True,
             progress=None, tag="clip0"):
    pr = progress or (lambda *a, **k: None)
    name = Path(video_path).name
    meta = probe(video_path)
    pr(0.1, desc=f"[{name}] scanning frames...")
    K, balls, boxes, n_seen = _scan(video_path, meta, progress=pr)
    if not any(K):
        raise ValueError(f"[{name}] no person detected - keep the whole body in frame.")
    pr(0.45, desc=f"[{name}] measuring biomechanics...")
    an = analyze_biomech(meta, K, balls)
    if an is None:
        raise ValueError(f"[{name}] could not find the kick - film the strike "
                         "side-on with ball and player visible.")
    pr(0.6, desc=f"[{name}] rendering overlay + slow-mo...")
    report = dict(name=name, meta=dict(fps=round(meta["fps"], 1), w=meta["w"],
                                        h=meta["h"], n=meta["n"],
                                        dur=round(meta["dur"], 1)),
                  metrics=an["metrics"], biomech_score=an["biomech"],
                  kicker=("right" if an["side"] == "r" else "left"),
                  contact_src=an["contact_src"], ball_seen=an["ball_seen"],
                  phases={k: [w.start, w.stop] for k, w in an["phases"].items()},
                  ball=dict(speed_kmh=an["ball_kmh"], launch_deg=an["launch"],
                            est=True))
    report["_K"], report["_balls"] = K, balls
    # PATCH (Engine Hub deploy): overlay/reel rendering is optional — the
    # PitchLab 3 web app never consumes these paths (it renders its own
    # overlay), but a missing H.264 encoder or an unwritable work dir used to
    # kill the whole analysis. PITCHLAB_NO_MEDIA=1 skips it entirely.
    overlay, reel = None, None
    if os.environ.get("PITCHLAB_NO_MEDIA", "0") != "1":
        try:
            overlay, reel = render_media(video_path, meta, an, report, tag)
        except Exception as _render_exc:
            print(f"[media] overlay/reel render skipped: {_render_exc}")
    else:
        print("[media] PITCHLAB_NO_MEDIA=1 - overlay/reel rendering skipped")
    report["overlay"], report["reel"] = overlay, reel

    vision = gate_rep = None
    if use_vlm:
        try:
            import coach_vlm
            if gate:
                pr(0.72, desc=f"[{name}] checking recording quality...")
                fp = grab_vlm_frames(video_path, meta, an["c"], k=3)
                gate_rep = coach_vlm.gate(fp, language)
        except Exception:
            pass
        try:
            import coach_vlm
            if coach_vlm.model is not None:
                pr(0.8, desc=f"[{name}] the AI coach is studying the frames...")
                fp = grab_vlm_frames(video_path, meta, an["c"], k=3)
                vision = coach_vlm.review(fp, report, focus, language)
        except Exception:
            pass
    report["capture_gate"] = gate_rep
    report["vision"] = vision
    ts = vision.get("technique_score") if vision else None
    report["score"] = fuse(an["biomech"], ts) or an["biomech"] or 55
    report["attrs"] = attrs_from(report)
    return report


# ----------------------------------------------------------------------------- sessions
def run_session(video_paths, focus="", language="English", use_vlm=True,
                gate=True, voice=False, progress=None):
    pr = progress or (lambda *a, **k: None)
    paths = [v for v in (video_paths or []) if v]
    if not paths:
        raise ValueError("Add at least one clip first (or click 'Try the example kicks').")
    reports, warns = [], []
    for i, vp in enumerate(paths):
        pr(0.05 + 0.5 * i / len(paths), desc=f"Clip {i+1}/{len(paths)}: {Path(vp).name}")
        try:
            reports.append(run_clip(vp, focus, language, use_vlm, gate, progress=pr,
                                    tag=f"clip{i}"))
            warns += [f"[{Path(vp).name}] {w}"
                      for w in soft_qa(reports[-1]["meta"], vp)]
        except ValueError as e:
            warns.append(str(e))
    if not reports:
        raise ValueError("None of the clips could be analysed. " + " | ".join(warns))
    pr(0.7, desc="Scoring the session...")
    scores = [r["score"] for r in reports]
    overall = int(round(float(np.mean(scores))))
    consistency = int(round(100 - float(np.std(scores)) * 2.5)) if len(scores) > 1 else None
    best_i, worst_i = int(np.argmax(scores)), int(np.argmin(scores))
    attrs = {k: round(float(np.mean([r["attrs"][k] for r in reports])), 0)
             for k in reports[0]["attrs"]}
    kmh = [r["ball"]["speed_kmh"] for r in reports if r["ball"]["speed_kmh"]]
    ball_best = round(float(np.max(kmh)), 1) if kmh else None

    # "one thing to fix": worst continuous cue, or highest-severity VLM mistake
    one_thing = _one_thing(reports)
    pr(0.85, desc="Writing your coaching report...")
    report_md = _session_report_md(reports, focus, language, overall, one_thing)

    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    payload = dict(generated_at=datetime.now().isoformat(timespec="seconds"),
                   focus=focus, language=language, n_clips=len(reports),
                   overall=overall, consistency=consistency, attrs=attrs,
                   ball_best_kmh=ball_best,
                   clips=[{k: r.get(k) for k in ("name", "score", "biomech_score",
                                                 "metrics", "ball", "kicker",
                                                 "phases", "vision",
                                                 "capture_gate", "attrs")}
                          for r in reports],
                   warnings=warns)
    md_path = WORK / "reports" / f"session_{ts}.md"
    json_path = WORK / "reports" / f"session_{ts}.json"
    md_path.write_text(report_md, encoding="utf-8")
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=1,
                                    default=float), encoding="utf-8")

    entry = dict(ts=payload["generated_at"], n_clips=len(reports), score=overall,
                 consistency=consistency, attrs=attrs, ball_best=ball_best,
                 focus=focus or "")
    with open(HIST, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    downloads = [str(md_path), str(json_path)]
    try:
        import fifa_card
        card_png = WORK / "reports" / f"card_{ts}.png"
        fifa_card.card_png(attrs, overall, card_png)
        downloads.append(str(card_png))
    except Exception:
        pass
    for r in ([reports[best_i]] + ([reports[worst_i]] if len(reports) > 1 else [])):
        for k in ("overlay", "reel"):
            if r.get(k) and r[k] not in downloads:
                downloads.append(r[k])

    pr(1.0, desc="Done")
    return dict(reports=reports, overall=overall, consistency=consistency,
                attrs=attrs, ball_best=ball_best, one_thing=one_thing,
                report_md=report_md, warnings=warns, downloads=downloads,
                best_idx=best_i, worst_idx=worst_i, payload=payload)


def _one_thing(reports):
    flat = []
    for r in reports:
        for m in (r["vision"] or {}).get("mistakes", []) if r.get("vision") else []:
            try:
                flat.append((int(m.get("severity", 5)), f"[{r['name']}] " +
                              f"{m.get('what','')} - {m.get('fix','')}"))
            except Exception:
                pass
    if flat:
        flat.sort(key=lambda x: -x[0])
        return flat[0][1]
    worst = None
    for r in reports:
        for m in r["metrics"]:
            if m["score"] is None:
                continue
            if worst is None or m["score"] < worst[0]:
                worst = (m["score"], m)
    if worst:
        m = worst[1]
        return (f"Your weakest measured skill: {m['name']} "
                f"({m['value']} {m['unit']}). {m['cue_en']}")
    return None


def _session_report_md(reports, focus, language, overall, one_thing):
    vlm_md = None
    try:
        import coach_vlm
        if coach_vlm.model is not None:
            vlm_md = coach_vlm.session_report(reports, focus, language)
    except Exception:
        vlm_md = None
    if vlm_md:
        return vlm_md
    # deterministic rule-engine report (works with zero models)
    good, bad = [], []
    for r in reports:
        for m in r["metrics"]:
            if m["verdict"] == "good":
                good.append(f"{m['name']} ({r['name'][:22]})")
            elif m["verdict"] == "bad":
                bad.append(f"{m['name']}: {m['cue_en']} (currently {m['value']} {m['unit']}, {r['name'][:22]})")
    kmh = [f"{r['name'][:22]}: {r['ball']['speed_kmh']} km/h"
           for r in reports if r["ball"]["speed_kmh"]]
    md = ["# Coaching Report", "## Overview",
          f"{len(reports)} clip(s) analysed. Session score **{overall}/100**."
          + (f" Best ball speed **{max((r['ball']['speed_kmh'] for r in reports if r['ball']['speed_kmh']), default=0)} km/h**." if kmh else ""),
          "", "## What you did well",
          "\n".join(f"- {g}" for g in sorted(set(good))[:6]) or "- Solid effort - keep going!",
          "", "## What to fix first"]
    if one_thing:
        md += [f"**{one_thing}**", ""]
    md += [f"- {b}" for b in sorted(set(bad))[:4]] or []
    md += ["", "## Kick-by-kick notes"]
    for r in reports:
        md.append(f"- **{r['name'][:28]}** - score {r['score']}"
                   + (f", ball {r['ball']['speed_kmh']} km/h" if r["ball"]["speed_kmh"] else "")
                   + f", kicking foot {r['kicker']}")
    md += ["", "## Your 7-day improvement plan",
           "- Day 1-2: repeat the filmed drill 3 x 10 with the fix above",
           "- Day 3-5: film again and compare session scores",
           "- Day 6-7: full session (5-10 kicks) and track your trend",
           "", "## Drills to practice",
           "- Fence drill: plant foot beside the ball, freeze 2 s, strike",
           "- Towel drill: hit a hanging towel with the laces, ankle locked"]
    return "\n".join(md)


# ----------------------------------------------------------------------------- history
def load_history():
    if not HIST.exists():
        return []
    out = []
    for line in HIST.read_text(encoding="utf-8").splitlines():
        try:
            out.append(json.loads(line))
        except Exception:
            pass
    return out


def render_progress():
    hist = load_history()
    headers = ["Date", "Session score", "Kicks", "Consistency", "Best ball", "Focus"]
    rows = [[h.get("ts", "")[:16], h.get("score", ""), h.get("n_clips", ""),
             h.get("consistency", ""), h.get("ball_best", ""), str(h.get("focus", ""))[:24]]
            for h in hist]
    spark, delta_md = None, "_No sessions yet - your first analysis will appear here._"
    if len(hist) >= 2:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        xs = list(range(1, len(hist) + 1))
        ys = [h.get("score", 0) for h in hist]
        fig, ax = plt.subplots(figsize=(6, 2.4))
        ax.plot(xs, ys, "o-", color="#10b981")
        ax.set_ylim(0, 100)
        ax.set_xlabel("Session"); ax.set_ylabel("Score")
        spark = str(WORK / "reports" / "progress.png")
        fig.savefig(spark, dpi=110); plt.close(fig)
        a0, a1 = hist[-2].get("attrs", {}), hist[-1].get("attrs", {})
        if a0 and a1:
            ds = {k: int(a1.get(k, 0) - a0.get(k, 0)) for k in a1 if k in a0}
            delta_md = "**Since last session:** " + ", ".join(
                f"{k} {'+' if d >= 0 else ''}{d}" for k, d in ds.items())
        else:
            delta_md = f"**Trend:** {ys[0]} → {ys[-1]}"
    return headers, rows, spark, delta_md


# ----------------------------------------------------------------------------- examples
try:
    from examples import EXAMPLE_CLIPS  # bundled kicks ship as base64
except Exception:
    EXAMPLE_CLIPS = {}


def bundled_examples():
    out = []
    for nm, b64 in EXAMPLE_CLIPS.items():
        p = WORK / "samples" / nm
        if not p.exists():
            try:
                p.write_bytes(base64.b64decode(b64))
            except Exception:
                continue
        if p.stat().st_size > 10_000:
            out.append(str(p))
    return out


SAMPLE_URLS = [
    "https://download.samplelib.com/mp4/sample-30s.mp4",
    "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4",
]


def download_sample():
    for url in SAMPLE_URLS:
        try:
            dest = WORK / "samples" / url.rsplit("/", 1)[-1]
            if not (dest.exists() and dest.stat().st_size > 100_000):
                urllib.request.urlretrieve(url, dest)
            if dest.stat().st_size > 100_000:
                return str(dest)
        except Exception:
            continue
    return None
