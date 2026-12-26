"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Gauge, Scan, SkipBack, SkipForward, Sparkles, Target, Bone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PhaseTimeline } from "@/components/studio/PhaseTimeline";
import { useAppStore, type OverlayToggles } from "@/lib/store";
import { paintOverlay, type RealMask, type Sam3PaintFrame } from "@/lib/analysis/draw";
import { decodeRle, getOnDevice, getSam3, sam3At, trackAtTime, type TrackPoint } from "@/lib/analysis/segment";
import type { OnDeviceVision, Sam3SegmentData } from "@/lib/types";
import { LM } from "@/lib/types";
import { clamp } from "@/lib/utils";
import type { ClipAnalysis } from "@/lib/types";

export interface OverlayPlayerProps {
  /** Fresh analysis: pass the object URL. Review mode: omit (keypoints replay). */
  videoUrl?: string | null;
  analysis: ClipAnalysis;
  /** Show the overlay toggles row (shared across the app). */
  showToggles?: boolean;
  autoPlay?: boolean;
  className?: string;
  /* ---- run 3 additions (all optional; default behavior unchanged) ---- */
  /** Compare sync: parent-driven frame index. When non-null, internal playback
   *  and transport are suspended and this frame is rendered. */
  syncFrame?: number | null;
  /** Hide the built-in transport + phase timeline (shared transport lives in the parent). */
  hideTransport?: boolean;
  /** SIM SAM 3 unlock: feathered player silhouette. */
  mask?: boolean;
  /** SIM SAM 3 unlock: auto-crop follow camera easing toward the hip midpoint. */
  followCam?: boolean;
  /** Ball ghost toggle (real chip when the remote engine provided est:false ball data). */
  ballTrack?: boolean;
  /** Real segmentation data: the worker's SAM 3.1 payload. When present it
   *  WINS over the on-device pack (cloud-quality upgrade). Auto-detected from
   *  the analysis when omitted (pass `null` to force on-device only). */
  sam3?: Sam3SegmentData | null;
}

const SPEEDS = ["0.25", "0.5", "1", "2"] as const;

const TOGGLE_DEFS: { key: keyof OverlayToggles; label: string; icon: typeof Bone }[] = [
  { key: "skeleton", label: "Skeleton", icon: Bone },
  { key: "trail", label: "Trail", icon: Scan },
  { key: "angles", label: "Angles", icon: Sparkles },
  { key: "phase", label: "Phases", icon: Gauge },
  { key: "hud", label: "HUD", icon: Target },
];

/**
 * The reusable PitchLab viewer: video (or keypoint replay) + canvas overlay +
 * transport controls + phase timeline. Used by Kick Lab and session review.
 */
export function OverlayPlayer({
  videoUrl,
  analysis,
  showToggles = true,
  autoPlay = false,
  className,
  syncFrame = null,
  hideTransport = false,
  mask = false,
  followCam = false,
  ballTrack,
  sam3,
}: OverlayPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  /** eased follow-cam crop window (normalized cx, cy, h) */
  const camRef = useRef<{ cx: number; cy: number; h: number } | null>(null);
  /** decoded RLE masks per sam3 frame index (decoded at most once) */
  const maskCacheRef = useRef<Map<number, RealMask | null>>(new Map());

  // real data resolution: worker SAM 3.1 (explicit prop or analysis.vision.sam3)
  // wins when connected; the ON-DEVICE pack (Analysis.vision.ondevice —
  // matting masks + D-FINE/EdgeTAM ball) is the real default.
  // MEMOIZED: stable identities keep the draw callback from churning on
  // every render (this component re-renders at the clip's fps while playing).
  const { realData, denseTrack } = useMemo(() => {
    const sam3Data = sam3 !== undefined ? sam3 : getSam3(analysis);
    const onDevice = getOnDevice(analysis);
    const real: Sam3SegmentData | null =
      sam3Data ??
      (onDevice && (onDevice.frames.length > 0 || onDevice.ball_track.length > 0)
        ? (onDevice as OnDeviceVision)
        : null);
    // dense ball series for the marker + trail: EdgeTAM centroids are denser
    // than the stride-sampled D-FINE detections; the worker falls back to its
    // ball_track array.
    const dense: TrackPoint[] = onDevice?.ball
      ? (onDevice.ball.edge && onDevice.ball.edge.length
          ? onDevice.ball.edge
          : onDevice.ball.track)
      : (sam3Data?.ball_track ?? []);
    return { realData: real, denseTrack: dense };
  }, [analysis, sam3]);

  const overlay = useAppStore((s) => s.overlay);
  const setOverlay = useAppStore((s) => s.setOverlay);

  const fps = Math.max(1, analysis.fps);
  const total = Math.max(1, analysis.frames.length);
  // remote analyses carry no local keypoints: fall back to the clip duration
  const durSec = analysis.frames.length ? total / fps : analysis.durSec;

  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<string>("1");
  const [box, setBox] = useState({ w: 0, h: 0 });
  /** latest `time` for effect-scoped closures (no stale-closure playback) */
  const timeRef = useRef(0);
  timeRef.current = time;

  const synced = syncFrame !== null && syncFrame !== undefined;
  const frameIdx = clamp(Math.round(synced ? syncFrame : time * fps), 0, total - 1);

  /* ---------------- display-size sync (keeps overlay glued to the video) -- */
  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    const measure = () => {
      const cw = outer.clientWidth;
      const maxH = Math.min(window.innerHeight * 0.68, 660);
      const ratio = analysis.height / Math.max(1, analysis.width);
      let h = Math.min(cw * ratio, maxH);
      let w = h / ratio;
      if (w > cw) {
        w = cw;
        h = cw * ratio;
      }
      setBox({ w: Math.round(w), h: Math.round(h) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [analysis.width, analysis.height]);

  /* ---------------- painting --------------------------------------------- */
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !box.w || !box.h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(box.w * dpr);
    const H = Math.round(box.h * dpr);
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // real segmentation data for this frame: nearest keyframe within tolerance
    const frame0 = analysis.frames[frameIdx];
    const tNow = frame0?.t ?? frameIdx / fps;
    const hit = realData && frame0 ? sam3At(realData, frame0.t) : null;
    const ballNow = trackAtTime(denseTrack, tNow);
    let sam3Paint: Sam3PaintFrame | null = null;
    if (hit) {
      const cache = maskCacheRef.current;
      if (!cache.has(hit.index)) {
        const rle = hit.frame.mask_rle;
        cache.set(
          hit.index,
          rle
            ? decodeRle(rle, Math.round(analysis.width) || 960, Math.round(analysis.height) || 540)
            : null,
        );
      }
      sam3Paint = {
        mask: cache.get(hit.index) ?? null,
        bbox: hit.frame.player_bbox,
        ball: ballNow ?? hit.frame.ball,
      };
    } else if (ballNow) {
      // between mask keyframes: keep the real ball marker alive
      sam3Paint = { mask: null, bbox: null, ball: ballNow };
    }

    // measured trail up to the current frame
    const trailPts = ballTrack !== false && denseTrack.length
      ? denseTrack.filter((p) => p.t <= tNow + 1e-6).map((p) => ({ x: p.x, y: p.y }))
      : null;

    paintOverlay(ctx, analysis, frameIdx, W, H, {
      skeleton: overlay.skeleton,
      trail: overlay.trail,
      angles: overlay.angles,
      ball: ballTrack !== false,
      phase: overlay.phase,
      hud: overlay.hud,
      progress: false,
      mask,
      sam3: sam3Paint,
      ballTrail: trailPts,
    });

    // --- follow-cam: REAL crop window from the mask bbox (on-device matting
    // --- or SAM 3.1) when live, eased pose-guided window otherwise ---------
    const video = videoRef.current;
    const applyTransform = (t: string) => {
      canvas.style.transform = t;
      if (video) video.style.transform = t;
    };
    const frame = analysis.frames[frameIdx];
    if (followCam && sam3Paint?.bbox) {
      const [bx, by, bw, bh] = sam3Paint.bbox;
      const winH = clamp(bh * 1.75, 0.35, 1);
      const target = {
        cx: clamp(bx + bw / 2, winH / 2, 1 - winH / 2),
        cy: clamp(by + bh / 2, winH / 2, 1 - winH / 2),
        h: winH,
      };
      const cur = camRef.current ?? target;
      const eased = {
        cx: cur.cx + (target.cx - cur.cx) * 0.16,
        cy: cur.cy + (target.cy - cur.cy) * 0.16,
        h: cur.h + (target.h - cur.h) * 0.16,
      };
      camRef.current = eased;
      const scale = 1 / eased.h;
      const tx = (0.5 - eased.cx) * scale * box.w;
      const ty = (0.5 - eased.cy) * scale * box.h;
      applyTransform(`translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${scale.toFixed(4)})`);
    } else if (followCam && frame) {
      const vis = (i: number) => (frame.p[i]?.[2] ?? 0) >= 0.5;
      const hipL = frame.p[LM.lHip];
      const hipR = frame.p[LM.rHip];
      if (hipL && hipR && vis(LM.lHip) && vis(LM.rHip)) {
        // body span: min ankle y .. max shoulder y (normalized), like the engine scale
        let maxSh = 0;
        let minAnk = 1;
        for (const [s, a] of [
          [LM.lSh, LM.lAnk],
          [LM.rSh, LM.rAnk],
        ] as const) {
          if (vis(s)) maxSh = Math.max(maxSh, frame.p[s][1]);
          if (vis(a)) minAnk = Math.min(minAnk, frame.p[a][1]);
        }
        const span = Math.max(0.08, maxSh > 0 ? minAnk - maxSh : 0.6);
        const winH = clamp(span * 1.4 * 1.18, 0.4, 1);
        const target = {
          cx: clamp((hipL[0] + hipR[0]) / 2, winH / 2, 1 - winH / 2),
          cy: clamp((hipL[1] + hipR[1]) / 2, winH / 2, 1 - winH / 2),
          h: winH,
        };
        const cur = camRef.current ?? target;
        const eased = {
          cx: cur.cx + (target.cx - cur.cx) * 0.16,
          cy: cur.cy + (target.cy - cur.cy) * 0.16,
          h: cur.h + (target.h - cur.h) * 0.16,
        };
        camRef.current = eased;
        const scale = 1 / eased.h;
        const tx = (0.5 - eased.cx) * scale * box.w;
        const ty = (0.5 - eased.cy) * scale * box.h;
        applyTransform(`translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${scale.toFixed(4)})`);
      }
    } else if (camRef.current) {
      camRef.current = null;
      applyTransform("");
    }
  }, [analysis, box, frameIdx, overlay, mask, followCam, ballTrack, realData, denseTrack, fps]);

  useEffect(() => {
    draw();
  }, [draw]);

  /* ---------------- playback loop ----------------------------------------- */
  // FRAME-GATED updates: the overlay advances at the CLIP's frame rate, not
  // the display's rAF rate. setTime fires only when the frame index changes
  // (previously every rAF tick — up to 144 no-op renders/s, which is what
  // tripped React's maximum-update-depth guard during heavy overlay paints).
  // The synthetic path accumulates its own clock (the old code read a stale
  // `time` closure, freezing keypoint replay).
  useEffect(() => {
    if (!playing || synced) {
      cancelAnimationFrame(rafRef.current);
      if (synced && videoRef.current) videoRef.current.pause();
      return;
    }
    const rate = Number(speed) || 1;
    const video = videoRef.current;
    if (videoUrl && video) {
      video.playbackRate = rate;
      void video.play().catch(() => setPlaying(false));
    }
    lastTsRef.current = performance.now();
    let acc = timeRef.current;
    let lastFrame = clamp(Math.round(acc * fps), 0, total - 1);

    const loop = (ts: number) => {
      const dt = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      if (videoUrl && video) {
        const t = video.currentTime;
        const f = clamp(Math.floor(t * fps), 0, total - 1);
        if (f !== lastFrame) {
          lastFrame = f;
          setTime(t);
        }
        if (video.ended || (t >= durSec - 1 / (fps * 4) && !video.paused)) {
          // loop the replay
          video.currentTime = 0;
        }
      } else {
        acc += dt * rate;
        if (acc >= durSec) acc = 0; // loop the replay
        const f = clamp(Math.round(acc * fps), 0, total - 1);
        if (f !== lastFrame) {
          lastFrame = f;
          setTime(acc);
        }
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafRef.current);
      if (videoUrl && video) video.pause();
    };
  }, [playing, speed, videoUrl, durSec, fps, synced, total]);

  useEffect(() => {
    if (autoPlay && !synced) setPlaying(true);
  }, [autoPlay, synced]);

  /* ---------------- seek helpers ------------------------------------------- */
  const seekToFrame = useCallback(
    (idx: number) => {
      const f = clamp(idx, 0, total - 1);
      const t = f / fps;
      setTime(t);
      const video = videoRef.current;
      if (videoUrl && video) video.currentTime = Math.min(t, Math.max(0, video.duration - 0.01));
    },
    [fps, total, videoUrl],
  );

  const togglePlay = () => {
    setPlaying((p) => {
      const next = !p;
      if (!next && videoRef.current) videoRef.current.pause();
      return next;
    });
  };

  const overlayValue = (Object.keys(overlay) as (keyof OverlayToggles)[]).filter(
    (k) => overlay[k],
  );

  return (
    <div className={className}>
      {/* toggles row */}
      {showToggles && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="multiple"
            variant="default"
            size="sm"
            className="flex-wrap"
            value={overlayValue}
            onValueChange={(vals: string[]) => {
              const next: Partial<OverlayToggles> = {};
              for (const def of TOGGLE_DEFS) next[def.key] = vals.includes(def.key);
              setOverlay(next);
            }}
          >
            {TOGGLE_DEFS.map((t) => (
              <Tooltip key={t.key}>
                <TooltipTrigger asChild>
                  <ToggleGroupItem value={t.key} aria-label={`Toggle ${t.label}`}>
                    <t.icon />
                    <span className="hidden sm:inline">{t.label}</span>
                  </ToggleGroupItem>
                </TooltipTrigger>
                <TooltipContent>Toggle {t.label.toLowerCase()} overlay</TooltipContent>
              </Tooltip>
            ))}
          </ToggleGroup>
        </div>
      )}

      {/* media */}
      <div ref={outerRef} className="flex w-full flex-col items-center">
        <div
          className="relative overflow-hidden rounded-xl border border-border bg-black"
          style={{ width: box.w || undefined, height: box.h || undefined, aspectRatio: `${analysis.width} / ${analysis.height}` }}
        >
          {videoUrl ? (
            <video
              ref={videoRef}
              src={videoUrl}
              muted
              playsInline
              preload="auto"
              className="absolute inset-0 h-full w-full"
              aria-label="Kick clip replay"
            />
          ) : (
            <div className="pitch-grid absolute inset-0 bg-[#07080D]" aria-hidden />
          )}
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden
          />
        </div>
      </div>

      {/* transport */}
      {!hideTransport && (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white/[0.02] p-2">
        <Button variant="subtle" size="icon-sm" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={() => seekToFrame(frameIdx - 1)} aria-label="Previous frame">
          <SkipBack className="size-4" />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={() => seekToFrame(frameIdx + 1)} aria-label="Next frame">
          <SkipForward className="size-4" />
        </Button>

        <div className="ml-1 flex items-center gap-1">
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
        </div>

        <div className="min-w-32 flex-1 px-1">
          <Slider
            value={[frameIdx]}
            min={0}
            max={Math.max(1, total - 1)}
            step={1}
            onValueChange={(v) => seekToFrame(v[0] ?? 0)}
            aria-label="Scrub frames"
          />
        </div>

        <span className="tabular text-[11px] text-muted-foreground">
          f {frameIdx + 1}/{total} · {(frameIdx / fps).toFixed(2)}s
        </span>
      </div>
      )}

      {/* phase timeline */}
      {!hideTransport && (
        <PhaseTimeline
          phaseBounds={analysis.phaseBounds}
          contactFrame={analysis.contactFrame}
          total={total}
          frameIdx={frameIdx}
          onSeek={seekToFrame}
        />
      )}
    </div>
  );
}
