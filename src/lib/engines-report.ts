/**
 * PitchLab Engine report mapping — shared by the server analyze route and the
 * Kick Lab remote path. Maps the remote engine's report JSON (see
 * public/engine/engine_server.py for the producing side) onto our analysis
 * fields: real ball data replaces estimates and the VLM technique score fuses
 * into the final score via the 0.55/0.45 rule from biomech.ts.
 *
 * Pure functions only — safe on server and client.
 */

import { CUES, rangeScore, verdictFor } from "@/lib/analysis/biomech";
import { clamp } from "@/lib/utils";
import type { Attrs, BallEst, Metric, PhaseBounds, Side } from "@/lib/types";

/** The PitchLab web contract returned by POST {endpoint}/analyze. */
export interface EngineReport {
  contact_frame?: number | null;
  kicker?: string;
  phases?: Partial<Record<keyof PhaseBounds, [number, number]>>;
  metrics?: {
    id: string;
    name: string;
    unit: string;
    value: number | null;
    score: number | null;
    verdict: string;
  }[];
  biomech_score?: number;
  score?: number;
  ball?: { speed_kmh?: number | null; launch_deg?: number | null; est?: boolean };
  attrs?: Partial<Attrs>;
  vision?: {
    narration_en?: string;
    narration_ar?: string;
    technique_score?: number;
    mistakes?: string[];
  };
  meta?: { fps?: number; w?: number; h?: number; n?: number };
}

/** The mapped result the Kick Lab turns into a ClipAnalysis. */
export interface MappedEngineAnalysis {
  engine: string;
  kicker: Side;
  contactFrame: number;
  contactSrc: "engine";
  fps: number;
  width: number;
  height: number;
  durSec: number;
  phaseBounds: PhaseBounds;
  metrics: Metric[];
  biomechScore: number;
  score: number;
  ball: BallEst;
  attrs: Attrs;
  vision: Record<string, unknown> | null;
  oneThing: { cueId: string; text: string } | null;
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function normalizeVerdict(v: unknown, score: number | null): Metric["verdict"] {
  if (v === "good" || v === "warn" || v === "bad" || v === "n/a") return v;
  return verdictFor(score);
}

/** Map the engine report onto the PitchLab analysis fields. */
export function mapEngineReport(report: EngineReport): MappedEngineAnalysis {
  const meta = report.meta ?? {};
  const fps = clamp(num(meta.fps) ?? 30, 1, 240);
  const n = Math.max(0, Math.round(num(meta.n) ?? 0));
  const width = Math.max(1, Math.round(num(meta.w) ?? 720));
  const height = Math.max(1, Math.round(num(meta.h) ?? 1280));
  const durSec = n > 0 ? n / fps : 0;

  const contactFrame = clamp(Math.round(num(report.contact_frame) ?? 0), 0, Math.max(0, n - 1));
  const kicker: Side = report.kicker === "left" ? "left" : "right";

  // metrics: fill cue texts + verdicts from our CUES table by id
  const byId = new Map(CUES.map((c) => [c.id, c] as const));
  const metrics: Metric[] = (report.metrics ?? []).map((m) => {
    const cue = byId.get(m.id);
    const score =
      num(m.score) !== null
        ? Math.round(clamp(num(m.score) as number, 0, 100))
        : cue
          ? Math.round(rangeScore(num(m.value), cue.range[0], cue.range[1]) ?? 0)
          : null;
    return {
      id: m.id,
      name: m.name || cue?.label || m.id,
      unit: m.unit || cue?.unit || "",
      value: num(m.value),
      score,
      verdict: m.value === null ? "n/a" : normalizeVerdict(m.verdict, score),
      cue_en: cue?.cueEn ?? (cue ? "" : "Keep drilling this cue."),
      cue_ar: cue?.cueAr ?? "",
    };
  });

  // biomech score: engine value, else the mean of metric scores
  const scores = metrics.map((m) => m.score).filter((s): s is number => s !== null);
  const biomechScore =
    num(report.biomech_score) !== null
      ? Math.round(clamp(num(report.biomech_score) as number, 0, 100))
      : scores.length
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : 0;

  // final score: 0.55 * VLM technique + 0.45 * biomech (the biomech.ts rule)
  const technique = num(report.vision?.technique_score);
  const score =
    technique !== null
      ? Math.round(0.55 * clamp(technique, 0, 100) + 0.45 * biomechScore)
      : Math.round(clamp(num(report.score) ?? biomechScore, 0, 100));

  // real ball data replaces the local estimate — engine-provided means est:false
  const ballSpeed = num(report.ball?.speed_kmh);
  const ball: BallEst = {
    speed_kmh: ballSpeed !== null ? Math.round(ballSpeed * 10) / 10 : null,
    launch_deg: num(report.ball?.launch_deg),
    est: ballSpeed === null ? true : report.ball?.est === true,
    proxy: null,
  };

  // attributes: engine values with 50 fallbacks per the convention
  const attrs: Attrs = {
    PACE: Math.round(clamp(num(report.attrs?.PACE) ?? 50, 0, 100)),
    POWER: Math.round(clamp(num(report.attrs?.POWER) ?? 50, 0, 100)),
    TECHNIQUE: Math.round(clamp(num(report.attrs?.TECHNIQUE) ?? 50, 0, 100)),
    BALANCE: Math.round(clamp(num(report.attrs?.BALANCE) ?? 50, 0, 100)),
    AGILITY: Math.round(clamp(num(report.attrs?.AGILITY) ?? 50, 0, 100)),
  };

  // phases: clamp windows into [0, n-1]
  const win = (w: [number, number] | undefined, fb: [number, number]): [number, number] => {
    if (!Array.isArray(w) || w.length !== 2) return fb;
    const a = clamp(Math.round(num(w[0]) ?? fb[0]), 0, Math.max(0, n - 1));
    const b = clamp(Math.round(num(w[1]) ?? fb[1]), 0, Math.max(0, n - 1));
    return [Math.min(a, b), Math.max(a, b)];
  };
  const phaseBounds: PhaseBounds = {
    approach: win(report.phases?.approach, [0, contactFrame]),
    plant: win(report.phases?.plant, [contactFrame, contactFrame]),
    backswing: win(report.phases?.backswing, [contactFrame, contactFrame]),
    contact: [contactFrame, contactFrame],
    follow: win(report.phases?.follow, [contactFrame, Math.max(0, n - 1)]),
  };

  // one thing: the engine's first mistake, else the worst measured cue
  const mistake = report.vision?.mistakes?.find((s) => typeof s === "string" && s.trim());
  const worst = metrics
    .filter((m) => m.value !== null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];
  const oneThing = mistake
    ? { cueId: worst?.id ?? "", text: mistake }
    : worst
      ? {
          cueId: worst.id,
          text: `Your weakest measured skill: ${worst.name} (${worst.value} ${worst.unit}). ${worst.cue_en}`,
        }
      : null;

  const vision =
    report.vision && typeof report.vision === "object"
      ? (report.vision as Record<string, unknown>)
      : null;

  return {
    engine: "pitchlab-engine",
    kicker,
    contactFrame,
    contactSrc: "engine",
    fps,
    width,
    height,
    durSec,
    phaseBounds,
    metrics,
    biomechScore,
    score,
    ball,
    attrs,
    vision,
    oneThing,
  };
}
