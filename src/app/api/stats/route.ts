import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { asAttrs, asBall, type ProgressPRs, type SessionSeriesPoint, type StatsResponse } from "@/lib/types";
import { mean } from "@/lib/utils";
import { getXpState } from "@/lib/server/xp";
import { summaryInclude, toSessionSummary } from "@/lib/server/sessions";

/** Local-time YYYY-MM-DD date key for streak/heatmap bucketing. */
function dayKey(d: Date): string {
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Consecutive active days ending today (or yesterday, so today does not
 * break an ongoing streak before the first rep happens).
 */
function streakFrom(activeDays: Set<string>): number {
  const today = new Date();
  const key = dayKey(today);
  const yesterday = dayKey(new Date(today.getTime() - 86_400_000));
  if (!activeDays.has(key) && !activeDays.has(yesterday)) return 0;
  const start = activeDays.has(key) ? today : new Date(today.getTime() - 86_400_000);
  let streak = 0;
  const cursor = new Date(start);
  while (activeDays.has(dayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** Dashboard aggregates: counts, best score, avg ball est, attr means, recents, XP. */
export async function GET() {
  try {
    const since = new Date(Date.now() - 83 * 86_400_000);
    since.setHours(0, 0, 0, 0);

    const [sessions, clips, analyses, recentSessionRows, recentClipRows, xp, sessionRows, clipDays, analysisRows] =
      await Promise.all([
        db.session.count(),
        db.clip.count(),
        db.analysis.findMany({ select: { score: true, ball: true, attrs: true } }),
        db.session.findMany({
          orderBy: { createdAt: "desc" },
          take: 5,
          include: summaryInclude,
        }),
        db.clip.findMany({
          orderBy: { createdAt: "desc" },
          take: 6,
          include: {
            analysis: { select: { score: true, ball: true } },
          },
        }),
        getXpState(),
        db.session.findMany({
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            createdAt: true,
            overall: true,
            consistency: true,
            ballBestKmh: true,
            attrs: true,
          },
        }),
        db.clip.findMany({
          where: { createdAt: { gte: since } },
          select: { createdAt: true },
        }),
        db.analysis.findMany({
          select: {
            score: true,
            ball: true,
            createdAt: true,
            clip: { select: { sessionId: true, createdAt: true } },
          },
        }),
      ]);

    const scores = analyses.map((a) => a.score).filter((s): s is number => s !== null);
    const bestScore = scores.length ? Math.max(...scores) : null;

    const ballSpeeds = analyses
      .map((a) => asBall(a.ball).speed_kmh)
      .filter((b): b is number => b !== null);
    const avgBallKmh = ballSpeeds.length ? (mean(ballSpeeds) as number) : null;

    const attrRows = analyses.map((a) => a.attrs);
    const parsedAttrs = attrRows
      .map((raw) => raw as Record<string, unknown> | null)
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
    let attrsMean: StatsResponse["attrsMean"] = null;
    if (parsedAttrs.length) {
      const keys = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"] as const;
      attrsMean = {} as Record<(typeof keys)[number], number>;
      for (const k of keys) {
        const vals = parsedAttrs
          .map((r) => (typeof r[k] === "number" ? (r[k] as number) : null))
          .filter((v): v is number => v !== null);
        attrsMean[k] = Math.round((mean(vals) as number) || 0);
      }
    }

    /* ---- Progress Hub: session series (oldest first) ---- */
    const series: SessionSeriesPoint[] = sessionRows.map((s) => ({
      id: s.id,
      date: s.createdAt.toISOString(),
      overall: s.overall,
      ballBest: s.ballBestKmh,
      consistency: s.consistency,
      attrs: asAttrs(s.attrs),
    }));

    /* ---- clips per day for the last 84 days ---- */
    const dayCounts = new Map<string, number>();
    for (const c of clipDays) {
      const k = dayKey(c.createdAt);
      dayCounts.set(k, (dayCounts.get(k) ?? 0) + 1);
    }
    const perDay: { date: string; count: number }[] = [];
    for (let i = 83; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000);
      const k = dayKey(d);
      perDay.push({ date: k, count: dayCounts.get(k) ?? 0 });
    }

    /* ---- PRs (server-side) ---- */
    let bestScorePR: ProgressPRs["bestScore"] = null;
    let bestBallPR: ProgressPRs["bestBall"] = null;
    for (const a of analysisRows) {
      if (a.score !== null && (!bestScorePR || a.score > bestScorePR.value)) {
        bestScorePR = {
          value: a.score,
          sessionId: a.clip.sessionId,
          date: a.createdAt.toISOString(),
        };
      }
      const kmh = asBall(a.ball).speed_kmh;
      if (kmh !== null && (!bestBallPR || kmh > bestBallPR.value)) {
        bestBallPR = {
          value: kmh,
          sessionId: a.clip.sessionId,
          date: a.createdAt.toISOString(),
        };
      }
    }
    let bestConsistencyPR: ProgressPRs["bestConsistency"] = null;
    for (const s of sessionRows) {
      if (s.consistency !== null && (!bestConsistencyPR || s.consistency > bestConsistencyPR.value)) {
        bestConsistencyPR = {
          value: s.consistency,
          sessionId: s.id,
          date: s.createdAt.toISOString(),
        };
      }
    }

    const prs: ProgressPRs = {
      bestScore: bestScorePR,
      bestBall: bestBallPR,
      bestConsistency: bestConsistencyPR,
      totalClips: clips,
      totalSessions: sessions,
      streakDays: streakFrom(new Set([...dayCounts.keys()])),
      xp: xp.xp,
      level: xp.level,
      badges: xp.badges
        .filter((b) => b.unlockedAt)
        .map((b) => ({ key: b.key, unlockedAt: b.unlockedAt as string })),
    };

    const stats: StatsResponse = {
      sessions,
      clips,
      analyzed: analyses.length,
      bestScore,
      avgBallKmh: avgBallKmh !== null ? Math.round(avgBallKmh * 10) / 10 : null,
      attrsMean,
      xp: {
        xp: xp.xp,
        level: xp.level,
        xpForNext: xp.xpForNext,
        xpIntoLevel: xp.xpIntoLevel,
      },
      recentSessions: (recentSessionRows as Parameters<typeof toSessionSummary>[0][]).map(
        toSessionSummary,
      ),
      recentClips: recentClipRows.map((c) => {
        const ball = asBall(c.analysis?.ball);
        return {
          id: c.id,
          name: c.name,
          thumb: c.thumb,
          score: c.analysis?.score ?? null,
          ballKmh: ball.speed_kmh,
          createdAt: c.createdAt.toISOString(),
        };
      }),
      series,
      perDay,
      prs,
    };

    return NextResponse.json(stats);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "stats failed" },
      { status: 500 },
    );
  }
}
