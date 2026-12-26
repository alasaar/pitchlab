"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  AudioLines,
  Camera,
  CameraOff,
  Circle,
  CircleStop,
  Footprints,
  Gauge,
  Loader2,
  Mic,
  NotebookPen,
  Play,
  RotateCcw,
  Ruler,
  Scan,
  ShieldCheck,
  Square,
  TriangleAlert,
  Video,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { drawLiveOverlay, drawTrail } from "@/lib/analysis/draw";
import { RepDetector, type LiveFrameResult, type RepSummary } from "@/lib/live/reps";
import { useAppStore } from "@/lib/store";
import { useDraftStore } from "@/lib/draft";
import { speak, stopSpeaking } from "@/lib/speech";
import { cn } from "@/lib/utils";
import type { AthleteDTO, Landmark, Side } from "@/lib/types";

type Phase = "idle" | "requesting" | "running" | "denied" | "unsupported" | "error";

const VERDICT_CHIP: Record<string, string> = {
  good: "border-success/30 bg-success/12 text-success",
  warn: "border-warn/30 bg-warn/12 text-warn",
  bad: "border-danger/30 bg-danger/12 text-danger",
  "n/a": "border-border bg-white/[0.04] text-muted-foreground",
};

function fmtClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${`${s}`.padStart(2, "0")}`;
}

/** Real-time webcam coach: skeleton overlay, rep detection, voice, recording. */
export function LiveCoachClient() {
  const router = useRouter();

  const [phase, setPhase] = useState<Phase>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [athletes, setAthletes] = useState<AthleteDTO[]>([]);
  const [recording, setRecording] = useState(false);
  const [logging, setLogging] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [reps, setReps] = useState<RepSummary[]>([]);
  const [ui, setUi] = useState<{
    speedKmh: number | null;
    formScore: number;
    phaseLabel: string;
    phaseColor: string;
    kicker: Side;
    calibrated: boolean;
  }>({
    speedKmh: null,
    formScore: 0,
    phaseLabel: "READY",
    phaseColor: "#38BDF8",
    kicker: "right",
    calibrated: false,
  });

  const activeAthleteId = useAppStore((s) => s.activeAthleteId);
  const voiceOn = useAppStore((s) => s.voiceOn);
  const setVoiceOn = useAppStore((s) => s.setVoiceOn);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const engineRef = useRef<{ detect: (v: HTMLVideoElement, ts: number) => Promise<{ landmarks: Landmark[] }> } | null>(null);
  const detectorRef = useRef<RepDetector | null>(null);
  const rafRef = useRef(0);
  const busyRef = useRef(false);
  const pausedRef = useRef(false);
  const trailRef = useRef<{ x: number; y: number }[]>([]);
  const lastResultRef = useRef<LiveFrameResult | null>(null);
  const startRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const wantFileRef = useRef(false);

  /* ---------------- athletes (height calibration) ---------------- */
  useEffect(() => {
    fetch("/api/athletes")
      .then((r) => r.json())
      .then((d: AthleteDTO[]) => setAthletes(Array.isArray(d) ? d : []))
      .catch(() => setAthletes([]));
  }, []);

  const activeAthlete = athletes.find((a) => a.id === activeAthleteId) ?? null;

  /* ---------------- cleanup ---------------- */
  const cleanupCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    busyRef.current = false;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    stopSpeaking();
    trailRef.current = [];
    lastResultRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cleanupCamera();
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        wantFileRef.current = false;
        recorderRef.current.stop();
      }
    };
  }, [cleanupCamera]);

  /* ---------------- tab-hidden pause ---------------- */
  useEffect(() => {
    const onVis = () => {
      pausedRef.current = document.hidden;
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  /* ---------------- rep completion (voice + state) ---------------- */
  const onRep = useCallback((rep: RepSummary) => {
    setReps((prev) => [...prev, rep]);
    const { voiceOn: vOn } = useAppStore.getState();
    if (!vOn || rep.peakKmh === null) return;
    let line = `Rep ${rep.index}. Peak ${Math.round(rep.peakKmh)} km/h.`;
    if (rep.backswingKnee !== null && rep.backswingKnee < 85) line += " Chamber higher.";
    speak(line, { rate: 1.05 });
  }, []);

  /* ---------------- detection + paint loop ---------------- */
  const draw = useCallback((landmarks: Landmark[], label: string, color: string) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(rect.width * dpr);
    const H = Math.round(rect.height * dpr);
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // video is CSS-mirrored; flip landmark x so the overlay matches
    const flipped = landmarks.map((l) => ({ ...l, x: 1 - l.x }));
    const { overlay } = useAppStore.getState();
    drawLiveOverlay(ctx, flipped, W, H, {
      skeleton: overlay.skeleton,
      label: overlay.phase ? label : undefined,
      labelColor: color,
    });
    if (overlay.trail && trailRef.current.length > 1) {
      // trail points are stored normalized (mirrored); scale to canvas pixels
      drawTrail(
        ctx,
        trailRef.current.map((p) => ({ x: p.x * W, y: p.y * H })),
        W,
      );
    }
  }, []);

  const tickRef = useRef<() => void>(() => {});
  const tick = useCallback(async () => {
    rafRef.current = requestAnimationFrame(() => tickRef.current());
    if (pausedRef.current || busyRef.current) return;
    const video = videoRef.current;
    const engine = engineRef.current;
    const detector = detectorRef.current;
    if (!video || !engine || !detector || !video.videoWidth) return;
    busyRef.current = true;
    try {
      const now = performance.now();
      const det = await engine.detect(video, now);
      const result = detector.push(now, det.landmarks, video.videoWidth, video.videoHeight);
      lastResultRef.current = result;
      if (result.kickAnkle) {
        trailRef.current.push({ x: 1 - result.kickAnkle.x, y: result.kickAnkle.y });
        if (trailRef.current.length > 8) trailRef.current.shift();
      } else if (trailRef.current.length) {
        trailRef.current = [];
      }
      draw(det.landmarks, result.phase.label, result.phase.color);
      if (result.rep) onRep(result.rep);
    } catch {
      /* keep the loop alive on a bad frame */
    } finally {
      busyRef.current = false;
    }
  }, [draw, onRep]);

  // keep the rAF loop pointed at the latest tick closure
  useEffect(() => {
    tickRef.current = () => void tick();
  }, [tick]);

  /* ---------------- UI refresh interval ---------------- */
  useEffect(() => {
    if (phase !== "running") return;
    const id = setInterval(() => {
      const r = lastResultRef.current;
      setUi({
        speedKmh: r?.speedKmh ?? null,
        formScore: r?.formScore ?? 0,
        phaseLabel: r?.phase.label ?? "READY",
        phaseColor: r?.phase.color ?? "#38BDF8",
        kicker: r?.kicker ?? "right",
        calibrated: (r?.cmPerPx ?? 0) > 0,
      });
      setElapsed(Math.max(0, Math.floor((performance.now() - startRef.current) / 1000)));
    }, 150);
    return () => clearInterval(id);
  }, [phase]);

  /* ---------------- start / stop ---------------- */
  const start = async () => {
    setErrorMsg("");
    setPhase("requesting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPhase("unsupported");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error("Video element is not ready.");
      video.srcObject = stream;
      await video.play().catch(() => undefined);

      const { PoseEngine } = await import("@/lib/analysis/pose");
      const { poseModel, activeAthleteId: athleteId } = useAppStore.getState();
      const engine = PoseEngine.forModel(poseModel);
      await engine.load();
      engineRef.current = engine;

      const heightCm =
        athletes.find((a) => a.id === athleteId)?.heightCm ?? 175;
      detectorRef.current = new RepDetector({ heightCm });

      trailRef.current = [];
      lastResultRef.current = null;
      startRef.current = performance.now();
      setReps([]);
      setElapsed(0);
      setPhase("running");
      rafRef.current = requestAnimationFrame(tick);
      toast.success("Live coach running - swing away");
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        setPhase("denied");
      } else {
        setErrorMsg(err?.message ?? "The camera could not be started.");
        setPhase("error");
      }
      cleanupCamera();
    }
  };

  const stop = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      wantFileRef.current = false;
      recorderRef.current.stop();
    }
    cleanupCamera();
    setPhase("idle");
    setRecording(false);
  };

  /* ---------------- recording ---------------- */
  const toggleRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      wantFileRef.current = true;
      rec.stop();
      return;
    }
    try {
      let mimeType = "";
      for (const t of ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]) {
        if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(t)) {
          mimeType = t;
          break;
        }
      }
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        setRecording(false);
        const want = wantFileRef.current;
        wantFileRef.current = false;
        if (!want) return;
        const type = mimeType || "video/webm";
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        if (!blob.size) {
          toast.error("The recording came back empty - try again.");
          return;
        }
        const file = new File([blob], `live-rep-${Date.now()}.webm`, { type });
        useDraftStore.getState().setPendingFile({ file, name: "Live Coach rep" });
        toast.success("Recording captured - opening the Kick Lab");
        cleanupCamera();
        setPhase("idle");
        router.push("/studio");
      };
      recorder.start(500);
      recorderRef.current = recorder;
      wantFileRef.current = false;
      setRecording(true);
      toast.success("Recording - stop it to analyze in the Kick Lab");
    } catch {
      toast.error("This browser refused to start the recorder.");
    }
  };

  const resetStats = () => {
    detectorRef.current?.reset();
    setReps([]);
    startRef.current = performance.now();
    setElapsed(0);
    toast.success("Rep stats reset");
  };

  /* ---------------- log session ---------------- */
  const kmhs = reps.map((r) => r.peakKmh).filter((v): v is number => v !== null);
  const bestKmh = kmhs.length ? Math.max(...kmhs) : null;
  const avgKmh = kmhs.length ? Math.round((kmhs.reduce((a, b) => a + b, 0) / kmhs.length) * 10) / 10 : null;

  const logSession = async () => {
    if (!reps.length) return;
    setLogging(true);
    try {
      const dateStr = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const focus =
        `${reps.length} reps` +
        (bestKmh !== null ? ` · best ${bestKmh} km/h` : "") +
        (avgKmh !== null ? ` · avg ${avgKmh} km/h est` : "");
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `Live Coach — ${dateStr}`,
          engine: "live-coach",
          focus,
          athleteId: activeAthleteId ?? undefined,
        }),
      });
      if (!res.ok) {
        throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not log the session");
      }
      toast.success("Live session logged - find it in Session HQ");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not log the session");
    } finally {
      setLogging(false);
    }
  };

  /* ---------------- render ---------------- */
  const running = phase === "running";

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <Video className="size-5" />
            </span>
            Live Coach
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time reps on your webcam - skeleton, est speed and voice coaching, all on-device.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {running && (
            <Badge variant="success" className="h-7">
              <Circle className="size-2 fill-current" />
              LIVE · {fmtClock(elapsed)}
            </Badge>
          )}
          {recording && (
            <Badge variant="danger" className="h-7">
              <Circle className="size-2 fill-current" />
              REC
            </Badge>
          )}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
        {/* ---------------- live column ---------------- */}
        <div className="flex flex-col gap-3">
          <div className="relative aspect-video overflow-hidden rounded-2xl border border-border bg-black">
            <video
              ref={videoRef}
              muted
              playsInline
              aria-label="Webcam live view"
              className={cn(
                "absolute inset-0 h-full w-full -scale-x-100 object-cover transition-opacity",
                running ? "opacity-100" : "opacity-0",
              )}
            />
            <canvas
              ref={canvasRef}
              aria-hidden
              className={cn(
                "pointer-events-none absolute inset-0 h-full w-full transition-opacity",
                running ? "opacity-100" : "opacity-0",
              )}
            />

            {/* gates */}
            {!running && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#07080D] p-4">
                <div className="w-full max-w-md text-center">
                  {phase === "requesting" ? (
                    <div className="flex flex-col items-center gap-3">
                      <Loader2 className="size-8 animate-spin text-primary" />
                      <p className="text-sm font-semibold">Starting the coach...</p>
                      <p className="text-xs text-muted-foreground">
                        Allow the camera prompt, then step back so your whole body fits the frame.
                      </p>
                    </div>
                  ) : phase === "denied" ? (
                    <div className="flex flex-col items-center gap-3">
                      <span className="flex size-12 items-center justify-center rounded-2xl bg-danger/10 text-danger">
                        <CameraOff className="size-6" />
                      </span>
                      <p className="text-sm font-semibold">Camera access was blocked</p>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Allow the camera for this site in your browser settings (the padlock icon
                        in the address bar), then reload. Camera streams need a secure https page
                        or localhost.
                      </p>
                      <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
                        <RotateCcw className="size-3.5" />
                        Reload page
                      </Button>
                    </div>
                  ) : phase === "unsupported" ? (
                    <div className="flex flex-col items-center gap-3">
                      <span className="flex size-12 items-center justify-center rounded-2xl bg-warn/10 text-warn">
                        <TriangleAlert className="size-6" />
                      </span>
                      <p className="text-sm font-semibold">This browser has no camera API</p>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Live Coach needs getUserMedia - try Chrome, Edge or Safari over https.
                      </p>
                    </div>
                  ) : phase === "error" ? (
                    <div className="flex flex-col items-center gap-3">
                      <span className="flex size-12 items-center justify-center rounded-2xl bg-danger/10 text-danger">
                        <TriangleAlert className="size-6" />
                      </span>
                      <p className="text-sm font-semibold">The camera could not start</p>
                      <p className="text-xs leading-relaxed text-muted-foreground">{errorMsg}</p>
                      <Button size="sm" onClick={() => void start()}>
                        Try again
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-3">
                      <span className="flex size-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/[0.09] text-primary shadow-[0_0_28px_rgba(163,230,53,0.15)]">
                        <Camera className="size-6" />
                      </span>
                      <p className="text-sm font-semibold">Real-time reps, on this device only</p>
                      <p className="mx-auto max-w-sm text-xs leading-relaxed text-muted-foreground">
                        The coach counts kicks, estimates foot speed and calls out your chamber
                        depth. The camera stream never leaves the browser - analysis runs in
                        WebAssembly locally.
                      </p>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground/80">
                        <ShieldCheck className="size-3.5 text-success" />
                        Nothing is uploaded or recorded unless you hit record.
                      </div>
                      <Button size="lg" className="glow-lime" onClick={() => void start()}>
                        <Camera className="size-4" />
                        Enable camera
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* controls */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white/[0.02] p-2">
            {running ? (
              <Button
                variant="outline"
                size="sm"
                className="border-danger/40 text-danger hover:bg-danger/10"
                onClick={stop}
              >
                <CircleStop className="size-3.5" />
                Stop coaching
              </Button>
            ) : (
              <Button size="sm" className="glow-lime" onClick={() => void start()} disabled={phase === "requesting"}>
                {phase === "requesting" ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                Start coaching
              </Button>
            )}
            <Button
              variant={recording ? "default" : "outline"}
              size="sm"
              onClick={toggleRecording}
              disabled={!running}
              aria-label={recording ? "Stop recording and analyze" : "Record clip"}
            >
              {recording ? <Square className="size-3.5" /> : <Video className="size-3.5" />}
              {recording ? "Stop & analyze" : "Record clip"}
            </Button>
            <Button variant="ghost" size="sm" onClick={resetStats} disabled={!running} className="text-muted-foreground">
              <RotateCcw className="size-3.5" />
              Reset stats
            </Button>
            <label className="ml-auto flex cursor-pointer items-center gap-2 pr-1">
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <AudioLines className="size-3.5" />
                Voice
              </span>
              <Switch checked={voiceOn} onCheckedChange={setVoiceOn} aria-label="Toggle voice coaching" />
            </label>
          </div>
        </div>

        {/* ---------------- stats column ---------------- */}
        <div className="flex flex-col gap-3">
          <Card className="glass">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <p className="micro">Live speed est</p>
                <span
                  className="rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider"
                  style={{ color: ui.phaseColor, borderColor: `${ui.phaseColor}55` }}
                >
                  {ui.phaseLabel}
                </span>
              </div>
              <p
                className={cn(
                  "tabular mt-1 text-4xl font-bold",
                  ui.speedKmh !== null && ui.calibrated ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {ui.speedKmh !== null && ui.calibrated ? Math.round(ui.speedKmh) : "--"}
                <span className="ml-1.5 text-xs font-medium text-muted-foreground">km/h est</span>
              </p>
              <p className="mt-1 text-[11px] leading-tight text-muted-foreground/80">
                foot-speed proxy · {ui.kicker === "left" ? "left" : "right"} foot tracked
              </p>
            </CardContent>
          </Card>

          <Card className="glass">
            <CardContent className="p-4">
              <p className="micro">Reps</p>
              <p className="tabular text-4xl font-bold text-foreground">{reps.length}</p>
              <p className="mt-1 text-[11px] text-muted-foreground/80">
                speed spike above your rolling baseline
              </p>
            </CardContent>
          </Card>

          <Card className="glass">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <p className="micro">Form meter</p>
                <span className="tabular text-xs font-bold text-warn">{ui.formScore}%</span>
              </div>
              <Progress value={ui.formScore} className="mt-2.5" />
              <p className="mt-1.5 flex items-center gap-1 text-[11px] leading-tight text-muted-foreground/80">
                <Ruler className="size-3 shrink-0" />
                knee chamber vs the 85-125 deg backswing target
              </p>
            </CardContent>
          </Card>

          <Card className="glass">
            <CardContent className="grid gap-2 p-4">
              <p className="micro">Calibration</p>
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Ruler className="size-3.5" />
                  Body scale
                </span>
                <span className="tabular font-semibold">
                  {activeAthlete?.heightCm ? `${Math.round(activeAthlete.heightCm)} cm` : "175 cm default"}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Footprints className="size-3.5" />
                  Kick foot
                </span>
                <span className="tabular font-semibold">{ui.kicker === "left" ? "Left" : "Right"}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Scan className="size-3.5" />
                  Pose lock
                </span>
                <span className={cn("font-semibold", ui.calibrated ? "text-success" : "text-warn")}>
                  {ui.calibrated ? "Tracking" : "Step into frame"}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ---------------- session log ---------------- */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
                <NotebookPen className="size-4.5" />
              </span>
              <div>
                <p className="text-sm font-semibold">Session log</p>
                <p className="text-[11px] text-muted-foreground">
                  {reps.length} rep{reps.length === 1 ? "" : "s"} · {fmtClock(elapsed)} of coaching
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="subtle"
                onClick={() => void logSession()}
                disabled={reps.length === 0 || logging}
              >
                {logging ? <Loader2 className="size-3.5 animate-spin" /> : <NotebookPen className="size-3.5" />}
                Log session
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {[
              { label: "Best rep", value: bestKmh !== null ? `${bestKmh} km/h` : "--", empty: bestKmh === null, icon: Gauge },
              { label: "Avg est", value: avgKmh !== null ? `${avgKmh} km/h` : "--", empty: avgKmh === null, icon: Zap },
              { label: "Duration", value: fmtClock(elapsed), empty: false, icon: Circle },
            ].map((row) => (
              <div key={row.label} className="rounded-xl border border-border bg-white/[0.02] p-3">
                <p className="micro flex items-center gap-1.5">
                  <row.icon className="size-3" />
                  {row.label}
                </p>
                <p
                  className={cn(
                    "tabular mt-1 text-lg font-bold",
                    row.empty ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  {row.value}
                </p>
              </div>
            ))}
          </div>

          <div>
            <p className="micro mb-2">Rep-by-rep</p>
            {reps.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
                No reps yet - swing a few kicks, the counter triggers on the speed spike.
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto pr-1">
                <div className="grid gap-1.5">
                  {[...reps].reverse().map((r) => (
                    <motion.div
                      key={r.index}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.25 }}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-white/[0.02] px-3 py-2"
                    >
                      <span className="tabular w-12 text-xs font-bold text-primary">#{r.index}</span>
                      <span className="tabular text-sm font-semibold">
                        {r.peakKmh !== null ? `${r.peakKmh} km/h` : "no scale"}
                      </span>
                      {r.backswingKnee !== null && (
                        <span className="tabular text-[11px] text-muted-foreground">
                          chamber {Math.round(r.backswingKnee)} deg
                        </span>
                      )}
                      <span
                        className={cn(
                          "ml-auto rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                          VERDICT_CHIP[r.verdict] ?? VERDICT_CHIP["n/a"],
                        )}
                      >
                        {r.verdict}
                      </span>
                    </motion.div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/75">
              <Mic className="size-3.5" />
              Voice calls every completed rep - tip only when the chamber is shallow.
            </p>
            <p className="text-[11px] text-muted-foreground/75">
              Recording saves locally, then routes to the Kick Lab for the full analysis.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
