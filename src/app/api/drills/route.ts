import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { drillByKey } from "@/lib/drills";

/**
 * Drill completion logs (DrillLog model, unique per drillKey + calendar day).
 * Dates are normalized to UTC midnight of the YYYY-MM-DD the client sends,
 * so "per day" uniqueness holds across timezones.
 */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function dayStart(dateStr: string | undefined): Date {
  const today = new Date();
  const fallback = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}-${String(today.getUTCDate()).padStart(2, "0")}`;
  const s = dateStr && DAY_RE.test(dateStr) ? dateStr : fallback;
  return new Date(`${s}T00:00:00.000Z`);
}

function dayStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * GET /api/drills?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Drill completion logs inside [from, to] (inclusive). Defaults to today.
 */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const from = dayStart(sp.get("from") ?? undefined);
    const to = dayStart(sp.get("to") ?? sp.get("from") ?? undefined);
    to.setUTCDate(to.getUTCDate() + 1); // exclusive upper bound
    const rows = await db.drillLog.findMany({
      where: { date: { gte: from, lt: to } },
      orderBy: { date: "asc" },
      take: 500,
    });
    return NextResponse.json({
      logs: rows.map((r) => ({ drillKey: r.drillKey, date: dayStr(r.date) })),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "drill log read failed" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/drills {drillKey, date?: "YYYY-MM-DD", done?: boolean}
 * done !== false marks the drill done for that day (upsert); done === false
 * removes the log (un-check).
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.drillKey !== "string" || !body.drillKey.trim()) {
      return NextResponse.json({ error: "drillKey is required" }, { status: 400 });
    }
    const drillKey = body.drillKey.trim().slice(0, 60);
    if (!drillByKey(drillKey)) {
      return NextResponse.json({ error: "unknown drill" }, { status: 400 });
    }
    const date = dayStart(typeof body.date === "string" ? body.date : undefined);
    if (body.done === false) {
      await db.drillLog.deleteMany({ where: { drillKey, date } });
      return NextResponse.json({ ok: true, drillKey, done: false });
    }
    const row = await db.drillLog.upsert({
      where: { drillKey_date: { drillKey, date } },
      update: { date },
      create: { drillKey, date },
    });
    return NextResponse.json({ ok: true, drillKey, done: true, id: row.id, date: dayStr(row.date) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "drill log write failed" },
      { status: 500 },
    );
  }
}
