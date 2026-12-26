import { db } from "@/lib/db";
import { asAttrs, asBall, asMetrics, type SessionSummary } from "@/lib/types";
import { mean } from "@/lib/utils";

/** Prisma include used for session list summaries. */
const summaryInclude = {
  athlete: { select: { id: true, name: true } },
  clips: {
    select: {
      analysis: { select: { score: true, ball: true } },
    },
    orderBy: { createdAt: "asc" as const },
  },
} as const;

type SummaryRow = {
  id: string;
  athleteId: string | null;
  title: string;
  focus: string;
  engine: string;
  overall: number | null;
  consistency: number | null;
  ballBestKmh: number | null;
  oneThing: string | null;
  attrs: unknown;
  notes: string;
  createdAt: Date;
  athlete: { id: string; name: string } | null;
  clips: { analysis: { score: number | null; ball: unknown } | null }[];
};

/** Map a Prisma session row (with summaryInclude) to SessionSummary. */
export function toSessionSummary(row: SummaryRow): SessionSummary {
  const scores = row.clips
    .map((c) => c.analysis?.score ?? null)
    .filter((s): s is number => s !== null);
  const bestScore = scores.length ? Math.max(...scores) : null;
  return {
    id: row.id,
    athleteId: row.athleteId,
    athlete: row.athlete,
    title: row.title,
    focus: row.focus,
    engine: row.engine,
    overall: row.overall,
    consistency: row.consistency,
    ballBestKmh: row.ballBestKmh,
    oneThing: row.oneThing,
    attrs: asAttrs(row.attrs),
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    clipsCount: row.clips.length,
    bestScore,
  };
}

export { summaryInclude };

/** Per-attribute means across a set of analyses rows (attrs json). */
export function meanAttrs(rows: { attrs: unknown }[]): ReturnType<typeof asAttrs> {
  const parsed = rows.map((r) => asAttrs(r.attrs)).filter((a): a is NonNullable<ReturnType<typeof asAttrs>> => a !== null);
  if (!parsed.length) return null;
  const keys = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"] as const;
  const out = {} as Record<(typeof keys)[number], number>;
  for (const k of keys) {
    out[k] = Math.round((mean(parsed.map((p) => p[k])) as number) || 0);
  }
  return out;
}

/** Aggregation input rows for aggregateSession from full analysis rows. */
export function aggInputsFromAnalyses(
  rows: { score: number | null; ball: unknown; metrics: unknown; attrs: unknown }[],
) {
  return rows.map((r) => ({
    score: r.score,
    ball: asBall(r.ball),
    attrs: asAttrs(r.attrs),
    metrics: asMetrics(r.metrics),
  }));
}
