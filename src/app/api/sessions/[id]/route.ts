import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toClipDTO, toStoredAnalysis, type SessionDetail } from "@/lib/types";
import { summaryInclude, toSessionSummary } from "@/lib/server/sessions";

type Ctx = { params: Promise<{ id: string }> };

/** Session detail with clips + full analyses. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.session.findUnique({
      where: { id },
      include: {
        ...summaryInclude,
        clips: {
          orderBy: { createdAt: "asc" },
          include: { analysis: true },
        },
      },
    });
    if (!row) return NextResponse.json({ error: "session not found" }, { status: 404 });

    const summary = toSessionSummary(row as Parameters<typeof toSessionSummary>[0]);
    const detail: SessionDetail = {
      ...summary,
      clips: row.clips.map((c) =>
        toClipDTO({ ...c, session: { id: row.id, title: row.title } }, true),
      ),
    };
    void toStoredAnalysis; // typed casting available downstream
    return NextResponse.json(detail);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "session read failed" },
      { status: 500 },
    );
  }
}

/** PATCH { title?, focus?, notes? }. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "invalid body" }, { status: 400 });

    const data: { title?: string; focus?: string; notes?: string } = {};
    if (typeof body.title === "string" && body.title.trim())
      data.title = body.title.trim().slice(0, 120);
    if (typeof body.focus === "string") data.focus = body.focus.slice(0, 200);
    if (typeof body.notes === "string") data.notes = body.notes.slice(0, 4000);
    if (!Object.keys(data).length)
      return NextResponse.json({ error: "nothing to update" }, { status: 400 });

    const row = await db.session
      .update({ where: { id }, data, include: summaryInclude })
      .catch(() => null);
    if (!row) return NextResponse.json({ error: "session not found" }, { status: 404 });
    return NextResponse.json(toSessionSummary(row as Parameters<typeof toSessionSummary>[0]));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "session update failed" },
      { status: 500 },
    );
  }
}

/** Delete a session (clips survive with sessionId null). */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const row = await db.session.delete({ where: { id } }).catch(() => null);
    if (!row) return NextResponse.json({ error: "session not found" }, { status: 404 });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "session delete failed" },
      { status: 500 },
    );
  }
}
