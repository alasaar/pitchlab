import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import type { PlayItems } from "@/lib/types";

/** Saved tactics plays (Play model). */

function asItems(v: unknown): PlayItems | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (!Array.isArray(r.players)) return null;
  const players = r.players
    .map((p): PlayItems["players"][number] | null => {
      const o = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
      if (!o) return null;
      const team = o.team === "opp" ? "opp" : "us";
      const x = typeof o.x === "number" ? o.x : null;
      const y = typeof o.y === "number" ? o.y : null;
      const n = typeof o.n === "number" ? Math.round(o.n) : null;
      if (x === null || y === null || n === null) return null;
      return { team, x, y, n };
    })
    .filter((p): p is PlayItems["players"][number] => p !== null)
    .slice(0, 30);
  const strokes = (key: "arrows" | "paths") =>
    Array.isArray(r[key])
      ? (r[key] as unknown[])
          .map((a) => {
            const o = a && typeof a === "object" && !Array.isArray(a) ? (a as Record<string, unknown>) : null;
            if (!o || typeof o.d !== "string" || !o.d) return null;
            return { d: o.d.slice(0, 4000), team: o.team === "opp" ? ("opp" as const) : ("us" as const) };
          })
          .filter((a): a is { d: string; team: "us" | "opp" } => a !== null)
          .slice(0, 60)
      : [];
  const ball = (() => {
    const o = r.ball && typeof r.ball === "object" && !Array.isArray(r.ball) ? (r.ball as Record<string, unknown>) : null;
    if (!o || typeof o.x !== "number" || typeof o.y !== "number") return { x: 525, y: 340 };
    return { x: o.x, y: o.y };
  })();
  return { players, ball, arrows: strokes("arrows"), paths: strokes("paths") };
}

/** GET /api/plays — list saved plays, newest first. */
export async function GET() {
  try {
    const rows = await db.play.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    return NextResponse.json(
      rows.map((p) => ({
        id: p.id,
        name: p.name,
        formation: p.formation,
        items: asItems(p.items) ?? { players: [], ball: { x: 525, y: 340 }, arrows: [], paths: [] },
        createdAt: p.createdAt.toISOString(),
      })),
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "play list failed" },
      { status: 500 },
    );
  }
}

/** POST /api/plays — save a play: {name, formation, items}. */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }
    const items = asItems(body.items);
    if (!items) {
      return NextResponse.json({ error: "items.players[] is required" }, { status: 400 });
    }
    const formation =
      typeof body.formation === "string" && /^\d(-\d){1,4}$/.test(body.formation)
        ? body.formation
        : "4-3-3";
    const row = await db.play.create({
      data: {
        name: body.name.trim().slice(0, 80),
        formation,
        items: items as object,
      },
    });
    return NextResponse.json(
      {
        id: row.id,
        name: row.name,
        formation: row.formation,
        items,
        createdAt: row.createdAt.toISOString(),
      },
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "play save failed" },
      { status: 500 },
    );
  }
}
