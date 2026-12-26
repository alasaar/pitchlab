/**
 * Server-side HuggingFace Hub API client for one-click Space provisioning.
 *
 * Security model:
 * - The HF token arrives per-request from the browser (localStorage on the
 *   client) and is used ONLY against HF_API_BASE (huggingface.co by default;
 *   overridable via env for tests). It is never logged, never persisted,
 *   never echoed back in responses or error messages.
 * - Error messages surfaced to the client are sanitized: only status codes
 *   and short HF-provided messages, never request headers or tokens.
 */

import { spaceSubdomain, spaceUrls } from "@/lib/space-defs";

const HF_API_BASE = (process.env.HF_API_BASE ?? "https://huggingface.co").replace(/\/+$/, "");

export interface HfResult<T = unknown> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

/** Extract a human-readable message from an HF error response, whatever the
 *  shape: {error}, {message}, {detail}, an error OBJECT (stringified), or a
 *  non-JSON body (a short snippet). HF answers several endpoints with plain
 *  text/HTML on bad requests — falling back to a bare "responded 400" there
 *  hid the real reason from users. Response bodies never contain our token. */
function hfErrorMessage(data: unknown, text: string, status: number): string {
  const pick = (v: unknown): string | null => {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (v && typeof v === "object") {
      try {
        const s = JSON.stringify(v);
        if (s && s !== "{}" && s !== "[]") return s.slice(0, 240);
      } catch {
        /* unreachable */
      }
    }
    return null;
  };
  if (data && typeof data === "object") {
    const o = data as Record<string, unknown>;
    for (const key of ["error", "message", "detail"]) {
      const got = pick(o[key]);
      if (got) return got;
    }
    // Zod-style validation bodies the Hub answers commit 400s with:
    // {"httpStatusCode":400,"errors":[{"message":"...","path":[...]}]}
    // — surface the first per-field message instead of dumping the raw body.
    if (Array.isArray(o.errors)) {
      for (const e of o.errors) {
        if (e && typeof e === "object") {
          const got = pick((e as Record<string, unknown>).message);
          if (got) return got;
        }
      }
    }
  }
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat) return `HuggingFace responded ${status}: ${flat.slice(0, 240)}`;
  return `HuggingFace responded ${status}`;
}

async function hfFetch<T = unknown>(
  path: string,
  opts: {
    method?: string;
    token: string;
    /** JSON request body (Content-Type: application/json). */
    body?: unknown;
    /** Raw pre-encoded request body — used for the Hub's NDJSON commit API. */
    rawBody?: string;
    /** Content-Type for rawBody (default: application/x-ndjson). */
    contentType?: string;
    timeoutMs?: number;
  },
): Promise<HfResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000);
  const hasRaw = typeof opts.rawBody === "string";
  try {
    const res = await fetch(`${HF_API_BASE}${path}`, {
      method: opts.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(hasRaw
          ? { "Content-Type": opts.contentType ?? "application/x-ndjson" }
          : opts.body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        Authorization: `Bearer ${opts.token}`,
      },
      body: hasRaw ? opts.rawBody : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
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
      // sanitized: HF error strings never contain the token
      return { ok: false, status: res.status, data: data as T, error: hfErrorMessage(data, text, res.status) };
    }
    return { ok: true, status: res.status, data: data as T };
  } catch (e) {
    const msg =
      e instanceof Error && e.name === "AbortError"
        ? "HuggingFace did not respond in time"
        : e instanceof Error
          ? e.message
          : "HuggingFace request failed";
    return { ok: false, status: 0, data: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Public helpers                                                      */
/* ------------------------------------------------------------------ */

/** GET /api/whoami-v2 — validate the token and get the namespace.
 *  `isPro` / `canPay` (when HF reports them) gate hardware guidance in the UI. */
export async function hfWhoami(
  token: string,
): Promise<HfResult<{ name?: string; fullname?: string; type?: string; isPro?: boolean; canPay?: boolean }>> {
  return hfFetch<{ name?: string; fullname?: string; type?: string; isPro?: boolean; canPay?: boolean }>(
    "/api/whoami-v2",
    { token },
  );
}

export interface HfCreateSpaceOpts {
  /** Space SDK: "gradio" (ZeroGPU-capable) or "docker". Immutable after creation. */
  sdk?: string;
  /** Hardware flavor requested AT CREATION (e.g. "zero-a10g"). Creating a
   *  Gradio/Docker Space without a subscription fails with 402 when the
   *  flavor resolves to cpu-basic, so free-tier deploys must pass a flavor. */
  hardware?: string;
  /** Public Spaces can be called by teammates without sharing the HF token;
   *  the worker's ENGINE_TOKEN still gates every inference endpoint. */
  isPrivate?: boolean;
}

/** POST /api/repos/create — create a Space. 409 = already exists (fine).
 *  Payload mirrors huggingface_hub's create_repo byte-for-byte: the Hub API
 *  moved from the legacy `private` boolean to `visibility` ("public" |
 *  "private"), and `hardware` is the documented creation-time flavor key. */
export async function hfCreateSpace(
  token: string,
  name: string,
  opts: HfCreateSpaceOpts = {},
): Promise<HfResult<{ repo_url?: string }> & { exists?: boolean }> {
  const res = await hfFetch<{ repo_url?: string }>("/api/repos/create", {
    method: "POST",
    token,
    body: {
      type: "space",
      name,
      visibility: opts.isPrivate ? "private" : "public",
      sdk: opts.sdk ?? "gradio",
      ...(opts.hardware ? { hardware: opts.hardware } : {}),
    },
  });
  if (!res.ok && res.status === 409) return { ...res, exists: true };
  return res;
}

/** GET /api/spaces/{ns}/{name} — repo info (sdk is immutable; checked on redeploys). */
export async function hfGetSpace(
  token: string,
  repoId: string,
): Promise<HfResult<{ sdk?: string; private?: boolean }>> {
  const [ns, name] = repoId.split("/");
  const enc = encodeURIComponent;
  return hfFetch<{ sdk?: string; private?: boolean }>(`/api/spaces/${enc(ns)}/${enc(name)}`, { token });
}

/** True when HF rejected a request because of the December-2026 hosting policy
 *  (Gradio/Docker Spaces on cpu-basic need PRO; free tier is Static + up to 2
 *  ZeroGPU Gradio Spaces). Surfaces as HTTP 402 with a subscription hint. */
export function isProGate(res: { status: number; error?: string }): boolean {
  if (res.status === 402) return true;
  return /PRO subscription|subscribe at https:\/\/huggingface\.co\/pro/i.test(res.error ?? "");
}

export interface CommitFile {
  path: string;
  content: string;
  encoding: "utf-8" | "base64";
}

/** POST /api/spaces/{ns}/{name}/commit/main — one commit with all files.
 *
 *  THE HUB COMMIT API IS NDJSON, not JSON (huggingface_hub `_commit_api.py`:
 *  `_send_commit` posts Content-Type: application/x-ndjson with one object per
 *  line). The official client encodes EVERY file as base64:
 *    {"key":"header","value":{"summary":..., "description":...}}
 *    {"key":"file","value":{"path":..., "content":<base64>, "encoding":"base64"}}
 *  A single JSON object with a `files` array is rejected with a body-less 400 —
 *  which is exactly what surfaced as "HuggingFace responded 400" in deploys. */
export async function hfCommitFiles(
  token: string,
  repoId: string,
  files: CommitFile[],
  summary: string,
): Promise<HfResult> {
  const [ns, name] = repoId.split("/");
  const enc = encodeURIComponent;
  const lines = [
    JSON.stringify({
      key: "header",
      value: { summary, description: "Deployed from the PitchLab 3 Engine Hub" },
    }),
    ...files.map((f) =>
      JSON.stringify({
        key: "file",
        value: {
          path: f.path,
          encoding: "base64",
          content:
            f.encoding === "base64"
              ? f.content
              : Buffer.from(f.content, "utf8").toString("base64"),
        },
      }),
    ),
  ];
  return hfFetch(`/api/spaces/${enc(ns)}/${enc(name)}/commit/main`, {
    method: "POST",
    token,
    timeoutMs: 60_000,
    rawBody: lines.join("\n"),
    contentType: "application/x-ndjson",
  });
}

/** POST /api/spaces/{ns}/{name}/secrets — upsert a runtime secret. */
export async function hfSetSecret(token: string, repoId: string, key: string, value: string): Promise<HfResult> {
  const [ns, name] = repoId.split("/");
  const enc = encodeURIComponent;
  return hfFetch(`/api/spaces/${enc(ns)}/${enc(name)}/secrets`, {
    method: "POST",
    token,
    body: { key, value },
  });
}

/** POST /api/spaces/{ns}/{name}/variables — upsert a runtime variable. */
export async function hfSetVariable(token: string, repoId: string, key: string, value: string): Promise<HfResult> {
  const [ns, name] = repoId.split("/");
  const enc = encodeURIComponent;
  return hfFetch(`/api/spaces/${enc(ns)}/${enc(name)}/variables`, {
    method: "POST",
    token,
    body: { key, value },
  });
}

/** POST /api/spaces/{ns}/{name}/hardware — request a hardware flavor (may require billing). */
export async function hfSetHardware(token: string, repoId: string, flavor: string): Promise<HfResult> {
  const [ns, name] = repoId.split("/");
  const enc = encodeURIComponent;
  return hfFetch(`/api/spaces/${enc(ns)}/${enc(name)}/hardware`, {
    method: "POST",
    token,
    body: { flavor },
  });
}

export type SpaceStage =
  | "NO_APP"
  | "BUILDING"
  | "APP_STARTING"
  | "RUNNING"
  | "PAUSED"
  | "BUILD_ERROR"
  | "RUNTIME_ERROR"
  | "DELETING"
  | "UNKNOWN";

export interface SpaceRuntimeInfo {
  stage: SpaceStage;
  hardware?: string;
}

/** GET runtime info (dedicated endpoint, repo-info fallback). */
export async function hfGetRuntime(token: string, repoId: string): Promise<HfResult<SpaceRuntimeInfo>> {
  const [ns, name] = repoId.split("/");
  const enc = encodeURIComponent;
  const direct = await hfFetch<Record<string, unknown>>(`/api/spaces/${enc(ns)}/${enc(name)}/runtime`, { token });
  if (direct.ok && direct.data && typeof direct.data.stage === "string") {
    return {
      ok: true,
      status: direct.status,
      data: {
        stage: direct.data.stage as SpaceStage,
        hardware: typeof direct.data.hardware === "object" && direct.data.hardware !== null
          ? String((direct.data.hardware as Record<string, unknown>).flavor ?? "")
          : undefined,
      },
    };
  }
  const info = await hfFetch<Record<string, unknown>>(`/api/spaces/${enc(ns)}/${enc(name)}`, { token });
  if (info.ok && info.data) {
    const runtime = (info.data.runtime ?? null) as Record<string, unknown> | null;
    if (runtime && typeof runtime.stage === "string") {
      return { ok: true, status: info.status, data: { stage: runtime.stage as SpaceStage } };
    }
  }
  return { ok: false, status: info.status, data: null, error: info.error ?? direct.error ?? "Could not read Space runtime" };
}

/** Map a Hub stage onto a coarse client-facing state. */
export function stageToState(stage: SpaceStage): "building" | "running" | "error" | "paused" {
  if (stage === "RUNNING") return "running";
  if (stage === "PAUSED") return "paused";
  if (stage === "BUILD_ERROR" || stage === "RUNTIME_ERROR") return "error";
  return "building";
}

export { HF_API_BASE, spaceSubdomain, spaceUrls };
