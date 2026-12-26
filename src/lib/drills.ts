/**
 * The PitchLab drill library — 18 kick-focused drills across all five FIFA
 * attributes. The cue-targeted entries (Fence drill, Towel drill, ...) reuse
 * the exact texts from src/lib/report.ts so the session reports and this
 * library always say the same thing.
 */

import { DRILL_LIBRARY } from "@/lib/report";
import type { AttributeKey, DrillDef } from "@/lib/types";

/** Cue-targeted drills, kept in text-sync with the report module. */
const CUE_DRILLS: DrillDef[] = [
  {
    key: "fence-drill",
    name: DRILL_LIBRARY.plant.name,
    attribute: "TECHNIQUE",
    difficulty: 1,
    minutes: 8,
    equipment: "Ball, fence or wall",
    description: `Plant-foot precision. ${DRILL_LIBRARY.plant.how}`,
    steps: [
      "Set the ball 30 cm from a fence line, square to the target.",
      "Step past the ball and plant beside it, toes at the target.",
      "Freeze the plant for 2 full seconds before striking.",
      "Strike with the instep, ball hits the fence flat.",
      "Repeat x10, checking the plant foot each rep.",
    ],
  },
  {
    key: "towel-drill",
    name: DRILL_LIBRARY.ankle.name,
    attribute: "TECHNIQUE",
    difficulty: 1,
    minutes: 6,
    equipment: "Hanging towel",
    description: `Ankle-lock quality. ${DRILL_LIBRARY.ankle.how}`,
    steps: [
      "Hang a towel at knee-to-thigh height.",
      "Address it as if it were a ball on the ground.",
      "Strike with the laces, toes down, ankle locked.",
      "If the foot flails or the toe points up, reset.",
      "Repeat x10 per leg.",
    ],
  },
  {
    key: "load-snaps",
    name: DRILL_LIBRARY.backswing.name,
    attribute: "POWER",
    difficulty: 2,
    minutes: 8,
    equipment: "None",
    description: `Chamber loading. ${DRILL_LIBRARY.backswing.how}`,
    steps: [
      "Stand on the plant leg in the strike stance.",
      "Slowly chamber: heel toward the glutes, knee over the hip.",
      "Pause 1 s at the top of the load.",
      "Strike through to a full finish.",
      "x10 slow, then x10 fast.",
    ],
  },
  {
    key: "snap-accelerators",
    name: DRILL_LIBRARY.kneevel.name,
    attribute: "PACE",
    difficulty: 2,
    minutes: 10,
    equipment: "Chair or bench",
    description: `Lower-leg whip speed. ${DRILL_LIBRARY.kneevel.how}`,
    steps: [
      "Sit tall on a bench, knees at 90 degrees.",
      "Whip one lower leg through to full extension as fast as possible.",
      "Let it drop back under control, no pause.",
      "3 sets of 15 per leg.",
      "Quality over height: speed is the whole drill.",
    ],
  },
  {
    key: "angled-run-up",
    name: DRILL_LIBRARY.approach.name,
    attribute: "AGILITY",
    difficulty: 1,
    minutes: 10,
    equipment: "2 cones, ball",
    description: `Approach angle control. ${DRILL_LIBRARY.approach.how}`,
    steps: [
      "Place two cones 30-45 degrees off the ball, 3 m back.",
      "Jog the angled path, eyes on the ball.",
      "Strike without breaking stride.",
      "x10 from each cone angle.",
      "Filming side-on shows the angle in the Kick Lab.",
    ],
  },
  {
    key: "hurdle-follow",
    name: DRILL_LIBRARY.follow.name,
    attribute: "BALANCE",
    difficulty: 2,
    minutes: 8,
    equipment: "Low hurdle or cone",
    description: `Follow-through balance. ${DRILL_LIBRARY.follow.how}`,
    steps: [
      "Lay a low hurdle (or cone) one step past the ball.",
      "Strike and land the kick stepping OVER the hurdle.",
      "Hold the landing 2 s, chest over the plant foot.",
      "x10 reps.",
      "The hurdle forces a low, directed finish.",
    ],
  },
];

/** Twelve more real, football-specific drills (attributes get 3+ entries each). */
const EXTRA_DRILLS: DrillDef[] = [
  {
    key: "band-knee-snap",
    name: "Band-resisted knee snap",
    attribute: "PACE",
    difficulty: 3,
    minutes: 12,
    equipment: "Resistance band, anchor",
    description:
      "Overload the knee-extension chain so the free snap feels faster on release.",
    steps: [
      "Loop a band around the kicking ankle and anchor it behind you.",
      "Chamber slowly against the band.",
      "Snap through to extension - the band resists the whole path.",
      "3 x 10 resisted, then 10 free snaps immediately after.",
      "Keep the hip still; the knee does the work.",
    ],
  },
  {
    key: "ladder-sprint-finish",
    name: "Ladder sprint into first-time strike",
    attribute: "PACE",
    difficulty: 2,
    minutes: 10,
    equipment: "Agility ladder, ball",
    description: "Converts raw foot speed into a fast kicking foot under fatigue.",
    steps: [
      "Sprint the ladder with high, quick contacts.",
      "Exit at pace toward a rolled ball.",
      "Strike first-time within one step of the ladder.",
      "x6 each foot, 30 s rest between reps.",
    ],
  },
  {
    key: "instep-wall-tempo",
    name: "Instep wall passing tempo",
    attribute: "TECHNIQUE",
    difficulty: 1,
    minutes: 10,
    equipment: "Ball, wall",
    description: "Grooves a clean instep contact at game speed with instant feedback.",
    steps: [
      "Stand 5 m from a wall with a flat face.",
      "Pass with the instep - the return speed tells you how clean it was.",
      "Two-touch: control, strike. 60 s blocks.",
      "x3 blocks per foot.",
      "Any scuff or spin wobble means the ankle drifted.",
    ],
  },
  {
    key: "chip-target-touch",
    name: "Chip to target with locked ankle",
    attribute: "TECHNIQUE",
    difficulty: 2,
    minutes: 10,
    equipment: "Ball, target hoop or bin",
    description: "Laces contact and launch-angle feel in one honest drill.",
    steps: [
      "Place a hoop or bin 10-15 m away.",
      "Chip with the laces, ankle locked, through the ball.",
      "Watch the launch: flat kills the chip, stabbing it balloons.",
      "x15 attempts, count landings in the target.",
    ],
  },
  {
    key: "med-ball-throw-strike",
    name: "Med-ball throw into strike",
    attribute: "POWER",
    difficulty: 3,
    minutes: 12,
    equipment: "2-4 kg med ball, ball",
    description: "Teaches the hip and trunk to lead the strike, not just the leg.",
    steps: [
      "Hold a med ball in the strike stance.",
      "Rotate and throw it into the ground where the ball would sit.",
      "Immediately step into a real strike with the same pattern.",
      "5 throws + 5 strikes per set, 3 sets.",
    ],
  },
  {
    key: "plyo-hurdle-transfer",
    name: "Plyo hurdle transfer",
    attribute: "POWER",
    difficulty: 3,
    minutes: 14,
    equipment: "2 plyo hurdles, ball",
    description: "Ground-to-strike power transfer through a jump landing.",
    steps: [
      "Hurdle-hop over two low hurdles.",
      "Land, plant, strike a served ball first-time.",
      "Absorb quietly - no noise on the landing.",
      "x8 reps, alternating feet.",
    ],
  },
  {
    key: "hop-strike-combo",
    name: "Single-leg hop into strike",
    attribute: "POWER",
    difficulty: 3,
    minutes: 12,
    equipment: "Low box or step, ball",
    description: "Loads the plant leg so the strike lands on a stable, springy base.",
    steps: [
      "Hop onto a low box on the plant leg only.",
      "Hop off, land beside the ball and strike immediately.",
      "The plant knee must not cave inward.",
      "x8 per side.",
    ],
  },
  {
    key: "single-leg-balance-strikes",
    name: "Single-leg balance strikes",
    attribute: "BALANCE",
    difficulty: 2,
    minutes: 8,
    equipment: "Ball",
    description: "Strike quality while holding the plant - the balance the follow-through needs.",
    steps: [
      "Balance on the plant leg, knee softly bent.",
      "Swing the kick leg through a full strike without putting it down.",
      "Hold 3 s at the finish, arms counterbalancing.",
      "x8 each side.",
    ],
  },
  {
    key: "heel-raiser-holds",
    name: "Plant-foot heel raiser holds",
    attribute: "BALANCE",
    difficulty: 1,
    minutes: 6,
    equipment: "None",
    description: "Ankle and calf endurance for a rock-solid plant foot.",
    steps: [
      "Stand on the plant foot next to an imaginary ball.",
      "Rise to the toes, hold 5 s, lower slowly.",
      "x3 sets of 8 per foot.",
      "Keep the hips level - no side collapse.",
    ],
  },
  {
    key: "shadow-audit-reps",
    name: "Shadow kick audit reps",
    attribute: "BALANCE",
    difficulty: 1,
    minutes: 6,
    equipment: "Phone camera",
    description: "Film-and-check shadow kicks that self-audit posture without a ball.",
    steps: [
      "Prop the phone side-on at hip height.",
      "Shadow kick x10 at half speed, freezing the finish.",
      "Review: spine tall, plant stable, finish toward target.",
      "Fix one fault per round, x3 rounds.",
    ],
  },
  {
    key: "cone-weave-strike",
    name: "Cone weave into strike",
    attribute: "AGILITY",
    difficulty: 2,
    minutes: 10,
    equipment: "5 cones, ball",
    description: "Change of direction straight into a controlled strike.",
    steps: [
      "Set 5 cones 1 m apart, ball 4 m past the last cone.",
      "Weave through at speed, hips low.",
      "Exit and strike first-time inside the near post.",
      "x6 alternating lead foot.",
    ],
  },
  {
    key: "approach-angle-ladder",
    name: "Approach-angle ladder",
    attribute: "AGILITY",
    difficulty: 2,
    minutes: 10,
    equipment: "Agility ladder, ball",
    description: "Calibrates the 30-45 degree run-up angle until it is automatic.",
    steps: [
      "Lay a ladder pointing 30 degrees off the ball.",
      "Run it, strike, reset.",
      "Rotate the ladder to 45 degrees, repeat.",
      "x6 per angle.",
      "Score the clips in the Kick Lab to compare angles.",
    ],
  },
];

/** All 18 drills, cue-targeted first. */
export const DRILLS: DrillDef[] = [...CUE_DRILLS, ...EXTRA_DRILLS];

export const ATTRIBUTE_KEYS: AttributeKey[] = [
  "PACE",
  "POWER",
  "TECHNIQUE",
  "BALANCE",
  "AGILITY",
];

export function drillByKey(key: string): DrillDef | undefined {
  return DRILLS.find((d) => d.key === key);
}

export function drillsByAttribute(attr: AttributeKey): DrillDef[] {
  return DRILLS.filter((d) => d.attribute === attr);
}

/* ------------------------------------------------------------------ */
/* 7-day plan generator                                                */
/* ------------------------------------------------------------------ */

export interface PlanDay {
  /** 1-7 */
  day: number;
  date: string; // YYYY-MM-DD
  rest: boolean;
  drills: DrillDef[];
  focus: string;
}

/** Deterministic PRNG so "Regenerate" varies but renders are stable. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * 7-day plan: rank the two weakest attributes. Days 1-6 get 2 drills from the
 * weakest, 1 from the second-weakest and 1 maintenance drill (rotating the
 * rest); day 7 is rest and mobility. `seed` changes the drill picks.
 */
export function generatePlan(attrs: Record<AttributeKey, number>, startDate: string, seed = 1): PlanDay[] {
  const rng = mulberry32(seed * 7919 + 13);
  const ranked = [...ATTRIBUTE_KEYS].sort((a, b) => attrs[a] - attrs[b]);
  const weakest = ranked[0];
  const second = ranked[1];
  const maintenance = ranked.slice(2);

  const pools: Record<string, DrillDef[]> = {
    weak: shuffle(drillsByAttribute(weakest), rng),
    second: shuffle(drillsByAttribute(second), rng),
    maint: shuffle(
      maintenance.flatMap((a) => drillsByAttribute(a)),
      rng,
    ),
  };

  const days: PlanDay[] = [];
  for (let day = 1; day <= 7; day++) {
    const date = addDays(startDate, day - 1);
    if (day === 7) {
      days.push({
        day,
        date,
        rest: true,
        drills: [],
        focus: "Rest and mobility - hips, hamstrings, ankles.",
      });
      continue;
    }
    const w = pools.weak.length;
    const s = pools.second.length;
    const picks: DrillDef[] = [
      pools.weak[((day - 1) * 2) % w],
      pools.weak[((day - 1) * 2 + 1) % w],
      pools.second[(day - 1) % s],
      pools.maint[(day + seed - 1) % pools.maint.length],
    ];
    // de-duplicate (small pools) while keeping 4 slots
    const seen = new Set<string>();
    const unique = picks.filter((d) => (seen.has(d.key) ? false : (seen.add(d.key), true)));
    for (const d of shuffle(DRILLS, rng)) {
      if (unique.length >= 4) break;
      if (!seen.has(d.key)) {
        seen.add(d.key);
        unique.push(d);
      }
    }
    days.push({
      day,
      date,
      rest: false,
      drills: unique.slice(0, 4),
      focus: `Emphasis: ${weakest} + ${second}`,
    });
  }
  return days;
}

/** date "YYYY-MM-DD" + n days -> "YYYY-MM-DD" (local-date safe). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, d ?? 1);
  dt.setDate(dt.getDate() + n);
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

/** Today in the user's local timezone as YYYY-MM-DD. */
export function todayStr(): string {
  const dt = new Date();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${dt.getFullYear()}-${mm}-${dd}`;
}
