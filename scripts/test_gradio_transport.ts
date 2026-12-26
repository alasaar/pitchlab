/**
 * E2E test of the Gradio queue transport against a REAL gradio 6.33 server
 * running the generated pitchlab-engine app.py (see the bash session that
 * launched /tmp/spacetest/app.py with a stub pitchlab module).
 *
 * Run: npx -y tsx scripts/test_gradio_transport.ts
 */
import { openSync, readFileSync, writeFileSync } from "node:fs";
import { gradioCall, gradioInfo, gradioUpload } from "../src/lib/server/engines";

const BASE = "http://localhost:7860";
const GOOD = "engtok_abc123def456ghi789";
let passes = 0;
let failures = 0;

function check(name: string, cond: boolean, extra = "") {
  if (cond) {
    passes++;
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
}

async function main() {
  // 1. info probe
  const info = await gradioInfo(BASE);
  check("info: ok", info.ok, info.error ?? "");
  check("info: /analyze listed", (info.apis ?? []).includes("/analyze"), JSON.stringify(info.apis));
  check("info: /health listed", (info.apis ?? []).includes("/health"));

  // 2. upload
  const mp4 = readFileSync("/tmp/spacetest/fake.mp4");
  const up = await gradioUpload(BASE, new Blob([new Uint8Array(mp4)]), "fake.mp4");
  check("upload: ok", up.ok, up.error ?? "");
  check("upload: server path returned", typeof up.path === "string" && up.path.length > 0, JSON.stringify(up));

  // 3. gate: wrong token -> result carries the gate error
  const bad = await gradioCall(BASE, "analyze", [up.fileData, "wrong-token"], {});
  check(
    "gate: unauthorized payload",
    bad.ok === true && (bad.data as Record<string, unknown>)?.error === "unauthorized - pass this Space's ENGINE_TOKEN as the token argument",
    JSON.stringify(bad.data).slice(0, 200),
  );

  // 4. full analyze: stub engine -> map_report fusion (0.55*84 + 0.45*78 = 81)
  const good = await gradioCall(BASE, "analyze", [up.fileData, GOOD], {});
  const report = good.data as Record<string, unknown> | null;
  check("analyze: ok", good.ok, good.error ?? "");
  check("analyze: contact_frame", report?.contact_frame === 41, JSON.stringify(report?.contact_frame));
  check("analyze: fused score 81", report?.score === 81, JSON.stringify(report?.score));
  check("analyze: ball est=false", (report?.ball as Record<string, unknown>)?.est === false);

  // 5. health endpoint
  const health = await gradioCall(BASE, "health", [], {});
  check(
    "health: pitchlab engine",
    health.ok && (health.data as Record<string, unknown>)?.engine === "pitchlab",
    JSON.stringify(health.data),
  );

  // 6. unknown api -> 404 (the FastAPI fallback signal; gradio raw status is 500)
  const nope = await gradioCall(BASE, "does_not_exist", [up.fileData, GOOD], {});
  check("unknown api: 404 fallback signal", nope.status === 404, JSON.stringify(nope.status));

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

void main();
