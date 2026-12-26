/**
 * XP / level / badge helpers — shared by client and server routes.
 *
 * Rules (from the shipped engine spec):
 *   +40 XP per analyzed clip, +60 per session, +100 per new PR.
 *   level = floor(sqrt(xp / 150)) + 1
 *   Badges: FIRST_KICK, FIRST_SESSION, SPEED_DEMON (ball est >= 90),
 *           CONSISTENT (consistency >= 80), LEVEL_5, VOLUME_50 (clips >= 50).
 */

export const XP_PER_CLIP = 40;
export const XP_PER_SESSION = 60;
export const XP_PER_PR = 100;

/** Level for a total XP amount. */
export function levelFor(xp: number): number {
  if (xp <= 0) return 1;
  return Math.floor(Math.sqrt(xp / 150)) + 1;
}

/** Total XP needed to reach a given level (level 1 starts at 0). */
export function xpFor(level: number): number {
  return 150 * (level - 1) ** 2;
}

/** XP still needed to reach the next level from `xp`. */
export function xpForNext(xp: number): number {
  return Math.max(0, xpFor(levelFor(xp) + 1) - xp);
}

/** XP already earned inside the current level. */
export function xpIntoLevel(xp: number): number {
  return xp - xpFor(levelFor(xp));
}

export interface BadgeDef {
  key: string;
  label: string;
  description: string;
}

export const BADGE_DEFS: BadgeDef[] = [
  { key: "FIRST_KICK", label: "First Kick", description: "Analyzed your first clip." },
  { key: "FIRST_SESSION", label: "Session One", description: "Finalized your first training session." },
  { key: "SPEED_DEMON", label: "Speed Demon", description: "Ball speed estimate hit 90 km/h." },
  { key: "CONSISTENT", label: "Consistent", description: "Session consistency of 80 or higher." },
  { key: "LEVEL_5", label: "Level 5", description: "Reached level 5." },
  { key: "VOLUME_50", label: "Volume 50", description: "Analyzed 50 clips." },
];

/** Level titles used in the XP chip tooltip. */
export const LEVEL_TITLES = [
  "Rookie",
  "Academy",
  "Starter",
  "Prospect",
  "Pro",
  "Elite",
  "World Class",
  "Legend",
] as const;

export function levelTitle(level: number): string {
  return LEVEL_TITLES[Math.min(LEVEL_TITLES.length - 1, Math.max(0, level - 1))];
}
