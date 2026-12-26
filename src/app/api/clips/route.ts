import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { asBall, toClipDTO } from "@/lib/types";

/**
 * List clips. Query filters: sessionId, athleteId, q (name+tags search),
 * favorite=true, source (upload|live|example), sort
 * (newest|score|ball — score/ball fall back to newest for ties and
 * clips without an analysis).
 */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const sessionId = sp.get("sessionId");
    const athleteId = sp.get("athleteId");
    const q = sp.get("q")?.trim();
    const favorite = sp.get("favorite");
    const source = sp.get("source");
    const sort = sp.get("sort") ?? "newest";

    const rows = await db.clip.findMany({
      where: {
        ...(sessionId ? { sessionId } : {}),
        ...(athleteId ? { athleteId } : {}),
        ...(q
          ? { OR: [{ name: { contains: q } }, { tags: { contains: q } }] }
          : {}),
        ...(favorite === "true" ? { favorite: true } : {}),
        ...(source === "upload" || source === "live" || source === "example"
          ? { source }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        session: { select: { id: true, title: true } },
        analysis: {
          select: { id: true, score: true, ball: true, kicker: true, keypoints: true, worldKeypoints: true },
        },
      },
    });

    const light = rows.map((c) => {
      const dto = toClipDTO(
        {
          ...c,
          analysis: c.analysis ? { ...c.analysis, metrics: [] } : null,
        },
        false,
      );
      // light shape: id + score + ball est + kicker (+ keypoint availability for the 3D Lab picker)
      const a = c.analysis
        ? {
            id: c.analysis.id,
            score: c.analysis.score,
            ball: asBall(c.analysis.ball),
            kicker: c.analysis.kicker === "left" ? ("left" as const) : ("right" as const),
            hasKeypoints: Array.isArray(c.analysis.keypoints) && c.analysis.keypoints.length > 0,
            hasWorld: Array.isArray(c.analysis.worldKeypoints) && c.analysis.worldKeypoints.length > 0,
          }
        : null;
      return { ...dto, analysis: a };
    });

    if (sort === "score" || sort === "ball") {
      const val = (c: (typeof light)[number]) =>
        sort === "score"
          ? (c.analysis?.score ?? -Infinity)
          : (c.analysis?.ball.speed_kmh ?? -Infinity);
      light.sort((a, b) => val(b) - val(a));
    }

    return NextResponse.json(light);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "clip list failed" },
      { status: 500 },
    );
  }
}

/**
 * Create a clip: { name, thumb, durSec, fps, width, height, source, tags,
 * sessionId?, athleteId? }.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }
    const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

    const sessionId =
      typeof body.sessionId === "string" && body.sessionId
        ? (await db.session.findUnique({ where: { id: body.sessionId } }).catch(() => null))?.id ??
          null
        : null;
    const athleteId =
      typeof body.athleteId === "string" && body.athleteId
        ? (await db.athlete.findUnique({ where: { id: body.athleteId } }).catch(() => null))?.id ??
          null
        : null;

    const row = await db.clip.create({
      data: {
        name: body.name.trim().slice(0, 120),
        thumb: typeof body.thumb === "string" ? body.thumb.slice(0, 300_000) : "",
        durSec: Math.max(0, Math.min(600, num(body.durSec, 0))),
        fps: Math.max(1, Math.min(120, num(body.fps, 30))),
        width: Math.max(0, Math.min(4096, Math.round(num(body.width, 0)))),
        height: Math.max(0, Math.min(4096, Math.round(num(body.height, 0)))),
        source: typeof body.source === "string" ? body.source.slice(0, 20) : "upload",
        tags: typeof body.tags === "string" ? body.tags.slice(0, 200) : "",
        sessionId,
        athleteId,
      },
      include: { session: { select: { id: true, title: true } } },
    });
    return NextResponse.json(toClipDTO(row, false), { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "clip create failed" },
      { status: 500 },
    );
  }
}
