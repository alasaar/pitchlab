import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toClipDTO } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

/** Clip with its full analysis. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.clip.findUnique({
      where: { id },
      include: {
        session: { select: { id: true, title: true } },
        analysis: true,
      },
    });
    if (!row) return NextResponse.json({ error: "clip not found" }, { status: 404 });
    return NextResponse.json(toClipDTO(row, true));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "clip read failed" },
      { status: 500 },
    );
  }
}

/** PATCH { name?, favorite?, tags?, sessionId? }. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "invalid body" }, { status: 400 });

    const data: {
      name?: string;
      favorite?: boolean;
      tags?: string;
      sessionId?: string | null;
    } = {};
    if (typeof body.name === "string" && body.name.trim())
      data.name = body.name.trim().slice(0, 120);
    if (typeof body.favorite === "boolean") data.favorite = body.favorite;
    if (typeof body.tags === "string") data.tags = body.tags.slice(0, 200);
    if (typeof body.sessionId === "string")
      data.sessionId = (await db.session.findUnique({ where: { id: body.sessionId } }).catch(() => null))?.id ?? null;
    if (body.sessionId === null) data.sessionId = null;

    if (!Object.keys(data).length)
      return NextResponse.json({ error: "nothing to update" }, { status: 400 });

    const row = await db.clip
      .update({
        where: { id },
        data,
        include: {
          session: { select: { id: true, title: true } },
          analysis: true,
        },
      })
      .catch(() => null);
    if (!row) return NextResponse.json({ error: "clip not found" }, { status: 404 });
    return NextResponse.json(toClipDTO(row, true));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "clip update failed" },
      { status: 500 },
    );
  }
}

/** Delete a clip (its analysis cascades). */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.clip.delete({ where: { id } }).catch(() => null);
    if (!row) return NextResponse.json({ error: "clip not found" }, { status: 404 });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "clip delete failed" },
      { status: 500 },
    );
  }
}
