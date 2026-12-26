/**
 * Overlay canvas painter — shared by Kick Lab (Studio), Session review and
 * the Live Coach (Run 2). Pure canvas 2D, no React.
 *
 * Layers: real player mask (on-device matting / SAM 3.1) with a pose-hull
 * fallback, skeleton (lime lines + amber joints), kick-foot trail (sky dashed,
 * fading), REAL ball marker + measured trajectory trail (cyan glow — from the
 * on-device D-FINE/EdgeTAM track or SAM 3.1), ball EST ghost only when no real
 * ball data exists, knee-angle arc at the kicking knee, phase chip, PITCHLAB
 * HUD wordmark, and an optional bottom phase progress bar.
 */

import { LM, type BallEst, type ClipAnalysis, type Frame, type Landmark, type PhaseBounds, type Side } from "@/lib/types";
import { clamp } from "@/lib/utils";

export const PHASE_COLORS: Record<keyof PhaseBounds, string> = {
  approach: "#38BDF8",
  plant: "#FBBF24",
  backswing: "#F43F5E",
  contact: "#A3E635",
  follow: "#8B93A7",
};

export const PHASE_LABELS: Record<keyof PhaseBounds, string> = {
  approach: "APPROACH",
  plant: "PLANT",
  backswing: "LOAD",
  contact: "CONTACT",
  follow: "FOLLOW",
};

export const COLORS = {
  lime: "#A3E635",
  amber: "#FBBF24",
  sky: "#38BDF8",
  cyan: "#22D3EE",
  danger: "#F43F5E",
  gray: "#8B93A7",
  ink: "rgba(5,6,10,0.74)",
  white: "#F5F7FA",
} as const;

/** Torso + limbs only (face/hand mesh points are noise on a kick overlay). */
const SKELETON_CONNECTIONS: [number, number][] = [
  [LM.lSh, LM.rSh],
  [LM.lSh, LM.lHip],
  [LM.rSh, LM.rHip],
  [LM.lHip, LM.rHip],
  [LM.lSh, 13],
  [13, 15],
  [LM.rSh, 14],
  [14, 16],
  [LM.lHip, LM.lKnee],
  [LM.lKnee, LM.lAnk],
  [LM.rHip, LM.rKnee],
  [LM.rKnee, LM.rAnk],
  [LM.lAnk, LM.lHeel],
  [LM.lHeel, LM.lToe],
  [LM.lAnk, LM.lToe],
  [LM.rAnk, LM.rHeel],
  [LM.rHeel, LM.rToe],
  [LM.rAnk, LM.rToe],
];

function kickIndices(kicker: Side): { ank: number; knee: number; hip: number } {
  return kicker === "right"
    ? { ank: LM.rAnk, knee: LM.rKnee, hip: LM.rHip }
    : { ank: LM.lAnk, knee: LM.lKnee, hip: LM.lHip };
}

/** Which phase a frame index falls into (contact wins ties). */
export function phaseAt(
  frameIdx: number,
  b: PhaseBounds,
): { key: keyof PhaseBounds; label: string; color: string } {
  const inWin = (w: [number, number]) => frameIdx >= w[0] && frameIdx <= w[1];
  if (inWin(b.contact)) return { key: "contact", label: PHASE_LABELS.contact, color: PHASE_COLORS.contact };
  if (inWin(b.approach)) return { key: "approach", label: PHASE_LABELS.approach, color: PHASE_COLORS.approach };
  if (inWin(b.plant)) return { key: "plant", label: PHASE_LABELS.plant, color: PHASE_COLORS.plant };
  if (inWin(b.backswing)) return { key: "backswing", label: PHASE_LABELS.backswing, color: PHASE_COLORS.backswing };
  if (inWin(b.follow)) return { key: "follow", label: PHASE_LABELS.follow, color: PHASE_COLORS.follow };
  return { key: "approach", label: PHASE_LABELS.approach, color: PHASE_COLORS.approach };
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Minimum inset (canvas px) kept between any drawn HUD text and the frame. */
const EDGE_PAD = 12;

/** Edge padding that scales with the canvas size so it holds at any DPR. */
function edgePad(w: number): number {
  return Math.max(EDGE_PAD, Math.round(0.018 * w));
}

/**
 * Clamp the CENTER of a measured text so the whole glyph run stays inside
 * [lo, hi]. Falls back to the range midpoint when the text cannot fit at all.
 */
function clampTextCenter(center: number, tw: number, lo: number, hi: number): number {
  const half = tw / 2;
  if (lo + half > hi - half) return (lo + hi) / 2;
  return clamp(center, lo + half, hi - half);
}

function pt(frame: Frame, idx: number, w: number, h: number): { x: number; y: number; vis: number } {
  const l = frame.p[idx] ?? [0, 0, 0];
  return { x: l[0] * w, y: l[1] * h, vis: l[2] ?? 0 };
}

/* ------------------------------------------------------------------ */
/* Generic bits (reused by Live Coach in Run 2)                         */
/* ------------------------------------------------------------------ */

/** Skeleton: lime 2-3px lines + amber 4px joints; skips visibility < 0.5. */
export function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  w: number,
  h: number,
): void {
  const lw = Math.max(2, Math.round(0.0035 * w));
  const jr = Math.max(3, Math.round(0.005 * w));
  ctx.save();
  ctx.lineCap = "round";
  // lines
  ctx.strokeStyle = "rgba(163,230,53,0.88)";
  ctx.lineWidth = lw;
  ctx.shadowColor = "rgba(163,230,53,0.35)";
  ctx.shadowBlur = lw * 2;
  for (const [a, b] of SKELETON_CONNECTIONS) {
    const p1 = pt(frame, a, w, h);
    const p2 = pt(frame, b, w, h);
    if (p1.vis < 0.5 || p2.vis < 0.5) continue;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  // joints
  ctx.fillStyle = COLORS.amber;
  for (let i = 11; i < 33; i++) {
    const p = pt(frame, i, w, h);
    if (p.vis < 0.5) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, jr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Dashed sky trail from a list of past ankle points (oldest -> newest). */
export function drawTrail(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], w: number): void {
  if (pts.length < 2) return;
  ctx.save();
  ctx.setLineDash([Math.max(5, w * 0.008), Math.max(4, w * 0.006)]);
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(2, Math.round(0.0028 * w));
  for (let i = 1; i < pts.length; i++) {
    const alpha = 0.14 + (0.76 * i) / pts.length; // fades in toward the current frame
    ctx.strokeStyle = `rgba(56,189,248,${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

/** Cyan dashed ball-proxy ghost with an EST micro-label (edge-clamped). */
export function drawBallGhost(
  ctx: CanvasRenderingContext2D,
  proxy: [number, number],
  w: number,
  h: number,
): void {
  const cx = proxy[0] * w;
  const cy = proxy[1] * h;
  const r = Math.max(12, Math.round(0.02 * w));
  const pad = edgePad(w);
  const gap = Math.max(8, Math.round(0.014 * w));
  ctx.save();
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = "rgba(34,211,238,0.85)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(34,211,238,0.12)";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  // label: shrink to fit the padded frame, then keep it below the ghost when
  // there is room, flip it above near the bottom edge, and clamp x so the
  // text can never cross the frame boundary at any aspect ratio.
  let fs = Math.max(9, Math.round(0.014 * w));
  const label = "BALL EST";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let tw = 0;
  for (;;) {
    ctx.font = `600 ${fs}px ${"Geist Mono, monospace"}`;
    tw = ctx.measureText(label).width;
    if (tw <= w - 2 * pad || fs <= 7) break;
    fs -= 1;
  }
  const lx = clampTextCenter(cx, tw, pad, w - pad);
  const belowY = cy + r + gap + fs * 0.6;
  const aboveY = cy - r - gap - fs * 0.6;
  const ly =
    belowY + fs / 2 <= h - pad
      ? belowY
      : aboveY - fs / 2 >= pad
        ? aboveY
        : clamp(belowY, pad + fs / 2, h - pad - fs / 2);
  ctx.fillStyle = "rgba(34,211,238,0.95)";
  ctx.fillText(label, lx, ly);
  ctx.restore();
}

/** Knee-angle arc + degrees label at the kicking knee. */
function drawKneeArc(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  w: number,
  h: number,
  idx: { knee: number; hip: number; ank: number },
  angleDeg: number | null,
): void {
  const knee = pt(frame, idx.knee, w, h);
  const hip = pt(frame, idx.hip, w, h);
  const ank = pt(frame, idx.ank, w, h);
  if (knee.vis < 0.5 || hip.vis < 0.5 || ank.vis < 0.5) return;
  const r = Math.max(18, Math.round(0.05 * Math.hypot(hip.x - knee.x, hip.y - knee.y)));
  const a0 = Math.atan2(hip.y - knee.y, hip.x - knee.x);
  const a1 = Math.atan2(ank.y - knee.y, ank.x - knee.x);
  ctx.save();
  ctx.strokeStyle = "rgba(251,191,36,0.9)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  // draw the arc on the interior (shorter) side
  let diff = a1 - a0;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  ctx.arc(knee.x, knee.y, r, a0, a0 + diff, diff < 0);
  ctx.stroke();
  if (angleDeg !== null) {
    const mid = a0 + diff / 2;
    const pad = edgePad(w);
    const fs = Math.max(10, Math.round(0.016 * w));
    ctx.font = `600 ${fs}px ${"Geist Mono, monospace"}`;
    const txt = `${Math.round(angleDeg)}°`;
    const tw = ctx.measureText(txt).width;
    const tx = clampTextCenter(knee.x + Math.cos(mid) * (r + 14), tw, pad, w - pad);
    const ty = clamp(knee.y + Math.sin(mid) * (r + 14), pad + fs * 0.6, h - pad - fs * 0.6);
    ctx.fillStyle = "rgba(251,191,36,0.95)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(txt, tx, ty);
  }
  ctx.restore();
}

/** Phase label chip top-left (kept inside the padded frame). */
function drawPhaseChip(
  ctx: CanvasRenderingContext2D,
  label: string,
  color: string,
  w: number,
): void {
  const pad = edgePad(w);
  ctx.save();
  // shrink the font until the whole chip fits between the side paddings
  let fs = Math.max(10, Math.round(0.016 * w));
  let tw = 0;
  for (;;) {
    ctx.font = `700 ${fs}px ${"Geist Sans, sans-serif"}`;
    tw = ctx.measureText(label).width;
    if (tw + fs * 2.15 + 8 <= w - 2 * pad || fs <= 8) break;
    fs -= 1;
  }
  const padX = fs * 0.8;
  const padY = fs * 0.55;
  const x = pad;
  const y = pad;
  const hgt = fs + padY * 2;
  const wid = Math.min(tw + padX * 2 + fs * 0.55 + 8, w - 2 * pad);
  roundedRect(ctx, x, y, wid, hgt, 8);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + padX + 3, y + hgt / 2, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.white;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + padX + 12, y + hgt / 2 + 0.5);
  ctx.restore();
}

/** PITCHLAB wordmark + score line, top-right (measured, edge-clamped). */
export function drawHud(
  ctx: CanvasRenderingContext2D,
  w: number,
  score: number,
  ball: BallEst,
): void {
  const pad = edgePad(w);
  let fs = Math.max(11, Math.round(0.017 * w));
  let ms = Math.max(9, Math.round(0.014 * w));
  ctx.save();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "right";
  // wordmark: measure with the letter-spacing applied and shrink until the
  // glyphs plus the accent dot fit between the side paddings (skipped
  // altogether on canvases so narrow it could never fit), so no part of the
  // mark can cross the frame edge at any aspect ratio
  const label = "PITCHLAB";
  let lw = 0;
  for (;;) {
    ctx.font = `800 ${fs}px ${"Geist Sans, sans-serif"}`;
    ctx.letterSpacing = `${fs * 0.16}px`;
    lw = ctx.measureText(label).width;
    if (lw + fs * 0.6 <= w - 2 * pad || fs <= 7) break;
    fs -= 1;
  }
  if (lw + fs * 0.6 <= w - 2 * pad) {
    ctx.fillStyle = COLORS.white;
    ctx.fillText(label, w - pad, pad + fs);
    ctx.letterSpacing = "0px";
    ctx.fillStyle = COLORS.lime;
    ctx.beginPath();
    ctx.arc(
      clamp(w - pad - lw - fs * 0.45, pad, w - pad),
      pad + fs - fs * 0.28,
      fs * 0.14,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  } else {
    ctx.letterSpacing = "0px";
  }
  // score line: drop the ball segment first, then shrink the font, until
  // the right-aligned line fits inside the padded frame. Measured ball data
  // (est:false) drops the "est" tag — it was seen, not guessed.
  let line = `SCORE ${score}${
    ball.speed_kmh !== null
      ? ` | BALL ${ball.speed_kmh} km/h${ball.est === false ? "" : " (est)"}`
      : ""
  }`;
  for (;;) {
    ctx.font = `600 ${ms}px ${"Geist Mono, monospace"}`;
    if (ctx.measureText(line).width <= w - 2 * pad || ms <= 8) break;
    if (line.includes("|")) {
      line = `SCORE ${score}`;
      continue;
    }
    ms -= 1;
  }
  ctx.fillStyle = "rgba(245,247,250,0.82)";
  ctx.fillText(line, w - pad, pad + fs + ms * 1.6);
  ctx.restore();
}

/** Bottom phase progress bar (optional; padded off the frame edge). */
function drawProgressBar(
  ctx: CanvasRenderingContext2D,
  analysis: ClipAnalysis,
  frameIdx: number,
  w: number,
  h: number,
): void {
  const n = Math.max(1, analysis.frames.length - 1);
  const pad = Math.max(EDGE_PAD, Math.round(0.012 * h));
  const bh = Math.max(4, Math.round(0.005 * h));
  const y = h - pad - bh;
  const x0 = pad;
  const span = Math.max(1, w - 2 * pad);
  const segs: [keyof PhaseBounds, [number, number]][] = [
    ["approach", analysis.phaseBounds.approach],
    ["plant", analysis.phaseBounds.plant],
    ["backswing", analysis.phaseBounds.backswing],
    ["follow", analysis.phaseBounds.follow],
  ];
  ctx.save();
  for (const [key, [a, b]] of segs) {
    if (b < a) continue;
    ctx.fillStyle = PHASE_COLORS[key];
    ctx.globalAlpha = 0.55;
    ctx.fillRect(x0 + (a / n) * span, y, Math.max(1.5, ((b - a) / n) * span), bh);
  }
  ctx.globalAlpha = 1;
  const ccx = clamp(x0 + (analysis.contactFrame / n) * span, x0, x0 + span - 9);
  ctx.fillStyle = PHASE_COLORS.contact;
  ctx.beginPath();
  ctx.moveTo(ccx, y - 4);
  ctx.lineTo(ccx + 4, y - 8);
  ctx.lineTo(ccx + 8, y - 4);
  ctx.lineTo(ccx + 4, y);
  ctx.closePath();
  ctx.fill();
  // playhead
  const px = clamp(x0 + (frameIdx / n) * span, x0 + 1, x0 + span - 2);
  ctx.fillStyle = "rgba(245,247,250,0.9)";
  ctx.fillRect(px - 1, y - 5, 2, bh + 6);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* SIM player mask (run 3: SAM 3 unlock)                               */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* REAL player mask + ball (run 5: SAM 3 segmentation data)            */
/* ------------------------------------------------------------------ */

/** A decoded SAM 3 pixel mask (0/1, row-major, mask-space dims). */
export interface RealMask {
  data: Uint8Array;
  w: number;
  h: number;
}

/** Per-frame real data resolved by the caller (OverlayPlayer). */
export interface Sam3PaintFrame {
  mask?: RealMask | null;
  bbox?: [number, number, number, number] | null;
  ball?: { x: number; y: number; r: number } | null;
}

/**
 * REAL SAM 3 mask: paints the decoded pixels through an offscreen canvas
 * (feathered via ctx.filter where supported), or a soft rounded blob from
 * the real bounding box when the pixel mask is unavailable. Either way the
 * geometry comes from SAM 3 — not the local hull.
 */
export function drawRealMask(
  ctx: CanvasRenderingContext2D,
  real: Sam3PaintFrame,
  w: number,
  h: number,
): void {
  const mask = real.mask;
  ctx.save();
  try {
    ctx.filter = `blur(${Math.max(3, w * 0.008)}px)`;
  } catch {
    // filter unsupported: alpha fill still reads as a soft mask
  }
  ctx.fillStyle = "rgba(163,230,53,0.16)";
  if (mask && mask.w > 0 && mask.h > 0) {
    const off = document.createElement("canvas");
    off.width = mask.w;
    off.height = mask.h;
    const octx = off.getContext("2d");
    if (octx) {
      const img = octx.createImageData(mask.w, mask.h);
      for (let i = 0; i < mask.data.length; i++) {
        if (mask.data[i]) {
          const o = i * 4;
          img.data[o] = 163;
          img.data[o + 1] = 230;
          img.data[o + 2] = 53;
          img.data[o + 3] = 42;
        }
      }
      octx.putImageData(img, 0, 0);
      ctx.drawImage(off, 0, 0, w, h);
    }
  } else if (real.bbox) {
    const [nx, ny, nw, nh] = real.bbox;
    const x = nx * w;
    const y = ny * h;
    const bw = nw * w;
    const bh = nh * h;
    const r = Math.min(bw, bh) * 0.28;
    ctx.beginPath();
    // rounded blob hugging the real bbox
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + bw - r, y);
    ctx.quadraticCurveTo(x + bw, y, x + bw, y + r);
    ctx.lineTo(x + bw, y + bh - r);
    ctx.quadraticCurveTo(x + bw, y + bh, x + bw - r, y + bh);
    ctx.lineTo(x + r, y + bh);
    ctx.quadraticCurveTo(x, y + bh, x, y + bh - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.filter = "none";
  ctx.restore();
}

/** REAL SAM 3 ball marker: measured position, lime ring + dot. */
export function drawRealBall(
  ctx: CanvasRenderingContext2D,
  ball: { x: number; y: number; r: number },
  w: number,
  h: number,
): void {
  const cx = ball.x * w;
  const cy = ball.y * h;
  const rr = clampNum(Math.max(7, ball.r * w * 1.6), 7, Math.min(w, h) * 0.08);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, rr, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(163,230,53,0.95)";
  ctx.lineWidth = Math.max(2, w * 0.004);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, rr * 0.32, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(163,230,53,0.9)";
  ctx.fill();
  ctx.restore();
}

/**
 * REAL measured ball trajectory: cyan glow trail over the track samples up
 * to the current frame. Gaps larger than a quarter frame-width (track loss)
 * are drawn as broken segments — no fake bridging.
 */
export function drawRealBallTrail(
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number }[],
  w: number,
  h: number,
): void {
  if (pts.length < 2) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(2, Math.round(0.0032 * w));
  ctx.shadowColor = "rgba(34,211,238,0.5)";
  ctx.shadowBlur = w * 0.012;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (Math.hypot((b.x - a.x) * w, (b.y - a.y) * h) > w * 0.25) continue; // gap
    const alpha = 0.18 + (0.62 * i) / pts.length;
    ctx.strokeStyle = `rgba(34,211,238,${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(a.x * w, a.y * h);
    ctx.lineTo(b.x * w, b.y * h);
    ctx.stroke();
  }
  ctx.restore();
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Perimeter landmarks used for the hull (head sides + limbs outline). */
const MASK_HULL = [0, 7, 8, 11, 13, 15, 12, 14, 16, 24, 26, 30, 32, 28, 31, 29, 27, 25, 23];

/**
 * Pose-hull silhouette fallback (no matting / SAM 3.1 data): the perimeter
 * points are sorted by angle around the centroid and joined with quadratic
 * curves through edge midpoints for a smooth blob. Labeled honestly — this
 * is a landmark hull, not segmentation.
 */
export function drawMask(ctx: CanvasRenderingContext2D, frame: Frame, w: number, h: number): void {
  const pts: { x: number; y: number }[] = [];
  let cx = 0;
  let cy = 0;
  for (const i of MASK_HULL) {
    const p = pt(frame, i, w, h);
    if (p.vis < 0.5) continue;
    pts.push({ x: p.x, y: p.y });
    cx += p.x;
    cy += p.y;
  }
  if (pts.length < 4) return;
  cx /= pts.length;
  cy /= pts.length;
  // sort clockwise around the centroid so the outline never crosses itself
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  ctx.save();
  ctx.beginPath();
  const n = sorted.length;
  const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  const start = mid(sorted[n - 1], sorted[0]);
  ctx.moveTo(start.x, start.y);
  for (let i = 0; i < n; i++) {
    const cur = sorted[i];
    const next = sorted[(i + 1) % n];
    const m = mid(cur, next);
    ctx.quadraticCurveTo(cur.x, cur.y, m.x, m.y);
  }
  ctx.closePath();
  // feathered edge: blur where supported, soft alpha fill either way
  try {
    ctx.filter = `blur(${Math.max(4, w * 0.012)}px)`;
  } catch {
    // canvas filter unsupported: the 0.15 alpha still reads as a soft mask
  }
  ctx.fillStyle = "rgba(163,230,53,0.15)";
  ctx.fill();
  ctx.filter = "none";
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Main painter                                                        */
/* ------------------------------------------------------------------ */

export interface PaintFlags {
  skeleton?: boolean;
  trail?: boolean;
  angles?: boolean;
  /** ball EST ghost */
  ball?: boolean;
  /** phase chip */
  phase?: boolean;
  /** PITCHLAB score HUD */
  hud?: boolean;
  /** bottom phase progress bar */
  progress?: boolean;
  /** run 3: player silhouette — REAL matting/SAM 3.1 pixels when the sam3
   *  paint frame carries them, pose-hull fallback (honestly a hull) otherwise */
  mask?: boolean;
  /** run 5: real segmentation data for this frame — when present, the
   *  mask/ball flags render REAL output (worker SAM 3.1 or on-device
   *  matting/D-FINE/EdgeTAM) instead of the pose-hull fallback. */
  sam3?: Sam3PaintFrame | null;
  /** real-by-default: the measured ball track up to this frame (cyan trail) */
  ballTrail?: { x: number; y: number }[] | null;
}

/**
 * Paint the analysis overlay for `frameIdx` onto a canvas context sized
 * `w x h` (canvas CSS size — landmark coords are normalized).
 */
export function paintOverlay(
  ctx: CanvasRenderingContext2D,
  analysis: ClipAnalysis,
  frameIdx: number,
  w: number,
  h: number,
  flags: PaintFlags = {},
): void {
  const frames = analysis.frames;
  if (!frames.length) return;
  const i = Math.max(0, Math.min(frames.length - 1, frameIdx));
  const frame = frames[i];
  const idx = kickIndices(analysis.kicker);

  ctx.clearRect(0, 0, w, h);

  if (flags.mask) {
    if (flags.sam3 && (flags.sam3.mask || flags.sam3.bbox)) {
      drawRealMask(ctx, flags.sam3, w, h);
    } else {
      drawMask(ctx, frame, w, h);
    }
  }
  if (flags.ball) {
    if (flags.ballTrail && flags.ballTrail.length > 1) {
      drawRealBallTrail(ctx, flags.ballTrail, w, h);
    }
    if (flags.sam3?.ball) {
      drawRealBall(ctx, flags.sam3.ball, w, h);
    } else if (analysis.ballProxy) {
      drawBallGhost(ctx, analysis.ballProxy, w, h);
    }
  }
  if (flags.skeleton) {
    drawSkeleton(ctx, frame, w, h);
  }
  if (flags.trail) {
    const pts: { x: number; y: number }[] = [];
    for (let j = Math.max(0, i - 7); j <= i; j++) {
      const p = pt(frames[j], idx.ank, w, h);
      pts.push({ x: p.x, y: p.y });
    }
    drawTrail(ctx, pts, w);
  }
  if (flags.angles) {
    const angle = analysis.kneeAngles[i] ?? null;
    drawKneeArc(ctx, frame, w, h, idx, angle);
  }
  if (flags.phase) {
    const ph = phaseAt(i, analysis.phaseBounds);
    drawPhaseChip(ctx, ph.label, ph.color, w);
  }
  if (flags.hud) {
    drawHud(ctx, w, analysis.score, analysis.ball);
  }
  if (flags.progress) {
    drawProgressBar(ctx, analysis, i, w, h);
  }
}

/* ------------------------------------------------------------------ */
/* Live overlay (Run 2: Live Coach)                                    */
/* ------------------------------------------------------------------ */

export interface LiveOverlayOptions {
  skeleton?: boolean;
  hud?: boolean;
  label?: string;
  labelColor?: string;
}

/**
 * Single-frame live overlay from raw MediaPipe landmarks (visibility kept).
 * Reuses drawSkeleton/drawHud so Live Coach looks identical to Studio.
 */
export function drawLiveOverlay(
  ctx: CanvasRenderingContext2D,
  landmarks: Landmark[],
  w: number,
  h: number,
  opts: LiveOverlayOptions = {},
): void {
  const frame: Frame = {
    t: 0,
    p: landmarks.map((l) => [l.x, l.y, l.visibility ?? 0]),
  };
  ctx.clearRect(0, 0, w, h);
  if (opts.skeleton !== false) drawSkeleton(ctx, frame, w, h);
  if (opts.label) {
    drawPhaseChip(ctx, opts.label, opts.labelColor ?? COLORS.lime, w);
  }
  if (opts.hud) {
    drawHud(ctx, w, 0, { speed_kmh: null, launch_deg: null, est: true });
  }
}
