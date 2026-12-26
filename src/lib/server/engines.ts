/**
 * Server-side engine proxy helpers.
 *
 * Security model (documented in the Engine Hub): tokens live in the browser's
 * localStorage only. The browser sends them to OUR server route (same origin)
 * and this module attaches them as `Authorization: Bearer` headers to the
 * engine endpoint the user configured. Tokens are NEVER logged and never
 * stored server-side.
 */

export const REMOTE_ENGINE_IDS = ["pitchlab-engine", "advanced"] as const;

export type RemoteEngineId = (typeof REMOTE_ENGINE_IDS)[number];

export function isRemoteEngine(id: string): id is RemoteEngineId {
  return (REMOTE_ENGINE_IDS as readonly string[]).includes(id);
}

/** Validate a user-supplied engine endpoint (http/https URL, no credentials). */
export function safeEndpoint(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  return url.origin + url.pathname.replace(/\/+$/, "");
}

/** Normalize an incoming Authorization header (pass-through only). */
export function bearerFrom(req: Request): string | null {
  const h = req.headers.get("authorization");
  if (typeof h === "string" && /^Bearer\s+.+/i.test(h.trim())) return `Bearer ${h.replace(/^Bearer\s+/i, "").trim()}`;
  return null;
}

/**
 * Outgoing engine auth headers.
 *
 * Two-tier model for private HuggingFace Spaces: the browser sends
 *   Authorization: Bearer <HF token>   (authenticates past the Space router)
 *   X-Engine-Token: <engine token>     (the worker's own bearer secret)
 * Both are forwarded verbatim. For local/public workers the browser sends
 * only Authorization (the engine token, as before) — unchanged behavior.
 */
export function engineAuthHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {};
  const auth = bearerFrom(req);
  if (auth) headers.Authorization = auth;
  const xet = req.headers.get("x-engine-token");
  if (typeof xet === "string" && xet.trim()) headers["X-Engine-Token"] = xet.trim();
  return headers;
}

export interface ProxyResult {
  ok: boolean;
  status: number;
  /** parsed JSON body when the engine returned JSON, else raw text */
  data: unknown;
  text: string;
  error?: string;
}

/* ------------------------------------------------------------------ */
/* Gradio queue transport (HuggingFace Spaces: free ZeroGPU Gradio apps)  */
/* ------------------------------------------------------------------ */

/**
 * True for HuggingFace Space app URLs (https://<ns>-<name>.hf.space).
 * Those Spaces speak the Gradio queue API, not the plain FastAPI worker
 * contract, and the routes below switch transport automatically.
 *
 * ENGINE_TEST_GRADIO_LOCAL=1 (dev/test only) also treats localhost as a
 * Space so the queue transport can be exercised end-to-end without DNS.
 */
export function isHfSpaceEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.hostname.endsWith(".hf.space")) return true;
    return process.env.ENGINE_TEST_GRADIO_LOCAL === "1" && u.hostname === "localhost";
  } catch {
    return false;
  }
}

/**
 * Split an incoming engine request into Gradio-transport credentials:
 * - two-tier (Space configs): Authorization carries the CALLER's HF token
 *   (router auth + ZeroGPU quota attribution), X-Engine-Token the gate;
 * - single-tier (local workers): Authorization carries the engine token.
 */
export function gradioAuthFrom(req: Request): { headers: Record<string, string>; engineToken: string } {
  const xet = req.headers.get("x-engine-token");
  const auth = bearerFrom(req);
  if (xet && xet.trim()) {
    return {
      headers: auth ? { Authorization: auth } : {},
      engineToken: xet.trim(),
    };
  }
  return {
    headers: {},
    engineToken: auth ? auth.replace(/^Bearer\s+/i, "").trim() : "",
  };
}

/** Serialized Gradio file reference — Gradio 6 rejects bare path strings for
 *  file-type inputs ("The 'meta' field must be explicitly provided ..."). */
export interface GradioFileData {
  path: string;
  orig_name: string;
  meta: { _type: "gradio.FileData" };
}

/** POST {base}/gradio_api/upload (multipart "files") -> a FileData argument
 *  for the queue call (plus the raw server path for logging). */
export async function gradioUpload(
  base: string,
  file: Blob,
  filename: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; path?: string; fileData?: GradioFileData; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120_000);
  try {
    const form = new FormData();
    form.append("files", file, filename);
    const res = await fetch(`${base}/gradio_api/upload`, {
      method: "POST",
      headers: opts.headers,
      body: form,
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          (Array.isArray(data) && typeof data[0] === "string" && data[0]) ||
          (data && typeof data === "object" ? String((data as Record<string, unknown>).error ?? "") : "") ||
          `upload failed (${res.status})`,
      };
    }
    if (!Array.isArray(data) || typeof data[0] !== "string" || !data[0]) {
      return { ok: false, status: res.status, error: "upload response was malformed" };
    }
    return {
      ok: true,
      status: res.status,
      path: data[0],
      fileData: { path: data[0], orig_name: filename, meta: { _type: "gradio.FileData" } },
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      error: e instanceof Error && e.name === "AbortError" ? "upload timed out" : "upload failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

interface SseEvent {
  event: string;
  data: string;
}

function parseSseChunk(chunk: string): SseEvent | null {
  let event = "";
  const dataLines: string[] = [];
  for (const line of chunk.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  if (!event && !dataLines.length) return null;
  return { event: event || "message", data: dataLines.join("\n") };
}

function gradioErrorMessage(raw: unknown, fallback: string): string {
  if (typeof raw === "string" && raw) return raw;
  if (Array.isArray(raw)) {
    const first = raw.find((e) => typeof e === "string" && e);
    if (first) return String(first);
  }
  if (raw && typeof raw === "object") {
    const err = (raw as Record<string, unknown>).error;
    if (typeof err === "string" && err) return err;
    if (Array.isArray(err)) return gradioErrorMessage(err, fallback);
    const detail = (raw as Record<string, unknown>).detail;
    if (typeof detail === "string" && detail) return detail;
    if (Array.isArray(detail)) {
      const msg = detail.map((d) => (d && typeof d === "object" ? String((d as Record<string, unknown>).msg ?? "") : String(d))).filter(Boolean)[0];
      if (msg) return msg;
    }
  }
  return fallback;
}

/**
 * Run one Gradio queue call end-to-end: POST /gradio_api/call/{api} to
 * submit, then GET the SSE stream until `complete` (or `error`). Args are
 * the function's inputs in order (file args = server paths from
 * gradioUpload). `status` 404/405 lets callers fall back to the FastAPI
 * contract (older Spaces / local workers).
 */
export async function gradioCall(
  base: string,
  api: string,
  args: unknown[],
  opts: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<ProxyResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 240_000);
  try {
    const submit = await fetch(`${base}/gradio_api/call/${api}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...(opts.headers ?? {}) },
      body: JSON.stringify({ data: args }),
      signal: controller.signal,
      cache: "no-store",
    });
    const submitText = await submit.text();
    let submitData: unknown = null;
    try {
      submitData = submitText ? JSON.parse(submitText) : null;
    } catch {
      submitData = null;
    }
    if (!submit.ok) {
      // Gradio answers unknown api names with 500 "Internal Server Error" at
      // submit time (FnIndexInferError in its logs) — normalize to 404 so the
      // routes treat it as "no such queue endpoint" and fall back to the
      // FastAPI worker contract.
      const status = submit.status === 500 ? 404 : submit.status;
      return {
        ok: false,
        status,
        data: submitData,
        text: submitText.slice(0, 1000),
        error: gradioErrorMessage(submitData, `Space responded ${submit.status}`),
      };
    }
    const eventId =
      submitData && typeof submitData === "object"
        ? (submitData as Record<string, unknown>).event_id
        : null;
    if (typeof eventId !== "string" || !eventId) {
      return {
        ok: false,
        status: submit.status,
        data: submitData,
        text: submitText.slice(0, 1000),
        error: gradioErrorMessage(submitData, "Space did not queue the call"),
      };
    }

    const stream = await fetch(`${base}/gradio_api/call/${api}/${eventId}`, {
      headers: { Accept: "text/event-stream", ...(opts.headers ?? {}) },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!stream.ok || !stream.body) {
      const text = await stream.text().catch(() => "");
      return {
        ok: false,
        status: stream.status,
        data: null,
        text: text.slice(0, 1000),
        error:
          stream.status === 503
            ? "Space is sleeping or building — open the Space URL once to wake it, then retry"
            : `Space stream failed (${stream.status})`,
      };
    }

    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split: number;
      while ((split = buffer.indexOf("\n\n")) !== -1) {
        const chunk = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const sse = parseSseChunk(chunk);
        if (!sse) continue;
        if (sse.event === "heartbeat") continue;
        if (sse.event === "error") {
          let parsed: unknown = null;
          try {
            parsed = sse.data ? JSON.parse(sse.data) : null;
          } catch {
            parsed = sse.data;
          }
          return {
            ok: false,
            status: 502,
            data: parsed,
            text: sse.data.slice(0, 1000),
            error: gradioErrorMessage(parsed, "Space reported an error"),
          };
        }
        if (sse.event === "complete" || sse.event === "generating") {
          let parsed: unknown = null;
          try {
            parsed = sse.data ? JSON.parse(sse.data) : null;
          } catch {
            parsed = null;
          }
          const first = Array.isArray(parsed) ? parsed[0] : parsed;
          if (sse.event === "generating") continue; // only final results
          return {
            ok: true,
            status: 200,
            data: first ?? null,
            text: typeof first === "string" ? first.slice(0, 1000) : JSON.stringify(first ?? null).slice(0, 1000),
          };
        }
      }
    }
    return { ok: false, status: 502, data: null, text: "", error: "Space closed the stream before completing" };
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return {
      ok: false,
      status: 0,
      data: null,
      text: "",
      error: aborted
        ? "Space call timed out (ZeroGPU caps a call around 60 s on free accounts)"
        : e instanceof Error
          ? e.message
          : "Space call failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** GET {base}/gradio_api/info — liveness + API schema for Space endpoints. */
export async function gradioInfo(
  base: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; apis?: string[]; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8_000);
  try {
    const res = await fetch(`${base}/gradio_api/info`, {
      headers: { Accept: "application/json", ...(opts.headers ?? {}) },
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          res.status === 503
            ? "Space is sleeping or building — open the Space URL once to wake it, then test again"
            : `Space responded ${res.status}`,
      };
    }
    const named =
      data && typeof data === "object"
        ? (data as Record<string, unknown>).named_endpoints
        : null;
    const apis =
      named && typeof named === "object" ? Object.keys(named as Record<string, unknown>) : [];
    return { ok: true, status: res.status, apis };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      error: e instanceof Error && e.name === "AbortError" ? "Space did not respond in time (sleeping? waking takes ~a minute)" : "Space probe failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch an engine endpoint with a hard timeout. Tokens passed via `headers`
 * are forwarded verbatim and never logged. Errors are mapped to
 * {error, status} shapes for the client.
 */
export async function proxyFetch(
  url: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: BodyInit | null;
    timeoutMs?: number;
  } = {},
): Promise<ProxyResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30_000);
  try {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers: opts.headers,
      body: opts.body ?? null,
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, text };
  } catch (e) {
    const msg =
      e instanceof Error && e.name === "AbortError"
        ? "Engine did not respond in time"
        : e instanceof Error
          ? e.message
          : "Engine request failed";
    return { ok: false, status: 0, data: null, text: "", error: msg };
  } finally {
    clearTimeout(timer);
  }
}

/** Join an endpoint and a path without doubling slashes. */
export function endpointPath(endpoint: string, path: string): string {
  return `${endpoint}/${path.replace(/^\/+/, "")}`;
}
