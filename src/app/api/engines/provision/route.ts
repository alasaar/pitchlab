import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  hfCommitFiles,
  hfCreateSpace,
  hfGetRuntime,
  hfGetSpace,
  hfSetHardware,
  hfSetSecret,
  hfSetVariable,
  hfWhoami,
  isProGate,
  stageToState,
} from "@/lib/server/hf";
import {
  SPACE_DEFS,
  SPACE_ENGINE_IDS,
  SPACE_SDK,
  buildSpaceFiles,
  validSpaceName,
  spaceUrls,
  type SpaceEngineId,
} from "@/lib/space-defs";

/**
 * POST /api/engines/provision — one-click "make it real".
 *
 * Actions:
 *   {action: "whoami"}                              -> validates the HF token
 *   {action: "deploy", engine, hardware?, spaceName?, engineToken?}
 *                                                   -> creates/updates a public
 *                                                      token-gated Gradio Space
 *                                                      (free tier: ZeroGPU) with
 *                                                      the worker, secrets and
 *                                                      hardware, returns URLs
 *   {action: "status", repoId}                      -> build/runtime stage
 *
 * Security:
 * - The HF token comes from body.hfToken or the Authorization header, is used
 *   only against huggingface.co, and is NEVER logged, stored or echoed.
 * - Engine ids and Space names are validated against strict allow-lists.
 * - The generated engineToken is stored as a Space secret and returned to the
 *   browser (which keeps it in localStorage like every other engine token).
 */

const HF_TOKEN_MAX = 300;
const ENGINE_TOKEN_RE = /^[A-Za-z0-9_-]{8,200}$/;

function hfTokenFrom(body: Record<string, unknown>, req: NextRequest): string | null {
  const fromBody = typeof body.hfToken === "string" ? body.hfToken.trim() : "";
  if (fromBody) return fromBody.slice(0, HF_TOKEN_MAX);
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim().slice(0, HF_TOKEN_MAX) : null;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";
  const token = hfTokenFrom(body, req);

  if (!token) {
    return NextResponse.json({ error: "an HF token is required (Engine Hub keeps it in your browser)" }, { status: 400 });
  }

  try {
    if (action === "whoami") {
      const me = await hfWhoami(token);
      if (!me.ok || !me.data?.name) {
        return NextResponse.json({ ok: false, error: me.error ?? "invalid HF token" }, { status: 200 });
      }
      return NextResponse.json({
        ok: true,
        user: me.data.name,
        fullname: typeof me.data.fullname === "string" ? me.data.fullname : null,
        type: me.data.type ?? "user",
        isPro: me.data.isPro === true,
        canPay: me.data.canPay === true,
      });
    }

    if (action === "deploy") {
      const engine = String(body.engine ?? "") as SpaceEngineId;
      if (!SPACE_ENGINE_IDS.includes(engine)) {
        return NextResponse.json({ error: "unknown engine", status: 404 }, { status: 404 });
      }
      const def = SPACE_DEFS[engine];
      const spaceName = typeof body.spaceName === "string" && body.spaceName.trim()
        ? body.spaceName.trim()
        : def.spaceName;
      if (!validSpaceName(spaceName)) {
        return NextResponse.json({ error: "invalid Space name (letters, digits, - and _ only)" }, { status: 400 });
      }
      const hardware = typeof body.hardware === "string" && body.hardware ? body.hardware : def.defaultHardware;
      const engineTokenRaw = typeof body.engineToken === "string" ? body.engineToken.trim() : "";
      const engineToken = ENGINE_TOKEN_RE.test(engineTokenRaw) ? engineTokenRaw : null;
      if (!engineToken) {
        return NextResponse.json(
          { error: "a generated engine token is required (the browser creates one locally)" },
          { status: 400 },
        );
      }

      const me = await hfWhoami(token);
      if (!me.ok || !me.data?.name) {
        return NextResponse.json({ ok: false, error: me.error ?? "invalid HF token" }, { status: 200 });
      }
      const namespace = me.data.name;
      const repoId = `${namespace}/${spaceName}`;
      const urls = spaceUrls(repoId);
      const warnings: string[] = [];

      // 1. create the public Space with the Gradio SDK and the requested
      //    hardware AT CREATION — creating a Gradio Space that resolves to
      //    cpu-basic without PRO fails with HTTP 402, so the flavor must ride
      //    along on the create call (zero-a10g is the free-tier default).
      //    A 400 here can mean the flavor is not creatable for THIS account
      //    (e.g. ZeroGPU eligibility quirks) — recoverable: create on the
      //    account's default flavor and re-apply ours explicitly in step 5.
      let created = await hfCreateSpace(token, spaceName, {
        sdk: SPACE_SDK,
        hardware,
        isPrivate: false,
      });
      if (!created.ok && !created.exists && created.status === 400 && hardware) {
        const firstError = created.error ?? "";
        const retry = await hfCreateSpace(token, spaceName, {
          sdk: SPACE_SDK,
          isPrivate: false,
        });
        if (retry.ok || retry.exists) {
          created = retry;
          warnings.push(
            `HuggingFace refused the ${hardware} flavor at creation (${firstError}); the Space was created on your account's default flavor and ${hardware} is re-applied below if your account allows it.`,
          );
        } else {
          created = {
            ...retry,
            error: retry.error
              ? `${firstError} — retry without pinned hardware: ${retry.error}`
              : firstError,
          };
        }
      }
      if (!created.ok && !created.exists) {
        if (isProGate(created)) {
          // Surface BOTH the actionable guidance and HuggingFace's raw message:
          // eligibility failures (unverified email, account <30 days, 2-space
          // ZeroGPU limit) masquerade behind the same PRO error text.
          return NextResponse.json(
            {
              ok: false,
              needsPro: true,
              hardware,
              error:
                hardware === "zero-a10g"
                  ? "HuggingFace declined the ZeroGPU deploy. Free accounts must be in good standing: verified email AND older than 30 days, hosting at most 2 ZeroGPU Spaces. Delete an old ZeroGPU Space you no longer need, or subscribe to PRO (up to 10)."
                  : "HuggingFace now requires a PRO subscription for Gradio/Docker Spaces on cpu-basic. Pick the free ZeroGPU hardware instead (default), or subscribe at huggingface.co/pro.",
              raw: created.error ?? null,
            },
            { status: 200 },
          );
        }
        return NextResponse.json(
          { ok: false, error: created.error ?? "could not create the Space (check token write access)", raw: created.error ?? null },
          { status: 200 },
        );
      }
      if (created.exists) {
        // SDK is immutable on HF: an old Docker-SDK Space cannot be converted.
        const existing = await hfGetSpace(token, repoId);
        const sdk = existing.ok ? existing.data?.sdk : undefined;
        if (sdk && sdk !== SPACE_SDK) {
          return NextResponse.json(
            {
              ok: false,
              error:
                `This Space already exists with the ${sdk} SDK, and HuggingFace does not allow SDK changes. ` +
                `Open ${urls.settingsUrl} and delete it, then deploy again — the new Space is created as ${SPACE_SDK} on ZeroGPU.`,
            },
            { status: 200 },
          );
        }
      }

      // 2. read our own worker source + vendored engine files and commit the
      //    full Space file set (Hub commit API: NDJSON lines, base64 files —
      //    see hfCommitFiles)
      let workerContent: string;
      try {
        workerContent = await readFile(
          path.join(process.cwd(), "public", "engine", def.workerFile),
          "utf8",
        );
      } catch {
        return NextResponse.json(
          { error: `worker source ${def.workerFile} is missing from this app's public/engine folder` },
          { status: 500 },
        );
      }
      const vendor: Record<string, string> = {};
      for (const vf of def.vendorFiles ?? []) {
        try {
          vendor[vf] = await readFile(path.join(process.cwd(), "public", "engine", vf), "utf8");
        } catch {
          return NextResponse.json(
            { error: `vendored engine file ${vf} is missing from this app's public/engine folder` },
            { status: 500 },
          );
        }
      }
      const files = buildSpaceFiles(def, { workerContent, hardware, vendor });
      const committed = await hfCommitFiles(token, repoId, files, `PitchLab deploy: ${def.title} (${hardware})`);
      if (!committed.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: committed.error ?? "could not commit the Space files",
            raw: committed.error ?? null,
          },
          { status: 200 },
        );
      }

      // 3. secrets (HF token for gated downloads + the engine bearer token)
      for (const secret of def.secrets) {
        const value = secret.from === "hfToken" ? token : engineToken;
        const r = await hfSetSecret(token, repoId, secret.key, value);
        if (!r.ok) warnings.push(`secret ${secret.key} could not be set: ${r.error ?? r.status}`);
      }
      // 4. variables
      for (const variable of def.variables) {
        const r = await hfSetVariable(token, repoId, variable.key, variable.value);
        if (!r.ok) warnings.push(`variable ${variable.key} could not be set: ${r.error ?? r.status}`);
      }
      // 5. hardware — always (re)applied so redeploys onto an existing Space
      //    pick up the flavor; non-billable failures stay non-fatal.
      const hw = await hfSetHardware(token, repoId, hardware);
      if (!hw.ok) {
        if (isProGate(hw)) {
          warnings.push(
            hardware === "zero-a10g"
              ? "ZeroGPU could not be applied (account younger than 30 days, or the 2-Space free limit): the Space stays on its current hardware."
              : `hardware ${hardware} needs a PRO subscription or billing on HuggingFace - the Space keeps its current hardware.`,
          );
        } else {
          warnings.push(`hardware ${hardware} could not be applied: ${hw.error ?? hw.status}`);
        }
      }

      return NextResponse.json({
        ok: true,
        repoId,
        existed: created.exists === true,
        engine,
        hardware,
        transport: "gradio",
        warnings,
        urls,
      });
    }

    if (action === "status") {
      const repoId = String(body.repoId ?? "");
      if (!/^[a-zA-Z0-9-_]{1,96}\/[a-zA-Z0-9][a-zA-Z0-9-_]{0,95}$/.test(repoId)) {
        return NextResponse.json({ error: "invalid repoId" }, { status: 400 });
      }
      const rt = await hfGetRuntime(token, repoId);
      if (!rt.ok || !rt.data) {
        return NextResponse.json({ ok: false, error: rt.error ?? "could not read Space status" }, { status: 200 });
      }
      return NextResponse.json({
        ok: true,
        repoId,
        stage: rt.data.stage,
        state: stageToState(rt.data.stage),
        hardware: rt.data.hardware ?? null,
        urls: spaceUrls(repoId),
      });
    }

    return NextResponse.json({ error: "unknown action", status: 400 }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "provisioning failed" },
      { status: 500 },
    );
  }
}
