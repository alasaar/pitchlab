import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { toClipDTO, toStoredAnalysis } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

/** GET a stored analysis by id, with its clip. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.analysis.findUnique({
      where: { id },
      include: { clip: { include: { session: { select: { id: true, title: true } } } } },
    });
    if (!row) return NextResponse.json({ error: "analysis not found" }, { status: 404 });
    return NextResponse.json({
      ...toStoredAnalysis(row),
      clip: toClipDTO({ ...row.clip, analysis: null }, false),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "analysis read failed" },
      { status: 500 },
    );
  }
}

/** PATCH /api/analyses/[id] — merge into the stored vision payload.
 *  Body: {vision?: object} — keys are merged over the existing vision JSON
 *  (used by the 3D Lab to store vision.mesh from SAM 3D / SMPL-X workers). */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || !body.vision || typeof body.vision !== "object" || Array.isArray(body.vision)) {
      return NextResponse.json({ error: "vision object is required" }, { status: 400 });
    }
    const row = await db.analysis.findUnique({ where: { id } }).catch(() => null);
    if (!row) return NextResponse.json({ error: "analysis not found" }, { status: 404 });

    const existing =
      row.vision && typeof row.vision === "object" && !Array.isArray(row.vision)
        ? (row.vision as Prisma.JsonObject)
        : {};
    const merged: Prisma.InputJsonObject = {
      ...existing,
      ...(body.vision as Prisma.InputJsonObject),
    };
    const updated = await db.analysis.update({
      where: { id },
      data: { vision: merged },
    });
    return NextResponse.json(toStoredAnalysis(updated));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "analysis update failed" },
      { status: 500 },
    );
  }
}

/** DELETE an analysis (clip survives). */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.analysis.delete({ where: { id } }).catch(() => null);
    if (!row) return NextResponse.json({ error: "analysis not found" }, { status: 404 });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "analysis delete failed" },
      { status: 500 },
    );
  }
}
