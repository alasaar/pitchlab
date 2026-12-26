import { db } from "@/lib/db";
import { BADGE_DEFS, levelFor, xpIntoLevel, xpForNext } from "@/lib/xp";
import type { BadgeInfo, XpState } from "@/lib/types";

/** Achievement row key holding total XP (meta.xp). */
const XP_KEY = "XP";

interface XpRow {
  xp: number;
}

/** Read the current XP total, creating the row on first read. */
export async function readXp(): Promise<XpRow> {
  const row = await db.achievement.findUnique({ where: { key: XP_KEY } });
  const meta = (row?.meta ?? {}) as { xp?: unknown };
  const xp = typeof meta.xp === "number" && Number.isFinite(meta.xp) ? meta.xp : 0;
  return { xp: Math.max(0, Math.round(xp)) };
}

/** Add `amount` XP (no-ops on zero/negative) and return the new total. */
export async function awardXp(amount: number): Promise<XpRow> {
  const cur = await readXp();
  const add = Math.max(0, Math.round(amount));
  const xp = cur.xp + add;
  await db.achievement.upsert({
    where: { key: XP_KEY },
    update: { meta: { xp } },
    create: { key: XP_KEY, meta: { xp } },
  });
  return { xp };
}

/**
 * Evaluate every badge rule against DB state, insert any that are newly
 * unlocked, and return the full badge list plus the newly unlocked keys.
 */
export async function evaluateBadges(): Promise<{ badges: BadgeInfo[]; newKeys: string[] }> {
  const [{ xp }, clipCount, sessionCount, analyses, sessions] = await Promise.all([
    readXp(),
    db.clip.count(),
    db.session.count(),
    db.analysis.findMany({ select: { ball: true } }),
    db.session.findMany({ select: { consistency: true } }),
  ]);

  const bestBall = analyses.reduce<number>((m, a) => {
    const b = (a.ball ?? {}) as { speed_kmh?: unknown };
    return typeof b.speed_kmh === "number" ? Math.max(m, b.speed_kmh) : m;
  }, -Infinity);
  const bestConsistency = sessions.reduce<number>((m, s) => Math.max(m, s.consistency ?? -1), -Infinity);

  const unlockedByRule: Record<string, boolean> = {
    FIRST_KICK: clipCount >= 1,
    FIRST_SESSION: sessionCount >= 1,
    SPEED_DEMON: bestBall >= 90,
    CONSISTENT: bestConsistency >= 80,
    LEVEL_5: levelFor(xp) >= 5,
    VOLUME_50: clipCount >= 50,
  };

  const existing = await db.achievement.findMany({
    where: { key: { in: Object.keys(unlockedByRule) } },
    select: { key: true, unlockedAt: true },
  });
  const existingKeys = new Set(existing.map((e) => e.key));

  const newKeys: string[] = [];
  for (const [key, ok] of Object.entries(unlockedByRule)) {
    if (ok && !existingKeys.has(key)) {
      // Upsert with a no-op update: never throws on the unique key, so
      // concurrent evaluations stay clean and idempotent.
      await db.achievement
        .upsert({
          where: { key },
          update: {},
          create: { key, meta: { rule: "auto" } },
        })
        .catch(() => undefined);
      newKeys.push(key);
    }
  }

  const all = await db.achievement.findMany({
    where: { key: { in: BADGE_DEFS.map((b) => b.key) } },
  });
  const byKey = new Map(all.map((a) => [a.key, a]));

  const badges: BadgeInfo[] = BADGE_DEFS.map((def) => ({
    key: def.key,
    label: def.label,
    description: def.description,
    unlockedAt: byKey.get(def.key)?.unlockedAt.toISOString(),
  }));

  return { badges, newKeys };
}

/** Full XP state for the Topbar chip / stats. */
export async function getXpState(): Promise<XpState> {
  const { xp } = await readXp();
  const { badges } = await evaluateBadges();
  return {
    xp,
    level: levelFor(xp),
    xpForNext: xpForNext(xp),
    xpIntoLevel: xpIntoLevel(xp),
    badges,
  };
}
