import { NextRequest, NextResponse } from "next/server";
import { mapEngineReport, type EngineReport } from "@/lib/engines-report";
import {
  engineAuthHeaders,
  endpointPath,
  gradioAuthFrom,
  gradioCall,
  gradioUpload,
  isHfSpaceEndpoint,
  proxyFetch,
  safeEndpoint,
} from "@/lib/server/engines";

type Ctx = { params: Promise<{ engine: string }> };

/**
 * POST /api/engines/pitchlab-engine/analyze — the "Full engine analysis" path.
 *
 * Receives multipart video (field "video") plus the configured endpoint
 * (form field "endpoint"; the browser keeps tokens in localStorage and sends
 * them as Authorization / X-Engine-Token headers). The server forwards the
 * video to {endpoint}/analyze with a 120 s timeout, maps the engine's report
 * JSON onto the PitchLab analysis fields (real ball data replaces estimates;
 * the VLM technique score fuses into the score via the 0.55/0.45 rule) and
 * returns {analysis}. Tokens are forwarded verbatim and never logged.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { engine } = await ctx.params;
    if (engine !== "pitchlab-engine") {
      return NextResponse.json({ error: "unknown engine", status: 404 }, { status: 404 });
    }
    const form = await req.formData().catch(() => null);
    if (!form) {
      return NextResponse.json(
        { error: "multipart/form-data with a video field is required", status: 400 },
        { status: 400 },
      );
    }
    const file = form.get("video");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "video file is required", status: 400 }, { status: 400 });
    }
    if (file.size > 120 * 1024 * 1024) {
      return NextResponse.json({ error: "video exceeds the 120 MB limit", status: 413 }, { status: 413 });
    }
    const endpoint = safeEndpoint(form.get("endpoint"));
    if (!endpoint) {
      return NextResponse.json(
        { error: "a valid engine endpoint is required - connect it in Engine Hub", status: 400 },
        { status: 400 },
      );
    }

    // HuggingFace Spaces speak the Gradio queue API: upload the clip, then
    // call the `analyze` endpoint. Falls back to the FastAPI multipart
    // contract when the Space does not expose the Gradio app (404).
    if (isHfSpaceEndpoint(endpoint)) {
      const { headers, engineToken } = gradioAuthFrom(req);
      const up = await gradioUpload(endpoint, file, file.name || "kick.mp4", {
        headers,
        timeoutMs: 120_000,
      });
      if (up.ok && up.fileData) {
        const call = await gradioCall(endpoint, "analyze", [up.fileData, engineToken], {
          headers,
          timeoutMs: 240_000,
        });
        if (call.status !== 404 && call.status !== 405) {
          const gateErr = (call.data as Record<string, unknown> | null)?.error;
          if (!call.ok || typeof call.data !== "object" || call.data === null || gateErr) {
            return NextResponse.json(
              {
                error:
                  typeof gateErr === "string"
                    ? gateErr
                    : call.error ?? "engine analyze failed",
                status: call.status || 502,
              },
              { status: 200 },
            );
          }
          const mapped = mapEngineReport(call.data as EngineReport);
          return NextResponse.json({ analysis: mapped, report: call.data });
        }
      }
    }

    // forward the exact bytes to the engine
    const fwd = new FormData();
    fwd.append("video", file, file.name || "kick.mp4");
    const res = await proxyFetch(endpointPath(endpoint, "analyze"), {
      method: "POST",
      headers: engineAuthHeaders(req),
      body: fwd,
      timeoutMs: 120_000,
    });

    if (!res.ok || typeof res.data !== "object" || res.data === null) {
      const errText =
        (res.data as Record<string, unknown> | null)?.error ??
        res.error ??
        (res.text ? res.text.slice(0, 300) : `engine responded ${res.status || "unreachable"}`);
      return NextResponse.json(
        { error: typeof errText === "string" ? errText : "engine analyze failed", status: res.status || 502 },
        { status: 200 },
      );
    }

    const mapped = mapEngineReport(res.data as EngineReport);
    return NextResponse.json({ analysis: mapped, report: res.data });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "engine analyze failed", status: 500 },
      { status: 500 },
    );
  }
}
