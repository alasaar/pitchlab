import { NextRequest, NextResponse } from "next/server";
import {
  engineAuthHeaders,
  endpointPath,
  gradioAuthFrom,
  gradioCall,
  gradioUpload,
  isHfSpaceEndpoint,
  proxyFetch,
  safeEndpoint,
  type GradioFileData,
  type ProxyResult,
} from "@/lib/server/engines";

type Ctx = { params: Promise<{ engine: string }> };

const MESH_ENGINES = ["advanced"] as const;
const MAX_MESH_BYTES = 24 * 1024 * 1024; // vertices/faces JSON cap

/** Map a Gradio queue result onto the mesh response (error + size gated). */
function meshFrom(call: ProxyResult) {
  const gateErr = (call.data as Record<string, unknown> | null)?.error;
  if (!call.ok || typeof call.data !== "object" || call.data === null || gateErr) {
    return NextResponse.json(
      {
        error: typeof gateErr === "string" ? gateErr : call.error ?? "engine pose failed",
        status: call.status || 502,
      },
      { status: 200 },
    );
  }
  const payload = JSON.stringify(call.data);
  if (payload.length > MAX_MESH_BYTES) {
    return NextResponse.json(
      { error: "mesh payload too large (cap ~10k vertices)", status: 413 },
      { status: 200 },
    );
  }
  return NextResponse.json(call.data, { status: 200 });
}

/**
 * POST /api/engines/advanced/pose — the mesh path into the unified Advanced
 * Engine Space. Body: {endpoint, frameImageDataUrl}. The server forwards to
 * the {endpoint}/pose queue API (Gradio) or FastAPI contract and returns
 * {vertices, faces, joints, source} for the 3D Lab renderer.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { engine } = await ctx.params;
    if (!(MESH_ENGINES as readonly string[]).includes(engine)) {
      return NextResponse.json({ error: "unknown engine", status: 404 }, { status: 404 });
    }
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json({ error: "JSON body required", status: 400 }, { status: 400 });
    }
    const endpoint = safeEndpoint(body.endpoint);
    if (!endpoint) {
      return NextResponse.json(
        { error: "a valid engine endpoint is required - connect it in Engine Hub", status: 400 },
        { status: 400 },
      );
    }
    const forwardBody: Record<string, unknown> = {};
    if (typeof body.frameImageDataUrl === "string" && body.frameImageDataUrl.startsWith("data:image/")) {
      forwardBody.image = body.frameImageDataUrl;
    } else if (Array.isArray(body.keypoints)) {
      forwardBody.keypoints = body.keypoints;
    } else {
      return NextResponse.json(
        { error: "frameImageDataUrl or keypoints is required", status: 400 },
        { status: 400 },
      );
    }
    if (body.meta && typeof body.meta === "object") forwardBody.meta = body.meta;

    // HuggingFace Spaces speak the Gradio queue API (`pose` endpoint, engine
    // token as the last argument). Falls back to the FastAPI JSON contract
    // when the Space predates the Gradio deploy (404).
    if (isHfSpaceEndpoint(endpoint)) {
      const { headers, engineToken } = gradioAuthFrom(req);
      const imageArg: GradioFileData | null =
        typeof forwardBody.image === "string"
          ? await (async () => {
              const dataUrl = forwardBody.image as string;
              const mime = /^data:(image\/[a-z+]+);/i.exec(dataUrl)?.[1] ?? "image/png";
              const b64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : "";
              if (!b64) return null;
              const bytes = new Uint8Array(Buffer.from(b64, "base64"));
              const ext = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
              const up = await gradioUpload(endpoint, new Blob([bytes]), `frame.${ext}`, {
                headers,
                timeoutMs: 60_000,
              });
              return up.ok && up.fileData ? up.fileData : null;
            })()
          : null;
      if (imageArg) {
        const call = await gradioCall(endpoint, "pose", [imageArg, engineToken], {
          headers,
          timeoutMs: 120_000,
        });
        if (call.status !== 404 && call.status !== 405) return meshFrom(call);
      }
    }

    const res = await proxyFetch(endpointPath(endpoint, "pose"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...engineAuthHeaders(req),
      },
      body: JSON.stringify(forwardBody),
      timeoutMs: 60_000,
    });

    if (!res.ok || typeof res.data !== "object" || res.data === null) {
      const errText =
        (res.data as Record<string, unknown> | null)?.error ??
        res.error ??
        (res.text ? res.text.slice(0, 300) : `engine responded ${res.status || "unreachable"}`);
      return NextResponse.json(
        { error: typeof errText === "string" ? errText : "engine pose failed", status: res.status || 502 },
        { status: 200 },
      );
    }

    const payload = JSON.stringify(res.data);
    if (payload.length > MAX_MESH_BYTES) {
      return NextResponse.json(
        { error: "mesh payload too large (cap ~10k vertices)", status: 413 },
        { status: 200 },
      );
    }
    return NextResponse.json(res.data, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "engine pose failed", status: 500 },
      { status: 500 },
    );
  }
}
