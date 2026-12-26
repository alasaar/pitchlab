import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH { name?, dominantFoot?, heightCm? }. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "invalid body" }, { status: 400 });

    const data: {
      name?: string;
      dominantFoot?: string;
      heightCm?: number | null;
    } = {};
    if (typeof body.name === "string" && body.name.trim()) data.name = body.name.trim().slice(0, 60);
    if (body.dominantFoot === "left" || body.dominantFoot === "right")
      data.dominantFoot = body.dominantFoot;
    if (typeof body.heightCm === "number")
      data.heightCm = body.heightCm > 60 && body.heightCm < 260 ? body.heightCm : null;
    if (body.heightCm === null) data.heightCm = null;

    if (!Object.keys(data).length) {
      return NextResponse.json({ error: "nothing to update" }, { status: 400 });
    }
    const row = await db.athlete.update({ where: { id }, data }).catch(() => null);
    if (!row) return NextResponse.json({ error: "athlete not found" }, { status: 404 });
    return NextResponse.json({
      id: row.id,
      name: row.name,
      dominantFoot: row.dominantFoot,
      heightCm: row.heightCm,
      avatarSeed: row.avatarSeed,
      createdAt: row.createdAt.toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "athlete update failed" },
      { status: 500 },
    );
  }
}

/** Delete an athlete (sessions/clips keep existing, athleteId set null). */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.athlete.delete({ where: { id } }).catch(() => null);
    if (!row) return NextResponse.json({ error: "athlete not found" }, { status: 404 });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "athlete delete failed" },
      { status: 500 },
    );
  }
}
