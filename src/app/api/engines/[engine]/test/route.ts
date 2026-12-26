import { NextRequest, NextResponse } from "next/server";
import {
  engineAuthHeaders,
  endpointPath,
  gradioAuthFrom,
  gradioInfo,
  isHfSpaceEndpoint,
  isRemoteEngine,
  proxyFetch,
  safeEndpoint,
} from "@/lib/server/engines";

type Ctx = { params: Promise<{ engine: string }> };

/**
 * POST /api/engines/[engine]/test — "Test connection" from the Engine Hub.
 * The browser sends {endpoint, token?} (tokens live in localStorage); the
 * server probes the endpoint and returns the health payload. The
 * Authorization header is forwarded verbatim and never logged.
 *
 * HuggingFace Space endpoints (*.hf.space) are probed via the Gradio queue
 * schema (GET /gradio_api/info); plain worker URLs use GET /health. A Space
 * that predates the Gradio deploy falls back to /health automatically.
 *
 * GET variant reads endpoint + token from the query / Authorization header.
 */
async function test(engine: string, endpointRaw: unknown, req: NextRequest) {
  if (!isRemoteEngine(engine)) {
    return NextResponse.json({ error: "unknown engine", status: 404 }, { status: 404 });
  }
  const endpoint = safeEndpoint(endpointRaw);
  if (!endpoint) {
    return NextResponse.json(
      { error: "a valid http(s) endpoint is required", status: 400 },
      { status: 400 },
    );
  }
  const started = Date.now();
  if (isHfSpaceEndpoint(endpoint)) {
    const { headers } = gradioAuthFrom(req);
    const info = await gradioInfo(endpoint, { headers });
    if (info.ok) {
      return NextResponse.json({
        ok: true,
        engine,
        latencyMs: Date.now() - started,
        health: {
          engine,
          pose_backend: null,
          vlm: false,
          raw: { transport: "gradio", apis: info.apis ?? [] },
        },
      });
    }
    if (info.status !== 404 && info.status !== 405) {
      return NextResponse.json(
        { ok: false, error: info.error ?? "Space probe failed", status: info.status || 502 },
        { status: 200 },
      );
    }
    // 404: an older Space without the Gradio app — try the worker contract.
  }
  const res = await proxyFetch(`${endpointPath(endpoint, "health")}`, {
    method: "GET",
    headers: {
      Accept: "application/json",
      ...engineAuthHeaders(req),
    },
    timeoutMs: 6000,
  });
  const latencyMs = Date.now() - started;
  if (!res.ok) {
    return NextResponse.json(
      { ok: false, error: res.error ?? `engine responded ${res.status || "unreachable"}`, status: res.status || 502 },
      { status: 200 },
    );
  }
  const health = (res.data ?? {}) as Record<string, unknown>;
  return NextResponse.json({
    ok: true,
    engine,
    latencyMs,
    health: {
      engine: typeof health.engine === "string" ? health.engine : engine,
      pose_backend: typeof health.pose_backend === "string" ? health.pose_backend : null,
      vlm: health.vlm === true,
      raw: health,
    },
  });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { engine } = await ctx.params;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return await test(engine, body.endpoint, req);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "engine test failed", status: 500 },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest, ctx: Ctx) {
  try {
    const { engine } = await ctx.params;
    return await test(engine, req.nextUrl.searchParams.get("endpoint"), req);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "engine test failed", status: 500 },
      { status: 500 },
    );
  }
}
