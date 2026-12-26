import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import type { AthleteDTO } from "@/lib/types";

function toAthleteDTO(row: {
  id: string;
  name: string;
  dominantFoot: string;
  heightCm: number | null;
  avatarSeed: string;
  createdAt: Date;
}): AthleteDTO {
  return {
    id: row.id,
    name: row.name,
    dominantFoot: row.dominantFoot === "left" ? "left" : "right",
    heightCm: row.heightCm,
    avatarSeed: row.avatarSeed,
    createdAt: row.createdAt.toISOString(),
  };
}

/** List athletes (newest first). */
export async function GET() {
  try {
    const rows = await db.athlete.findMany({ orderBy: { createdAt: "desc" } });
    return NextResponse.json(rows.map(toAthleteDTO));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "athlete list failed" },
      { status: 500 },
    );
  }
}

/** Create an athlete: { name (required), dominantFoot?, heightCm?, avatarSeed? }. */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }
    const dominantFoot =
      body.dominantFoot === "left" ? "left" : body.dominantFoot === "right" ? "right" : "right";
    const heightCm =
      typeof body.heightCm === "number" && body.heightCm > 60 && body.heightCm < 260
        ? body.heightCm
        : null;
    const row = await db.athlete.create({
      data: {
        name: body.name.trim().slice(0, 60),
        dominantFoot,
        heightCm,
        avatarSeed: typeof body.avatarSeed === "string" ? body.avatarSeed.slice(0, 16) : "pl",
      },
    });
    return NextResponse.json(toAthleteDTO(row), { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "athlete create failed" },
      { status: 500 },
    );
  }
}
