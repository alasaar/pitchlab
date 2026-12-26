import { NextRequest, NextResponse } from "next/server";
import {
  engineAuthHeaders,
  endpointPath,
  gradioAuthFrom,
  gradioCall,
  gradioUpload,
  isHfSpaceEndpoint,
  isRemoteEngine,
  proxyFetch,
  safeEndpoint,
} from "@/lib/server/engines";

type Ctx = { params: Promise<{ engine: string }> };

/**
 * POST /api/engines/[engine]/call — generic authenticated proxy.
 *
 * JSON mode: body {endpoint, path, body?, contentType?} — forwarded as JSON/text.
 * Multipart mode (Content-Type: multipart/form-data): form fields
 *   endpoint, path + any file fields — all files and non-control fields are
 *   forwarded verbatim (used by the Kick Lab to send clips to SAM 3 /segment).
 *
 * Auth headers from the incoming request (Authorization + X-Engine-Token) are
 * forwarded to the engine endpoint verbatim; tokens are never logged or
 * stored. Timeouts: 60 s JSON, 240 s multipart (segmentation is slow on CPU).
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { engine } = await ctx.params;
    if (!isRemoteEngine(engine)) {
      return NextResponse.json({ error: "unknown engine", status: 404 }, { status: 404 });
    }
    const contentTypeIn = req.headers.get("content-type") ?? "";

    /* ---------------- multipart passthrough (SAM 3 /segment) ---------------- */
    if (contentTypeIn.startsWith("multipart/form-data")) {
      const form = await req.formData().catch(() => null);
      if (!form) {
        return NextResponse.json({ error: "multipart form required", status: 400 }, { status: 400 });
      }
      const endpoint = safeEndpoint(form.get("endpoint"));
      const rawPath = form.get("path");
      if (!endpoint) {
        return NextResponse.json(
          { error: "a valid http(s) endpoint is required - connect it in Engine Hub", status: 400 },
          { status: 400 },
        );
      }
      const path =
        typeof rawPath === "string" && rawPath.startsWith("/") ? rawPath : "/segment";

      // HuggingFace Spaces speak the Gradio queue API: upload the clip, then
      // call the `segment` endpoint with (video, timestamps, token). Falls
      // back to the FastAPI multipart contract when the Space predates the
      // Gradio deploy (404).
      if (isHfSpaceEndpoint(endpoint) && path === "/segment") {
        const fileEntry = [...form.entries()].find(([, v]) => v instanceof File);
        if (fileEntry) {
          const videoFile = fileEntry[1] as File;
          const tsRaw = form.get("timestamps");
          const timestamps = typeof tsRaw === "string" ? tsRaw : "";
          const { headers, engineToken } = gradioAuthFrom(req);
          const up = await gradioUpload(endpoint, videoFile, videoFile.name || "clip.mp4", {
            headers,
            timeoutMs: 120_000,
          });
          if (up.ok && up.fileData) {
            const call = await gradioCall(
              endpoint,
              "segment",
              [up.fileData, timestamps, engineToken],
              { headers, timeoutMs: 240_000 },
            );
            if (call.status !== 404 && call.status !== 405) {
              const gateErr = (call.data as Record<string, unknown> | null)?.error;
              if (call.ok && call.data && typeof call.data === "object" && !gateErr) {
                return NextResponse.json(call.data, { status: 200 });
              }
              const message =
                typeof gateErr === "string"
                  ? gateErr
                  : call.error ?? (call.text ? call.text.slice(0, 400) : `engine responded ${call.status}`);
              return NextResponse.json({ error: message, status: call.status }, { status: 200 });
            }
          }
        }
      }

      const fwd = new FormData();
      for (const [key, value] of form.entries()) {
        if (key === "endpoint" || key === "path") continue;
        if (typeof value === "string") fwd.append(key, value);
      }
      let sawFile = false;
      for (const [key, value] of form.entries()) {
        if (value instanceof File) {
          sawFile = true;
          fwd.append(key, value, value.name || "clip.mp4");
        }
      }
      if (!sawFile) {
        return NextResponse.json({ error: "a file field is required", status: 400 }, { status: 400 });
      }

      const res = await proxyFetch(endpointPath(endpoint, path), {
        method: "POST",
        headers: { Accept: "application/json", ...engineAuthHeaders(req) },
        body: fwd,
        timeoutMs: 240_000,
      });

      if (res.data !== null && res.data !== undefined) {
        return NextResponse.json(res.data, { status: res.ok ? 200 : res.status });
      }
      if (!res.ok) {
        const message = res.error ?? (res.text ? res.text.slice(0, 400) : `engine responded ${res.status}`);
        return NextResponse.json({ error: message, status: res.status }, { status: 200 });
      }
      return NextResponse.json({ ok: true, raw: res.text.slice(0, 4000) });
    }

    /* ------------------------------- JSON mode ------------------------------- */
    const payload = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!payload) {
      return NextResponse.json({ error: "JSON body required", status: 400 }, { status: 400 });
    }
    const endpoint = safeEndpoint(payload.endpoint);
    if (!endpoint) {
      return NextResponse.json(
        { error: "a valid http(s) endpoint is required - connect it in Engine Hub", status: 400 },
        { status: 400 },
      );
    }
    const path = typeof payload.path === "string" && payload.path.startsWith("/") ? payload.path : `/${String(payload.path ?? "")}`;
    const contentType =
      typeof payload.contentType === "string" && payload.contentType ? payload.contentType : "application/json";

    let body: BodyInit | null = null;
    if (payload.body !== undefined && payload.body !== null) {
      body =
        contentType === "application/json"
          ? JSON.stringify(payload.body)
          : typeof payload.body === "string"
            ? payload.body
            : JSON.stringify(payload.body);
    }

    const res = await proxyFetch(endpointPath(endpoint, path), {
      method: "POST",
      headers: {
        "Content-Type": contentType,
        Accept: "application/json",
        ...engineAuthHeaders(req),
      },
      body,
      timeoutMs: 60_000,
    });

    if (res.data !== null && res.data !== undefined) {
      return NextResponse.json(res.data, { status: res.ok ? 200 : res.status });
    }
    if (!res.ok) {
      const message = res.error ?? (res.text ? res.text.slice(0, 400) : `engine responded ${res.status}`);
      return NextResponse.json(
        { error: message, status: res.status },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true, raw: res.text.slice(0, 4000) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "engine call failed", status: 500 },
      { status: 500 },
    );
  }
}
