import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { summaryInclude, toSessionSummary } from "@/lib/server/sessions";

/** List sessions (newest first, limit 100) with clip counts + best score. */
export async function GET() {
  try {
    const rows = await db.session.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: summaryInclude,
    });
    return NextResponse.json(
      (rows as Parameters<typeof toSessionSummary>[0][]).map(toSessionSummary),
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "session list failed" },
      { status: 500 },
    );
  }
}

/** Create a session: { title?, focus?, athleteId?, engine? }. */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const title =
      body && typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : "Training Session";
    const focus = body && typeof body.focus === "string" ? body.focus.slice(0, 200) : "";
    const athleteId = body && typeof body.athleteId === "string" && body.athleteId ? body.athleteId : null;
    // engine label (additive): sanitize to a slug-ish charset so Live Coach
    // can stamp "live-coach" on its sessions.
    const rawEngine =
      body && typeof body.engine === "string" && body.engine.trim() ? body.engine.trim().toLowerCase() : "";
    const engine = /^[a-z0-9][a-z0-9-]{0,29}$/.test(rawEngine) ? rawEngine : "mediapipe";

    const athlete = athleteId
      ? await db.athlete.findUnique({ where: { id: athleteId } }).catch(() => null)
      : null;

    const row = await db.session.create({
      data: {
        title,
        focus,
        athleteId: athlete?.id ?? null,
        engine,
      },
      include: summaryInclude,
    });
    return NextResponse.json(
      toSessionSummary(row as Parameters<typeof toSessionSummary>[0]),
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "session create failed" },
      { status: 500 },
    );
  }
}
