"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  AudioLines,
  Boxes,
  Cpu,
  FileVideo,
  Footprints,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Target,
  TriangleAlert,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AnalyzeStepper, type AnalyzeStage } from "@/components/studio/AnalyzeStepper";
import { AttrsRow } from "@/components/studio/AttrsRow";
import { CueCards } from "@/components/studio/CueCards";
import { OverlayPlayer } from "@/components/studio/OverlayPlayer";
import { SaveDialog } from "@/components/studio/SaveDialog";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { ReviewedClipViewer } from "@/components/sessions/ReviewedClipViewer";
import { useAppStore, type EngineOverlayToggles } from "@/lib/store";
import {
  checkEngineHealth,
  engineConfigured,
  engineFetchHeaders,
  resolveAutoEngine,
  useEngineStore,
} from "@/lib/engines";
import { getOnDevice, getSam3, runSam3Segment } from "@/lib/analysis/segment";
import type { MappedEngineAnalysis } from "@/lib/engines-report";
import { draftId, useDraftStore } from "@/lib/draft";
import { speak } from "@/lib/speech";
import { cn } from "@/lib/utils";
import type { AthleteDTO, ClipAnalysis } from "@/lib/types";

type Stage = AnalyzeStage | "idle" | "error";
const EXAMPLES = [1, 2, 3] as const;

function cleanName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Kick clip";
}

function fmtMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function StudioClient() {
  const [file, setFileState] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [fileThumb, setFileThumb] = useState("");
  const [stage, setStage] = useState<Stage>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [analysis, setAnalysis] = useState<ClipAnalysis | null>(null);
  const [thumb, setThumb] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [savedClipId, setSavedClipId] = useState<string | null>(null);
  const [athletes, setAthletes] = useState<AthleteDTO[] | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [presetSessionId, setPresetSessionId] = useState<string | null>(null);
  const draft = useRef(draftId());

  const activeAthleteId = useAppStore((s) => s.activeAthleteId);
  const setActiveAthlete = useAppStore((s) => s.setActiveAthlete);
  const poseModel = useAppStore((s) => s.poseModel);
  const setPoseModel = useAppStore((s) => s.setPoseModel);
  const voiceOn = useAppStore((s) => s.voiceOn);
  const setVoiceOn = useAppStore((s) => s.setVoiceOn);
  const analysisEngine = useAppStore((s) => s.analysisEngine);
  const setAnalysisEngine = useAppStore((s) => s.setAnalysisEngine);
  const engineOverlay = useAppStore((s) => s.engineOverlay);
  const setEngineOverlay = useAppStore((s) => s.setEngineOverlay);
  const engineCfg = useEngineStore((s) => s.engines);
  const addDraft = useDraftStore((s) => s.add);
  const updateDraft = useDraftStore((s) => s.update);
  const removeDraft = useDraftStore((s) => s.remove);

  const remoteConfigured =
    engineCfg["pitchlab-engine"].enabled &&
    !!engineCfg["pitchlab-engine"].endpoint &&
    engineCfg["pitchlab-engine"].status === "ready";
  const sam3Enabled = engineConfigured(engineCfg.advanced);
  // real data states: SAM 3.1 worker payload = LIVE; on-device pack = the
  // real DEFAULT (matting + D-FINE/EdgeTAM); nothing = honest fallbacks
  const sam3Live = analysis ? !!getSam3(analysis) : false;
  const onDeviceLive = analysis ? !!getOnDevice(analysis) : false;
  const ballMeasured = analysis ? analysis.ball.est === false : false;
  const [sam3Busy, setSam3Busy] = useState(false);
  /** token that invalidates stale background SAM 3.1 runs (re-analyze / new file) */
  const sam3RunRef = useRef(0);
  // keep the select honest if the engine gets disconnected in the hub
  useEffect(() => {
    if (analysisEngine === "remote" && !remoteConfigured) setAnalysisEngine("auto");
  }, [analysisEngine, remoteConfigured, setAnalysisEngine]);

  // prefetch the D-FINE ball model on mount so the first analyze is quick
  useEffect(() => {
    void import("@/lib/analysis/ball").then((m) => m.warmupBallModel());
  }, []);

  const busy =
    stage === "model" ||
    stage === "extract" ||
    stage === "ball" ||
    stage === "matting" ||
    stage === "measuring" ||
    stage === "scoring";
  const analyzing = busy;

  // read search params on mount (avoid Suspense in this component)
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const review = sp.get("review");
    const session = sp.get("session");
    if (review) setReviewId(review);
    if (session) setPresetSessionId(session);
  }, []);

  useEffect(() => {
    fetch("/api/athletes")
      .then((r) => r.json())
      .then((d: AthleteDTO[]) => setAthletes(Array.isArray(d) ? d : []))
      .catch(() => setAthletes([]));
  }, []);

  /* ---------------- file handling ---------------- */
  const setFile = useCallback(
    async (f: File, label?: string) => {
      if (!f.type.startsWith("video/") && !f.name.endsWith(".mp4") && !f.name.endsWith(".webm") && !f.name.endsWith(".mov")) {
        toast.error("That is not a video file - use MP4, WebM or MOV.");
        return;
      }
      setVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(f);
      });
      setFileState(f);
      setAnalysis(null);
      setError(null);
      setStage("idle");
      setThumb("");
      setSavedClipId(null);
      setFileThumb("");
      const id = draftId();
      draft.current = id;
      addDraft({
        id,
        file: f,
        name: label ?? cleanName(f.name),
        thumb: "",
        status: "queued",
      });
      // preview thumbnail at 0.4 s
      const url = URL.createObjectURL(f);
      import("@/lib/analysis/pose").then((pose) => {
        pose
          .capturePoster(url, 0.4, 240)
          .then((data) => setFileThumb(data))
          .catch(() => undefined)
          .finally(() => URL.revokeObjectURL(url));
      });
    },
    [addDraft],
  );

  // consume a file handed over from another module (Live Coach recording)
  const consumedPending = useRef(false);
  useEffect(() => {
    if (consumedPending.current) return;
    const pending = useDraftStore.getState().pendingFile;
    if (pending && !reviewId) {
      consumedPending.current = true;
      useDraftStore.getState().setPendingFile(null);
      void setFile(pending.file, pending.name);
    }
  }, [setFile, reviewId]);

  const loadExample = async (n: (typeof EXAMPLES)[number]) => {
    try {
      toast.loading(`Loading Example Kick ${n}...`, { id: "example", duration: 8000 });
      const res = await fetch(`/examples/example_kick_${n}.mp4`);
      if (!res.ok) throw new Error("Example clip missing");
      const blob = await res.blob();
      await setFile(new File([blob], `example_kick_${n}.mp4`, { type: "video/mp4" }), `Example Kick ${n}`);
      toast.success(`Example Kick ${n} loaded`, { id: "example" });
    } catch {
      toast.error("Could not load the example clip.", { id: "example" });
    }
  };

  const reset = () => {
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    removeDraft(draft.current);
    setFileState(null);
    setAnalysis(null);
    setStage("idle");
    setError(null);
    setThumb("");
    setFileThumb("");
    setSavedClipId(null);
  };

  /* ---------------- analysis pipeline ---------------- */
  /** Remote path: forward the clip to the configured PitchLab Engine worker. */
  const analyzeRemote = async (
    pose: typeof import("@/lib/analysis/pose"),
  ): Promise<{ result: ClipAnalysis; poster: string }> => {
    const eng = useEngineStore.getState().engines["pitchlab-engine"];
    const fd = new FormData();
    fd.append("video", file as File);
    fd.append("endpoint", eng.endpoint);
    const res = await fetch("/api/engines/pitchlab-engine/analyze", {
      method: "POST",
      headers: engineFetchHeaders(eng),
      body: fd,
    });
    const data = (await res.json().catch(() => ({}))) as {
      analysis?: MappedEngineAnalysis;
      error?: string;
    };
    if (!res.ok || !data.analysis) {
      throw new Error(data.error ?? "The remote engine could not analyze this clip.");
    }
    setStage("scoring");
    const mapped = data.analysis;
    const result: ClipAnalysis = {
      engine: mapped.engine,
      kicker: mapped.kicker,
      contactFrame: mapped.contactFrame,
      contactSrc: "engine",
      fps: mapped.fps,
      width: mapped.width,
      height: mapped.height,
      durSec: mapped.durSec,
      phaseBounds: mapped.phaseBounds,
      metrics: mapped.metrics,
      biomechScore: mapped.biomechScore,
      score: mapped.score,
      ball: mapped.ball,
      attrs: mapped.attrs,
      ballProxy: null,
      kneeAngles: [],
      warnings: [],
      oneThing: mapped.oneThing,
      frames: [],
      worldFrames: [],
      vision: mapped.vision,
    };
    // poster at the engine's contact frame
    const posterUrl = videoUrl ?? "";
    const poster = posterUrl
      ? await pose.capturePoster(posterUrl, result.contactFrame / result.fps, 360).catch(() => "")
      : "";
    setThumb(poster);
    return { result, poster };
  };

  /**
   * Background SAM 3.1 pass: after an on-device analysis, the unified Advanced
   * Engine's segmentation stage runs when it is configured and healthy. The
   * overlay upgrades from the on-device pack to cloud-quality masks the
   * moment data lands — analysis is never blocked on the worker. Stale runs
   * are dropped via sam3RunRef.
   */
  const maybeRunSam3 = async (result: ClipAnalysis) => {
    if (!result.frames.length) return; // remote analyses carry no local frames
    const cfg = useEngineStore.getState().engines.advanced;
    if (!engineConfigured(cfg) || !file) return;
    const run = ++sam3RunRef.current;
    const health = await checkEngineHealth("advanced", cfg);
    if (!health.ok || run !== sam3RunRef.current) return;
    setSam3Busy(true);
    toast.loading("Advanced Engine: SAM 3.1 is segmenting the clip...", { id: "sam3", duration: 300_000 });
    try {
      const data = await runSam3Segment(file, result.frames, cfg);
      if (run !== sam3RunRef.current) return; // stale
      setAnalysis((prev) =>
        prev ? { ...prev, vision: { ...(prev.vision ?? {}), sam3: data } } : prev,
      );
      toast.success("SAM 3.1 LIVE: cloud-quality masks now render over the on-device pack.", { id: "sam3" });
    } catch (e) {
      if (run !== sam3RunRef.current) return;
      toast.info(
        `SAM 3.1 segmentation unavailable (${e instanceof Error ? e.message : "worker error"}) - the on-device real overlays stay.`,
        { id: "sam3", duration: 9000 },
      );
    } finally {
      if (run === sam3RunRef.current) setSam3Busy(false);
    }
  };

  const analyze = async () => {
    if (!file || busy) return;
    sam3RunRef.current++; // drop any in-flight background SAM 3 run
    setError(null);
    setAnalysis(null);
    setSavedClipId(null);
    setStage("model");
    updateDraft(draft.current, { status: "analyzing" });
    try {
      const pose = await import("@/lib/analysis/pose");
      const biomech = await import("@/lib/analysis/biomech");

      // resolve the engine: Auto probes the remote PitchLab Engine and picks
      // the best healthy option; explicit local/remote choices stay explicit.
      let target: "local" | "remote" = "local";
      if (analysisEngine === "remote" && remoteConfigured) {
        target = "remote";
      } else if (analysisEngine === "auto") {
        const resolved = await resolveAutoEngine(useEngineStore.getState().engines);
        target = resolved.mode;
        const cfgs = useEngineStore.getState().engines;
        if (target === "local" && engineConfigured(cfgs["pitchlab-engine"]) && resolved.health) {
          toast.info(
            `Auto: the remote engine is not healthy (${resolved.health.error ?? "unreachable"}) - staying on-device.`,
            { duration: 7000 },
          );
        }
      }

      // remote engine first; automatic on-device fallback on any failure
      if (target === "remote") {
        try {
          const { result: remoteResult, poster: remotePoster } = await analyzeRemote(pose);
          setAnalysis(remoteResult);
          setStage("done");
          updateDraft(draft.current, { status: "done", analysis: remoteResult, thumb: remotePoster });
          toast.success(`Remote engine decoded - score ${remoteResult.score}`);
          return;
        } catch (re) {
          toast.error(
            re instanceof Error ? `${re.message} Falling back to on-device.` : "Remote engine failed - falling back to on-device.",
          );
          setStage("model");
        }
      }

      const heightCm =
        athletes?.find((a) => a.id === activeAthleteId)?.heightCm ?? 175;

      const extract = await pose.extractKeypoints(file, {
        model: poseModel,
        onProgress: (p) => {
          setStage(p.stage === "model" || p.stage === "probe" ? "model" : p.stage === "extract" ? "extract" : "model");
          if (p.stage === "extract") setProgress({ done: p.done, total: p.total });
        },
      });

      /* ---------------- real-by-default on-device vision passes -------------
       * (1) D-FINE-Nano ball detection + track + launch physics
       * (2) MediaPipe person matting (244 KB, real mask overlay + follow cam)
       * (3) EdgeTAM pixel ball masks (WebGPU; auto-skipped without it)
       * Every pass degrades honestly — a failure never fakes data.        */
      const cmPerPx = biomech.estimateCmPerPx(
        extract.frames,
        extract.width,
        extract.height,
        heightCm,
      );
      // pose contact anchor: the ball pass samples DENSELY around the strike,
      // gates its launch search to this window and aims the plant-foot zoom
      // from it (the full biomech run below re-derives the final contact
      // frame from both signals afterwards)
      const poseContact = biomech.estimateContactFrame(
        extract.frames,
        extract.width,
        extract.height,
        extract.fps,
      );

      setStage("ball");
      setProgress({ done: 0, total: 0 });
      const ballMod = await import("@/lib/analysis/ball");
      // each pass is independent: a failure degrades honestly (no fake data)
      // and never kills the core pose analysis
      const ballPass = await ballMod.runBallPass(file, {
        frames: extract.frames,
        fps: extract.fps,
        width: extract.width,
        height: extract.height,
        contactIdx: poseContact?.idx ?? null,
        kicker: poseContact?.kicker ?? null,
        cmPerPx,
        onProgress: (done, total) => setProgress({ done, total }),
      }).catch(() => ballMod.emptyBallPass());

      setStage("matting");
      setProgress({ done: 0, total: 0 });
      const mattingMod = await import("@/lib/analysis/matting");
      const mat = await mattingMod.runMattingPass(file, {
        frames: extract.frames,
        fps: extract.fps,
        onProgress: (done, total) => setProgress({ done, total }),
      }).catch(() => mattingMod.emptyMattingResult());

      let edge: import("@/lib/analysis/ballmask").EdgeResult | null = null;
      const wantEdge = useAppStore.getState().engineOverlay.ballMask;
      if (wantEdge && ballPass.engine === "dfine" && ballPass.seed) {
        const bm = await import("@/lib/analysis/ballmask");
        if (await bm.edgeTameAvailable()) {
          edge = await bm.runBallMaskPass(file, {
            frames: extract.frames,
            fps: extract.fps,
            // prompt + start index describe the SAME frame by construction:
            // seed is the cluster's first det, track[0] its first point
            seed: { det: ballPass.seed, index: ballPass.track[0]?.i ?? 0 },
            detections: ballPass.track,
            onProgress: (done, total) => setProgress({ done, total }),
          }).catch(() => null);
          // DRIFT GUARD: the pixel-mask centroids must agree with the D-FINE
          // measurement of record. A tracker that wandered onto a lookalike
          // is dropped entirely — honest D-FINE track, never a catastrophe.
          if (edge?.available && edge.points.length && !ballMod.edgeAgreesWithTrack(edge.points, ballPass.track)) {
            edge = { available: false, reason: "drift", points: [], masks: [], ms: edge.ms };
          }
        }
      }

      setStage("measuring");
      await new Promise((r) => setTimeout(r, 300)); // let the step paint

      const ballMeasured =
        ballPass.launch.speed_kmh !== null && ballPass.seed
          ? {
              speed_kmh: ballPass.launch.speed_kmh,
              launch_deg: ballPass.launch.launch_deg,
              contactIdx: ballPass.launch.contactIdx,
              // the plant cue measures against the ball's position AT the
              // strike frame — reported by the launch fit for still AND
              // moving balls (place kick, volley, juggle) alike
              ballPosAtContact: ballPass.launch.ballPosAtContact ?? undefined,
            }
          : null;

      const result = biomech.analyzeKick({
        frames: extract.frames,
        worldFrames: extract.worldFrames,
        fps: extract.fps,
        width: extract.width,
        height: extract.height,
        durSec: extract.durSec,
        qa: extract.qa,
        heightCm,
        engine: `mediapipe-${poseModel}`,
        ballMeasured,
      });

      // store the on-device real vision payload (Prisma Json — no migration)
      if (ballPass.engine !== "none" || mat.frames.length > 0 || (edge?.available ?? false)) {
        const denseTrack =
          edge?.available && edge.points.length ? edge.points : ballPass.track;
        const ondevice = {
          frames: mat.frames.map((m) => {
            const bp = denseTrack.find((p) => Math.abs(p.t - m.t) < 1e-6) ?? null;
            return {
              t: m.t,
              player_bbox: m.bbox as [number, number, number, number],
              ball: bp ? { x: bp.x, y: bp.y, r: bp.r } : null,
              mask_rle: m.rle,
            };
          }),
          ball_track: denseTrack.map((p) => ({ t: p.t, x: p.x, y: p.y })),
          source: edge?.available ? ("dfine+edgetam" as const) : ("dfine" as const),
          ball: {
            track: ballPass.track,
            launch: ballPass.launch,
            seed: ballPass.seed,
            edge: edge?.points,
            masks: edge?.masks,
          },
          meta: {
            detector: `dfine-nano-coco:${ballPass.ep}`,
            segmenter: mat.delegate,
            maskTracker: edge
              ? edge.available
                ? "edgetam-s512:gpu"
                : `skipped:${edge.reason ?? "unknown"}`
              : "off",
            cm_per_px: Math.round(cmPerPx * 10000) / 10000,
            width: extract.width,
            height: extract.height,
            ms: Math.round(ballPass.ms + mat.ms + (edge?.ms ?? 0)),
          },
        };
        result.vision = { ...(result.vision ?? {}), ondevice };
      }

      setStage("scoring");
      // poster at the contact frame
      const posterUrl = videoUrl ?? "";
      const poster = posterUrl
        ? await pose.capturePoster(posterUrl, result.contactFrame / extract.fps, 360).catch(() => "")
        : "";
      setThumb(poster);

      // full-resolution contact frame (<=1280 px) stored on the analysis for
      // the Advanced Engine's SAM 3D Body mesh fit — the 360 px poster would
      // bound the mesh quality. One extra seek, only on the real path.
      const contactShot = posterUrl
        ? await pose
            .capturePoster(posterUrl, result.contactFrame / extract.fps, 1280, 0.86)
            .catch(() => "")
        : "";
      if (contactShot) {
        result.vision = { ...(result.vision ?? {}), contactFrame: contactShot };
      }

      setAnalysis(result);
      setStage("done");
      updateDraft(draft.current, { status: "done", analysis: result, thumb: poster });
      toast.success(
        result.ball.est === false && result.ball.speed_kmh !== null
          ? `Kick decoded - ball measured at ${result.ball.speed_kmh} km/h (score ${result.score})`
          : `Kick decoded - score ${result.score}`,
      );

      // background upgrade: cloud-quality SAM 3.1 masks when the worker is configured
      void maybeRunSam3(result);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Analysis failed";
      setError(msg);
      setStage("error");
      updateDraft(draft.current, { status: "error", error: msg });
    }
  };

  const speakOneThing = () => {
    if (!analysis?.oneThing) return;
    if (!voiceOn) setVoiceOn(true);
    const ok = speak(analysis.oneThing.text, { lang: "en-US", rate: 0.98 });
    if (!ok) toast.error("Speech synthesis is not available in this browser.");
    else toast.success("Speaking the fix...");
  };

  /* ---------------- review mode ---------------- */
  if (reviewId) {
    return (
      <div className="mx-auto w-full max-w-6xl">
        <ReviewedClipViewer analysisId={reviewId} />
      </div>
    );
  }

  const activeAthlete = athletes?.find((a) => a.id === activeAthleteId) ?? null;

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <Target className="size-5" />
            </span>
            Kick Lab
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Six measured cues, real ball tracking, player matting and FIFA attributes - decoded on
            this device.
          </p>
        </div>
        <Badge variant="secondary" className="h-7">
          <Cpu />
          On-device · MediaPipe + D-FINE + EdgeTAM
        </Badge>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[330px_minmax(0,1fr)_410px]">
        {/* ------------------------------------------------ left panel */}
        <aside className="order-2 flex flex-col gap-4 xl:order-1" aria-label="Clip source">
          <Card>
            <CardContent className="p-4">
              <p className="micro mb-3">Source clip</p>

              {/* drop zone */}
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void setFile(f);
                }}
                className={cn(
                  "flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-center transition-colors",
                  dragOver ? "border-primary/60 bg-primary/[0.06]" : "border-border bg-white/[0.02] hover:bg-white/[0.04]",
                )}
              >
                <input
                  type="file"
                  accept="video/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void setFile(f);
                    e.currentTarget.value = "";
                  }}
                />
                {file ? (
                  <>
                    {fileThumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={fileThumb}
                        alt="Selected clip preview"
                        className="h-16 w-24 rounded-lg border border-border object-cover"
                      />
                    ) : (
                      <FileVideo className="size-6 text-primary" />
                    )}
                    <span className="line-clamp-1 max-w-44 text-xs font-medium">{cleanName(file.name)}</span>
                    <span className="tabular text-[10px] text-muted-foreground">{fmtMB(file.size)}</span>
                    <span className="text-[10px] text-primary/80">Click or drop to replace</span>
                  </>
                ) : (
                  <>
                    <Upload className="size-6 text-muted-foreground" />
                    <span className="text-xs font-medium">Drop a kick clip</span>
                    <span className="text-[10px] text-muted-foreground">or click to browse - MP4 / WebM</span>
                  </>
                )}
              </label>

              {file && (
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[11px] text-muted-foreground">2-10 s side-on works best</span>
                  <Button variant="ghost" size="icon-sm" onClick={reset} aria-label="Remove clip">
                    <Trash2 className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
              )}

              {/* examples */}
              <div className="mt-3">
                <p className="micro mb-1.5">Try an example</p>
                <div className="flex flex-wrap gap-1.5">
                  {EXAMPLES.map((n) => (
                    <Button
                      key={n}
                      variant="outline"
                      size="sm"
                      className="h-7 rounded-lg text-[11px]"
                      onClick={() => void loadExample(n)}
                      disabled={busy}
                    >
                      <Play className="size-3" />
                      Example {n}
                    </Button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-4 p-4">
              <div className="grid gap-1.5">
                <Label>Pose model</Label>
                <Select
                  value={poseModel}
                  onValueChange={(v) => setPoseModel(v === "full" ? "full" : "lite")}
                  disabled={busy}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lite">MediaPipe Lite - fastest</SelectItem>
                    <SelectItem value="full">MediaPipe Full - most accurate</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1.5">
                <div className="flex items-center justify-between">
                  <Label>Analysis engine</Label>
                  {analysisEngine === "auto" && (
                    <span className="text-[10px] text-primary/80">best available</span>
                  )}
                </div>
                <Select
                  value={analysisEngine}
                  onValueChange={(v) =>
                    setAnalysisEngine(v === "remote" ? "remote" : v === "local" ? "local" : "auto")
                  }
                  disabled={busy}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto - best available</SelectItem>
                    <SelectItem value="local">In-Browser (MediaPipe)</SelectItem>
                    <SelectItem value="remote" disabled={!remoteConfigured}>
                      PitchLab Engine (remote)
                    </SelectItem>
                  </SelectContent>
                </Select>
                {analysisEngine === "auto" && (
                  <p className="text-[11px] leading-snug text-muted-foreground/80">
                    Uses the remote PitchLab Engine when it is healthy - real ball speed,
                    launch and VLM score - and falls back to this device automatically.
                  </p>
                )}
                {analysisEngine === "remote" && (
                  <p className="text-[11px] leading-snug text-muted-foreground/80">
                    Remote mode does not extract local keypoints - the replay shows the raw video
                    only, with real ball data from the engine.
                  </p>
                )}
              </div>

              <div className="grid gap-1.5">
                <Label>Athlete</Label>
                <Select
                  value={activeAthleteId ?? "none"}
                  onValueChange={(v) => setActiveAthlete(v === "none" ? null : v)}
                  disabled={busy}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="No athlete" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No athlete</SelectItem>
                    {(athletes ?? []).map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] leading-snug text-muted-foreground/80">
                  {activeAthlete?.heightCm
                    ? `Height ${activeAthlete.heightCm} cm - calibrates cm-based cues.`
                    : "No height set - using a 175 cm default for cm calibration."}
                </p>
              </div>

              <Button
                size="lg"
                className="glow-lime w-full"
                onClick={() => void analyze()}
                disabled={!file || busy}
              >
                {busy ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {stage === "extract" && progress.total > 0
                      ? `Extracting ${Math.round((progress.done / progress.total) * 100)}%`
                      : "Analyzing..."}
                  </>
                ) : (
                  <>
                    <Sparkles />
                    {analysis ? "Re-analyze" : "Analyze kick"}
                  </>
                )}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-3 p-4">
              <div className="flex items-center justify-between">
                <p className="micro">Real vision overlays</p>
                {sam3Live ? (
                  <Badge variant="success" className="glow-lime">SAM 3.1 LIVE</Badge>
                ) : sam3Busy ? (
                  <Badge variant="warn">SAM 3.1 segmenting...</Badge>
                ) : onDeviceLive ? (
                  <Badge variant="success" className="glow-lime">REAL · ON-DEVICE</Badge>
                ) : analysis ? (
                  <Badge variant="outline">Pose fallback</Badge>
                ) : (
                  <Badge variant="outline">Runs on analyze</Badge>
                )}
              </div>
              {(
                [
                  {
                    key: "mask",
                    label: "Player mask",
                    hint: onDeviceLive
                      ? "REAL: on-device MediaPipe matting; SAM 3.1 upgrades it when connected"
                      : "Real MediaPipe matting runs with every on-device analysis",
                  },
                  {
                    key: "followCam",
                    label: "Auto-crop follow cam",
                    hint: "Crop window locked to the real mask box (eased pose window as fallback)",
                  },
                  {
                    key: "ballTrack",
                    label: "Ball tracking",
                    hint: ballMeasured
                      ? "MEASURED: D-FINE/EdgeTAM positions and a real exit-speed fit"
                      : "D-FINE detects and tracks the ball; speed turns measured the moment it locks",
                  },
                  {
                    key: "ballMask",
                    label: "Pixel ball masks (EdgeTAM)",
                    hint: "Meta EdgeTAM in MediaPipe: pixel-perfect ball masks on WebGPU (36.7 MB, one-time). Skipped honestly without WebGPU.",
                  },
                ] as const
              ).map((u) => (
                <Tooltip key={u.key}>
                  <TooltipTrigger asChild>
                    <label className="flex cursor-pointer items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">{u.label}</span>
                      <Switch
                        checked={engineOverlay[u.key]}
                        onCheckedChange={(v) =>
                          setEngineOverlay({ [u.key]: v } as Partial<EngineOverlayToggles>)
                        }
                        aria-label={`Toggle ${u.label}`}
                      />
                    </label>
                  </TooltipTrigger>
                  <TooltipContent>{u.hint}</TooltipContent>
                </Tooltip>
              ))}
              {sam3Enabled && (
                <p className="text-[11px] leading-snug text-primary/80">
                  SAM 3.1 is connected - analyzing also upgrades the overlays in the background.
                </p>
              )}
              <Button asChild variant="ghost" size="sm" className="w-fit text-muted-foreground">
                <Link href="/engines">
                  <Cpu className="size-3.5" />
                  Explore engine upgrades
                </Link>
              </Button>
            </CardContent>
          </Card>
        </aside>

        {/* ------------------------------------------------ main viewer */}
        <section className="order-1 flex min-w-0 flex-col gap-3 xl:order-2" aria-label="Kick viewer">
          {busy && (
            <AnalyzeStepper
              stage={stage as AnalyzeStage}
              done={progress.done}
              total={progress.total}
            />
          )}

          {!busy && stage === "error" && error && (
            <Card className="border-danger/25">
              <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
                <span className="flex size-11 items-center justify-center rounded-2xl bg-danger/10 text-danger">
                  <TriangleAlert className="size-5" />
                </span>
                <div className="max-w-md">
                  <p className="text-sm font-semibold">The engine could not decode this clip</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{error}</p>
                </div>
                <ul className="grid max-w-md gap-1 text-left text-[11px] text-muted-foreground">
                  <li>- Film the strike side-on with the whole body in frame.</li>
                  <li>- Keep the kicker and both feet visible through contact.</li>
                  <li>- Use 2-10 s clips at 30 fps or higher.</li>
                  <li>- Avoid heavy motion blur and very dark scenes.</li>
                </ul>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={reset}>
                    <RotateCcw className="size-3.5" />
                    Pick another clip
                  </Button>
                  <Button size="sm" onClick={() => void analyze()} disabled={!file}>
                    Try again
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {!busy && analysis && videoUrl && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: "easeOut" }}
              className="flex flex-col gap-2"
            >
              <OverlayPlayer
                analysis={analysis}
                videoUrl={videoUrl}
                mask={engineOverlay.mask}
                followCam={engineOverlay.followCam}
                ballTrack={engineOverlay.ballTrack}
              />
              {analysis.frames.length === 0 && (
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">Remote analysis</Badge>
                  <p className="text-[11px] leading-relaxed text-muted-foreground/75">
                    Keypoints are not extracted in remote mode - the replay shows the raw video
                    only.
                  </p>
                </div>
              )}
              {analysis.warnings.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {analysis.warnings.map((w) => (
                    <Badge key={w} variant="warn" className="max-w-full whitespace-normal text-left">
                      <TriangleAlert className="shrink-0" />
                      <span className="text-wrap">{w}</span>
                    </Badge>
                  ))}
                </div>
              )}
              <p className="text-[11px] leading-relaxed text-muted-foreground/75">
                {ballMeasured
                  ? "Ball speed, launch angle and the contact frame are MEASURED from the on-device ball track (D-FINE + EdgeTAM) through your body-height scale."
                  : "No ball lock this time - ball speed is a foot-speed estimate through your body scale, honestly labeled est. Film the ball clearly and re-analyze to measure it."}
              </p>
            </motion.div>
          )}

          {!busy && !analysis && stage !== "error" && (
            <Card className="border-dashed">
              <CardContent className="pitch-grid flex min-h-[360px] flex-col items-center justify-center gap-3 py-14 text-center">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
                  <Upload className="size-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold">Drop a clip to begin</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                    The pose engine runs fully on this device: load a 2-10 s side-on strike, hit
                    analyze, and get six measured cues in seconds.
                  </p>
                </div>
                <div className="flex gap-2">
                  {EXAMPLES.map((n) => (
                    <Button
                      key={n}
                      variant="outline"
                      size="sm"
                      onClick={() => void loadExample(n)}
                    >
                      <Play className="size-3" />
                      Example {n}
                    </Button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </section>

        {/* ------------------------------------------------ right metrics */}
        <aside className="order-3 flex min-w-0 flex-col gap-4" aria-label="Analysis metrics">
          {!analysis && !busy && stage !== "error" && (
            <Card className="border-dashed">
              <CardContent className="flex flex-col gap-3 py-8">
                <Skeleton className="mx-auto size-28 rounded-full" />
                <Skeleton className="h-4 w-3/4 mx-auto" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <p className="text-center text-[11px] text-muted-foreground/70">
                  Score ring, six cue cards, FIFA attributes and your one fix land here after analysis.
                </p>
              </CardContent>
            </Card>
          )}

          {analysis && !busy && (
            <>
              <Card>
                <CardContent className="flex flex-col items-center gap-3 p-5">
                  <ScoreRing value={analysis.score} size={130} strokeWidth={11} label="biomech score" />
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    <Badge variant={analysis.kicker === "right" ? "default" : "secondary"}>
                      <Footprints />
                      {analysis.kicker === "right" ? "Right-footed" : "Left-footed"}
                    </Badge>
                    {ballMeasured ? (
                      <Badge variant="success" className="glow-lime">Ball measured</Badge>
                    ) : (
                      <Badge variant="outline">Ball estimate</Badge>
                    )}
                    <Badge variant="outline">{analysis.engine}</Badge>
                  </div>
                  {(ballMeasured || analysis.ball.launch_deg !== null) && (
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {analysis.ball.speed_kmh !== null && (
                        <Badge variant="secondary" className="tabular">
                          {analysis.ball.speed_kmh} km/h exit
                        </Badge>
                      )}
                      {analysis.ball.launch_deg !== null && (
                        <Badge variant="secondary" className="tabular">
                          {analysis.ball.launch_deg}° launch
                        </Badge>
                      )}
                      {analysis.contactSrc === "ball" && (
                        <Badge variant="secondary">Contact from ball track</Badge>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <p className="micro mb-2.5">FIFA attributes</p>
                  <AttrsRow attrs={analysis.attrs} />
                </CardContent>
              </Card>

              <CueCards metrics={analysis.metrics} />

              {analysis.oneThing && (
                <Card className="border-primary/30 bg-primary/[0.04] shadow-[0_0_24px_rgba(163,230,53,0.07)]">
                  <CardContent className="flex items-start gap-3 p-4">
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                      <Zap className="size-4" />
                    </span>
                    <div>
                      <p className="micro text-primary/80">One thing to fix</p>
                      <p className="mt-1 text-sm leading-relaxed text-foreground">
                        {analysis.oneThing.text}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardContent className="flex items-center justify-between gap-3 p-4">
                  <div className="flex items-center gap-2.5">
                    <Button variant="subtle" size="sm" onClick={speakOneThing}>
                      <Mic />
                      Speak the fix
                    </Button>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2">
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <AudioLines className="size-3.5" />
                      Voice
                    </span>
                    <Switch checked={voiceOn} onCheckedChange={setVoiceOn} aria-label="Toggle voice coaching" />
                  </label>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="grid gap-2 p-4">
                  <Button className="glow-lime w-full" onClick={() => setSaveOpen(true)}>
                    <Save />
                    Save to session
                  </Button>
                  <div className="grid grid-cols-2 gap-2">
                    {savedClipId ? (
                      <Button asChild variant="outline">
                        <Link href={`/motion3d?clip=${savedClipId}`}>
                          <Boxes />
                          Open 3D Lab
                        </Link>
                      </Button>
                    ) : (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="outline" disabled aria-label="Open 3D Lab">
                            <Boxes />
                            Open 3D Lab
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Save the clip first to open it in the 3D Lab.</TooltipContent>
                      </Tooltip>
                    )}
                    <Button variant="ghost" onClick={reset}>
                      <RotateCcw />
                      Analyze another
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </aside>
      </div>

      {analysis && (
        <SaveDialog
          open={saveOpen}
          onOpenChange={setSaveOpen}
          analysis={analysis}
          clipName={cleanName(file?.name ?? "Kick clip")}
          thumb={thumb}
          source={file?.name.startsWith("example") ? "example" : file?.name.startsWith("live-rep") ? "live" : "upload"}
          defaultSessionId={presetSessionId}
          athleteId={activeAthleteId}
          onSaved={(clipId) => {
            setSavedClipId(clipId);
            removeDraft(draft.current);
          }}
        />
      )}
    </div>
  );
}
