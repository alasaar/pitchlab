"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  Boxes,
  Check,
  Code2,
  Cpu,
  FileCode2,
  Loader2,
  Plug,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ProvisionPanel } from "@/components/engines/ProvisionPanel";
import { ENGINE_CATALOG, engineCardStatus, engineFetchHeaders, useEngineStore } from "@/lib/engines";
import { useAppStore } from "@/lib/store";
import type { EngineConfig, EngineId } from "@/lib/types";
import { cn } from "@/lib/utils";

const CARD_ICONS: Record<EngineId, typeof Cpu> = {
  mediapipe: Cpu,
  "pitchlab-engine": Server,
  advanced: Boxes,
};

const DOT_TONES: Record<"lime" | "amber" | "gray" | "danger", string> = {
  lime: "bg-primary shadow-[0_0_8px_rgba(163,230,53,0.7)]",
  amber: "bg-warn shadow-[0_0_8px_rgba(251,191,36,0.6)]",
  gray: "bg-muted-foreground/40",
  danger: "bg-danger shadow-[0_0_8px_rgba(244,63,94,0.6)]",
};

function StatusDot({ id, cfg }: { id: EngineId; cfg: EngineConfig }) {
  const st = engineCardStatus(id, cfg);
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-muted-foreground">
      <span className={cn("size-2 rounded-full", DOT_TONES[st.tone])} aria-hidden />
      {st.label}
    </span>
  );
}

function UnlockChip({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
      <Check className="mt-0.5 size-3 shrink-0 text-primary/80" />
      {children}
    </li>
  );
}

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="min-w-0">
      <p className="micro mb-1.5">{title}</p>
      <pre className="max-h-56 overflow-auto rounded-xl border border-border bg-[#07080D] p-3 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
        {code}
      </pre>
    </div>
  );
}

/** Fetch and display the reference worker source (served from /engine). */
function WorkerDialog({
  file,
  open,
  onOpenChange,
}: {
  file: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setContent(null);
    setError(null);
    fetch(`/engine/${file}`)
      .then((r) => {
        if (!r.ok) throw new Error(`Could not fetch ${file}`);
        return r.text();
      })
      .then(setContent)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load worker code"));
  }, [open, file]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileCode2 className="size-4 text-primary" />
            /engine/{file}
          </DialogTitle>
          <DialogDescription>
            Reference worker - run it on your own machine, Kaggle or a HF Space. It is served
            verbatim from this app&apos;s public/engine folder.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="py-8 text-center text-sm text-danger">{error}</p>
        ) : content === null ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Loading worker source...
          </div>
        ) : (
          <pre className="max-h-[55vh] overflow-auto rounded-xl border border-border bg-[#07080D] p-4 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
            {content}
          </pre>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Engine Hub — the "connect your own SOTA" page. Cards render from
 * ENGINE_CATALOG + the persisted engine store; tokens never leave the
 * browser except as Bearer headers sent by the server proxy routes.
 */
export function EnginesClient() {
  const engines = useEngineStore((s) => s.engines);
  const setEngine = useEngineStore((s) => s.setEngine);
  const poseModel = useAppStore((s) => s.poseModel);
  const setPoseModel = useAppStore((s) => s.setPoseModel);

  const [testing, setTesting] = useState<EngineId | null>(null);
  const [workerFile, setWorkerFile] = useState<string | null>(null);

  const remoteIds = (Object.keys(ENGINE_CATALOG) as EngineId[]).filter((id) => id !== "mediapipe");

  const testConnection = async (id: EngineId) => {
    const cfg = engines[id];
    if (!cfg.endpoint.trim()) {
      toast.error("Enter the worker endpoint URL first.");
      return;
    }
    setTesting(id);
    try {
      const res = await fetch(`/api/engines/${id}/test`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...engineFetchHeaders(cfg),
        },
        body: JSON.stringify({ endpoint: cfg.endpoint }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        latencyMs?: number;
        status?: number;
      };
      if (data.ok) {
        setEngine(id, { enabled: true, status: "ready" });
        toast.success(
          `Engine connected${data.latencyMs !== undefined ? ` - ${data.latencyMs} ms` : ""}`,
        );
      } else {
        setEngine(id, { status: "error" });
        toast.error(data.error ?? "Engine health check failed");
      }
    } catch (e) {
      setEngine(id, { status: "error" });
      toast.error(e instanceof Error ? e.message : "Test connection failed");
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      {/* header */}
      <div>
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
            <Cpu className="size-5" />
          </span>
          Engine Hub
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          On-device by default - one click makes the real engines live.
        </p>
      </div>

      {/* security note */}
      <Card className="border-primary/20 bg-primary/[0.03]">
        <CardContent className="flex items-start gap-3 p-4">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <ShieldCheck className="size-4" />
          </span>
          <div>
            <p className="text-sm font-semibold">Tokens stay in your browser</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Endpoint URLs and tokens are stored in this browser&apos;s localStorage only. They
              are sent to the endpoint you configure via the server proxy and never logged,
              never stored server-side, never shared.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* make-it-real: one-click cloud deploy + local scan */}
      <ProvisionPanel />

      {/* cards */}
      <div className="grid gap-4 xl:grid-cols-2">
        {/* MediaPipe (default, on-device) */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
          <Card className="h-full border-primary/25">
            <CardContent className="flex h-full flex-col gap-4 p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Cpu className="size-5" />
                  </span>
                  <div>
                    <p className="font-semibold leading-tight">{ENGINE_CATALOG.mediapipe.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {ENGINE_CATALOG.mediapipe.tagline}
                    </p>
                  </div>
                </div>
                <StatusDot id="mediapipe" cfg={engines.mediapipe} />
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Badge variant="default">DEFAULT</Badge>
                {ENGINE_CATALOG.mediapipe.gates?.map((g) => (
                  <Badge key={g} variant="outline">
                    {g}
                  </Badge>
                ))}
              </div>

              <ul className="grid gap-1.5">
                {ENGINE_CATALOG.mediapipe.unlocks.map((u) => (
                  <UnlockChip key={u}>{u}</UnlockChip>
                ))}
              </ul>

              <div className="mt-auto grid gap-1.5">
                <Label>Pose model</Label>
                <Select value={poseModel} onValueChange={(v) => setPoseModel(v === "full" ? "full" : "lite")}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lite">Lite - fastest</SelectItem>
                    <SelectItem value="full">Full - most accurate</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] leading-snug text-muted-foreground/80">
                  33 landmarks per frame, including world landmarks, running in this browser. No
                  setup, no account.
                </p>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        {/* remote engines */}
        {remoteIds.map((id, i) => {
          const cat = ENGINE_CATALOG[id];
          const cfg = engines[id];
          const Icon = CARD_ICONS[id];
          const connected = cfg.enabled && cfg.endpoint && cfg.status === "ready";
          return (
            <motion.div
              key={id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.06 * (i + 1) }}
            >
              <Card className={cn("h-full", connected && "border-primary/25")}>
                <CardContent className="flex h-full flex-col gap-4 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] text-foreground">
                        <Icon className="size-5" />
                      </span>
                      <div>
                        <p className="font-semibold leading-tight">{cat.name}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{cat.tagline}</p>
                      </div>
                    </div>
                    <StatusDot id={id} cfg={cfg} />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {cat.gates?.map((g) => (
                      <Badge key={g} variant="warn">
                        {g}
                      </Badge>
                    ))}
                    {cat.repo && <Badge variant="outline">{cat.repo}</Badge>}
                  </div>

                  <ul className="grid gap-1.5">
                    {cat.unlocks.map((u) => (
                      <UnlockChip key={u}>{u}</UnlockChip>
                    ))}
                  </ul>

                  {/* config controls */}
                  <div className="grid gap-3 rounded-xl border border-border bg-white/[0.02] p-3">
                    <div className="grid gap-1.5">
                      <Label htmlFor={`ep-${id}`}>Endpoint URL</Label>
                      <Input
                        id={`ep-${id}`}
                        value={cfg.endpoint}
                        placeholder="https://your-worker.example.com"
                        onChange={(e) => setEngine(id, { endpoint: e.target.value.slice(0, 300) })}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor={`tk-${id}`}>Token (optional Bearer)</Label>
                      <Input
                        id={`tk-${id}`}
                        type="password"
                        value={cfg.token}
                        placeholder="hf_xxx or your own token"
                        onChange={(e) => setEngine(id, { token: e.target.value.slice(0, 300) })}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="subtle"
                        size="sm"
                        onClick={() => void testConnection(id)}
                        disabled={testing === id}
                      >
                        {testing === id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Plug className="size-3.5" />
                        )}
                        Test connection
                      </Button>
                      <label className="ml-auto flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
                        Enabled
                        <Switch
                          checked={cfg.enabled}
                          onCheckedChange={(v) => setEngine(id, { enabled: v && !!cfg.endpoint })}
                          disabled={!cfg.endpoint}
                          aria-label={`Enable ${cat.name}`}
                        />
                      </label>
                    </div>
                    {id === "pitchlab-engine" && connected && (
                      <p className="text-[11px] leading-snug text-primary/90">
                        Connected - pick &quot;PitchLab Engine (remote)&quot; in the Kick Lab
                        engine select for full engine analysis.
                      </p>
                    )}
                    {id === "advanced" && (
                      <p className="text-[11px] leading-snug text-muted-foreground/80">
                        One deploy covers both models. Team tip: whoever deploys
                        pastes the Space URL + engine token here for everyone
                        else - teammates never deploy anything.
                      </p>
                    )}
                  </div>

                  {/* integration accordion */}
                  {cat.integration && (
                    <Accordion type="single" collapsible className="mt-auto">
                      <AccordionItem value="integration" className="border-b-0">
                        <AccordionTrigger className="py-2 text-xs">
                          <span className="flex items-center gap-1.5">
                            <Code2 className="size-3.5 text-primary" />
                            Integration
                          </span>
                        </AccordionTrigger>
                        <AccordionContent className="grid gap-3">
                          <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {cat.integration}
                          </p>
                          {cat.deploySnippet && (
                            <div>
                              <p className="micro mb-1.5">Deploy snippet</p>
                              <pre className="flex items-center gap-2 overflow-auto rounded-xl border border-border bg-[#07080D] p-3 font-mono text-[10.5px] text-primary/90">
                                <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                                {cat.deploySnippet}
                              </pre>
                            </div>
                          )}
                          {cat.contract && (
                            <div className="grid gap-3">
                              <CodeBlock title="Request" code={cat.contract.request} />
                              <CodeBlock title="Response" code={cat.contract.response} />
                            </div>
                          )}
                          {cat.workerFile && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="w-fit"
                              onClick={() => setWorkerFile(cat.workerFile ?? null)}
                            >
                              <FileCode2 className="size-3.5" />
                              View worker code
                            </Button>
                          )}
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </div>

      <p className="pb-2 text-[11px] leading-relaxed text-muted-foreground/70">
        Reference workers live in this repo under public/engine and are served at /engine/&lt;file&gt;.
        Gated model weights (SAM 3.1, SAM 3D Body) are never redistributed - you accept
        their licenses on the model pages and your Space downloads them at runtime.
      </p>

      <WorkerDialog
        file={workerFile ?? ""}
        open={workerFile !== null}
        onOpenChange={(v) => !v && setWorkerFile(null)}
      />
    </div>
  );
}
