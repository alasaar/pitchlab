"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Attrs, SessionSeriesPoint } from "@/lib/types";
import { mean } from "@/lib/utils";

/* Dark-theme tokens (per CONVENTIONS). */
const GRID = "#1B1F2E";
const AXIS = "#8B93A7";
const LIME = "#A3E635";
const SKY = "#38BDF8";
const AMBER = "#FBBF24";

const tickStyle = { fill: AXIS, fontSize: 11 } as const;

/** Glass-styled tooltip content shared by every chart. */
function GlassTooltip({
  active,
  payload,
  label,
  unit,
}: {
  active?: boolean;
  payload?: readonly { name?: string; value?: number | string; color?: string; dataKey?: string }[];
  label?: string | number;
  unit?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="glass rounded-xl px-3 py-2 shadow-xl">
      {label !== undefined && (
        <p className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      )}
      {payload.map((p, i) => (
        <p key={i} className="tabular flex items-center gap-1.5 text-xs text-foreground">
          <span className="inline-block size-2 rounded-full" style={{ background: p.color ?? LIME }} />
          {p.name}: <span className="font-bold">{p.value}</span>
          {unit && <span className="text-muted-foreground">{unit}</span>}
        </p>
      ))}
    </div>
  );
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** a) Score trend — session overalls, lime gradient + dashed amber average. */
export function ScoreTrendChart({ sessions }: { sessions: SessionSeriesPoint[] }) {
  const data = sessions
    .filter((s) => s.overall !== null)
    .map((s) => ({ date: shortDate(s.date), overall: s.overall as number }));
  const avg = (mean(data.map((d) => d.overall)) ?? 0) as number;

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
          <defs>
            <linearGradient id="limeFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={LIME} stopOpacity={0.35} />
              <stop offset="100%" stopColor={LIME} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="date" tick={tickStyle} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={28} />
          <YAxis domain={[0, 100]} tick={tickStyle} tickLine={false} axisLine={false} />
          <Tooltip content={<GlassTooltip unit="score" />} />
          <ReferenceLine
            y={Math.round(avg)}
            stroke={AMBER}
            strokeDasharray="6 6"
            strokeDashoffset={0}
            label={{ value: `avg ${Math.round(avg)}`, fill: AMBER, fontSize: 10, position: "insideTopRight" }}
          />
          <Area
            type="monotone"
            dataKey="overall"
            name="Overall"
            stroke={LIME}
            strokeWidth={2.5}
            fill="url(#limeFill)"
            dot={{ r: 3, fill: LIME, strokeWidth: 0 }}
            activeDot={{ r: 5, fill: LIME, stroke: "#05060A", strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** b) Ball speed (est) — sky line per session. */
export function BallSpeedChart({ sessions }: { sessions: SessionSeriesPoint[] }) {
  const data = sessions
    .filter((s) => s.ballBest !== null)
    .map((s) => ({ date: shortDate(s.date), ball: s.ballBest as number }));

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="date" tick={tickStyle} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={28} />
          <YAxis tick={tickStyle} tickLine={false} axisLine={false} domain={["auto", "auto"]} unit=" km/h" />
          <Tooltip content={<GlassTooltip unit="km/h est" />} />
          <Line
            type="monotone"
            dataKey="ball"
            name="Best ball est"
            stroke={SKY}
            strokeWidth={2.5}
            dot={{ r: 3, fill: SKY, strokeWidth: 0 }}
            activeDot={{ r: 5, fill: SKY, stroke: "#05060A", strokeWidth: 2 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** c) Attribute evolution — radar of the last 3 sessions. */
export function AttrRadarChart({ sessions }: { sessions: SessionSeriesPoint[] }) {
  const last3 = sessions.filter((s) => s.attrs).slice(-3);
  const labels = ["S1", "S2", "S3"];
  const keys = last3.map((s, i) => ({
    key: labels[i],
    date: shortDate(s.date),
    attrs: s.attrs as Attrs,
  }));
  const ATTR_KEYS: (keyof Attrs)[] = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"];
  const data = ATTR_KEYS.map((k) => {
    const row: Record<string, string | number> = { attr: k.charAt(0) + k.slice(1).toLowerCase() };
    for (const s of keys) row[s.key] = s.attrs[k];
    return row;
  });
  const colors = [LIME, SKY, AMBER];

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data} outerRadius="72%">
          <PolarGrid stroke={GRID} />
          <PolarAngleAxis dataKey="attr" tick={tickStyle} />
          <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
          <Tooltip
            content={({ active, payload, label }) => (
              <GlassTooltip
                active={active}
                payload={payload as unknown as { name?: string; value?: number | string; color?: string }[]}
                label={label}
              />
            )}
          />
          <Legend
            formatter={(value) => {
              const entry = keys.find((k) => k.key === value);
              return <span className="text-[11px] text-muted-foreground">{entry ? entry.date : value}</span>;
            }}
            iconSize={9}
          />
          {keys.map((s, i) => (
            <Radar
              key={s.key}
              name={s.key}
              dataKey={s.key}
              stroke={colors[i % colors.length]}
              fill={colors[i % colors.length]}
              fillOpacity={0.08}
              strokeWidth={2}
            />
          ))}
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** d) Consistency — bars per session. */
export function ConsistencyChart({ sessions }: { sessions: SessionSeriesPoint[] }) {
  const data = sessions
    .filter((s) => s.consistency !== null)
    .map((s, i) => ({ idx: `#${i + 1}`, date: shortDate(s.date), consistency: s.consistency as number }));

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="idx" tick={tickStyle} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={16} />
          <YAxis domain={[0, 100]} tick={tickStyle} tickLine={false} axisLine={false} />
          <Tooltip
            content={({ active, payload, label }) => (
              <GlassTooltip
                active={active}
                payload={payload as unknown as { name?: string; value?: number | string; color?: string }[]}
                label={data[Number(String(label).slice(1)) - 1]?.date ?? label}
                unit="consistency"
              />
            )}
            cursor={{ fill: "rgba(163,230,53,0.06)" }}
          />
          <Bar dataKey="consistency" name="Consistency" fill={LIME} radius={[5, 5, 0, 0]} maxBarSize={34} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
