#!/usr/bin/env node
/**
 * End-to-end test for the PitchLab "make it real" run:
 *   1. Mock HuggingFace Hub API  (http://localhost:9599)
 *   2. Mock engine worker        (http://localhost:7870) speaking BOTH the
 *      plain FastAPI worker contract (/health, /segment) and the Gradio
 *      queue API (/gradio_api/info|upload|call/... + SSE) like a deployed
 *      ZeroGPU Space.
 *   3. Assertions against the real Next.js dev server (:3000, started with
 *      HF_API_BASE=http://localhost:9599 ENGINE_TEST_GRADIO_LOCAL=1) covering:
 *        - POST /api/engines/provision  whoami | deploy | status
 *          (Gradio SDK + hardware at create time, app.py generation, the
 *          402 PRO gate, the Docker-SDK mismatch guard)
 *        - the Gradio queue transport through the real proxy routes
 *          (upload + FileData args + SSE) and the FastAPI fallback
 *        - two-tier header forwarding (Authorization HF token + X-Engine-Token)
 *        - allow-lists and the no-token / bad-token paths
 *        - the HF token never appears in any response body
 *
 * Usage (from the pitchlab-web repo root):
 *   node scripts/test_provision.mjs --mock     # start the mocks, keep running
 *   node scripts/test_provision.mjs --test     # run assertions (mocks must be up)
 *   node scripts/test_provision.mjs            # start mocks + run tests + report
 */
import http from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const MOCK_HF_PORT = 9599;
const MOCK_WORKER_PORT = 7870;
const APP = "http://localhost:3000";
const GOOD_TOKEN = "hf_mock_good_token_1234567890";
const ENGINE_TOKEN = "engtok_abc123def456ghi789";

const args = new Set(process.argv.slice(2));
let failures = 0;
let passes = 0;

function check(name, cond, extra = "") {
  if (cond) {
    passes++;
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
}

/* ------------------------------------------------------------------ */
/* Mock HuggingFace API                                                */
/* ------------------------------------------------------------------ */
const hfSeen = {
  creates: [],
  commits: [],
  secrets: [],
  variables: [],
  hardware: [],
  runtimeCalls: 0,
  spaceInfo: [],
};
let runtimeStage = "BUILDING"; // flips to RUNNING after 2 runtime reads

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

/** Hub front-matter rule (the real one): a Space README's `emoji:` must
 *  match /\p{Extended_Pictographic}/u — a REAL emoji character. The Hub
 *  validates this when a commit lands a README.md and answers 400 with a
 *  Zod-shaped body; our deploy died on exactly that when the generated
 *  front-matter said `emoji: soccer` (a word, not an emoji). The mock
 *  enforces the same rule so a regression cannot pass this suite. */
const EMOJI_PATTERN = /\p{Extended_Pictographic}/u;

function readmeEmoji(readme) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readme);
  if (!fm) return null;
  const em = /^emoji:[ \t]*(.+)$/m.exec(fm[1]);
  return em ? em[1].trim() : null;
}

/** Returns HF's Zod-shaped 400 payload when the README breaks the emoji
 *  rule, null when the commit is fine. */
function validateSpaceReadme(files) {
  const readme = (files ?? []).find((f) => f.path === "README.md");
  if (!readme) return null; // no README in the commit -> nothing to validate
  const emoji = readmeEmoji(readme.content);
  if (emoji !== null && !EMOJI_PATTERN.test(emoji)) {
    return {
      httpStatusCode: 400,
      errors: [
        {
          message: '"emoji" fails to match the required pattern: /\\p{Extended_Pictographic}/u',
          path: ["emoji"],
        },
      ],
      warnings: [],
    };
  }
  return null;
}

const mockHf = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${MOCK_HF_PORT}`);
  const path = url.pathname;
  const auth = req.headers.authorization ?? "";
  if (auth !== `Bearer ${GOOD_TOKEN}`) {
    return json(res, 401, { error: "Invalid credentials." });
  }
  const raw = req.method === "POST" ? await readBody(req) : Buffer.alloc(0);
  const parseJson = () => {
    try {
      return JSON.parse(raw.toString("utf8") || "{}");
    } catch {
      return null;
    }
  };

  if (path === "/api/whoami-v2") {
    return json(res, 200, {
      name: "tester",
      fullname: "Test User",
      type: "user",
      isPro: false,
      canPay: false,
      auth: { accessToken: { role: "write" } },
    });
  }
  if (path === "/api/repos/create") {
    const body = parseJson();
    hfSeen.creates.push(body);
    // Free-account policy (Dec 2026): cpu-basic Gradio/Docker -> 402 PRO gate.
    if (body.hardware === "cpu-basic") {
      return json(res, 402, {
        error:
          "Static Spaces are free for everyone, but hosting Gradio and Docker Spaces on free cpu-basic requires a PRO subscription. Subscribe at https://huggingface.co/pro",
      });
    }
    // 400 with a PLAIN-TEXT body (no {error:...}) — mirrors real HF answers on
    // bad requests; the app must surface the reason, not "responded 400".
    if (body.name === "plain-400") {
      const msg = "Invalid request body.";
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(msg) });
      return res.end(msg);
    }
    // 400 when a hardware flavor rides along on create — the app should retry
    // without it and re-apply the flavor via the /hardware endpoint.
    if (body.name === "flavor-reject" && body.hardware) {
      return json(res, 400, { error: `flavor '${body.hardware}' is not creatable for this account` });
    }
    if (body.name === "exists") return json(res, 409, { error: "You already created this repo" });
    if (body.name === "docker-old") return json(res, 409, { error: "You already created this repo" });
    return json(res, 200, { repo_url: `https://huggingface.co/spaces/tester/${body.name}` });
  }
  const m = path.match(/^\/api\/spaces\/([^/]+)\/([^/]+)\/commit\/main$/);
  if (m && req.method === "POST") {
    // Official Hub commit protocol (huggingface_hub _commit_api): NDJSON lines,
    // Content-Type application/x-ndjson, every file base64-encoded. Anything
    // else is a protocol violation the mock rejects like the real Hub does.
    const ctype = String(req.headers["content-type"] ?? "").toLowerCase();
    if (!ctype.includes("application/x-ndjson")) {
      const msg = "Invalid Content-Type for commit endpoint; expected application/x-ndjson.";
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(msg) });
      return res.end(msg);
    }
    let header = null;
    const files = [];
    for (const line of raw.toString("utf8").split("\n")) {
      if (!line.trim()) continue;
      const rec = JSON.parse(line);
      if (rec.key === "header") header = rec.value;
      else if (rec.key === "file") {
        if (rec.value.encoding !== "base64") {
          const msg = "file entries must be base64-encoded";
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(msg) });
          return res.end(msg);
        }
        files.push({
          path: rec.value.path,
          encoding: rec.value.encoding,
          content: Buffer.from(rec.value.content, "base64").toString("utf8"),
        });
      }
    }
    // Same front-matter validation the real Hub runs on committed READMEs.
    const invalid = validateSpaceReadme(files);
    if (invalid) return json(res, 400, invalid);
    // Force the Hub's Zod-shaped validation 400 on demand (the exact body
    // real HF answered the `emoji: soccer` deploys with) so the suite covers
    // how the app surfaces it.
    if (decodeURIComponent(m[2]) === "emoji-reject") {
      return json(res, 400, {
        httpStatusCode: 400,
        errors: [
          {
            message: '"emoji" fails to match the required pattern: /\\p{Extended_Pictographic}/u',
            path: ["emoji"],
          },
        ],
        warnings: [],
      });
    }
    hfSeen.commits.push({ ns: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]), header, files });
    return json(res, 200, { commitUrl: "https://huggingface.co/commit/abc", commitOid: "abc123" });
  }
  const sec = path.match(/^\/api\/spaces\/([^/]+)\/([^/]+)\/(secrets|variables|hardware)$/);
  if (sec) {
    const [, ns, name, kind] = sec;
    const body = parseJson();
    const rec = { ns: decodeURIComponent(ns), name: decodeURIComponent(name), body };
    if (kind === "secrets") {
      hfSeen.secrets.push(rec);
      return json(res, 200, { ok: true });
    }
    if (kind === "variables") {
      hfSeen.variables.push(rec);
      return json(res, 200, { ok: true });
    }
    if (kind === "hardware") {
      hfSeen.hardware.push(rec);
      return json(res, 200, { flavor: body.flavor });
    }
  }
  const info = path.match(/^\/api\/spaces\/([^/]+)\/([^/]+)$/);
  if (info && req.method === "GET") {
    hfSeen.spaceInfo.push({ ns: decodeURIComponent(info[1]), name: decodeURIComponent(info[2]) });
    // an old Docker-SDK Space cannot be converted to gradio
    if (info[2] === "docker-old") return json(res, 200, { sdk: "docker", private: true });
    return json(res, 200, { sdk: "gradio", private: false });
  }
  const rt = path.match(/^\/api\/spaces\/([^/]+)\/([^/]+)\/runtime$/);
  if (rt && req.method === "GET") {
    hfSeen.runtimeCalls++;
    if (hfSeen.runtimeCalls >= 3) runtimeStage = "RUNNING";
    return json(res, 200, { stage: runtimeStage, hardware: { flavor: "zero-a10g" } });
  }
  return json(res, 404, { error: "not found" });
});

/* ------------------------------------------------------------------ */
/* Mock engine worker: FastAPI contract + Gradio queue API             */
/* ------------------------------------------------------------------ */
/** COCO-style uncompressed RLE: filled rect x[x0,x1) y[y0,y1) in a w*h mask. */
function synthRle(x0, x1, y0, y1, w = 96, h = 54) {
  const counts = [y0 * w + x0, x1 - x0];
  for (let y = y0 + 1; y < y1; y++) {
    counts.push((w - x1) + x0);
    counts.push(x1 - x0);
  }
  return JSON.stringify({ size: [h, w], counts });
}

const GATE_ERROR = "unauthorized - pass this Space's ENGINE_TOKEN as the token argument";
const workerSeen = {
  segment: 0,
  authHeaders: [],
  gradio: { uploads: 0, calls: [], authHeaders: [], bytes: 0 },
};

function synthFrames(ts) {
  const frames = ts.map((t, i) => ({
    t,
    player_bbox: [0.28 + 0.03 * Math.sin(i / 4), 0.22, 0.34, 0.62],
    ball: { x: 0.42 + 0.08 * Math.sin(i / 5 + 1), y: 0.68 - 0.06 * Math.cos(i / 5), r: 0.018 },
    mask_rle: synthRle(30 + (i % 5), 64 + (i % 5), 16, 40),
  }));
  return { frames, ball_track: frames.map((f) => ({ t: f.t, x: f.ball.x, y: f.ball.y })) };
}

const fakeRawReport = {
  contact_frame: 41,
  kicker: "right",
  phases: { approach: [0, 18], plant: [19, 29], backswing: [20, 39], follow: [43, 59] },
  metrics: [
    { id: "approach", value: 38.2 },
    { id: "plant", value: 12.0 },
    { id: "backswing", value: 96.0 },
    { id: "kneevel", value: 1180.0 },
    { id: "ankle", value: 42.0 },
    { id: "follow", value: 18.0 },
  ],
  biomech_score: 78,
  ball: { speed_kmh: 96.4, launch_deg: 14, est: false },
  vision: { narration_en: "Clean strike.", technique_score: 84, mistakes: [] },
  meta: { fps: 30, w: 540, h: 960, n: 63 },
};

const fakeMesh = {
  vertices: Array.from({ length: 30 }, (_, i) => [i * 0.01, 0.02, 0.03]),
  faces: [
    [0, 1, 2],
    [3, 4, 5],
  ],
  joints: [[0, 0, 0]],
  source: "sam3d", // the real worker tags the SAM 3D Body / MHR mesh
};

mkdirSync("/tmp/mockspace", { recursive: true });
const queueResults = new Map();
let eventId = 0;

const mockWorker = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${MOCK_WORKER_PORT}`);
  const path = url.pathname;

  /* ---------------- Gradio queue API (deployed-Space transport) ---------------- */
  if (path === "/gradio_api/info") {
    return json(res, 200, {
      named_endpoints: { "/segment": {}, "/analyze": {}, "/pose": {}, "/health": {} },
    });
  }
  if (path === "/gradio_api/upload" && req.method === "POST") {
    const raw = await readBody(req);
    const nameMatch = /filename="([^"]+)"/.exec(raw.toString("latin1"));
    const filename = nameMatch ? nameMatch[1] : "upload.bin";
    if (filename === "fallback.mp4") {
      // simulate a Space predating the Gradio deploy -> transport falls back
      return json(res, 404, { error: "not found" });
    }
    const saved = `/tmp/mockspace/${++eventId}-${filename}`;
    writeFileSync(saved, raw);
    workerSeen.gradio.uploads++;
    workerSeen.gradio.bytes = raw.length;
    return json(res, 200, [saved]);
  }
  const callM = path.match(/^\/gradio_api\/call\/([a-z_]+)$/);
  if (callM && req.method === "POST") {
    const api = callM[1];
    const body = JSON.parse((await readBody(req)) || "{}");
    const data = Array.isArray(body.data) ? body.data : [];
    workerSeen.gradio.calls.push({ api, data });
    workerSeen.gradio.authHeaders.push({
      auth: req.headers.authorization ?? "",
      xet: req.headers["x-engine-token"] ?? "",
    });
    const token = typeof data.at(-1) === "string" ? data.at(-1) : "";
    let result;
    if (token !== ENGINE_TOKEN) {
      result = { error: GATE_ERROR };
    } else if (api === "segment") {
      const tsRaw = typeof data[1] === "string" && data[1] ? data[1] : "[0]";
      result = synthFrames(JSON.parse(tsRaw));
    } else if (api === "analyze") {
      result = fakeRawReport;
    } else if (api === "pose") {
      result = fakeMesh;
    } else if (api === "health") {
      result = { ok: true, engine: "advanced", models: { segment: { repo: "facebook/sam3" }, pose: { repo: "facebook/sam-3d-body-dinov3" } }, loaded: true };
    } else {
      return json(res, 500, "Internal Server Error"); // gradio's unknown-api answer
    }
    const id = `evt-${++eventId}`;
    queueResults.set(id, result);
    return json(res, 200, { event_id: id });
  }
  const evM = path.match(/^\/gradio_api\/call\/([a-z_]+)\/(.+)$/);
  if (evM && req.method === "GET") {
    const result = queueResults.get(evM[2]);
    if (result === undefined) return json(res, 404, { error: "unknown event" });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("event: heartbeat\ndata: null\n\n");
    res.write(`event: complete\ndata: ${JSON.stringify([result])}\n\n`);
    return res.end();
  }

  /* ---------------- plain FastAPI worker contract (self-hosted + fallback) ---------------- */
  const body = req.method === "POST" ? await readBody(req) : Buffer.alloc(0);
  workerSeen.authHeaders.push({ auth: req.headers.authorization ?? "", xet: req.headers["x-engine-token"] ?? "" });
  if (path === "/health") {
    return json(res, 200, { ok: true, engine: "advanced", models: { segment: { repo: "facebook/sam3" }, pose: { repo: "facebook/sam-3d-body-dinov3" } }, loaded: true });
  }
  if (path === "/segment" && req.method === "POST") {
    if (ENGINE_TOKEN && req.headers["x-engine-token"] !== ENGINE_TOKEN && req.headers.authorization !== `Bearer ${ENGINE_TOKEN}`) {
      return json(res, 401, { error: "unauthorized" });
    }
    workerSeen.segment++;
    const hasFile = body.includes("video") && body.length > 500;
    if (!hasFile) return json(res, 400, { error: "no video" });
    const tsMatch = body.toString("latin1").match(/name="timestamps"\r\n\r\n(\[[^\]]*\])/);
    const ts = tsMatch ? JSON.parse(tsMatch[1]) : [0];
    return json(res, 200, synthFrames(ts));
  }
  return json(res, 404, { error: "not found" });
});

/* ------------------------------------------------------------------ */
/* Assertions                                                          */
/* ------------------------------------------------------------------ */
async function post(path, body, headers = {}) {
  const res = await fetch(`${APP}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, text };
}

async function waitApp() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${APP}/api/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function runTests() {
  console.log("\n=== provision route ===");
  if (!(await waitApp())) {
    check("dev server reachable on :3000", false);
    return;
  }

  // whoami - good token (+ isPro/canPay passthrough)
  let r = await post("/api/engines/provision", { action: "whoami", hfToken: GOOD_TOKEN });
  check("whoami ok + user", r.data?.ok === true && r.data?.user === "tester", JSON.stringify(r.data));
  check("whoami isPro/canPay passthrough", r.data?.isPro === false && r.data?.canPay === false);

  // whoami - bad token (mock 401 -> sanitized error)
  r = await post("/api/engines/provision", { action: "whoami", hfToken: "hf_wrong_token" });
  check("whoami bad token -> ok:false + error", r.data?.ok === false && typeof r.data?.error === "string");

  // no token at all
  r = await post("/api/engines/provision", { action: "whoami" });
  check("no token -> 400", r.status === 400, `status ${r.status}`);

  // unknown action + unknown engine
  r = await post("/api/engines/provision", { action: "nope", hfToken: GOOD_TOKEN });
  check("unknown action -> 400", r.status === 400);
  r = await post("/api/engines/provision", { action: "deploy", engine: "mediapipe", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN });
  check("unknown engine -> 404", r.status === 404);
  r = await post("/api/engines/provision", { action: "deploy", engine: "sam3", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN });
  check("retired engine id (sam3) -> 404 allow-list", r.status === 404);
  r = await post("/api/engines/provision", { action: "deploy", engine: "smplx", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN });
  check("retired engine id (smplx) -> 404 allow-list", r.status === 404);

  // deploy the unified advanced engine (zero-a10g default)
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN });
  const dep = r.data;
  check("deploy advanced ok", dep?.ok === true, JSON.stringify(dep));
  check("deploy repoId", dep?.repoId === "tester/pitchlab-advanced");
  check("deploy appUrl", dep?.urls?.appUrl === "https://tester-pitchlab-advanced.hf.space");
  check("deploy reports gradio transport", dep?.transport === "gradio");
  check("deploy hardware zero-a10g", dep?.hardware === "zero-a10g");

  // what the mock saw: create carries sdk + visibility + hardware (Hub API shape)
  const create0 = hfSeen.creates[0];
  check(
    "create: public gradio space + zero-a10g at create time",
    create0?.type === "space" && create0?.sdk === "gradio" && create0?.visibility === "public" && create0?.private === undefined && create0?.hardware === "zero-a10g",
    JSON.stringify(create0),
  );
  const commit = hfSeen.commits[0];
  check("commit: to tester/pitchlab-advanced", commit?.ns === "tester" && commit?.name === "pitchlab-advanced");
  check("commit: NDJSON header line carries the summary", (commit?.header?.summary ?? "").startsWith("PitchLab deploy:"), JSON.stringify(commit?.header));
  const paths = (commit?.files ?? []).map((f) => f.path).sort().join(",");
  check("commit: README + app.py + requirements + worker (no Dockerfile)", paths === "README.md,advanced_worker.py,app.py,requirements.txt", paths);
  const appPy = (commit?.files ?? []).find((f) => f.path === "app.py")?.content ?? "";
  check("app.py: imports the worker", appPy.includes("import advanced_worker as worker"));
  check("app.py: BOTH queue endpoints registered (segment + pose)", appPy.includes('api_name="segment"') && appPy.includes('api_name="pose"') && appPy.includes('api_name="health"'));
  check("app.py: ZeroGPU decorator + shim", appPy.includes("@_GPU") && appPy.includes("import spaces"));
  check("app.py: token gate", appPy.includes("ENGINE_TOKEN") && appPy.includes("_gate"));
  check("app.py: launch on 7860", appPy.includes("server_port=7860"));
  const reqs = (commit?.files ?? []).find((f) => f.path === "requirements.txt")?.content ?? "";
  check(
    "requirements: gradio pin + torch + spaces + sam3 git dep + setuptools (pkg_resources for sam3) (no cpu index on zero-a10g)",
    reqs.includes("gradio==6.33.0") && reqs.includes("torch") && reqs.includes("spaces") && reqs.includes("setuptools") && reqs.includes("git+https://github.com/facebookresearch/sam3.git") && !reqs.includes("whl/cpu"),
    reqs,
  );
  const readme = (commit?.files ?? []).find((f) => f.path === "README.md")?.content ?? "";
  check("README: gradio front-matter + python 3.12 (sam3 needs 3.12+)", readme.includes("sdk: gradio") && readme.includes("sdk_version: 6.33.0") && readme.includes('python_version: "3.12"'));
  const emojiVal = readmeEmoji(readme);
  check(
    "README: emoji is a real emoji char (Hub /\\p{Extended_Pictographic}/u rule)",
    emojiVal !== null && EMOJI_PATTERN.test(emojiVal),
    `emoji: ${JSON.stringify(emojiVal)}`,
  );
  const badFm = validateSpaceReadme([{ path: "README.md", content: "---\nemoji: soccer\ncolorFrom: green\n---\n# x\n" }]);
  const goodFm = validateSpaceReadme(commit?.files ?? []);
  check(
    "mock Hub: front-matter validation mirrors HF (soccer -> Zod 400, committed README -> pass)",
    badFm?.httpStatusCode === 400 && badFm.errors?.[0]?.path?.[0] === "emoji" && goodFm === null,
    JSON.stringify(badFm),
  );
  const workerCommitted = (commit?.files ?? []).find((f) => f.path === "advanced_worker.py")?.content ?? "";
  const workerOnDisk = await readFile("public/engine/advanced_worker.py", "utf8");
  check("worker committed verbatim from public/engine", workerCommitted === workerOnDisk);
  const secrets = hfSeen.secrets.map((s) => `${s.body.key}`);
  check("secrets: HF_TOKEN + ENGINE_TOKEN", secrets.includes("HF_TOKEN") && secrets.includes("ENGINE_TOKEN"), secrets.join(","));
  const hfSecret = hfSeen.secrets.find((s) => s.body.key === "HF_TOKEN");
  check("secret HF_TOKEN carries the hf token", hfSecret?.body?.value === GOOD_TOKEN);
  check("hardware applied after commit (zero-a10g)", hfSeen.hardware[0]?.body?.flavor === "zero-a10g");

  // redeploy advanced with explicit t4-small hardware (hardware rides along)
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN, hardware: "t4-small" });
  check("redeploy advanced (t4-small) ok", r.data?.ok === true && r.data?.repoId === "tester/pitchlab-advanced");
  check("create: t4-small rides along", hfSeen.creates.at(-1)?.hardware === "t4-small");
  const reqs2 = (hfSeen.commits[1]?.files ?? []).find((f) => f.path === "requirements.txt")?.content ?? "";
  check("requirements: plain torch on gpu flavor", reqs2.includes("torch") && !reqs2.includes("whl/cpu"));

  // deploy pitchlab-engine: no HF_TOKEN secret (not gated), VLM variable,
  // the VENDORED engine committed, apt packages for opencv, GPU-wrapped analyze
  r = await post("/api/engines/provision", { action: "deploy", engine: "pitchlab-engine", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN });
  check("deploy pitchlab-engine ok", r.data?.ok === true);
  check("pitchlab-engine: no HF_TOKEN secret", !hfSeen.secrets.some((s) => s.name === "pitchlab-engine" && s.body.key === "HF_TOKEN"));
  check("pitchlab-engine: PITCHLAB_VLM=0 variable", hfSeen.variables.some((v) => v.name === "pitchlab-engine" && v.body.key === "PITCHLAB_VLM" && v.body.value === "0"));
  check("pitchlab-engine: PITCHLAB_NO_MEDIA=1 variable", hfSeen.variables.some((v) => v.name === "pitchlab-engine" && v.body.key === "PITCHLAB_NO_MEDIA" && v.body.value === "1"));
  {
    const ple = hfSeen.commits.find((c) => c.name === "pitchlab-engine");
    const paths = (ple?.files ?? []).map((f) => f.path).sort().join(",");
    check(
      "pitchlab-engine commit: README + app.py + requirements + packages.txt + engine_server + VENDORED pitchlab.py",
      paths === "README.md,app.py,engine_server.py,packages.txt,pitchlab.py,requirements.txt",
      paths,
    );
    const pleReqs = (ple?.files ?? []).find((f) => f.path === "requirements.txt")?.content ?? "";
    const reqLines = pleReqs.split("\n").map((l) => l.trim());
    check(
      "pitchlab-engine requirements: ultralytics + rtmlib + onnxruntime, NO bare `pitchlab` pip dep (the deploy-killing bug)",
      reqLines.includes("ultralytics") && reqLines.includes("rtmlib") && reqLines.includes("onnxruntime") && !reqLines.includes("pitchlab") && !reqLines.includes("opencv-python-headless"),
      pleReqs,
    );
    const pkgs = (ple?.files ?? []).find((f) => f.path === "packages.txt")?.content ?? "";
    check("pitchlab-engine packages.txt: libgl1 + libglib2.0-0 (opencv import deps)", pkgs.includes("libgl1") && pkgs.includes("libglib2.0-0"), pkgs);
    const pleApp = (ple?.files ?? []).find((f) => f.path === "app.py")?.content ?? "";
    check(
      "pitchlab-engine app.py: GPU-wrapped analyze maps the report (map_report inside _gpu_analyze)",
      pleApp.includes("@_GPU") && pleApp.includes("def _gpu_analyze") && pleApp.includes("worker.map_report(worker.run_engine(video))") && pleApp.includes('api_name="analyze"'),
    );
    const vendored = (ple?.files ?? []).find((f) => f.path === "pitchlab.py")?.content ?? "";
    const vendoredOnDisk = await readFile("public/engine/pitchlab.py", "utf8");
    check("pitchlab.py committed VERBATIM from public/engine (vendored engine)", vendored === vendoredOnDisk && vendored.includes("def run_clip"));
    check("vendored engine honors PITCHLAB_NO_MEDIA (render skip patch)", vendored.includes("PITCHLAB_NO_MEDIA"));
  }

  // PRO gate: cpu-basic on a free account -> structured needsPro error
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN, hardware: "cpu-basic", spaceName: "pro-gated" });
  check("cpu-basic 402 -> needsPro", r.data?.ok === false && r.data?.needsPro === true, JSON.stringify(r.data));
  check("cpu-basic 402 -> friendly ZeroGPU advice", typeof r.data?.error === "string" && r.data.error.includes("ZeroGPU"));
  check("cpu-basic 402 -> raw HF message surfaced", typeof r.data?.raw === "string" && r.data.raw.length > 0);

  // SDK mismatch: an existing Docker-SDK Space cannot be converted
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN, spaceName: "docker-old" });
  check("docker-SDK Space -> delete-and-redeploy error", r.data?.ok === false && typeof r.data?.error === "string" && r.data.error.includes("does not allow SDK changes"), JSON.stringify(r.data));

  // 400 answered with a PLAIN-TEXT body: HF's real reason must surface
  // (regression for the body-less "HuggingFace responded 400" deploy failure)
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN, spaceName: "plain-400" });
  check(
    "plain-text 400 -> HF's message surfaced",
    r.data?.ok === false && typeof r.data?.error === "string" && r.data.error.includes("Invalid request body."),
    JSON.stringify(r.data),
  );

  // 400 with the Hub's Zod-shaped validation body — the EXACT shape real HF
  // answered the `emoji: soccer` deploys with: the per-field message must
  // surface next to the Deploy button, not a bare status code or raw JSON dump
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN, spaceName: "emoji-reject" });
  check(
    "zod 400 (emoji) -> HF's pattern message surfaced",
    r.data?.ok === false && typeof r.data?.error === "string" && r.data.error.includes("fails to match the required pattern"),
    JSON.stringify(r.data),
  );

  // 400 because the flavor is not creatable for the account: the deploy must
  // recover by re-creating without pinned hardware and re-applying it after
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN, spaceName: "flavor-reject" });
  check("create 400 (flavor) -> recovered via retry", r.data?.ok === true && r.data?.repoId === "tester/flavor-reject", JSON.stringify(r.data));
  check(
    "flavor retry -> warning explains the fallback",
    Array.isArray(r.data?.warnings) && r.data.warnings.some((w) => String(w).includes("refused the zero-a10g flavor")),
    JSON.stringify(r.data?.warnings),
  );
  const frCreates = hfSeen.creates.filter((c) => c?.name === "flavor-reject");
  check(
    "flavor retry: first create pins hardware, retry drops it",
    frCreates.length === 2 && frCreates[0]?.hardware === "zero-a10g" && frCreates[1]?.hardware === undefined,
    JSON.stringify(frCreates),
  );
  check(
    "flavor retry: hardware re-applied via /hardware endpoint",
    hfSeen.hardware.some((h) => h.name === "flavor-reject" && h.body?.flavor === "zero-a10g"),
    JSON.stringify(hfSeen.hardware.at(-1)),
  );

  // bad space name / missing engine token
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN, engineToken: ENGINE_TOKEN, spaceName: "bad name!" });
  check("invalid space name -> 400", r.status === 400);
  r = await post("/api/engines/provision", { action: "deploy", engine: "advanced", hfToken: GOOD_TOKEN });
  check("missing engineToken -> 400", r.status === 400);

  // status: building then running
  r = await post("/api/engines/provision", { action: "status", repoId: "tester/pitchlab-advanced", hfToken: GOOD_TOKEN });
  check("status building first", r.data?.state === "building", JSON.stringify(r.data));
  await post("/api/engines/provision", { action: "status", repoId: "tester/pitchlab-advanced", hfToken: GOOD_TOKEN });
  r = await post("/api/engines/provision", { action: "status", repoId: "tester/pitchlab-advanced", hfToken: GOOD_TOKEN });
  check("status flips to running", r.data?.state === "running");
  r = await post("/api/engines/provision", { action: "status", repoId: "../evil", hfToken: GOOD_TOKEN });
  check("bad repoId -> 400", r.status === 400);

  console.log("\n=== engine proxy routes (Gradio queue transport) ===");
  const SPACE = `http://localhost:${MOCK_WORKER_PORT}`; // + ENGINE_TEST_GRADIO_LOCAL=1 on the app

  // test route: gradio info probe for Space endpoints
  r = await post(`/api/engines/advanced/test`, { endpoint: SPACE }, { "X-Engine-Token": ENGINE_TOKEN, Authorization: `Bearer ${GOOD_TOKEN}` });
  check("advanced test connection via gradio info", r.data?.ok === true, JSON.stringify(r.data));
  check("test reports gradio transport + apis", r.data?.health?.raw?.transport === "gradio" && (r.data?.health?.raw?.apis ?? []).includes("/segment"), JSON.stringify(r.data?.health?.raw));

  // multipart /segment through the queue transport (upload + FileData + SSE)
  const fd = new FormData();
  fd.append("endpoint", SPACE);
  fd.append("path", "/segment");
  fd.append("timestamps", JSON.stringify([0, 0.1]));
  fd.append("video", new Blob([new Uint8Array(2048).fill(7)], { type: "video/mp4" }), "kick.mp4");
  let segRes = await fetch(`${APP}/api/engines/advanced/call`, {
    method: "POST",
    headers: { "X-Engine-Token": ENGINE_TOKEN, Authorization: `Bearer ${GOOD_TOKEN}` },
    body: fd,
  });
  let seg = await segRes.json();
  check("segment via gradio queue ok", Array.isArray(seg?.frames) && seg.frames.length === 2, JSON.stringify(seg).slice(0, 200));
  check("ball_track via gradio queue", Array.isArray(seg?.ball_track) && seg.ball_track.length === 2);
  check("synthetic mask RLE parses + has size/counts", (() => {
    try {
      const parsed = JSON.parse(seg.frames[0].mask_rle);
      return Array.isArray(parsed.size) && Array.isArray(parsed.counts) && parsed.counts.length > 1;
    } catch {
      return false;
    }
  })());
  check("space saw the upload", workerSeen.gradio.uploads === 1 && workerSeen.gradio.bytes > 500);
  const segCall = workerSeen.gradio.calls.find((c) => c.api === "segment");
  check("queue args: FileData + timestamps + engine token", !!segCall && typeof segCall.data[0] === "object" && segCall.data[0]?.meta?._type === "gradio.FileData" && typeof segCall.data[1] === "string" && segCall.data[2] === ENGINE_TOKEN, JSON.stringify(segCall?.data?.slice?.(1)));
  check("queue call carried the HF token for quota attribution", workerSeen.gradio.authHeaders.at(-1)?.auth === `Bearer ${GOOD_TOKEN}`);

  // unauthorized segmentation through the queue (missing engine token)
  const fd2 = new FormData();
  fd2.append("endpoint", SPACE);
  fd2.append("path", "/segment");
  fd2.append("video", new Blob([new Uint8Array(2048).fill(7)], { type: "video/mp4" }), "kick.mp4");
  segRes = await fetch(`${APP}/api/engines/advanced/call`, { method: "POST", body: fd2 });
  seg = await segRes.json();
  check("unauthorized queue segment -> gate error", typeof seg?.error === "string" && seg.error.includes("unauthorized"), JSON.stringify(seg).slice(0, 160));

  // FastAPI fallback: upload 404 (old Space) -> multipart passthrough still works
  const fd3 = new FormData();
  fd3.append("endpoint", SPACE);
  fd3.append("path", "/segment");
  fd3.append("timestamps", JSON.stringify([0, 0.1]));
  fd3.append("video", new Blob([new Uint8Array(2048).fill(7)], { type: "video/mp4" }), "fallback.mp4");
  segRes = await fetch(`${APP}/api/engines/advanced/call`, {
    method: "POST",
    headers: { "X-Engine-Token": ENGINE_TOKEN },
    body: fd3,
  });
  seg = await segRes.json();
  check("fallback to FastAPI /segment passthrough", Array.isArray(seg?.frames) && seg.frames.length === 2, JSON.stringify(seg).slice(0, 160));
  check("worker received the video bytes (FastAPI path)", workerSeen.segment === 1);

  // analyze through the queue transport (pitchlab-engine)
  const fdA = new FormData();
  fdA.append("endpoint", SPACE);
  fdA.append("video", new Blob([new Uint8Array(2048).fill(7)], { type: "video/mp4" }), "kick.mp4");
  const anaRes = await fetch(`${APP}/api/engines/pitchlab-engine/analyze`, {
    method: "POST",
    headers: { "X-Engine-Token": ENGINE_TOKEN, Authorization: `Bearer ${GOOD_TOKEN}` },
    body: fdA,
  });
  const ana = await anaRes.json();
  check("analyze via gradio queue -> mapped analysis", ana?.analysis && typeof ana.analysis === "object", JSON.stringify(ana).slice(0, 160));
  check("analyze: fused score present", typeof ana?.analysis?.score === "number" && ana.analysis.score > 0 && ana.analysis.score <= 100, JSON.stringify(ana?.analysis?.score));
  check("analyze: raw report passed through", ana?.report?.contact_frame === 41);

  // pose routes through the queue transport (advanced engine, SAM 3D Body stage)
  const pngB64 = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
  r = await post(`/api/engines/advanced/pose`, { endpoint: SPACE, frameImageDataUrl: `data:image/png;base64,${pngB64}` }, { "X-Engine-Token": ENGINE_TOKEN });
  check("advanced pose via gradio queue -> mesh", Array.isArray(r.data?.vertices), JSON.stringify(r.data).slice(0, 160));
  check("mesh carries source sam3d (SAM 3D Body / MHR)", r.data?.source === "sam3d");
  const poseCall = workerSeen.gradio.calls.find((c) => c.api === "pose");
  check("pose queue args: FileData image + engine token", !!poseCall && poseCall.data[0]?.meta?._type === "gradio.FileData" && poseCall.data[1] === ENGINE_TOKEN, JSON.stringify(poseCall?.data?.slice?.(1)));
  r = await post(`/api/engines/sam3d/pose`, { endpoint: SPACE, frameImageDataUrl: `data:image/png;base64,${pngB64}` }, { "X-Engine-Token": ENGINE_TOKEN });
  check("retired mesh engine id (sam3d) -> 404 allow-list", r.status === 404);

  console.log("\n=== token hygiene ===");
  const allResponses = JSON.stringify([dep, seg, ana]);
  check("HF token never echoed in responses", !allResponses.includes(GOOD_TOKEN));
}

/* ------------------------------------------------------------------ */
async function main() {
  if (args.has("--test")) {
    await runTests();
    return finish();
  }

  await new Promise((resolve) => mockHf.listen(MOCK_HF_PORT, resolve));
  await new Promise((resolve) => mockWorker.listen(MOCK_WORKER_PORT, resolve));
  console.log(`mock HF api on :${MOCK_HF_PORT}, mock engine worker on :${MOCK_WORKER_PORT}`);
  if (args.has("--mock")) {
    console.log("mocks running (keep mode) - Ctrl+C to stop");
    setInterval(() => {}, 60_000); // keep the process alive
    return;
  }
  await runTests();
  finish();
  mockHf.close();
  mockWorker.close();
}

function finish() {
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
