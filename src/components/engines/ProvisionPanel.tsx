"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Cloud,
  ExternalLink,
  KeyRound,
  Loader2,
  Radar,
  Rocket,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useEngineStore } from "@/lib/engines";
import {
  HARDWARE_OPTIONS,
  LOCAL_PORTS,
  SPACE_DEFS,
  SPACE_ENGINE_IDS,
  spaceUrls,
  type HardwareFlavor,
  type SpaceEngineId,
} from "@/lib/space-defs";
import { cn } from "@/lib/utils";

/**
 * "Make it real" — one-click engine provisioning (run 5).
 *
 * Cloud path: the user's HuggingFace token (localStorage only) deploys the
 * four engine workers as public, token-gated Gradio Spaces on ZeroGPU —
 * the free HF tier since the December 2026 policy (Gradio/Docker Spaces on
 * cpu-basic need PRO): create -> commit files -> set secrets/hardware ->
 * poll the build -> test connection -> auto-register the endpoint. Tokens
 * never leave the browser except as one-shot requests to huggingface.co
 * through the server proxy.
 *
 * Local path: scans the default worker ports on localhost and registers
 * whatever answers /health.
 */

type DeployPhase = "idle" | "deploying" | "building" | "running" | "error";

interface DeployState {
  phase: DeployPhase;
  repoId?: string;
  message?: string;
  /** HuggingFace's raw error text, shown under the guidance (eligibility
   *  failures hide behind the same PRO message, so the raw text matters). */
  raw?: string;
  urls?: ReturnType<typeof spaceUrls>;
  warnings?: string[];
  /** HF declined the deploy under its hosting policy (402: PRO / ZeroGPU limits). */
  needsPro?: boolean;
}

function newEngineToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function ProvisionPanel() {
  const hfToken = useEngineStore((s) => s.hfToken);
  const setHfToken = useEngineStore((s) => s.setHfToken);
  const setEngine = useEngineStore((s) => s.setEngine);
  const engines = useEngineStore((s) => s.engines);

  const [tokenInput, setTokenInput] = useState(hfToken);
  const [verifying, setVerifying] = useState(false);
  const [whoami, setWhoami] = useState<string | null>(null);
  const [account, setAccount] = useState<{ isPro: boolean; canPay: boolean } | null>(null);
  const [hardware, setHardware] = useState<HardwareFlavor>("zero-a10g");
  const [deploys, setDeploys] = useState<Partial<Record<SpaceEngineId, DeployState>>>({});
  const [scanning, setScanning] = useState(false);
  /** run tokens so late poll responses from a previous deploy are dropped */
  const pollRunRef = useRef(new Map<SpaceEngineId, number>());

  const api = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/engines/provision", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(hfToken ? { Authorization: `Bearer ${hfToken}` } : {}),
      },
      body: JSON.stringify({ hfToken, ...body }),
    });
    return (await res.json().catch(() => null)) as Record<string, unknown> | null;
  };

  const verifyToken = async () => {
    const token = tokenInput.trim();
    if (!token) {
      toast.error("Paste your HuggingFace token first (github-free account token with write access).");
      return;
    }
    setHfToken(token);
    setVerifying(true);
    setWhoami(null);
    try {
      const data = await fetch("/api/engines/provision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "whoami", hfToken: token }),
      }).then((r) => r.json() as Promise<{ ok?: boolean; user?: string; isPro?: boolean; canPay?: boolean; error?: string }>);
      if (data.ok && data.user) {
        setWhoami(data.user);
        setAccount({ isPro: data.isPro === true, canPay: data.canPay === true });
        toast.success(
          `Token works - deploying as ${data.user}${data.isPro ? " (PRO)" : " (free: up to 2 ZeroGPU Spaces)"}`,
        );
      } else {
        setAccount(null);
        toast.error(data.error ?? "That token did not work");
      }
    } catch {
      toast.error("Could not reach huggingface.co");
    } finally {
      setVerifying(false);
    }
  };

  const registerEngine = async (id: SpaceEngineId, endpoint: string, engineToken: string, routeToken: string) => {
    // probe health through the normal proxy, then persist the config
    try {
      const res = await fetch(`/api/engines/${id}/test`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(routeToken ? { Authorization: `Bearer ${routeToken}` } : {}),
          ...(engineToken ? { "X-Engine-Token": engineToken } : {}),
        },
        body: JSON.stringify({ endpoint }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (data.ok !== true) {
        setEngine(id, { endpoint, token: engineToken, routeToken, enabled: true, status: "error" });
        throw new Error(data.error ?? "health check failed");
      }
    } catch {
      // still register; the card will show Error and Test connection re-tries
      setEngine(id, { endpoint, token: engineToken, routeToken, enabled: true, status: "error" });
      return;
    }
    setEngine(id, { endpoint, token: engineToken, routeToken, enabled: true, status: "ready" });
  };

  const deploy = async (id: SpaceEngineId) => {
    if (!hfToken.trim()) {
      toast.error("Verify your HuggingFace token first.");
      return;
    }
    const def = SPACE_DEFS[id];
    const engineToken = newEngineToken();
    const run = (pollRunRef.current.get(id) ?? 0) + 1;
    pollRunRef.current.set(id, run);
    setDeploys((d) => ({ ...d, [id]: { phase: "deploying" } }));

    const data = await api({
      action: "deploy",
      engine: id,
      hardware,
      engineToken,
    });
    if (!data || data.ok !== true) {
      const needsPro = data?.needsPro === true;
      setDeploys((d) => ({
        ...d,
        [id]: {
          phase: "error",
          message: String(data?.error ?? "deploy failed"),
          raw: typeof data?.raw === "string" && data.raw ? String(data.raw) : undefined,
          needsPro,
        },
      }));
      toast.error(`${def.title}: ${String(data?.error ?? "deploy failed")}`, { duration: 9000 });
      return;
    }
    const repoId = String(data.repoId ?? "");
    const urls = data.urls as ReturnType<typeof spaceUrls> | undefined;
    const warnings = Array.isArray(data.warnings) ? (data.warnings as string[]) : [];
    setDeploys((d) => ({ ...d, [id]: { phase: "building", repoId, urls, warnings } }));
    toast.success(`${def.title} Space created - building. This takes a few minutes.`);
    if (hardware.startsWith("cpu") && def.gpuRecommended) {
      toast.info(def.cpuNote, { duration: 9000 });
    } else if (hardware === "zero-a10g" && def.gpuRecommended) {
      toast.info("ZeroGPU (free) gives the advanced models a shared 48 GB GPU - calls cap at ~60 s, which fits the app's sampling.", { duration: 9000 });
    }

    // poll the build until RUNNING (or terminal error), then auto-register
    const poll = async (attempt: number) => {
      if (pollRunRef.current.get(id) !== run) return;
      const st = (await api({ action: "status", repoId })) as
        | { ok?: boolean; state?: string; stage?: string; error?: string }
        | null;
      if (pollRunRef.current.get(id) !== run) return;
      if (!st || st.ok !== true) {
        if (attempt < 60) {
          setTimeout(() => void poll(attempt + 1), 6000);
          return;
        }
        setDeploys((d) => ({ ...d, [id]: { phase: "error", repoId, urls, message: st?.error ?? "status unknown" } }));
        return;
      }
      if (st.state === "running") {
        const endpoint = urls?.appUrl ?? "";
        await registerEngine(id, endpoint, engineToken, hfToken.trim());
        setDeploys((d) => ({ ...d, [id]: { phase: "running", repoId, urls } }));
        toast.success(`${def.title} is LIVE and registered - the app uses it now.`);
        return;
      }
      if (st.state === "error") {
        setDeploys((d) => ({
          ...d,
          [id]: { phase: "error", repoId, urls, message: `Space stage: ${st.stage ?? "error"}` },
        }));
        toast.error(`${def.title}: build failed on HuggingFace (stage ${st.stage}). Check the Space logs.`);
        return;
      }
      if (attempt >= 90) {
        setDeploys((d) => ({ ...d, [id]: { phase: "error", repoId, urls, message: "build timed out" } }));
        return;
      }
      setTimeout(() => void poll(attempt + 1), 6000);
    };
    setTimeout(() => void poll(0), 6000);
  };

  const scanLocal = async () => {
    setScanning(true);
    let found = 0;
    for (const id of SPACE_ENGINE_IDS) {
      const endpoint = `http://localhost:${LOCAL_PORTS[id]}`;
      try {
        const res = await fetch(`/api/engines/${id}/test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint }),
        });
        const data = (await res.json()) as { ok?: boolean };
        if (data.ok === true) {
          found++;
          const cur = useEngineStore.getState().engines[id];
          setEngine(id, { endpoint, enabled: true, status: "ready", token: cur.token });
        }
      } catch {
        // port closed - skip
      }
    }
    setScanning(false);
    if (found > 0) toast.success(`Found ${found} local worker${found > 1 ? "s" : ""} - registered and enabled.`);
    else toast.info("No local workers answered on ports 7861-7862. Start them (see each card) or use the cloud deploy.");
  };

  const tokenReady = !!hfToken.trim();

  return (
    <Card className="border-primary/25">
      <CardContent className="grid gap-5 p-5">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Rocket className="size-5" />
          </span>
          <div>
            <p className="font-semibold leading-tight">Make it real - one click</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Deploy the real engines as your own HuggingFace Spaces on free ZeroGPU hardware:
              the unified Advanced Engine (SAM 3.1 + SAM 3D Body in ONE Space) and the PitchLab
              Engine. Each deploy creates the Space, uploads the worker, sets the tokens and
              hardware, waits for the build and registers it here - the app starts using it
              automatically. Spaces are public but every call is gated by your engine token.
              Deploy once, share the endpoint with the team - or run the workers on your own
              box and scan for them.
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-dashed border-primary/30 bg-primary/5 p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-primary/90">
            <Users className="size-3.5" />
            No HuggingFace account? You are still fully covered:
          </p>
          <ul className="mt-1.5 grid gap-1 pl-1 text-[11px] leading-snug text-muted-foreground">
            <li>
              1. The <span className="text-foreground/90">default on-device engine</span> needs zero
              accounts: full kick analysis (six cues, real ball speed, player matting, 3D Lab) runs in
              this browser on the bundled MediaPipe + D-FINE + EdgeTAM models.
            </li>
            <li>
              2. <span className="text-foreground/90">Use a teammate&apos;s deployed Space</span>: paste
              their endpoint URL + engine token in the engine cards below - calling a public Space needs
              no HF account at all (the deploy is a one-time job for whoever has one).
            </li>
            <li>
              3. <span className="text-foreground/90">Run the workers yourself</span> - any GPU box or
              notebook: <code className="rounded bg-muted px-1 py-0.5 text-[10px]">uvicorn</code> the
              files in <code className="rounded bg-muted px-1 py-0.5 text-[10px]">public/engine</code>,
              then Scan local workers below.
            </li>
          </ul>
        </div>

        {/* HF token + hardware */}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="hf-token" className="flex items-center gap-1.5">
              <KeyRound className="size-3.5 text-primary/80" />
              HuggingFace token
            </Label>
            <div className="flex gap-2">
              <Input
                id="hf-token"
                type="password"
                autoComplete="off"
                value={tokenInput}
                placeholder="hf_xxx - write access, stored only in this browser"
                onChange={(e) => setTokenInput(e.target.value.slice(0, 300))}
                onBlur={() => setHfToken(tokenInput.trim())}
              />
              <Button variant="subtle" size="sm" onClick={() => void verifyToken()} disabled={verifying}>
                {verifying ? <Loader2 className="size-3.5 animate-spin" /> : <UserCheck className="size-3.5" />}
                Verify
              </Button>
            </div>
            {whoami && (
              <p className="flex items-center gap-1.5 text-[11px] text-primary/90">
                <Check className="size-3" /> verified as {whoami}
                {account?.isPro ? " - PRO" : " - free account: up to 2 ZeroGPU Spaces"}
              </p>
            )}
            <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-muted-foreground/80">
              <ShieldCheck className="mt-0.5 size-3 shrink-0 text-primary/70" />
              The token lives in this browser&apos;s localStorage. It is sent once per action to
              huggingface.co through this app&apos;s server and never logged or stored there. Spaces
              deploy public but token-gated; gated weights are downloaded inside your own Space
              under your own license acceptance.
            </p>
          </div>

          <div className="grid content-start gap-2">
            <Label>Space hardware</Label>
            <Select value={hardware} onValueChange={(v) => setHardware(v as HardwareFlavor)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HARDWARE_OPTIONS.map((h) => (
                  <SelectItem key={h.value} value={h.value}>
                    {h.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[10.5px] leading-snug text-muted-foreground/80">
              {HARDWARE_OPTIONS.find((h) => h.value === hardware)?.note}
              {SPACE_ENGINE_IDS.some((id) => SPACE_DEFS[id].gpuRecommended) && hardware.startsWith("cpu")
                ? " - ZeroGPU (free) is the only viable pick for the Advanced Engine."
                : ""}
            </p>
            <Button variant="outline" size="sm" className="w-fit" onClick={() => void scanLocal()} disabled={scanning}>
              {scanning ? <Loader2 className="size-3.5 animate-spin" /> : <Radar className="size-3.5" />}
              Scan localhost for workers
            </Button>
            <p className="text-[10.5px] leading-snug text-muted-foreground/80">
              Probes ports 7861-7864 (the default worker ports) and registers everything that
              answers /health.
            </p>
          </div>
        </div>

        {/* deploy rows */}
        <div className="grid gap-2.5">
          {SPACE_ENGINE_IDS.map((id) => {
            const def = SPACE_DEFS[id];
            const st = deploys[id];
            const phase = st?.phase ?? "idle";
            // persistent state derived from the engine store (survives navigation)
            const registered = engines[id].enabled && engines[id].status === "ready" && !!engines[id].endpoint;
            return (
              <div
                key={id}
                className={cn(
                  "flex flex-wrap items-center gap-3 rounded-xl border border-border bg-white/[0.02] p-3",
                  phase === "running" && "border-primary/30 bg-primary/[0.04]",
                  phase === "error" && "border-danger/30 bg-danger/[0.04]",
                )}
              >
                <div className="min-w-44 flex-1">
                  <p className="text-sm font-medium leading-tight">{def.title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {def.gpuRecommended ? "GPU recommended" : "CPU is fine"} - {def.spaceName}
                  </p>
                </div>

                {phase === "building" && (
                  <Badge variant="warn" className="gap-1.5">
                    <Loader2 className="size-3 animate-spin" /> building
                  </Badge>
                )}
                {phase === "running" && (
                  <Badge variant="success" className="glow-lime gap-1.5">
                    <Check className="size-3" /> live + registered
                  </Badge>
                )}
                {phase === "error" && (
                  <Badge variant="danger">{st?.message ?? "failed"}</Badge>
                )}
                {phase === "error" && st?.needsPro && (
                  <span className="w-full text-[11px] leading-snug text-danger/90">
                    HuggingFace hosting policy: free accounts host Static Spaces and up to 2
                    ZeroGPU Spaces; Gradio/Docker on cpu-basic needs PRO. Keep ZeroGPU selected
                    (default) - it is free and gives the advanced models a 48 GB GPU. ZeroGPU
                    also requires a verified email and an account older than 30 days.
                  </span>
                )}
                {phase === "error" && st?.raw && (
                  <span className="w-full break-words font-mono text-[10px] leading-snug text-muted-foreground/70">
                    HF said: {st.raw.slice(0, 300)}
                  </span>
                )}
                {phase !== "building" && phase !== "running" && phase !== "error" && registered && (
                  <Badge variant="success" className="gap-1.5">
                    <Check className="size-3" /> connected
                  </Badge>
                )}

                {st?.urls && (
                  <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-[11px] text-muted-foreground">
                    <a href={st.urls.repoUrl} target="_blank" rel="noreferrer">
                      <ExternalLink className="size-3" /> Space
                    </a>
                  </Button>
                )}

                <Button
                  variant={phase === "running" ? "outline" : "default"}
                  size="sm"
                  onClick={() => void deploy(id)}
                  disabled={!tokenReady || phase === "deploying" || phase === "building"}
                >
                  {phase === "deploying" || phase === "building" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Cloud className="size-3.5" />
                  )}
                  {phase === "running" ? "Redeploy" : "Deploy"}
                </Button>
              </div>
            );
          })}
        </div>

        {/* free-tier ZeroGPU limit */}
        <p className="text-[10.5px] leading-relaxed text-muted-foreground/80">
          Free HuggingFace accounts host at most 2 ZeroGPU Spaces - and the Advanced Engine
          bundles SAM 3.1 + SAM 3D Body into ONE Space, so your two free slots cover
          everything (Advanced + PitchLab Engine). ZeroGPU also wants a verified email and
          an account older than 30 days; PRO ($9/mo) raises the limit to 10.
        </p>

        {/* space auth + quota note */}
        <p className="text-[10.5px] leading-relaxed text-muted-foreground/70">
          Spaces deploy public but token-gated: every inference call carries the engine token
          (checked by the worker). Requests may also carry your HF token as Authorization - that
          is how HuggingFace attributes your ZeroGPU daily quota (free accounts get ~5 min/day
          per user, so teammates should connect with their own HF token). Gated weights download
          inside your own Space under your own license acceptance.
        </p>
      </CardContent>
    </Card>
  );
}
