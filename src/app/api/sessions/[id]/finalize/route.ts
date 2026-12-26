import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { aggregateSession } from "@/lib/analysis/biomech";
import { aggInputsFromAnalyses, summaryInclude, toSessionSummary } from "@/lib/server/sessions";
import { XP_PER_SESSION } from "@/lib/xp";
import { awardXp, evaluateBadges, getXpState } from "@/lib/server/xp";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/sessions/[id]/finalize
 * Compute session aggregates server-side from clip analyses (per the engine's
 * session aggregation), update the Session row, award session XP, evaluate
 * badges, and return the summary.
 */
export async function POST(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const session = await db.session.findUnique({
      where: { id },
      include: {
        athlete: { select: { id: true, name: true } },
        clips: {
          select: {
            analysis: {
              select: { score: true, ball: true, metrics: true, attrs: true },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!session) return NextResponse.json({ error: "session not found" }, { status: 404 });

    const analyses = session.clips
      .map((c) => c.analysis)
      .filter((a): a is NonNullable<typeof a> => a !== null);

    const aggregates = aggregateSession(aggInputsFromAnalyses(analyses));

    await db.session.update({
      where: { id },
      data: {
        overall: aggregates.overall,
        consistency: aggregates.consistency,
        ballBestKmh: aggregates.ballBestKmh,
        oneThing: aggregates.oneThing,
        attrs: (aggregates.attrs ?? undefined) as object | undefined,
      },
    });

    // +60 XP per session (skip when re-finalizing an unchanged clip count is
    // hard to prove; re-finalize simply re-awards, which the spec tolerates).
    await awardXp(XP_PER_SESSION);
    const [badges, xp] = await Promise.all([evaluateBadges(), getXpState()]);

    const row = await db.session.findUnique({
      where: { id },
      include: summaryInclude,
    });

    return NextResponse.json({
      session: row ? toSessionSummary(row as Parameters<typeof toSessionSummary>[0]) : null,
      aggregates,
      newBadges: badges.newKeys,
      xp,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "finalize failed" },
      { status: 500 },
    );
  }
}
