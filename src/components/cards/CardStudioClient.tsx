"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import confetti from "canvas-confetti";
import { motion, useMotionValue, useSpring } from "motion/react";
import {
  Copy,
  Download,
  IdCard,
  Loader2,
  RefreshCw,
  Sparkles,
  UserRound,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PlayerCard, rarityOf, TEMPLATE_BASE, type CardTemplate, type PlayerCardData } from "@/components/cards/PlayerCard";
import { cn } from "@/lib/utils";
import type { AthleteDTO, Attrs, SessionSummary } from "@/lib/types";

const LS_KEY = "pitchlab-card";
const ATTR_KEYS: (keyof Attrs)[] = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"];

type Mode = "session" | "athlete" | "manual";

const DEFAULT_ATTRS: Attrs = { PACE: 50, POWER: 50, TECHNIQUE: 50, BALANCE: 50, AGILITY: 50 };

interface Persisted {
  template?: CardTemplate;
  name?: string;
  position?: string;
}

/** Card Studio: FIFA-style cards generated from real session data. */
export function CardStudioClient() {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [athletes, setAthletes] = useState<AthleteDTO[] | null>(null);

  const [mode, setMode] = useState<Mode>("session");
  const [sessionId, setSessionId] = useState<string>("");
  const [athleteId, setAthleteId] = useState<string>("");
  const [template, setTemplate] = useState<CardTemplate>("obsidian");

  const [data, setData] = useState<PlayerCardData>({
    name: "Your Name",
    position: "ST",
    overall: 60,
    attrs: { ...DEFAULT_ATTRS },
    date: "",
  });

  // card date is client-only (new Date() must not run during prerender)
  useEffect(() => {
    setData((d) =>
      d.date
        ? d
        : {
            ...d,
            date: new Date().toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            }),
          },
    );
  }, []);

  // manual-mode fields
  const [manualOverall, setManualOverall] = useState("72");
  const [manualAttrs, setManualAttrs] = useState<Record<keyof Attrs, string>>({
    PACE: "70",
    POWER: "72",
    TECHNIQUE: "68",
    BALANCE: "66",
    AGILITY: "71",
  });

  const cardRef = useRef<HTMLDivElement>(null);
  const eliteCelebrated = useRef(false);
  const [downloading, setDownloading] = useState(false);

  /* -------- data -------- */
  useEffect(() => {
    Promise.all([
      fetch("/api/sessions").then((r) => r.json()),
      fetch("/api/athletes").then((r) => r.json()),
    ])
      .then(([s, a]: [unknown, unknown]) => {
        setSessions(Array.isArray(s) ? (s as SessionSummary[]) : []);
        setAthletes(Array.isArray(a) ? (a as AthleteDTO[]) : []);
      })
      .catch(() => {
        setSessions([]);
        setAthletes([]);
      });
  }, []);

  /* -------- persisted template + name -------- */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      const p = JSON.parse(raw) as Persisted;
      if (p.template === "obsidian" || p.template === "emerald" || p.template === "chrome")
        setTemplate(p.template);
      if (p.name) setData((d) => ({ ...d, name: p.name as string }));
      if (p.position) setData((d) => ({ ...d, position: p.position as string }));
    } catch {
      /* ignore corrupt localStorage */
    }
  }, []);

  const persist = useCallback((patch: Persisted) => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      const cur = raw ? (JSON.parse(raw) as Persisted) : {};
      localStorage.setItem(LS_KEY, JSON.stringify({ ...cur, ...patch }));
    } catch {
      /* storage unavailable */
    }
  }, []);

  const chooseTemplate = (t: string) => {
    const v = (t === "emerald" || t === "chrome" ? t : "obsidian") as CardTemplate;
    setTemplate(v);
    persist({ template: v });
  };

  /* -------- source derivation -------- */
  const withAttrs = useMemo(
    () => (sessions ?? []).filter((s) => s.attrs && s.overall !== null),
    [sessions],
  );

  const deriveFromSource = useCallback(
    (quiet = true) => {
      if (mode === "manual") {
        const attrs = { ...DEFAULT_ATTRS };
        for (const k of ATTR_KEYS) {
          const v = Number(manualAttrs[k]);
          attrs[k] = Number.isFinite(v) ? Math.max(0, Math.min(99, Math.round(v))) : 50;
        }
        const ov = Number(manualOverall);
        setData((d) => ({
          ...d,
          attrs,
          overall: Number.isFinite(ov) ? Math.max(0, Math.min(99, Math.round(ov))) : 60,
        }));
        return;
      }

      let source: SessionSummary | null = null;
      if (mode === "session") source = withAttrs.find((s) => s.id === sessionId) ?? null;
      if (mode === "athlete") {
        const list = withAttrs.filter((s) => s.athleteId === athleteId);
        source = list[0] ?? null; // sessions list is newest-first
      }
      if (!source) {
        if (!quiet) toast.error("No scored session found for that source yet.");
        return;
      }
      const athlete = (athletes ?? []).find((a) => a.id === source?.athleteId);
      setData((d) => ({
        ...d,
        name: athlete?.name ?? source!.athlete?.name ?? d.name,
        attrs: source!.attrs as Attrs,
        overall: source!.overall as number,
      }));
    },
    [mode, manualAttrs, manualOverall, sessionId, athleteId, withAttrs, athletes],
  );

  // auto-derive whenever the picked source changes
  useEffect(() => {
    if (sessions === null || athletes === null) return;
    if (mode === "session" && !sessionId) {
      const first = withAttrs[0];
      if (first) {
        setSessionId(first.id);
        return;
      }
      return; // nothing scored yet - keep manual defaults visible
    }
    if (mode === "athlete" && !athleteId) {
      if ((athletes ?? []).length) {
        setAthleteId((athletes as AthleteDTO[])[0].id);
        return;
      }
      return;
    }
    deriveFromSource(true);
  }, [mode, sessionId, athleteId, sessions, athletes, withAttrs, deriveFromSource]);

  /* -------- confetti once on ELITE -------- */
  useEffect(() => {
    if (data.overall >= 90 && !eliteCelebrated.current) {
      eliteCelebrated.current = true;
      confetti({
        particleCount: 120,
        spread: 78,
        origin: { y: 0.4 },
        colors: ["#A3E635", "#22C55E", "#FBBF24", "#F5F7FA"],
        disableForReducedMotion: true,
      });
    }
    if (data.overall < 90) eliteCelebrated.current = false;
  }, [data.overall]);

  /* -------- 3D tilt -------- */
  const rawRx = useMotionValue(0);
  const rawRy = useMotionValue(0);
  const rx = useSpring(rawRx, { stiffness: 160, damping: 18 });
  const ry = useSpring(rawRy, { stiffness: 160, damping: 18 });

  const rarity = rarityOf(data.overall);
  const hasAnySource = withAttrs.length > 0 || mode === "manual";

  /* -------- actions -------- */
  const downloadPng = async () => {
    if (!cardRef.current) return;
    setDownloading(true);
    try {
      const { toPng } = await import("html-to-image");
      const dataUrl = await toPng(cardRef.current, {
        pixelRatio: 2,
        backgroundColor: TEMPLATE_BASE[template],
        cacheBust: true,
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = "pitchlab-card.png";
      a.click();
      toast.success("Card saved as pitchlab-card.png");
    } catch {
      toast.error("Could not render the PNG - try again in a moment.");
    } finally {
      setDownloading(false);
    }
  };

  const copyStats = async () => {
    const text = `PitchLab ${data.overall} OVR — PACE ${data.attrs.PACE} / POWER ${data.attrs.POWER} / TECHNIQUE ${data.attrs.TECHNIQUE} / BALANCE ${data.attrs.BALANCE} / AGILITY ${data.attrs.AGILITY}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Stats copied to clipboard");
    } catch {
      toast.error("Clipboard is blocked in this browser.");
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <IdCard className="size-5" />
            </span>
            Card Studio
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            FIFA-style player cards generated from your real biomechanics data.
          </p>
        </div>
        <Badge variant="outline" className={cn("h-7", rarity.chip)}>
          <Sparkles />
          {rarity.label} tier
        </Badge>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* ---------------- card preview ---------------- */}
        <div className="flex flex-col items-center gap-4">
          <motion.div
            style={{ rotateX: rx, rotateY: ry, transformPerspective: 1000 }}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const px = (e.clientX - rect.left) / rect.width - 0.5;
              const py = (e.clientY - rect.top) / rect.height - 0.5;
              rawRy.set(px * 12);
              rawRx.set(-py * 12);
            }}
            onMouseLeave={() => {
              rawRx.set(0);
              rawRy.set(0);
            }}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className="w-full max-w-sm"
          >
            <PlayerCard ref={cardRef} data={data} template={template} className="drop-shadow-2xl" />
          </motion.div>

          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" className="glow-lime" onClick={() => void downloadPng()} disabled={downloading}>
              {downloading ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              Download PNG
            </Button>
            <Button size="sm" variant="outline" onClick={() => void copyStats()}>
              <Copy className="size-3.5" />
              Copy stats
            </Button>
            <Button size="sm" variant="subtle" onClick={() => deriveFromSource(false)} disabled={!hasAnySource}>
              <RefreshCw className="size-3.5" />
              Regenerate
            </Button>
          </div>
          <p className="max-w-sm text-center text-[11px] leading-relaxed text-muted-foreground/75">
            Attributes come straight from measured cues - no invented numbers. Overall 90+ unlocks
            the animated ELITE shine.
          </p>
        </div>

        {/* ---------------- controls ---------------- */}
        <div className="flex flex-col gap-4">
          <Card>
            <CardContent className="grid gap-4 p-4">
              <div className="grid gap-2">
                <Label>Source</Label>
                <Select value={mode} onValueChange={(v) => setMode(v as Mode)}>
                  <SelectTrigger aria-label="Card source">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="session" disabled={(sessions ?? []).length === 0}>
                      A scored session
                    </SelectItem>
                    <SelectItem value="athlete" disabled={(athletes ?? []).length === 0}>
                      An athlete&rsquo;s latest session
                    </SelectItem>
                    <SelectItem value="manual">Manual entry</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {sessions === null || athletes === null ? (
                <div className="grid gap-2">
                  <Skeleton className="h-9" />
                  <Skeleton className="h-9" />
                </div>
              ) : mode === "session" ? (
                <div className="grid gap-2">
                  <Label>Session</Label>
                  <Select value={sessionId} onValueChange={setSessionId}>
                    <SelectTrigger aria-label="Pick a session">
                      <SelectValue placeholder="Pick a session" />
                    </SelectTrigger>
                    <SelectContent>
                      {withAttrs.length === 0 && (
                        <SelectItem value="none" disabled>
                          No finalized sessions yet
                        </SelectItem>
                      )}
                      {withAttrs.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.title} · OVR {s.overall}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground/80">
                    Finalize a session in Session HQ to give it attrs and an overall.
                  </p>
                </div>
              ) : mode === "athlete" ? (
                <div className="grid gap-2">
                  <Label>Athlete</Label>
                  <Select value={athleteId} onValueChange={setAthleteId}>
                    <SelectTrigger aria-label="Pick an athlete">
                      <SelectValue placeholder="Pick an athlete" />
                    </SelectTrigger>
                    <SelectContent>
                      {(athletes ?? []).map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground/80">
                    Uses the athlete&rsquo;s most recent scored session.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="manual-overall">Overall (0-99)</Label>
                    <Input
                      id="manual-overall"
                      type="number"
                      min={0}
                      max={99}
                      value={manualOverall}
                      onChange={(e) => setManualOverall(e.target.value)}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {ATTR_KEYS.map((k) => (
                      <div key={k} className="grid gap-1.5">
                        <Label htmlFor={`attr-${k}`} className="text-[10px] tracking-wider">
                          {k.slice(0, 3)}
                        </Label>
                        <Input
                          id={`attr-${k}`}
                          type="number"
                          min={0}
                          max={99}
                          className="h-8 px-2 text-xs"
                          value={manualAttrs[k]}
                          onChange={(e) => setManualAttrs((m) => ({ ...m, [k]: e.target.value }))}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-4 p-4">
              <div className="grid gap-2">
                <Label>Template</Label>
                <Tabs value={template} onValueChange={chooseTemplate}>
                  <TabsList className="w-full">
                    <TabsTrigger value="obsidian" className="flex-1">
                      Obsidian
                    </TabsTrigger>
                    <TabsTrigger value="emerald" className="flex-1">
                      Emerald
                    </TabsTrigger>
                    <TabsTrigger value="chrome" className="flex-1">
                      Chrome
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="card-name" className="flex items-center gap-1.5">
                  <UserRound className="size-3.5 text-muted-foreground" />
                  Athlete name
                </Label>
                <Input
                  id="card-name"
                  value={data.name}
                  maxLength={24}
                  onChange={(e) => {
                    setData((d) => ({ ...d, name: e.target.value }));
                    persist({ name: e.target.value });
                  }}
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="card-position">Position</Label>
                <Input
                  id="card-position"
                  value={data.position}
                  maxLength={3}
                  onChange={(e) => {
                    const v = e.target.value.toUpperCase();
                    setData((d) => ({ ...d, position: v }));
                    persist({ position: v });
                  }}
                  className="max-w-24"
                />
                <p className="text-[11px] text-muted-foreground/80">
                  ST, LW, CM, CB... whatever tells the story.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
