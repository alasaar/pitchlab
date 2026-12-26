/**
 * Live kick-rep state machine (client-only, pure class — no React).
 *
 * Mirrors the shipped engine's kick detection ideas, adapted for a live
 * webcam feed:
 *  - kick foot chosen by total ankle travel over a rolling window;
 *  - ankle speed (px/s) from consecutive detections, 3-sample smoothed;
 *  - a rep triggers when speed crosses max(2.2 x rolling median, minimum
 *    threshold) and completes when it falls below 40% of its own peak;
 *  - peak speed est km/h via the same body scale as biomech.ts
 *    (heightCm over the shoulder-to-ankle pixel span x 1.18, then
 *    peak_ms = peak_px/s * cmPerPx / 100, kmh = peak_ms * 1.12 * 3.6);
 *  - backswing = min kick-knee angle during the rep window, scored against
 *    the 85-125 deg target band.
 */

import { rangeScore, verdictFor } from "@/lib/analysis/biomech";
import { LM, type Landmark, type Side, type Verdict } from "@/lib/types";

const BACKSWING_RANGE: [number, number] = [85, 125];
/** samples kept for the rolling median (~2 s at 30 fps) */
const MEDIAN_WINDOW = 60;
/** samples kept for the kick-foot travel comparison */
const TRAVEL_WINDOW = 90;
/** min rep duration (ms) so single-frame noise never counts */
const MIN_REP_MS = 150;
/** abort a rep that never decelerates (ms) */
const MAX_REP_MS = 2500;
/** cooldown after a completed rep before re-arming (ms) */
const COOLDOWN_MS = 400;

export interface RepSummary {
  index: number;
  /** peak foot speed estimate, km/h (null when no body scale was available) */
  peakKmh: number | null;
  /** minimum kick-knee angle during the rep window, degrees */
  backswingKnee: number | null;
  verdict: Verdict;
  at: number;
}

export interface LivePhase {
  label: string;
  color: string;
}

export interface LiveFrameResult {
  kicker: Side;
  phase: LivePhase;
  /** smoothed kick-ankle speed, px/s */
  speedPx: number;
  /** current speed converted to est km/h (null without a body scale) */
  speedKmh: number | null;
  cmPerPx: number;
  /** live 0-100 conformance of the rep's min knee angle to the backswing band */
  formScore: number;
  /** set exactly once, on the frame a rep completes */
  rep: RepSummary | null;
  /** normalized kick-ankle position for the trail */
  kickAnkle: { x: number; y: number; vis: number } | null;
  /** whether a usable person pose is visible */
  personVisible: boolean;
  /** true while a rep is being tracked */
  inRep: boolean;
}

export interface RepDetectorOptions {
  heightCm: number;
  /** minimum trigger speed as a fraction of the video width (px/s) */
  minTriggerFrac?: number;
}

interface Pt {
  x: number;
  y: number;
  vis: number;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function lmPt(lms: Landmark[], idx: number): Pt {
  const l = lms[idx];
  return { x: l?.x ?? 0, y: l?.y ?? 0, vis: l?.visibility ?? 0 };
}

/** Interior angle at `knee` between the hip and the ankle, degrees. */
function kneeAngleDeg(hip: Pt, knee: Pt, ank: Pt): number {
  const v1x = hip.x - knee.x;
  const v1y = hip.y - knee.y;
  const v2x = ank.x - knee.x;
  const v2y = ank.y - knee.y;
  const d = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (d < 1e-9) return 180;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / d));
  return (Math.acos(cos) * 180) / Math.PI;
}

export class RepDetector {
  private heightCm: number;
  private minTriggerFrac: number;

  private kicker: Side = "right";
  private lastAnkles: { left: Pt | null; right: Pt | null } = { left: null, right: null };
  private prevKick: Pt | null = null;
  private lastT: number | null = null;

  private travelL: number[] = [];
  private travelR: number[] = [];

  private speeds: number[] = []; // 3-sample smoothing window
  private medianBuf: number[] = []; // baseline speeds (only outside reps)

  private inRep = false;
  private repStart = 0;
  private repPeak = 0;
  private repMinKnee: number | null = null;
  private lastRepEnd = -Infinity;
  private count = 0;

  private cmPerPx = 0;

  constructor(opts: RepDetectorOptions) {
    this.heightCm = opts.heightCm > 60 && opts.heightCm < 260 ? opts.heightCm : 175;
    this.minTriggerFrac = opts.minTriggerFrac ?? 0.3;
  }

  setHeightCm(h: number): void {
    if (h > 60 && h < 260) this.heightCm = h;
  }

  get reps(): number {
    return this.count;
  }

  reset(): void {
    this.travelL = [];
    this.travelR = [];
    this.speeds = [];
    this.medianBuf = [];
    this.inRep = false;
    this.repMinKnee = null;
    this.repPeak = 0;
    this.lastRepEnd = -Infinity;
    this.count = 0;
    this.lastAnkles = { left: null, right: null };
    this.prevKick = null;
    this.lastT = null;
  }

  /** Feed one detection. `t` is a monotonically increasing ms timestamp. */
  push(t: number, lms: Landmark[], videoW: number, videoH: number): LiveFrameResult {
    const base: LiveFrameResult = {
      kicker: this.kicker,
      phase: { label: "READY", color: "#38BDF8" },
      speedPx: 0,
      speedKmh: null,
      cmPerPx: this.cmPerPx,
      formScore: 0,
      rep: null,
      kickAnkle: null,
      personVisible: false,
      inRep: false,
    };
    if (!lms?.length || !videoW || !videoH) return base;

    const left = lmPt(lms, LM.lAnk);
    const right = lmPt(lms, LM.rAnk);
    const personVisible = left.vis >= 0.5 || right.vis >= 0.5;
    if (!personVisible) {
      this.lastAnkles = { left: null, right: null };
      this.prevKick = null;
      this.lastT = null;
      return base;
    }

    const dt = this.lastT !== null ? (t - this.lastT) / 1000 : 0;
    this.lastT = t;

    /* ---- rolling ankle travel -> kick foot choice (engine-style) ---- */
    if (dt > 0 && dt < 0.25) {
      const pushTravel = (buf: number[], cur: Pt, prev: Pt | null) => {
        if (!prev || cur.vis < 0.5 || prev.vis < 0.5) buf.push(0);
        else {
          const dx = (cur.x - prev.x) * videoW;
          const dy = (cur.y - prev.y) * videoH;
          buf.push(Math.hypot(dx, dy));
        }
        if (buf.length > TRAVEL_WINDOW) buf.shift();
      };
      pushTravel(this.travelL, left, this.lastAnkles.left);
      pushTravel(this.travelR, right, this.lastAnkles.right);
      if (!this.inRep && this.travelL.length >= 12) {
        const sumL = this.travelL.reduce((a, b) => a + b, 0);
        const sumR = this.travelR.reduce((a, b) => a + b, 0);
        if (sumL !== sumR) this.kicker = sumL > sumR ? "left" : "right";
      }
    }

    const kick = this.kicker === "left" ? left : right;
    this.lastAnkles = { left, right };

    /* ---- body scale (same recipe as biomech.ts) ---- */
    {
      const lSh = lmPt(lms, LM.lSh);
      const rSh = lmPt(lms, LM.rSh);
      const ankleYs = [left, right].filter((p) => p.vis >= 0.5).map((p) => p.y * videoH);
      const shYs = [lSh, rSh].filter((p) => p.vis >= 0.5).map((p) => p.y * videoH);
      if (ankleYs.length && shYs.length) {
        const span = (Math.max(...ankleYs) - Math.min(...shYs)) * 1.18;
        this.cmPerPx = span > 10 ? this.heightCm / span : 0;
      }
    }

    /* ---- kick-ankle speed (px/s, 3-sample smoothed) ---- */
    let speedPx = 0;
    const prevKick = this.prevKick;
    if (dt > 0 && dt < 0.25 && kick.vis >= 0.5 && prevKick && prevKick.vis >= 0.5) {
      const dx = (kick.x - prevKick.x) * videoW;
      const dy = (kick.y - prevKick.y) * videoH;
      speedPx = Math.hypot(dx, dy) / dt;
    }
    this.prevKick = kick;
    this.speeds.push(speedPx);
    if (this.speeds.length > 3) this.speeds.shift();
    const smoothed = this.speeds.reduce((a, b) => a + b, 0) / Math.max(1, this.speeds.length);

    if (!this.inRep) {
      this.medianBuf.push(speedPx);
      if (this.medianBuf.length > MEDIAN_WINDOW) this.medianBuf.shift();
    }

    const med = median(this.medianBuf.filter((v) => v > 0));
    const minTrigger = this.minTriggerFrac * videoW;
    const trigger = Math.max(2.2 * med, minTrigger);

    /* ---- kick-knee angle (backswing measure + live form meter) ---- */
    const hip = this.kicker === "left" ? lmPt(lms, LM.lHip) : lmPt(lms, LM.rHip);
    const knee = this.kicker === "left" ? lmPt(lms, LM.lKnee) : lmPt(lms, LM.rKnee);
    const kneeDeg =
      hip.vis >= 0.5 && knee.vis >= 0.5 && kick.vis >= 0.5 ? kneeAngleDeg(hip, knee, kick) : null;

    /* ---- rep state machine ---- */
    let rep: RepSummary | null = null;
    const sinceRep = t - this.lastRepEnd;

    if (!this.inRep) {
      if (smoothed > trigger && sinceRep > COOLDOWN_MS && dt > 0) {
        this.inRep = true;
        this.repStart = t;
        this.repPeak = smoothed;
        this.repMinKnee = kneeDeg;
      }
    } else {
      this.repPeak = Math.max(this.repPeak, smoothed);
      if (kneeDeg !== null) {
        this.repMinKnee = this.repMinKnee === null ? kneeDeg : Math.min(this.repMinKnee, kneeDeg);
      }
      const belowPeak = smoothed < 0.4 * this.repPeak;
      const tooOld = t - this.repStart > MAX_REP_MS;
      if (belowPeak && t - this.repStart >= MIN_REP_MS) {
        this.count++;
        const kmhRaw = this.cmPerPx > 0 ? ((this.repPeak * this.cmPerPx) / 100) * 1.12 * 3.6 : null;
        const peakKmh =
          kmhRaw !== null && kmhRaw >= 3 && kmhRaw <= 140 ? Math.round(kmhRaw * 10) / 10 : null;
        const score = rangeScore(this.repMinKnee, BACKSWING_RANGE[0], BACKSWING_RANGE[1]);
        rep = {
          index: this.count,
          peakKmh,
          backswingKnee: this.repMinKnee,
          verdict: score === null ? "n/a" : verdictFor(score),
          at: t,
        };
        this.inRep = false;
        this.lastRepEnd = t;
        this.repMinKnee = null;
        this.repPeak = 0;
      } else if (tooOld) {
        // never decelerated inside the window - discard
        this.inRep = false;
        this.lastRepEnd = t;
        this.repMinKnee = null;
        this.repPeak = 0;
      }
    }

    /* ---- live phase label ---- */
    let phase: LivePhase;
    const sinceEnd = t - this.lastRepEnd;
    if (this.inRep) {
      phase =
        smoothed >= this.repPeak * 0.85
          ? { label: "STRIKE", color: "#A3E635" }
          : { label: "LOAD", color: "#F43F5E" };
    } else if (this.count > 0 && sinceEnd < 900) {
      phase = { label: "FOLLOW", color: "#8B93A7" };
    } else {
      phase = { label: "READY", color: "#38BDF8" };
    }

    const formScore =
      this.repMinKnee !== null
        ? (rangeScore(this.repMinKnee, BACKSWING_RANGE[0], BACKSWING_RANGE[1]) ?? 0)
        : rep
          ? (rangeScore(rep.backswingKnee, BACKSWING_RANGE[0], BACKSWING_RANGE[1]) ?? 0)
          : 0;

    const speedKmh = this.cmPerPx > 0 ? ((smoothed * this.cmPerPx) / 100) * 1.12 * 3.6 : null;

    return {
      kicker: this.kicker,
      phase,
      speedPx: smoothed,
      speedKmh: speedKmh !== null && Number.isFinite(speedKmh) ? Math.max(0, speedKmh) : null,
      cmPerPx: this.cmPerPx,
      formScore: Math.round(formScore),
      rep,
      kickAnkle: kick.vis >= 0.5 ? { x: kick.x, y: kick.y, vis: kick.vis } : null,
      personVisible: true,
      inRep: this.inRep,
    };
  }
}
