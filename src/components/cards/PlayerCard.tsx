"use client";

import { forwardRef } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import type { Attrs } from "@/lib/types";

export type CardTemplate = "obsidian" | "emerald" | "chrome";

export const TEMPLATE_BASE: Record<CardTemplate, string> = {
  obsidian: "#0B0D14",
  emerald: "#052e1f",
  chrome: "#c9d1dc",
};

export interface PlayerCardData {
  name: string;
  position: string;
  overall: number;
  attrs: Attrs;
  date: string; // preformatted
}

export function rarityOf(overall: number): {
  key: string;
  label: string;
  chip: string;
  shine: string;
} {
  if (overall >= 90)
    return {
      key: "elite",
      label: "ELITE",
      chip: "border-primary/50 bg-primary/20 text-primary",
      shine: "#A3E635",
    };
  if (overall >= 75)
    return {
      key: "gold",
      label: "GOLD",
      chip: "border-warn/50 bg-warn/20 text-warn",
      shine: "#FBBF24",
    };
  if (overall >= 60)
    return {
      key: "silver",
      label: "SILVER",
      chip: "border-slate-300/50 bg-slate-300/15 text-slate-200",
      shine: "#cbd5e1",
    };
  return {
    key: "bronze",
    label: "BRONZE",
    chip: "border-amber-700/60 bg-amber-800/25 text-amber-500",
    shine: "#b45309",
  };
}

const ATTR_ORDER: (keyof Attrs)[] = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"];
const ATTR_MICRO: Record<(typeof ATTR_ORDER)[number], string> = {
  PACE: "PAC",
  POWER: "POW",
  TECHNIQUE: "TEC",
  BALANCE: "BAL",
  AGILITY: "AGI",
};

/**
 * Mini pentagon radar: 3 concentric grid rings + spokes at 15% white, a
 * lime data polygon (1.5px stroke, 18% fill) that stays clearly visible on
 * the dark templates even when every attribute is equal, and 7px axis
 * micro-labels. Chrome (light card) uses the white stroke family.
 */
function TinyRadar({ attrs, template }: { attrs: Attrs; template: CardTemplate }) {
  const size = 84;
  const cx = size / 2;
  const cy = size / 2;
  const r = 24;
  const chrome = template === "chrome";
  const dataStroke = chrome ? "#FFFFFF" : "#A3E635";
  const dataFill = chrome ? "rgba(255,255,255,0.18)" : "rgba(163,230,53,0.18)";
  const grid = chrome ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.15)";
  const labelFill = chrome ? "rgba(255,255,255,0.9)" : "rgba(245,247,250,0.55)";
  const pt = (i: number, v: number): [number, number] => {
    const angle = (Math.PI * 2 * i) / 5 - Math.PI / 2;
    const rad = (Math.max(0, Math.min(100, v)) / 100) * r;
    return [cx + Math.cos(angle) * rad, cy + Math.sin(angle) * rad];
  };
  const poly = ATTR_ORDER.map((k, i) => pt(i, attrs[k]).join(",")).join(" ");
  const rings = [0.33, 0.66, 1].map(
    (f) => ATTR_ORDER.map((_, i) => pt(i, f * 100).join(",")).join(" "),
  );
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0">
      {rings.map((ring, i) => (
        <polygon key={i} points={ring} fill="none" stroke={grid} strokeWidth={0.8} />
      ))}
      {ATTR_ORDER.map((_, i) => {
        const [x, y] = pt(i, 100);
        return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke={grid} strokeWidth={0.6} />;
      })}
      <polygon points={poly} fill={dataFill} stroke={dataStroke} strokeWidth={1.5} strokeLinejoin="round" />
      {ATTR_ORDER.map((k, i) => {
        const angle = (Math.PI * 2 * i) / 5 - Math.PI / 2;
        const lx = cx + Math.cos(angle) * (r + 9);
        const ly = cy + Math.sin(angle) * (r + 9);
        return (
          <text
            key={k}
            x={lx}
            y={ly + 2.5}
            textAnchor="middle"
            fontSize={7}
            fontWeight={700}
            letterSpacing={0.4}
            fill={labelFill}
            fontFamily="inherit"
            style={{ pointerEvents: "none" }}
          >
            {ATTR_MICRO[k]}
          </text>
        );
      })}
    </svg>
  );
}

/**
 * Low-opacity player silhouette (head + shoulders + torso) that fills the
 * photo zone between the name and the attributes — a watermark, never a
 * photo. White gradient on the dark templates, brighter white shine on the
 * light chrome card; slightly blurred for a soft glow.
 */
function PlayerSilhouette({ topOpacity, bottomOpacity }: { topOpacity: number; bottomOpacity: number }) {
  return (
    <svg
      viewBox="0 0 140 150"
      aria-hidden
      className="h-full max-h-[150px] w-auto"
      style={{
        aspectRatio: "140 / 150",
        filter: "blur(0.6px) drop-shadow(0 0 16px rgba(255,255,255,0.14))",
      }}
    >
      <defs>
        <linearGradient id="pl-silhouette" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity={topOpacity} />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity={bottomOpacity} />
        </linearGradient>
      </defs>
      <circle cx="70" cy="30" r="19" fill="url(#pl-silhouette)" />
      <path
        d="M70,53 C54,53 40,61 33,76 C23,95 18,122 16,150 L124,150 C122,122 117,95 107,76 C100,61 86,53 70,53 Z"
        fill="url(#pl-silhouette)"
      />
    </svg>
  );
}

const templateClasses: Record<
  CardTemplate,
  {
    card: string;
    text: string;
    sub: string;
    barTrack: string;
    bar: string;
    divider: string;
    accent: string;
    silhouette: { top: number; bottom: number };
  }
> = {
  obsidian: {
    card: "bg-[#0B0D14] border border-white/[0.09] shadow-[0_24px_60px_rgba(0,0,0,0.55)]",
    text: "text-[#F5F7FA]",
    sub: "text-[#8B93A7]",
    barTrack: "bg-white/[0.08]",
    bar: "bg-gradient-to-r from-primary to-emerald-500",
    divider: "border-white/[0.08]",
    accent: "text-primary",
    silhouette: { top: 0.12, bottom: 0.06 },
  },
  emerald: {
    card: "bg-gradient-to-br from-[#04361f] via-[#052e1f] to-[#02160f] border border-emerald-400/25 shadow-[0_24px_60px_rgba(0,0,0,0.55)]",
    text: "text-[#ECFDF5]",
    sub: "text-emerald-200/70",
    barTrack: "bg-emerald-950/80",
    bar: "bg-gradient-to-r from-emerald-400 to-teal-300",
    divider: "border-emerald-400/15",
    accent: "text-emerald-300",
    silhouette: { top: 0.12, bottom: 0.06 },
  },
  chrome: {
    card: "bg-gradient-to-br from-[#e8ecf2] via-[#bcc4cf] to-[#8f98a5] border border-white/50 shadow-[0_24px_60px_rgba(0,0,0,0.55)]",
    text: "text-[#15181d]",
    sub: "text-[#4b525d]",
    barTrack: "bg-black/15",
    bar: "bg-gradient-to-r from-[#3a4149] to-[#15181d]",
    divider: "border-black/15",
    accent: "text-[#15181d]",
    silhouette: { top: 0.3, bottom: 0.1 },
  },
};

interface Props {
  data: PlayerCardData;
  template: CardTemplate;
  className?: string;
}

/**
 * FIFA-style player card. Aspect 3:4, self-contained markup so html-to-image
 * can snapshot the node directly.
 */
export const PlayerCard = forwardRef<HTMLDivElement, Props>(function PlayerCard(
  { data, template, className },
  ref,
) {
  const t = templateClasses[template];
  const rarity = rarityOf(data.overall);
  const elite = rarity.key === "elite";

  return (
    <div
      ref={ref}
      className={cn(
        "relative aspect-[3/4] w-full max-w-sm select-none overflow-hidden rounded-2xl",
        t.card,
        className,
      )}
    >
      {/* ELITE animated shine sweep */}
      {elite && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12"
          style={{
            background: `linear-gradient(90deg, transparent, ${rarity.shine}55, transparent)`,
            filter: "blur(4px)",
          }}
          initial={{ x: "-160%" }}
          animate={{ x: ["-160%", "460%"] }}
          transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut", repeatDelay: 1.1 }}
        />
      )}

      <div className="relative flex h-full flex-col p-5">
        {/* top row: rarity + wordmark */}
        <div className="flex items-start justify-between">
          <span
            className={cn(
              "rounded-lg border px-2 py-0.5 text-[10px] font-extrabold tracking-[0.18em]",
              rarity.chip,
            )}
          >
            {rarity.label}
          </span>
          <span className={cn("text-[11px] font-extrabold tracking-[0.22em]", t.text)}>
            PITCHLAB
          </span>
        </div>

        {/* overall + position */}
        <div className="mt-3 flex items-end gap-3">
          <p className="tabular text-[64px] font-black leading-none text-warn">{data.overall}</p>
          <div className="pb-1.5">
            <p className={cn("micro text-[9px]", t.sub)}>Overall</p>
            <p className={cn("tabular text-2xl font-black leading-none", t.text)}>
              {data.position.toUpperCase()}
            </p>
          </div>
        </div>

        {/* name */}
        <p className={cn("mt-2 truncate text-2xl font-extrabold tracking-tight", t.text)}>
          {data.name}
        </p>

        {/* player silhouette watermark (the photo zone) */}
        <div
          aria-hidden
          className="mt-1 flex min-h-0 flex-1 items-end justify-center overflow-hidden"
        >
          <PlayerSilhouette topOpacity={t.silhouette.top} bottomOpacity={t.silhouette.bottom} />
        </div>

        {/* attrs + radar */}
        <div className={cn("flex items-center gap-4 border-t pt-4", t.divider)}>
          <div className="grid min-w-0 flex-1 content-center gap-2">
            {ATTR_ORDER.map((key) => (
              <div key={key} className="flex items-center gap-2">
                <span className={cn("w-[74px] shrink-0 text-[9px] font-bold tracking-[0.12em]", t.sub)}>
                  {key}
                </span>
                <span className="tabular w-7 shrink-0 text-right text-sm font-bold text-warn">
                  {data.attrs[key]}
                </span>
                <span className={cn("h-1.5 flex-1 overflow-hidden rounded-full", t.barTrack)}>
                  <span
                    className={cn("block h-full rounded-full", t.bar)}
                    style={{ width: `${Math.max(3, data.attrs[key])}%` }}
                  />
                </span>
              </div>
            ))}
          </div>
          <TinyRadar attrs={data.attrs} template={template} />
        </div>

        {/* footer */}
        <p className={cn("mt-4 border-t pt-3 text-[9px] font-semibold tracking-[0.18em]", t.divider, t.sub)}>
          {data.date ? `PITCHLAB AI • ${data.date.toUpperCase()}` : "PITCHLAB AI"}
        </p>
      </div>
    </div>
  );
});
