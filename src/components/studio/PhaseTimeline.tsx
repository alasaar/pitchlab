"use client";

import { useRef } from "react";
import { PHASE_COLORS, PHASE_LABELS } from "@/lib/analysis/draw";
import { clamp } from "@/lib/utils";
import type { PhaseBounds } from "@/lib/types";

interface Props {
  phaseBounds: PhaseBounds;
  contactFrame: number;
  total: number;
  frameIdx: number;
  onSeek: (frame: number) => void;
}

/**
 * Phase timeline: colored segments (approach sky, plant amber, backswing
 * danger, contact lime, follow gray), labels, click-to-seek, a lime contact
 * diamond and the playhead.
 */
export function PhaseTimeline({ phaseBounds, contactFrame, total, frameIdx, onSeek }: Props) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const n = Math.max(1, total - 1);

  const segs: { key: keyof PhaseBounds; a: number; b: number }[] = [
    { key: "approach", ...phaseBounds.approach },
    { key: "plant", ...phaseBounds.plant },
    { key: "backswing", ...phaseBounds.backswing },
    { key: "follow", ...phaseBounds.follow },
  ].map((s) => ({ key: s.key, a: s[0] as number, b: s[1] as number })) as {
    key: keyof PhaseBounds;
    a: number;
    b: number;
  }[];

  const pct = (f: number) => (clamp(f, 0, n) / n) * 100;

  const handleClick = (e: React.MouseEvent) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    onSeek(Math.round(x * n));
  };

  return (
    <div className="mt-2 select-none" aria-label="Kick phase timeline">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Seek by phase"
        aria-valuemin={0}
        aria-valuemax={n}
        aria-valuenow={frameIdx}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") onSeek(clamp(frameIdx - 1, 0, n));
          if (e.key === "ArrowRight") onSeek(clamp(frameIdx + 1, 0, n));
        }}
        onClick={handleClick}
        className="relative h-8 w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-white/[0.03]"
      >
        {segs.map((s) => {
          if (s.b < s.a) return null;
          const left = pct(s.a);
          const width = Math.max(0.6, pct(s.b) - left);
          return (
            <div
              key={s.key}
              className="absolute inset-y-0 opacity-80"
              style={{ left: `${left}%`, width: `${width}%`, backgroundColor: PHASE_COLORS[s.key] }}
            />
          );
        })}
        {/* contact marker (lime diamond) */}
        <div
          className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rotate-45"
          style={{ left: `${pct(contactFrame)}%` }}
          aria-hidden
        >
          <div className="size-2.5 border border-[#05060A] bg-primary shadow-[0_0_8px_rgba(163,230,53,0.9)]" />
        </div>
        {/* playhead */}
        <div
          className="absolute inset-y-0 z-10 w-px bg-white/90"
          style={{ left: `${pct(frameIdx)}%` }}
          aria-hidden
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between">
        {segs.map((s) => (
          <span
            key={s.key}
            className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider"
            style={{ color: PHASE_COLORS[s.key] }}
          >
            <span className="inline-block size-1.5 rounded-full" style={{ backgroundColor: PHASE_COLORS[s.key] }} />
            {PHASE_LABELS[s.key]}
          </span>
        ))}
      </div>
    </div>
  );
}
