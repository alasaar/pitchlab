"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  ArrowRight,
  Columns2,
  Crosshair,
  LibraryBig,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  Target,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { OverlayPlayer } from "@/components/studio/OverlayPlayer";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { storedToViewer } from "@/lib/analysis/review";
import { clamp, mean } from "@/lib/utils";
import type {
  Attrs,
  BallEst,
  ClipAnalysis,
  Side,
  StoredAnalysis,
} from "@/lib/types";

/** Light clip row from /api/clips (analysis is the light shape). */
interface ClipListItem {
  id: string;
  name: string;
  createdAt: string;
  durSec: number;
  fps: number;
  width: number;
  height: number;
  analysis: {
    id: string;
    score: number | null;
    ball: BallEst;
    kicker: Side;
    hasKeypoints: boolean;
    hasWorld: boolean;
  } | null;
}

type ReviewResponse = StoredAnalysis & {
  clip: { id: string; name: string; fps: number; width: number; height: number; durSec: number };
};

const SPEEDS = ["0.25", "0.5", "1", "2"] as const;
const ATTR_KEYS: (keyof Attrs)[] = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"];

/** Shared-sync frame mapping (documented in the component). */
function frameFor(
  viewer: ClipAnalysis | null,
  progress: number,
  offset: number,
  syncOnContact: boolean,
): number {
  if (!viewer) return 0;
  const n = Math.max(1, viewer.frames.length);
  const c = clamp(viewer.contactFrame, 0, n - 1);
  let f: number;
  if (syncOnContact) {
    // contact sits at 50% of the shared slider: approach before, follow after
    f =
      progress <= 0.5
        ? (progress / 0.5) * c
        : c + ((progress - 0.5) / 0.5) * Math.max(0, n - 1 - c);
  } else {
    f = progress * (n - 1);
  }
  return clamp(Math.round(f) + offset, 0, n - 1);
}

function viewerDur(v: ClipAnalysis | null): number {
  if (!v) return 1;
  return v.frames.length ? v.frames.length / Math.max(1, v.fps) : Math.max(0.2, v.durSec);
}

/**
 * Compare Studio — two stored analyses replayed side by side with one shared
 * transport, an alignment diff table and an alignment score ring.
 */
export function CompareClient() {
  const [clips, setClips] = useState<ClipListItem[] | null>(null);
  const [pickA, setPickA] = useState<string>("");
  const [pickB, setPickB] = useState<string>("");
  const [viewerA, setViewerA] = useState<ClipAnalysis | null>(null);
  const [viewerB, setViewerB] = useState<ClipAnalysis | null>(null);
  const [metaA, setMetaA] = useState<ReviewResponse | null>(null);
  const [metaB, setMetaB] = useState<ReviewResponse | null>(null);
  const [loading, setLoading] = useState(false);

  // shared transport
  const [progress, setProgress] = useState(0.5);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<string>("0.5");
  const [syncOnContact, setSyncOnContact] = useState(true);
  const [offsetA, setOffsetA] = useState(0);
  const [offsetB, setOffsetB] = useState(0);

  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const progressRef = useRef(progress);
  progressRef.current = progress;

  useEffect(() => {
    fetch("/api/clips")
      .then((r) => r.json())
      .then((d: ClipListItem[]) => setClips(Array.isArray(d) ? d : []))
      .catch(() => setClips([]));
  }, []);

  const analyzed = useMemo(
    () => (clips ?? []).filter((c) => c.analysis),
    [clips],
  );

  const loadSide = useCallback(async (side: "a" | "b", analysisId: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/analyses/${analysisId}`);
      if (!res.ok) throw new Error("Could not load this analysis");
      const data = (await res.json()) as ReviewResponse;
      const viewer = storedToViewer(data, {
        fps: data.clip.fps,
        width: data.clip.width,
        height: data.clip.height,
        durSec: data.clip.durSec,
      });
      if (side === "a") {
        setViewerA(viewer);
        setMetaA(data);
        setOffsetA(0);
      } else {
        setViewerB(viewer);
        setMetaB(data);
        setOffsetB(0);
      }
      setProgress(0.5);
    } catch {
      if (side === "a") {
        setViewerA(null);
        setMetaA(null);
      } else {
        setViewerB(null);
        setMetaB(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // load on pick
  useEffect(() => {
    if (pickA) void loadSide("a", pickA);
    else {
      setViewerA(null);
      setMetaA(null);
    }
  }, [pickA, loadSide]);
  useEffect(() => {
    if (pickB) void loadSide("b", pickB);
    else {
      setViewerB(null);
      setMetaB(null);
    }
  }, [pickB, loadSide]);

  // shared playback loop
  useEffect(() => {
    if (!playing || !viewerA || !viewerB) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    const rate = Number(speed) || 1;
    const shared = Math.max(viewerDur(viewerA), viewerDur(viewerB)) * 2; // full slider = 2x longest clip span
    lastTsRef.current = performance.now();
    const loop = (ts: number) => {
      const dt = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      let p = progressRef.current + (dt * rate) / shared;
      if (p >= 1) p = 0;
      progressRef.current = p;
      setProgress(p);
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, speed, viewerA, viewerB]);

  const frameA = frameFor(viewerA, progress, offsetA, syncOnContact);
  const frameB = frameFor(viewerB, progress, offsetB, syncOnContact);

  /* ---------------- alignment analysis ---------------- */
  const cueRows = useMemo(() => {
    if (!viewerA || !viewerB) return [];
    const byIdB = new Map(viewerB.metrics.map((m) => [m.id, m] as const));
    const rows: {
      id: string;
      name: string;
      unit: string;
      a: number | null;
      b: number | null;
      delta: number | null;
      scoreA: number | null;
      scoreB: number | null;
    }[] = [];
    for (const m of viewerA.metrics) {
      const other = byIdB.get(m.id);
      if (!other) continue;
      const a = m.value;
      const b = other.value;
      rows.push({
        id: m.id,
        name: m.name,
        unit: m.unit,
        a,
        b,
        delta: a !== null && b !== null ? Math.round(Math.abs(a - b) * 10) / 10 : null,
        scoreA: m.score,
        scoreB: other.score,
      });
    }
    return rows;
  }, [viewerA, viewerB]);

  const alignmentScore = useMemo(() => {
    const both = cueRows.filter((r) => r.scoreA !== null && r.scoreB !== null);
    if (!both.length) return null;
    const diffs = both.map((r) => Math.abs((r.scoreA as number) - (r.scoreB as number)));
    return Math.round(100 - (mean(diffs) ?? 0));
  }, [cueRows]);

  const attrRows = useMemo(() => {
    if (!viewerA || !viewerB) return [];
    return ATTR_KEYS.map((k) => ({
      key: k,
      a: viewerA.attrs[k],
      b: viewerB.attrs[k],
      delta: viewerA.attrs[k] - viewerB.attrs[k],
    }));
  }, [viewerA, viewerB]);

  const winnerOf = (r: (typeof cueRows)[number]): "a" | "b" | null => {
    if (r.scoreA === null || r.scoreB === null || r.scoreA === r.scoreB) return null;
    return r.scoreA > r.scoreB ? "a" : "b";
  };

  const deltaTone = (r: (typeof cueRows)[number]): "success" | "warn" | "danger" => {
    if (r.delta === null) return "success";
    const ref = Math.max(Math.abs(r.a ?? 0), Math.abs(r.b ?? 0), 1);
    const rel = r.delta / ref;
    if (rel < 0.05) return "success";
    if (rel < 0.15) return "warn";
    return "danger";
  };

  /* ---------------- render ---------------- */
  if (clips === null) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-24" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <Columns2 className="size-5" />
            </span>
            Compare Studio
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Two kicks, one synced transport - align on contact and see exactly what changed.
          </p>
        </div>
        {analyzed.length >= 2 && (
          <Badge variant="secondary" className="h-7">
            {analyzed.length} analyzed clip{analyzed.length === 1 ? "" : "s"}
          </Badge>
        )}
      </div>

      {analyzed.length < 2 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
              <Columns2 className="size-5" />
            </span>
            <div>
              <p className="text-sm font-semibold">Pick two analyzed kicks to compare</p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                The Compare Studio lines up two stored analyses on their contact frames. Analyze
                and save at least two kicks first - then duel yourself across sessions.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild size="sm" className="glow-lime">
                <Link href="/studio">
                  <Target className="size-3.5" />
                  Analyze in Kick Lab
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/vault">
                  <LibraryBig className="size-3.5" />
                  Pick from vault
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* pickers */}
          <Card>
            <CardContent className="grid gap-4 p-4 md:grid-cols-2">
              {(["a", "b"] as const).map((side) => {
                const pick = side === "a" ? pickA : pickB;
                const setPick = side === "a" ? setPickA : setPickB;
                const options = analyzed.filter(
                  (c) => c.analysis && c.analysis.id !== (side === "a" ? pickB : pickA),
                );
                return (
                  <div key={side} className="grid content-start gap-1.5">
                    <Label className="flex items-center gap-2">
                      <span
                        className={
                          side === "a"
                            ? "flex size-5 items-center justify-center rounded-md bg-primary/15 text-[10px] font-bold text-primary"
                            : "flex size-5 items-center justify-center rounded-md bg-secondary/15 text-[10px] font-bold text-secondary"
                        }
                      >
                        {side.toUpperCase()}
                      </span>
                      Clip {side.toUpperCase()}
                    </Label>
                    <Select value={pick || undefined} onValueChange={setPick}>
                      <SelectTrigger>
                        <SelectValue placeholder="Pick an analyzed clip" />
                      </SelectTrigger>
                      <SelectContent>
                        {options.map((c) => (
                          <SelectItem key={c.id} value={c.analysis?.id ?? c.id}>
                            {c.name}
                            {c.analysis?.score !== null && c.analysis?.score !== undefined
                              ? ` - ${c.analysis.score}`
                              : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {(loading || !viewerA || !viewerB) && (pickA || pickB) ? (
            <Card className="border-dashed">
              <CardContent className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
                {loading ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Loading stored analyses...
                  </>
                ) : (
                  "Pick a clip for the other side to start the duel."
                )}
              </CardContent>
            </Card>
          ) : null}

          {viewerA && viewerB && (
            <>
              {/* dual viewers */}
              <div className="grid items-start gap-4 lg:grid-cols-2">
                {(
                  [
                    ["A", viewerA, metaA, frameA, offsetA, setOffsetA],
                    ["B", viewerB, metaB, frameB, offsetB, setOffsetB],
                  ] as const
                ).map(([label, viewer, meta, frame, offset, setOffset], i) => (
                  <motion.div
                    key={label}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, delay: i * 0.06 }}
                  >
                    <Card>
                      <CardContent className="p-4">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="micro">{label === "A" ? "Clip A" : "Clip B"}</p>
                            <p className="truncate text-sm font-semibold">{meta?.clip.name}</p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge variant={label === "A" ? "default" : "secondary"}>
                              score {meta?.score ?? "--"}
                            </Badge>
                            {viewer.frames.length === 0 && (
                              <Badge variant="outline">Remote analysis - no keypoint replay</Badge>
                            )}
                          </div>
                        </div>
                        <OverlayPlayer
                          analysis={viewer}
                          showToggles={i === 0}
                          hideTransport
                          syncFrame={frame}
                        />
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="tabular text-[11px] text-muted-foreground">
                            f {frame + 1}/{Math.max(1, viewer.frames.length)}
                            {viewer.frames.length
                              ? ` · contact f ${clamp(viewer.contactFrame, 0, viewer.frames.length - 1) + 1}`
                              : ""}
                          </span>
                          <div className="flex items-center gap-1">
                            <span className="micro">offset</span>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setOffset(offset - 1)}
                              disabled={!viewer.frames.length}
                              aria-label={`Nudge clip ${label} one frame earlier`}
                            >
                              <Minus className="size-3.5" />
                            </Button>
                            <span className="tabular w-8 text-center text-xs font-semibold">
                              {offset > 0 ? `+${offset}` : offset}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setOffset(offset + 1)}
                              disabled={!viewer.frames.length}
                              aria-label={`Nudge clip ${label} one frame later`}
                            >
                              <Plus className="size-3.5" />
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </motion.div>
                ))}
              </div>

              {/* shared transport */}
              <Card className="sticky bottom-3 z-10 border-primary/20 bg-card/95 backdrop-blur">
                <CardContent className="flex flex-wrap items-center gap-3 p-3">
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => setPlaying((p) => !p)}
                    aria-label={playing ? "Pause both" : "Play both"}
                  >
                    {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                  </Button>
                  <Select value={speed} onValueChange={setSpeed}>
                    <SelectTrigger className="h-8 w-[74px] rounded-lg text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SPEEDS.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}x
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="min-w-40 flex-1 px-1">
                    <Slider
                      value={[Math.round(progress * 100)]}
                      min={0}
                      max={100}
                      step={1}
                      onValueChange={(v) => setProgress((v[0] ?? 0) / 100)}
                      aria-label="Shared scrub position"
                    />
                  </div>
                  <span className="tabular text-[11px] text-muted-foreground">
                    {syncOnContact ? "contact @ 50%" : "0-100% of each clip"}
                  </span>
                  <label className="flex cursor-pointer items-center gap-2">
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Crosshair className="size-3.5 text-primary" />
                      Sync on contact
                    </span>
                    <Switch
                      checked={syncOnContact}
                      onCheckedChange={setSyncOnContact}
                      aria-label="Toggle contact-synced alignment"
                    />
                  </label>
                </CardContent>
              </Card>

              {/* alignment analysis */}
              <Card>
                <CardContent className="grid gap-6 p-5 lg:grid-cols-[220px_minmax(0,1fr)]">
                  <div className="flex flex-col items-center justify-center gap-2 border-border lg:border-r lg:pr-5">
                    <ScoreRing
                      value={alignmentScore}
                      size={150}
                      strokeWidth={12}
                      label="alignment"
                    />
                    <p className="max-w-52 text-center text-[11px] leading-relaxed text-muted-foreground/80">
                      100 minus the mean cue-score gap across the {cueRows.length} shared cues -
                      the closer your technique, the higher it reads.
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="micro mb-3">Per-cue diff</p>
                    <div className="overflow-x-auto rounded-xl border border-border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Cue</TableHead>
                            <TableHead className="text-right">A</TableHead>
                            <TableHead className="text-right">B</TableHead>
                            <TableHead className="text-right">Delta</TableHead>
                            <TableHead className="w-14 text-center">Winner</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {cueRows.map((r) => {
                            const winner = winnerOf(r);
                            return (
                              <TableRow key={r.id}>
                                <TableCell className="font-medium">{r.name}</TableCell>
                                <TableCell className="text-right">
                                  <span className="tabular">
                                    {r.a !== null ? `${r.a} ${r.unit}` : "--"}
                                  </span>
                                </TableCell>
                                <TableCell className="text-right">
                                  <span className="tabular">
                                    {r.b !== null ? `${r.b} ${r.unit}` : "--"}
                                  </span>
                                </TableCell>
                                <TableCell className="text-right">
                                  {r.delta !== null ? (
                                    <Badge variant={deltaTone(r)}>
                                      <span className="tabular">D {r.delta}</span>
                                    </Badge>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">--</span>
                                  )}
                                </TableCell>
                                <TableCell className="text-center">
                                  {winner && (
                                    <Badge
                                      className="bg-primary/15 text-primary"
                                      variant="secondary"
                                    >
                                      {winner === "a" ? "A" : "B"}
                                    </Badge>
                                  )}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    {/* attributes diff */}
                    <p className="micro mb-3 mt-5">Attributes</p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                      {attrRows.map((r) => (
                        <div
                          key={r.key}
                          className="rounded-xl border border-border bg-white/[0.02] p-3"
                        >
                          <p className="micro">{r.key}</p>
                          <p className="mt-1 flex items-baseline gap-1">
                            <span className="tabular text-sm font-bold text-foreground">
                              {r.a}
                            </span>
                            <ArrowRight className="size-3 text-muted-foreground" />
                            <span className="tabular text-sm font-bold text-foreground">
                              {r.b}
                            </span>
                          </p>
                          <Badge
                            variant={Math.abs(r.delta) < 3 ? "success" : r.delta > 0 ? "warn" : "danger"}
                            className="mt-1.5"
                          >
                            <span className="tabular">
                              {r.delta > 0 ? `+${r.delta}` : r.delta}
                            </span>
                          </Badge>
                        </div>
                      ))}
                    </div>

                    {/* ball chips */}
                    <p className="micro mb-3 mt-5">Ball speed</p>
                    <div className="flex flex-wrap gap-2">
                      {(["a", "b"] as const).map((s) => {
                        const ball = (s === "a" ? metaA : metaB)?.ball;
                        return (
                          <Badge
                            key={s}
                            variant={s === "a" ? "default" : "secondary"}
                            className="h-7"
                          >
                            <span className="tabular font-semibold">
                              {s.toUpperCase()} {ball?.speed_kmh ?? "--"} km/h
                            </span>
                            <span className="text-[10px] opacity-70">
                              {ball?.est === false ? "real" : "est"}
                            </span>
                          </Badge>
                        );
                      })}
                    </div>

                    <p className="mt-5 text-[11px] leading-relaxed text-muted-foreground/70">
                      Biomechanics here are 2D-projected. The 3D Motion Lab shows
                      the true-3D angles from world landmarks - and the SAM 3D
                      Body mesh when the Advanced Engine is connected.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
