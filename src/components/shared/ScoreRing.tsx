"use client";

import { useEffect, useState } from "react";
import { CountUp } from "@/components/shared/CountUp";
import { cn } from "@/lib/utils";

function ringColor(value: number): string {
  if (value >= 75) return "#A3E635";
  if (value >= 45) return "#FBBF24";
  return "#F43F5E";
}

/**
 * Score ring — SVG progress ring with animated count-up in the middle.
 * Sizes: pass `size` (px) and `strokeWidth`.
 */
export function ScoreRing({
  value,
  size = 120,
  strokeWidth = 10,
  label,
  sublabel,
  className,
  decimals = 0,
  suffix = "",
  animateNumber = true,
}: {
  value: number | null;
  size?: number;
  strokeWidth?: number;
  label?: string;
  sublabel?: string;
  className?: string;
  decimals?: number;
  suffix?: string;
  animateNumber?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const has = value !== null && Number.isFinite(value);
  const v = has ? Math.max(0, Math.min(100, value)) : 0;
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const color = !has ? "#8B93A7" : ringColor(v);
  // widest label the ring's inner circle can hold at the label's height
  // (inner diameter minus stroke insets and a safety gap for font variance)
  const labelMaxW = Math.max(24, size - strokeWidth * 2 - 20);

  return (
    <div className={cn("relative inline-flex items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="rgba(255,255,255,0.07)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={mounted ? c - (c * v) / 100 : c}
          style={{
            transition: "stroke-dashoffset 1s cubic-bezier(0.22,1,0.36,1)",
            filter: `drop-shadow(0 0 6px ${color}55)`,
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {!has ? (
          <span className="font-bold text-muted-foreground" style={{ fontSize: Math.max(14, size * 0.18) }}>
            --
          </span>
        ) : animateNumber ? (
          <span style={{ fontSize: Math.max(14, size * 0.24) }} className="leading-none">
            <CountUp
              to={v}
              decimals={decimals}
              suffix={suffix}
              className="font-bold text-foreground tabular"
            />
          </span>
        ) : (
          <span
            className="font-bold tabular text-foreground leading-none"
            style={{ fontSize: Math.max(14, size * 0.24) }}
          >
            {decimals ? v.toFixed(decimals) : Math.round(v)}
            {suffix}
          </span>
        )}
        {label && (
          <span
            className="mt-1 text-center text-[9px] font-semibold uppercase leading-[1.15] tracking-[0.06em] text-muted-foreground"
            style={{ maxWidth: labelMaxW }}
          >
            {label}
          </span>
        )}
        {sublabel && <span className="text-[10px] text-muted-foreground/80">{sublabel}</span>}
      </div>
    </div>
  );
}
