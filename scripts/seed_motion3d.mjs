/**
 * Seed one synthetic clip + analysis (world landmarks, on-device ball track)
 * so the 3D Motion Lab can be verified end-to-end in a headless browser
 * without a real video. Runs against the repo's Prisma client.
 *
 *   node scripts/seed_motion3d.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// MediaPipe world-landmark indices
const NOSE = 0, LSH = 11, RSH = 12, LEL = 13, REL = 14, LWR = 15, RWR = 16,
      LHIP = 23, RHIP = 24, LKNEE = 25, RKNEE = 26, LANK = 27, RANK = 28,
      LHEEL = 29, RHEEL = 30, LTOE = 31, RTOE = 32;

const FPS = 30;
const N = 120; // 4 s
const CONTACT = 60;

/** A plausible right-footed kick in MediaPipe world space (meters, y down,
 * hip-centered). The right leg swings through contact around frame 60. */
function worldPose(f) {
  const p = new Array(33).fill(null).map(() => [0, 0, 0]);
  const swing = Math.exp(-Math.pow((f - CONTACT) / 9, 2)); // swing peak at contact
  const back = Math.exp(-Math.pow((f - (CONTACT - 14)) / 8, 2)); // backswing
  const step = Math.min(1, Math.max(0, (f - 10) / 25)); // slight approach drift

  p[NOSE] = [0.02 * step, -0.62, 0.02];
  p[LSH] = [-0.18, -0.5, 0.0];
  p[RSH] = [0.18, -0.5, 0.0];
  p[LEL] = [-0.24, -0.28, 0.03];
  p[REL] = [0.24, -0.28, 0.03];
  p[LWR] = [-0.26, -0.05, 0.06];
  p[RWR] = [0.26, -0.05, 0.06];
  p[LHIP] = [-0.09, 0.0, 0.0];
  p[RHIP] = [0.09, 0.0, 0.0];
  // plant leg (left) stays planted, small bend
  p[LKNEE] = [-0.1, 0.42, 0.02];
  p[LANK] = [-0.11, 0.84, -0.02];
  p[LHEEL] = [-0.12, 0.88, -0.06];
  p[LTOE] = [-0.11, 0.86, 0.08];
  // kicking leg (right): backswing -> swing through
  const kneeX = 0.1 + 0.02 * back - 0.10 * swing;
  const kneeY = 0.40 + 0.10 * back - 0.16 * swing;
  const kneeZ = 0.10 * back - 0.02 * swing;
  p[RKNEE] = [kneeX, kneeY, kneeZ];
  p[RANK] = [kneeX - 0.06 + 0.18 * swing, kneeY + 0.36 - 0.42 * swing, kneeZ + 0.06 * back + 0.10 * swing];
  p[RHEEL] = [p[RANK][0] - 0.01, p[RANK][1] + 0.04, p[RANK][2] - 0.04];
  p[RTOE] = [p[RANK][0] + 0.02, p[RANK][1] + 0.02, p[RANK][2] + 0.10];
  // remaining points (feet indices 17-22 are face/ears etc.) left at 0
  return p.map(([x, y, z]) => [
    Math.round(x * 10000) / 10000,
    Math.round(y * 10000) / 10000,
    Math.round(z * 10000) / 10000,
  ]);
}

function normPose(f) {
  // normalized image landmarks for the same motion (x,y in [0,1], vis)
  const wp = worldPose(f);
  const p = wp.map(([x, y]) => [
    Math.round(Math.min(0.99, Math.max(0.01, 0.5 + x / 2)) * 10000) / 10000,
    Math.round(Math.min(0.99, Math.max(0.01, 0.55 + y / 2)) * 10000) / 10000,
    0.9,
  ]);
  return p;
}

async function main() {
  const existing = await prisma.clip.findFirst({ where: { name: "Smoke Test Kick" } });
  if (existing) {
    await prisma.clip.delete({ where: { id: existing.id } }); // cascades analysis
  }

  const worldFrames = Array.from({ length: N }, (_, i) => ({
    t: Math.round((i / FPS) * 10000) / 10000,
    p: worldPose(i),
  }));
  const frames = Array.from({ length: N }, (_, i) => ({
    t: Math.round((i / FPS) * 10000) / 10000,
    p: normPose(i),
  }));

  // on-device ball track: ball rests then launches after contact
  const ballTrack = [];
  for (let i = 40; i < 95; i += 2) {
    const t = i / FPS;
    if (i < CONTACT + 4) {
      ballTrack.push({ i, t: Math.round(t * 1000) / 1000, x: 0.63, y: 0.72, r: 0.018, conf: 0.8, src: "det" });
    } else {
      const d = (i - CONTACT - 4) / FPS;
      ballTrack.push({
        i, t: Math.round(t * 1000) / 1000,
        x: 0.63 + 0.22 * d, y: 0.72 - 0.10 * d, r: 0.018, conf: 0.75, src: "det",
      });
    }
  }

  const clip = await prisma.clip.create({
    data: {
      name: "Smoke Test Kick",
      durSec: N / FPS,
      fps: FPS,
      width: 540,
      height: 960,
      source: "upload",
      tags: "smoke",
      analysis: {
        create: {
          engine: "mediapipe-full",
          kicker: "right",
          contactFrame: CONTACT,
          contactSrc: "foot-speed",
          phaseBounds: { approach: [0, 30], plant: [31, 45], backswing: [40, 55], contact: [CONTACT, CONTACT], follow: [62, 100] },
          metrics: [
            { id: "knee", name: "Knee angle", unit: "deg", value: 118, score: 82, verdict: "good", cue_en: "Extend through the ball.", cue_ar: "مدّ عبر الكرة." },
          ],
          biomechScore: 78,
          score: 80,
          ball: { speed_kmh: 74.2, launch_deg: 11, est: false, proxy: [0.63, 0.72] },
          attrs: { PACE: 78, POWER: 84, TECHNIQUE: 76, BALANCE: 70, AGILITY: 80 },
          keypoints: frames,
          worldKeypoints: worldFrames,
          vision: {
            ondevice: {
              frames: [],
              ball_track: ballTrack.map(({ t, x, y }) => ({ t, x, y })),
              source: "dfine",
              ball: {
                track: ballTrack,
                launch: { speed_kmh: 74.2, launch_deg: 11, carry_m: 42, contactIdx: CONTACT, samples: ballTrack.length },
                seed: { x: 0.63, y: 0.72, w: 0.03, h: 0.03, conf: 0.8 },
              },
              meta: { detector: "dfine-nano-coco:wasm", cm_per_px: 0.18, width: 540, height: 960, ms: 9000 },
            },
          },
        },
      },
    },
  });
  console.log("seeded clip:", clip.id);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
