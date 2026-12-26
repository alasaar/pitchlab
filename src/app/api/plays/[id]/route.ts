import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/plays/[id] — remove a saved play. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.play.delete({ where: { id } }).catch(() => null);
    if (!row) return NextResponse.json({ error: "play not found" }, { status: 404 });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "play delete failed" },
      { status: 500 },
    );
  }
}
