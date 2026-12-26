/**
 * PitchLab 3 — analysis math regression tests (pure library functions, no DOM).
 * Run: bun scripts/test_motion_math.ts   (from the pitchlab-web repo root)
 *
 * Covers the December 2026 bug hunt on the three real clips:
 *   1. fitLaunch anti-teleport: a detector that jumps onto a different object
 *      (huge displacement, then a STATIONARY cluster) must NOT be reported as
 *      a strike; the real strike (moderate jump, keeps flying) must win.
 *   2. fitLaunch reports the ball position AT the contact frame
 *      (ballPosAtContact) so the plant cue never falls back to the toe proxy
 *      when a launch was measured.
 *   3. analyzeKick fuses the measured ball contact within ±0.3 s of the pose
 *      peak (the old 0.15 s window rejected true contacts on tracker-lagged
 *      pose peaks and poisoned every phase window).
 *   4. storedIndex maps by TIME (nearest t), not uniform fps math — the stored
 *      world series has holes where no person was detected.
 */
import { fitLaunch } from "@/lib/analysis/ball";
import { analyzeKick, KickDetectError } from "@/lib/analysis/biomech";
import { storedIndex } from "@/lib/motion3d/metrics3d";
import type { Frame } from "@/lib/types";

let passes = 0;
let failures = 0;
function check(name: string, cond: boolean, extra = ""): void {
  if (cond) {
    passes++;
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
}

const FPS = 30;
const W = 1080;
const H = 1920;
const CM_PER_PX = 0.2912; // real value from clip 3

/** helper: a 30fps track point */
const tp = (i: number, x: number, y: number, conf = 0.9): { i: number; t: number; x: number; y: number; r: number; conf: number; src: "det" | "interp" } => ({
  i,
  t: i / FPS,
  x,
  y,
  r: 0.02,
  conf,
  src: "det",
});

console.log("=== fitLaunch: teleport rejection + ballPosAtContact ===");

// The exact clip-3 failure shape: ball rolls slowly, a REAL moderate rise
// (below the 2 m/s strike bar), then the detector TELEPORTS 740 px in one
// frame to a STATIONARY object. The teleport must be rejected; no launch is
// honest (the real rise was too soft to measure).
{
  const track: ReturnType<typeof tp>[] = [];
  for (let i = 0; i <= 34; i++) track.push(tp(i, 0.18 + 0.01 * i, 0.62 - 0.002 * i));
  track.push(tp(35, 0.182 + 0.02, 0.556, 0.8)); // soft real rise (0.5 m/s — below the strike bar)
  track.push(tp(36, 0.184 + 0.02, 0.55, 0.8));
  track.push(tp(37, 0.51, 0.456)); // THE TELEPORT: 340 px in one frame
  for (let i = 38; i <= 44; i++) track.push(tp(i, 0.61, 0.841, 0.7)); // stationary lookalike
  const fit = fitLaunch(track, { fps: FPS, width: W, height: H, contactIdx: 37, cmPerPx: CM_PER_PX });
  check("teleport cluster (clip-3 shape) -> no measured launch", fit.speed_kmh === null, JSON.stringify(fit));
  check("teleport cluster (clip-3 shape) -> no contactIdx either", fit.contactIdx === null, JSON.stringify(fit));
}

// A REAL strike (clip-2 shape): ball falls slowly, launches hard at i=9 and
// KEEPS FLYING. Must be measured, with ballPosAtContact at the strike point.
{
  const track: ReturnType<typeof tp>[] = [
    tp(0, 0.843, 0.671), tp(1, 0.807, 0.684), tp(2, 0.768, 0.58), tp(3, 0.724, 0.439),
    tp(4, 0.70, 0.35), tp(5, 0.68, 0.28), tp(6, 0.66, 0.22),
  ];
  const fit = fitLaunch(track, { fps: FPS, width: W, height: H, contactIdx: 5, cmPerPx: 0.2454 });
  check("real strike measured (est=false semantics)", fit.speed_kmh !== null && fit.contactIdx !== null, JSON.stringify(fit));
  check(
    "ballPosAtContact = ball position at the strike frame",
    fit.ballPosAtContact !== null && Math.abs(fit.ballPosAtContact[0] - 0.807) < 0.03,
    JSON.stringify(fit.ballPosAtContact),
  );
}

// A place kick at rest: strike then flight, restStable must be true.
{
  const track: ReturnType<typeof tp>[] = [];
  for (let i = 0; i <= 10; i++) track.push(tp(i, 0.5, 0.7)); // at rest
  for (let i = 11; i <= 20; i++) track.push(tp(i, 0.5 + 0.012 * (i - 10), 0.7 - 0.02 * (i - 10)));
  const fit = fitLaunch(track, { fps: FPS, width: W, height: H, contactIdx: 11, cmPerPx: CM_PER_PX });
  check("rest ball -> restStable true", fit.restStable === true, JSON.stringify(fit));
}

console.log("=== analyzeKick: measured-contact fusion window (0.30 s) ===");

/** synthetic standing-kicker frames: 30fps, person centered, right ankle
 *  swings in a GAUSSIAN BURST around frame 22 (velocity peaks there, like a
 *  real swing — a sinusoid would peak at the clip edges). */
function syntheticFrames(n: number): Frame[] {
  const frames: Frame[] = [];
  for (let i = 0; i < n; i++) {
    const swing = Math.exp(-(((i - 22) / 6) ** 2));
    const p: (number[] | null)[] = new Array(33).fill(null);
    p[0] = [0.5, 0.3, 1];
    p[11] = [0.42, 0.36, 1];
    p[12] = [0.58, 0.36, 1];
    p[23] = [0.47, 0.53, 1];
    p[24] = [0.49, 0.53, 1];
    p[25] = [0.46, 0.65, 1]; // left knee
    p[26] = [0.52, 0.65 - 0.06 * swing, 1];
    p[27] = [0.45, 0.75, 1]; // left ankle (plant, still)
    p[28] = [0.55, 0.78 - 0.25 * swing, 1]; // right ankle swings up
    p[29] = [0.45, 0.79, 1];
    p[30] = [0.55, 0.79 - 0.25 * swing, 1];
    p[31] = [0.47, 0.77, 1];
    p[32] = [0.57, 0.77 - 0.25 * swing, 1];
    frames.push({ t: Math.round((i / FPS) * 1000) / 1000, p: p as Frame["p"] });
  }
  return frames;
}

{
  const frames = syntheticFrames(45);
  const poseContact = 22; // synthetic ankle peak mid-clip
  // ball measured contact 7 frames (~0.23 s) away: OUTSIDE the old 0.15 s
  // window, INSIDE the corrected 0.3 s one — must now be accepted.
  const result = analyzeKick({
    frames,
    fps: FPS,
    width: 960,
    height: 1280,
    durSec: 1.5,
    qa: { blurVar: 250, brightness: 128 },
    ballMeasured: {
      speed_kmh: 30,
      launch_deg: 20,
      contactIdx: poseContact - 7,
      ballPosAtContact: [0.55, 0.7],
    },
  });
  check(
    "measured contact 0.23 s from pose peak -> accepted (contactSrc=ball)",
    result.contactSrc === "ball" && result.contactFrame === poseContact - 7,
    `contactFrame=${result.contactFrame} src=${result.contactSrc}`,
  );
  check(
    "plant measured against the real ball position (not the toe proxy)",
    Math.abs(result.ballProxy![0] - 0.55) < 0.01 && Math.abs(result.ballProxy![1] - 0.7) < 0.01,
    JSON.stringify(result.ballProxy),
  );
}

{
  const frames = syntheticFrames(45);
  // 15 frames (0.5 s) away: still rejected — a jump that far from the swing
  // is an impostor, not the strike.
  const result = analyzeKick({
    frames,
    fps: FPS,
    width: 960,
    height: 1280,
    durSec: 1.5,
    qa: { blurVar: 250, brightness: 128 },
    ballMeasured: { speed_kmh: 30, launch_deg: 20, contactIdx: 37, ballPosAtContact: [0.5, 0.5] },
  });
  check(
    "measured contact 0.5 s away -> still rejected (impostor guard)",
    result.contactSrc === "foot-speed" && result.contactFrame !== 37,
    `contactFrame=${result.contactFrame} src=${result.contactSrc}`,
  );
}

console.log("=== analyzeKick: approach honesty (no run-up -> N/A) ===");
{
  // standing juggler: COM never moves -> approach must be null, not a random angle
  const frames = syntheticFrames(45);
  const result = analyzeKick({
    frames,
    fps: FPS,
    width: 960,
    height: 1280,
    durSec: 1.5,
    qa: { blurVar: 250, brightness: 128 },
  });
  check("standing player -> approach N/A", result.metrics.find((m) => m.id === "approach")?.value === null);
}
{
  // same kick with a real run-up (COM drifts before contact) -> approach measured
  const frames = syntheticFrames(45);
  for (let i = 0; i < 18; i++) {
    // shift shoulders/hips/nose leftwards over the early frames (running in)
    const dx = -0.009 * (18 - i);
    frames[i].p = frames[i].p.map((pt, idx) => (pt && [0, 11, 12, 23, 24].includes(idx) ? [pt[0] + dx, pt[1], pt[2]] : pt)) as Frame["p"];
  }
  const result = analyzeKick({
    frames,
    fps: FPS,
    width: 960,
    height: 1280,
    durSec: 1.5,
    qa: { blurVar: 250, brightness: 128 },
  });
  check("run-up present -> approach measured", result.metrics.find((m) => m.id === "approach")?.value !== null);
}

console.log("=== analyzeKick: ball estimate from WORLD ankle speed (anti-jitter) ===");
{
  // standing kicker with a 1.5 m/s ankle burst at contact + ONE world-landmark
  // spike (a MediaPipe jitter teleport) that a naive peak would read as ~18 m/s.
  // The robust (median-of-top-3) peak must keep the estimate in the single digits.
  const frames = syntheticFrames(45);
  const world: Frame[] = [];
  for (let i = 0; i < 45; i++) {
    const burst = 0.5 * Math.exp(-(((i - 22) / 6) ** 2)); // ~1.5 m/s max slope
    const p: (number[] | null)[] = new Array(33).fill(null);
    p[23] = [0, -0.1, 0];
    p[24] = [0, -0.1, 0];
    p[27] = [0.1, 0.55, 0.05];
    p[28] = [0.15, 0.55 - burst, 0.05]; // right ankle rises through the burst
    world.push({ t: Math.round((i / FPS) * 1000) / 1000, p: p as Frame["p"] });
  }
  // jitter spike: one-frame 0.6 m teleport inside the contact window
  world[23].p[28] = [0.15, 0.55 - 0.5 - 0.6, 0.05];
  const result = analyzeKick({
    frames,
    worldFrames: world,
    fps: FPS,
    width: 960,
    height: 1280,
    durSec: 1.5,
    qa: { blurVar: 250, brightness: 128 },
  });
  const est = result.ball.speed_kmh;
  check(
    "world-based estimate stays sane under a single jitter spike (< 25 km/h)",
    result.ball.est === true && est !== null && est < 25,
    JSON.stringify(result.ball),
  );
  check(
    "world-based estimate still catches the real swing (> 3 km/h)",
    est !== null && est > 3,
    JSON.stringify(result.ball),
  );
}

console.log("=== storedIndex: time-based mapping over series holes ===");
{
  const series = [
    { t: 0, p: [] },
    { t: 0.067, p: [] },
    { t: 0.133, p: [] },
    { t: 0.2, p: [] },
    { t: 0.267, p: [] },
    { t: 0.333, p: [] },
    // hole: 0.4 .. 1.07 (person off-screen)
    { t: 1.133, p: [] },
    { t: 1.2, p: [] },
  ];
  check("t=0.2 -> idx 3", storedIndex(6, FPS, series) === 3, String(storedIndex(6, FPS, series)));
  check("t inside hole -> nearest kept frame (1.133 s)", storedIndex(32, FPS, series) === 6, String(storedIndex(32, FPS, series)));
  check("t=1.2 -> idx 7", storedIndex(36, FPS, series) === 7, String(storedIndex(36, FPS, series)));
}

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exitCode = 1;
