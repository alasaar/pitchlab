import { NextRequest, NextResponse } from "next/server";
import { awardXp, evaluateBadges, getXpState } from "@/lib/server/xp";

/** XP state + badges for the Topbar chip. */
export async function GET() {
  try {
    const state = await getXpState();
    return NextResponse.json(state);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "xp read failed" },
      { status: 500 },
    );
  }
}

/**
 * POST { amount, reason } — award XP and evaluate badges.
 * Reasons: "clip" (+40), "session" (+60), "pr" (+100), or any manual amount.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as
      | { amount?: unknown; reason?: unknown }
      | null;
    if (!body || typeof body.amount !== "number" || !Number.isFinite(body.amount)) {
      return NextResponse.json({ error: "amount (number) is required" }, { status: 400 });
    }
    const amount = Math.round(body.amount);
    if (amount < 0 || amount > 10000) {
      return NextResponse.json({ error: "amount out of range" }, { status: 400 });
    }
    await awardXp(amount);
    const [state, badges] = await Promise.all([getXpState(), evaluateBadges()]);
    return NextResponse.json({
      ...state,
      newBadges: badges.newKeys,
      reason: typeof body.reason === "string" ? body.reason : null,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "xp write failed" },
      { status: 500 },
    );
  }
}
