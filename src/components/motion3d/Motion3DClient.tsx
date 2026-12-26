"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  Boxes,
  Camera,
  CircleDot,
  Download,
  Ghost,
  Loader2,
  Orbit,
  Pause,
  Play,
  RotateCcw,
  Send,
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { engineFetchHeaders, useEngineStore } from "@/lib/engines";
import {
  computeMetrics3d,
  storedIndex,
  storedSeriesFps,
} from "@/lib/motion3d/metrics3d";
import { asMesh, asOnDevice, type BallEst, type ClipWithAnalysis, type MeshData, type Side } from "@/lib/types";
import { mapBallTrackToScene } from "@/lib/motion3d/balltrack3d";
import type * as THREE from "three";
import { MotionScene, type BodyMeshMode, type CameraPreset } from "@/components/motion3d/Scene";

const SPEEDS = ["0.25", "0.5", "1"] as const;

/** Light clip row for the picker (from /api/clips). */
interface ClipListItem {
  id: string;
  name: string;
  createdAt: string;
  analysis: {
    id: string;
    score: number | null;
    ball: BallEst;
    kicker: Side;
    hasWorld: boolean;
  } | null;
}

/**
 * 3D Motion Lab — rebuilds a stored kick from world landmarks, orbits the
 * contact frame and computes TRUE-3D metrics (no sim).
 */
export function Motion3DClient() {
  const router = useRouter();
  const [clips, setClips] = useState<ClipListItem[] | null>(null);
  const [clipId, setClipId] = useState<string>("");
  const [full, setFull] = useState<ClipWithAnalysis | null>(null);
  const [loading, setLoading] = useState(false);

  // playback
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<string>("0.5");
  const [ghost, setGhost] = useState(false);
  const [bodyMeshOn, setBodyMeshOn] = useState(true);
  const [ballFlight, setBallFlight] = useState(true);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("side");
  const [sending, setSending] = useState(false);

  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const frameIdxRef = useRef(0);
  const glRef = useRef<THREE.WebGLRenderer | null>(null);

  const engines = useEngineStore((s) => s.engines);
  const meshEngine =
    engines.advanced.enabled && engines.advanced.endpoint ? ("advanced" as const) : null;

  useEffect(() => {
    fetch("/api/clips")
      .then((r) => r.json())
      .then((d: ClipListItem[]) => setClips(Array.isArray(d) ? d : []))
      .catch(() => setClips([]));
  }, []);

  const withWorld = useMemo(
    () => (clips ?? []).filter((c) => c.analysis?.hasWorld),
    [clips],
  );

  // ?clip=<id> deep link (query string — the route is static, so useParams
  // would always be undefined here)
  useEffect(() => {
    if (!clips) return;
    const wanted = new URLSearchParams(window.location.search).get("clip");
    if (wanted && withWorld.some((c) => c.id === wanted)) setClipId(wanted);
    else if (wanted) {
      toast.error("That clip has no 3D world landmarks yet - analyze it again in the Kick Lab.");
    }
  }, [clips, withWorld]);

  const loadClip = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/clips/${id}`);
      if (!res.ok) throw new Error("Could not load the clip");
      const data = (await res.json()) as ClipWithAnalysis;
      setFull(data);
      setFrameIdx(0);
      setPlaying(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Load failed");
      setFull(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (clipId) void loadClip(clipId);
    else setFull(null);
  }, [clipId, loadClip]);

  const analysis = full?.analysis ?? null;
  const worldFrames = useMemo(() => analysis?.worldKeypoints ?? [], [analysis]);
  const hasWorldData = worldFrames.length >= 2;
  const sFps = storedSeriesFps(worldFrames);
  const contactIdx = useMemo(
    () =>
      analysis && full
        ? storedIndex(analysis.contactFrame, full.fps, worldFrames)
        : 0,
    [analysis, full, worldFrames],
  );

  /** the frame sent to the SAM 3D Body mesh fit: the full-resolution contact
   *  frame stored at analysis time, falling back to the 360 px poster for
   *  older clips (mesh quality is bounded by the input resolution). */
  const contactFrameSrc = useMemo(() => {
    const v = analysis?.vision as Record<string, unknown> | null | undefined;
    const shot = v && typeof v.contactFrame === "string" ? v.contactFrame : "";
    return shot || full?.thumb || "";
  }, [analysis, full]);

  const meshData: MeshData | null = useMemo(
    () => (analysis?.vision ? asMesh((analysis.vision as Record<string, unknown>).mesh) : null),
    [analysis],
  );

  const onDevice = useMemo(
    () => (analysis?.vision ? asOnDevice((analysis.vision as Record<string, unknown>).ondevice) : null),
    [analysis],
  );

  /** measured ball flight mapped onto the side plane (null without a track) */
  const ballArc = useMemo(
    () =>
      onDevice && analysis && full
        ? mapBallTrackToScene(onDevice, analysis.keypoints, full.width, full.height)
        : null,
    [onDevice, analysis, full],
  );

  const bodyMesh: BodyMeshMode = !bodyMeshOn
    ? "off"
    : meshData
      ? "mesh"
      : "athlete";

  const metrics = useMemo(
    () =>
      analysis && full
        ? computeMetrics3d(
            worldFrames,
            analysis.keypoints,
            analysis.kicker,
            analysis.contactFrame,
            full.fps,
          )
        : null,
    [analysis, full, worldFrames],
  );

  // playback loop (outside the canvas, like the studio transport).
  // FRAME-GATED like OverlayPlayer: setTime fires only when the rounded
  // frame index changes — a float frameIdx state update on every rAF tick
  // re-rendered the whole lab at display refresh rate (up to 144 no-op
  // renders/s). The float accumulator lives in the effect closure.
  useEffect(() => {
    if (!playing || !hasWorldData) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    const rate = Number(speed) || 1;
    lastTsRef.current = performance.now();
    let acc = frameIdxRef.current;
    let lastFrame = Math.round(acc);
    const loop = (ts: number) => {
      const dt = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      acc += dt * rate * sFps;
      if (acc >= worldFrames.length) acc = 0;
      const f = Math.round(acc);
      if (f !== lastFrame) {
        lastFrame = f;
        frameIdxRef.current = acc;
        setFrameIdx(acc);
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, speed, sFps, hasWorldData, worldFrames.length]);

  // keep the displayed frame integer
  const frame = Math.round(frameIdx);

  const downloadPng = () => {
    const gl = glRef.current;
    if (!gl) return;
    try {
      const url = gl.domElement.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = "pitchlab-motion3d.png";
      a.click();
      toast.success("3D frame saved as PNG");
    } catch {
      toast.error("Could not capture the canvas.");
    }
  };

  /** Send the stored full-resolution contact frame to the Advanced Engine's
   *  SAM 3D Body stage and store the returned MHR mesh on the analysis. */
  const sendContactFrame = async () => {
    if (!analysis || !meshEngine || !full) return;
    setSending(true);
    try {
      const cfg = useEngineStore.getState().engines[meshEngine];
      const res = await fetch(`/api/engines/advanced/pose`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...engineFetchHeaders(cfg),
        },
        body: JSON.stringify({
          endpoint: cfg.endpoint,
          frameImageDataUrl: contactFrameSrc || full.thumb,
          meta: { fps: full.fps },
        }),
      });
      const data = (await res.json()) as
        | { vertices: [number, number, number][]; faces: [number, number, number][]; joints?: [number, number, number][] }
        | { error: string };
      if ("error" in data || !Array.isArray(data.vertices)) {
        throw new Error("error" in data ? data.error : "Worker returned no mesh");
      }
      // store into analysis.vision.mesh (merged PATCH); source "sam3d" is
      // the producing model (SAM 3D Body / MHR) — legacy rows may say "smplx".
      const patch = await fetch(`/api/analyses/${analysis.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vision: { mesh: { ...data, source: "sam3d" } },
        }),
      });
      if (!patch.ok) throw new Error("Could not store the mesh on the analysis");
      await loadClip(full.id);
      setBodyMeshOn(true);
      toast.success("SAM 3D Body mesh stored - toggle the surface on");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Mesh request failed");
    } finally {
      setSending(false);
    }
  };

  const onGlReady = useCallback((gl: THREE.WebGLRenderer) => {
    glRef.current = gl;
  }, []);

  /* ---------------- render ---------------- */
  if (clips === null) {
    return (
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <Skeleton className="h-16" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[520px]" />
          <Skeleton className="h-[520px]" />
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
              <Boxes className="size-5" />
            </span>
            3D Motion Lab
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            World landmarks rebuilt in 3D - orbit the strike, ghost the contact, read true-3D
            angles.
          </p>
        </div>
        {full && analysis && (
          <Badge variant="secondary" className="h-7">
            score {analysis.score ?? "--"} · {analysis.kicker === "right" ? "right" : "left"} foot
          </Badge>
        )}
      </div>

      {withWorld.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
              <Boxes className="size-5" />
            </span>
            <div>
              <p className="text-sm font-semibold">No 3D data yet</p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                The Kick Lab stores world landmarks with every on-device analysis. Analyze and
                save a kick, then open it here to orbit the strike in 3D.
              </p>
            </div>
            <Button asChild size="sm" className="glow-lime">
              <Link href="/studio">
                <Target className="size-3.5" />
                Analyze in Kick Lab
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_370px]">
          {/* ---------------------------------------- scene column */}
          <div className="flex min-w-0 flex-col gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <Label className="sr-only">Clip</Label>
                    <Select value={clipId} onValueChange={setClipId}>
                      <SelectTrigger className="max-w-full">
                        <SelectValue placeholder="Pick a clip with world landmarks" />
                      </SelectTrigger>
                      <SelectContent>
                        {withWorld.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                            {c.analysis?.score !== null && c.analysis?.score !== undefined
                              ? ` - ${c.analysis.score}`
                              : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <ToggleGroup
                    type="single"
                    value={cameraPreset}
                    onValueChange={(v) => {
                      if (v) setCameraPreset(v as CameraPreset);
                    }}
                    variant="default"
                    size="sm"
                  >
                    <ToggleGroupItem value="side" aria-label="Side camera">
                      <Camera className="size-3.5" />
                      Side
                    </ToggleGroupItem>
                    <ToggleGroupItem value="front" aria-label="Front camera">
                      <Camera className="size-3.5" />
                      Front
                    </ToggleGroupItem>
                    <ToggleGroupItem value="free" aria-label="Free orbit camera">
                      <Orbit className="size-3.5" />
                      Free
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>

                <div className="relative h-[460px] overflow-hidden rounded-xl border border-border bg-[#05060A] md:h-[540px]">
                  {loading && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#05060A]/70">
                      <Loader2 className="size-5 animate-spin text-primary" />
                    </div>
                  )}
                  {hasWorldData ? (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.4 }}
                      className="h-full w-full"
                    >
                      <MotionScene
                        frames={worldFrames}
                        kicker={analysis?.kicker ?? "right"}
                        frameIdx={frame}
                        contactIdx={contactIdx}
                        ghost={ghost}
                        bodyMesh={bodyMesh}
                        meshData={meshData}
                        cameraPreset={cameraPreset}
                        ballArc={ballArc}
                        ballFlight={ballFlight}
                        onGlReady={onGlReady}
                      />
                    </motion.div>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                      <Boxes className="size-6 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">
                        {full
                          ? "This clip has no stored world landmarks (remote analysis)."
                          : "Pick a clip to rebuild it in 3D."}
                      </p>
                    </div>
                  )}
                  {bodyMesh === "athlete" && (
                    <Badge className="absolute left-3 top-3 z-10" variant="success">
                      REAL 3D BODY
                    </Badge>
                  )}
                  {bodyMesh === "mesh" && (
                    <Badge className="absolute left-3 top-3 z-10" variant="success">
                      {meshData?.source === "smplx" ? "SMPL-X mesh" : "SAM 3D mesh"} · static at contact
                    </Badge>
                  )}
                  {ballFlight && ballArc && (
                    <Badge className="absolute right-3 top-3 z-10" variant="secondary">
                      <CircleDot className="size-3" />
                      measured flight
                    </Badge>
                  )}
                </div>

                {/* playback bar */}
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white/[0.02] p-2">
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => setPlaying((p) => !p)}
                    disabled={!hasWorldData}
                    aria-label={playing ? "Pause" : "Play"}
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
                  <div className="relative min-w-40 flex-1 px-1">
                    <Slider
                      value={[frame]}
                      min={0}
                      max={Math.max(1, worldFrames.length - 1)}
                      step={1}
                      onValueChange={(v) => {
                        setPlaying(false);
                        const next = v[0] ?? 0;
                        frameIdxRef.current = next;
                        setFrameIdx(next);
                      }}
                      aria-label="Scrub frames"
                    />
                    {worldFrames.length > 1 && (
                      <span
                        className="pointer-events-none absolute top-1/2 -mt-1.5 size-2 rotate-45 bg-primary"
                        style={{
                          left: `calc(${(contactIdx / (worldFrames.length - 1)) * 100}% - 4px)`,
                        }}
                        aria-hidden
                      />
                    )}
                  </div>
                  <span className="tabular text-[11px] text-muted-foreground">
                    f {frame + 1}/{Math.max(1, worldFrames.length)} ·{" "}
                    {(frame / Math.max(1, sFps)).toFixed(2)}s
                    {frame === contactIdx && (
                      <span className="ml-1 font-semibold text-primary">CONTACT</span>
                    )}
                  </span>
                  <label className="flex cursor-pointer items-center gap-2">
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Ghost className="size-3.5" />
                      Ghost mode
                    </span>
                    <Switch
                      checked={ghost}
                      onCheckedChange={setGhost}
                      aria-label="Toggle ghost poses"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <CircleDot className="size-3.5" />
                      Ball flight
                    </span>
                    <Switch
                      checked={ballFlight}
                      onCheckedChange={setBallFlight}
                      disabled={!ballArc}
                      aria-label="Toggle measured ball flight"
                    />
                  </label>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* ---------------------------------------- right panel */}
          <aside className="flex flex-col gap-4" aria-label="True-3D metrics">
            <Card>
              <CardContent className="grid gap-3 p-4">
                <div>
                  <p className="micro">True-3D metrics at contact</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground/75">
                    Computed from world landmarks in meters - not the 2D projection.
                  </p>
                </div>
                <MetricRow
                  label="Knee angle (3D)"
                  value={metrics?.kneeAngle3d}
                  unit="deg"
                  hint="hip-knee-ankle in 3D at contact"
                />
                <MetricRow
                  label="Hip flexion (3D)"
                  value={metrics?.hipFlexion3d}
                  unit="deg"
                  hint="torso vs thigh at contact"
                />
                <MetricRow
                  label="Kick-foot speed peak"
                  value={metrics?.footSpeedMs}
                  unit="m/s"
                  extra={metrics?.footSpeedKmh !== null && metrics?.footSpeedKmh !== undefined ? `${metrics.footSpeedKmh} km/h` : undefined}
                  hint="3D ankle speed around contact"
                />
                {ballArc && ballArc.speedKmh !== null && (
                  <MetricRow
                    label="Ball exit speed (measured)"
                    value={ballArc.speedKmh}
                    unit="km/h"
                    hint="D-FINE/EdgeTAM track fit through your body scale"
                  />
                )}
                {ballArc && ballArc.launchDeg !== null && (
                  <MetricRow
                    label="Launch angle (measured)"
                    value={ballArc.launchDeg}
                    unit="deg"
                    extra={ballArc.carryM !== null ? `carry ~${ballArc.carryM} m (proj)` : undefined}
                    hint="Ball trajectory rise off the measured track"
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardContent className="grid gap-3 p-4">
                <p className="micro">3D vs 2D knee angle</p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="default" className="h-7">
                    <span className="tabular font-semibold">
                      3D {metrics?.kneeAngle3d !== null && metrics?.kneeAngle3d !== undefined ? `${metrics.kneeAngle3d}°` : "--"}
                    </span>
                  </Badge>
                  <Badge variant="warn" className="h-7">
                    <span className="tabular font-semibold">
                      2D {metrics?.kneeAngle2d !== null && metrics?.kneeAngle2d !== undefined ? `${metrics.kneeAngle2d}°` : "--"}
                    </span>
                  </Badge>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground/75">
                  The 2D number is the same measurement flattened into the camera plane - the gap
                  is out-of-plane rotation the flat overlay cannot see.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="grid gap-3 p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="micro">Body surface</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground/75">
                      {meshData
                        ? `Real ${meshData.source === "smplx" ? "SMPL-X" : "SAM 3D Body"} mesh stored on this analysis - a static reconstruction of the contact frame. Switch below to replay the articulated athlete.`
                        : "Default: the articulated athlete driven by your captured world landmarks - real motion, stylized surface."}
                    </p>
                  </div>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Switch
                        checked={bodyMeshOn}
                        onCheckedChange={(v) => setBodyMeshOn(v)}
                        aria-label="Toggle body surface"
                      />
                    </TooltipTrigger>
                    <TooltipContent>
                      Off shows the raw landmark skeleton; the Advanced Engine&apos;s SAM 3D
                      Body stage upgrades the surface to a photoreal MHR mesh
                    </TooltipContent>
                  </Tooltip>
                </div>

                {meshEngine ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void sendContactFrame()}
                    disabled={sending || !contactFrameSrc}
                  >
                    {sending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                    Send contact frame (SAM 3D Body)
                  </Button>
                ) : (
                  <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
                    <Link href="/engines">
                      <Boxes className="size-3.5" />
                      Connect the Advanced Engine in Engine Hub
                    </Link>
                  </Button>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardContent className="grid gap-2 p-4">
                <Button variant="outline" size="sm" onClick={downloadPng} disabled={!hasWorldData}>
                  <Download className="size-3.5" />
                  Download PNG
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => router.push("/vault")}
                >
                  <RotateCcw className="size-3.5" />
                  Back to vault
                </Button>
              </CardContent>
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}

function MetricRow({
  label,
  value,
  unit,
  extra,
  hint,
}: {
  label: string;
  value: number | null | undefined;
  unit: string;
  extra?: string;
  hint: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-white/[0.02] p-3">
      <p className="micro">{label}</p>
      <p className="mt-1 flex items-baseline gap-1.5">
        <span
          className={
            value !== null && value !== undefined
              ? "tabular text-xl font-bold text-foreground"
              : "tabular text-xl font-bold text-muted-foreground"
          }
        >
          {value !== null && value !== undefined ? value : "--"}
        </span>
        {value !== null && value !== undefined && (
          <span className="text-xs font-medium text-muted-foreground">{unit}</span>
        )}
        {extra && (
          <Badge variant="secondary" className="ml-auto">
            <span className="tabular">{extra}</span>
          </Badge>
        )}
      </p>
      <p className="mt-1 text-[11px] leading-tight text-muted-foreground/70">{hint}</p>
    </div>
  );
}
