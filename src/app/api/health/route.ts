import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/** Liveness + DB ping. */
export async function GET() {
  try {
    await db.achievement.count();
    return NextResponse.json({ ok: true, db: "up" });
  } catch (error) {
    return NextResponse.json(
      { ok: false, db: "down", error: error instanceof Error ? error.message : "db error" },
      { status: 500 },
    );
  }
}
