/**
 * Shared report helpers — used by the printable session report page and
 * reusable by future modules (Compare, Drills). Pure functions only.
 */

import type { Metric } from "@/lib/types";

/** Cue-targeted drill library (subset rendered in reports and plans). */
export const DRILL_LIBRARY: Record<string, { name: string; how: string }> = {
  plant: {
    name: "Fence drill",
    how: "Plant foot beside the ball, freeze 2 s, strike. Repeat x10.",
  },
  ankle: {
    name: "Towel drill",
    how: "Hit a hanging towel with the laces, ankle locked. Repeat x10.",
  },
  backswing: {
    name: "Load snaps",
    how: "Shadow kicks: heel toward glutes at the top, then strike through. x10 slow, x10 fast.",
  },
  kneevel: {
    name: "Snap accelerators",
    how: "Seated kick-throughs: whip the lower leg through as fast as it will go. 3 x 15.",
  },
  approach: {
    name: "Angled run-up cones",
    how: "Place two cones 30-45 deg off the ball and strike off that angle. x10 each side.",
  },
  follow: {
    name: "Hurdle follow-through",
    how: "Land the kick stepping past a low hurdle toward the target. x10.",
  },
};

/** The worst measured cue in a metric list (lowest score among measured). */
export function worstMetric(metrics: Metric[]): Metric | null {
  return (
    metrics
      .filter((m) => m.value !== null)
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0] ?? null
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Median cue values across a set of analyses (one row per clip).
 * Cue definition fields come from the first occurrence; `value` becomes the
 * median of the measured values (null when never measured).
 */
export function cueMedians(metricRows: Metric[][]): Metric[] {
  const byId = new Map<string, { def: Metric; values: number[] }>();
  for (const row of metricRows) {
    for (const m of row) {
      if (m.value === null || !Number.isFinite(m.value)) continue;
      const cur = byId.get(m.id) ?? { def: m, values: [] };
      cur.values.push(m.value);
      byId.set(m.id, cur);
    }
  }
  return [...byId.values()].map(({ def, values }) => ({
    ...def,
    value: Math.round(median(values) * 10) / 10,
  }));
}

/** Rank cues worst-first, unique by id, measured only. */
export function rankCues(metricRows: Metric[][]): Metric[] {
  return Array.from(
    new Map(
      metricRows
        .flat()
        .filter((m) => m.value !== null)
        .map((m) => [m.id, m] as const),
    ).values(),
  ).sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
}

/**
 * 7-day plan: the weakest cues land on the first training days, day 6 is
 * rest and mobility, day 7 is a re-test. Same content as the session report.
 */
export function buildSevenDayPlan(metricRows: Metric[][]): { day: string; text: string }[] {
  const ranked = rankCues(metricRows).slice(0, 3);
  const plan: { day: string; text: string }[] = [];
  let cueIdx = 0;
  for (let day = 1; day <= 7; day++) {
    if (day === 6) {
      plan.push({ day: "Day 6", text: "Rest and mobility: hip flexors, hamstrings, ankles." });
      continue;
    }
    if (day === 7) {
      plan.push({
        day: "Day 7",
        text: "Re-test: film 10 identical kicks, save them to a new session and compare scores here.",
      });
      continue;
    }
    const cue = ranked[cueIdx++];
    if (cue) {
      const drill = DRILL_LIBRARY[cue.id];
      plan.push({
        day: `Day ${day}`,
        text: drill
          ? `${drill.name} - target: ${cue.name}. ${drill.how}`
          : `Technique reps - target: ${cue.name}. ${cue.cue_en}`,
      });
    } else {
      plan.push({
        day: `Day ${day}`,
        text: "Film 5 strikes, review the slow-motion replay, check the one thing.",
      });
    }
  }
  return plan;
}

/** The drills to practice: top-2 cue drills (or the defaults), plus film-and-check. */
export function drillsFor(metricRows: Metric[][]): { name: string; how: string }[] {
  const cueDrills = rankCues(metricRows)
    .map((c) => DRILL_LIBRARY[c.id])
    .filter((d): d is { name: string; how: string } => Boolean(d));
  const picks =
    cueDrills.length >= 2 ? cueDrills.slice(0, 2) : [DRILL_LIBRARY.plant, DRILL_LIBRARY.ankle];
  return [
    ...picks.slice(0, 2),
    {
      name: "Film-and-check",
      how: "After every drill block, film 3 strikes and compare the cue in the Kick Lab - one rep of feedback beats ten blind reps.",
    },
  ];
}
