import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { toStoredAnalysis } from "@/lib/types";

/**
 * POST /api/analyses — upsert by clipId.
 * Payload: { clipId, engine, kicker, contactFrame, contactSrc, phaseBounds,
 * metrics, biomechScore, score, ball, attrs, keypoints, worldKeypoints, vision? }
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.clipId !== "string" || !body.clipId) {
      return NextResponse.json({ error: "clipId is required" }, { status: 400 });
    }
    const clip = await db.clip.findUnique({ where: { id: body.clipId } }).catch(() => null);
    if (!clip) return NextResponse.json({ error: "clip not found" }, { status: 404 });

    const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
    const intOrNull = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null;

    const vision =
      body.vision && typeof body.vision === "object" && !Array.isArray(body.vision)
        ? (body.vision as Prisma.InputJsonObject)
        : undefined;

    const data = {
      engine: typeof body.engine === "string" ? body.engine.slice(0, 40) : "mediapipe",
      kicker: body.kicker === "left" ? "left" : "right",
      contactFrame: Math.max(0, Math.round(num(body.contactFrame, 0))),
      contactSrc: typeof body.contactSrc === "string" ? body.contactSrc.slice(0, 20) : "foot-speed",
      phaseBounds: (body.phaseBounds ?? {}) as object,
      metrics: (Array.isArray(body.metrics) ? body.metrics : []) as object[],
      biomechScore: intOrNull(body.biomechScore),
      score: intOrNull(body.score),
      ball: (body.ball ?? {}) as object,
      attrs: (body.attrs ?? {}) as object,
      keypoints: (Array.isArray(body.keypoints) ? body.keypoints : []) as object[],
      worldKeypoints: (Array.isArray(body.worldKeypoints) ? body.worldKeypoints : []) as object[],
      ...(vision !== undefined ? { vision } : {}),
    };

    const row = await db.analysis.upsert({
      where: { clipId: clip.id },
      update: data,
      create: { clipId: clip.id, ...data },
    });
    return NextResponse.json(toStoredAnalysis(row), { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "analysis upsert failed" },
      { status: 500 },
    );
  }
}
