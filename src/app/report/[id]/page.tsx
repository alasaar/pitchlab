import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import "./report.css";
import { db } from "@/lib/db";
import { toStoredAnalysis, type Metric, type StoredAnalysis } from "@/lib/types";
import { buildSevenDayPlan, cueMedians, drillsFor, worstMetric } from "@/lib/report";
import { fmtDate, mean } from "@/lib/utils";
import { ReportActions } from "@/components/report/ReportActions";

export const metadata: Metadata = { title: "Coaching Report" };

/** Shell that prerenders instantly; the document streams in (params + db are dynamic). */
export default function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="report-shell mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Suspense fallback={<ReportSkeleton />}>
        <ReportDoc params={params} />
      </Suspense>
    </div>
  );
}

function ReportSkeleton() {
  return (
    <div className="report-doc flex animate-pulse flex-col gap-5 p-6 md:p-8" aria-hidden>
      <div className="h-8 w-2/3 rounded-lg bg-white/[0.05]" />
      <div className="h-4 w-1/3 rounded bg-white/[0.04]" />
      <div className="grid grid-cols-3 gap-2.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="rp-cell h-20" />
        ))}
      </div>
      <div className="h-40 rounded-lg bg-white/[0.03]" />
    </div>
  );
}

function ringColor(score: number | null): string {
  if (score === null) return "#8B93A7";
  if (score >= 75) return "#A3E635";
  if (score >= 45) return "#FBBF24";
  return "#F43F5E";
}

function fillFor(score: number | null): string {
  if (score === null) return "#8B93A7";
  if (score >= 75) return "#A3E635";
  if (score >= 45) return "#FBBF24";
  return "#F43F5E";
}

interface KickRow {
  name: string;
  fps: number;
  analysis: StoredAnalysis | null;
}

/** The document itself: resolves params + db at request time. */
async function ReportDoc({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = await db.session.findUnique({
    where: { id },
    include: {
      athlete: { select: { id: true, name: true } },
      clips: { orderBy: { createdAt: "asc" }, include: { analysis: true } },
    },
  });
  if (!row) notFound();

  const kicks: KickRow[] = row.clips.map((c) => ({
    name: c.name,
    fps: c.fps,
    analysis: c.analysis ? toStoredAnalysis(c.analysis) : null,
  }));
  const analyzed = kicks.filter((k) => k.analysis);
  const metricRows: Metric[][] = analyzed.map((k) => k.analysis?.metrics ?? []);
  const medians = cueMedians(metricRows);
  const plan = buildSevenDayPlan(metricRows);
  const drills = drillsFor(metricRows);

  const overall = row.overall;
  const balls = analyzed
    .map((k) => k.analysis?.ball.speed_kmh ?? null)
    .filter((b): b is number => b !== null);
  const avgBall = balls.length ? (mean(balls) as number) : null;
  const leftCount = analyzed.filter((k) => k.analysis?.kicker === "left").length;

  const statCells: { label: string; value: string; sub?: string }[] = [
    { label: "Overall", value: overall !== null ? String(overall) : "--", sub: "mean kick score" },
    {
      label: "Consistency",
      value: row.consistency !== null ? String(row.consistency) : "--",
      sub: "100 = identical kicks",
    },
    {
      label: "Best ball est",
      value: row.ballBestKmh !== null ? `${Math.round(row.ballBestKmh * 10) / 10} km/h` : "--",
      sub: "foot-speed proxy",
    },
    {
      label: "Kicks",
      value: `${analyzed.length}/${kicks.length}`,
      sub: "analyzed / saved",
    },
    {
      label: "Avg ball est",
      value: avgBall !== null ? `${Math.round(avgBall * 10) / 10} km/h` : "--",
      sub: "across analyzed kicks",
    },
    {
      label: "Foot split",
      value: `${leftCount}L / ${analyzed.length - leftCount}R`,
      sub: "left / right footed",
    },
  ];

  return (
    <>
      <ReportActions sessionId={row.id} />

      <article className="report-doc flex flex-col gap-6 p-6 md:p-8">
        {/* header */}
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="rp-label">PitchLab 3 · Session Report</p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight">{row.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="rp-chip">{row.athlete?.name ?? "Unassigned athlete"}</span>
              <span className="rp-chip">{fmtDate(row.createdAt)}</span>
              <span className="rp-chip">{row.engine}</span>
              {row.focus && <span className="rp-chip">{row.focus}</span>}
            </div>
          </div>
          {/* big overall ring */}
          <div className="flex flex-col items-center">
            {(() => {
              const size = 116;
              const stroke = 10;
              const r = (size - stroke) / 2;
              const c = 2 * Math.PI * r;
              const v = overall !== null ? Math.max(0, Math.min(100, overall)) : 0;
              return (
                <div
                  className="relative inline-flex items-center justify-center"
                  style={{ width: size, height: size }}
                >
                  <svg width={size} height={size} className="-rotate-90" aria-hidden>
                    <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} className="rp-ring-track" />
                    <circle
                      cx={size / 2}
                      cy={size / 2}
                      r={r}
                      fill="none"
                      stroke={ringColor(overall)}
                      strokeWidth={stroke}
                      strokeLinecap="round"
                      strokeDasharray={c}
                      strokeDashoffset={overall !== null ? c - (c * v) / 100 : c}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="rp-num text-4xl">{overall ?? "--"}</span>
                    <span className="rp-label">Overall</span>
                  </div>
                </div>
              );
            })()}
          </div>
        </header>

        <div className="rp-divider" />

        {/* stats table */}
        <section aria-label="Session stats">
          <p className="rp-label mb-2.5">Stats</p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {statCells.map((cell) => (
              <div key={cell.label} className="rp-cell p-3">
                <p className="rp-label">{cell.label}</p>
                <p className="rp-num mt-1 text-xl">{cell.value}</p>
                {cell.sub && <p className="rp-muted mt-0.5 text-[10px] leading-tight">{cell.sub}</p>}
              </div>
            ))}
          </div>
        </section>

        {/* per-kick table */}
        <section aria-label="Kick by kick">
          <p className="rp-label mb-2.5">Kick by kick</p>
          {analyzed.length === 0 ? (
            <p className="rp-muted text-sm">No analyzed kicks in this session yet.</p>
          ) : (
            <table className="rp-table">
              <thead>
                <tr>
                  <th>Kick</th>
                  <th>Score</th>
                  <th>Ball est</th>
                  <th>Foot</th>
                  <th>Contact</th>
                  <th>Worst cue</th>
                </tr>
              </thead>
              <tbody>
                {analyzed.map((k) => {
                  const a = k.analysis!;
                  const worst = worstMetric(a.metrics);
                  return (
                    <tr key={a.id}>
                      <td className="font-semibold">{k.name}</td>
                      <td className="rp-num">{a.score ?? "--"}</td>
                      <td className="rp-num">
                        {a.ball.speed_kmh !== null ? `${a.ball.speed_kmh} km/h` : "--"}
                      </td>
                      <td>{a.kicker === "left" ? "Left" : "Right"}</td>
                      <td className="rp-num">
                        f{a.contactFrame} · {(a.contactFrame / Math.max(1, k.fps)).toFixed(2)}s
                      </td>
                      <td className="rp-muted">
                        {worst ? `${worst.name} ${worst.value !== null ? `(${worst.value} ${worst.unit})` : ""}` : "--"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        {/* cue medians */}
        <section aria-label="Cue medians">
          <p className="rp-label mb-2.5">Cue medians</p>
          {medians.length === 0 ? (
            <p className="rp-muted text-sm">No measured cues yet.</p>
          ) : (
            <div className="grid gap-2">
              {medians.map((m) => (
                <div key={m.id} className="flex items-center gap-3">
                  <span className="w-32 shrink-0 text-xs font-semibold">{m.name}</span>
                  <span className="rp-num w-24 shrink-0 text-xs">
                    {m.value} {m.unit}
                  </span>
                  <span className="rp-bar-track h-1.5 flex-1">
                    <span
                      className="rp-bar-fill"
                      style={
                        {
                          width: `${Math.max(4, m.score ?? 10)}%`,
                          "--fill": fillFor(m.score),
                        } as React.CSSProperties
                      }
                    />
                  </span>
                  <span className="rp-num w-8 shrink-0 text-right text-xs">{m.score ?? "--"}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* one thing to fix */}
        <section aria-label="One thing to fix">
          <p className="rp-label mb-2.5">One thing to fix</p>
          <div className="rp-callout p-4">
            <p className="text-sm leading-relaxed">
              {row.oneThing ??
                (analyzed.length
                  ? "Finalize the session to compute the weakest measured skill."
                  : "No analyzed kicks yet - save a few from the Kick Lab first.")}
            </p>
          </div>
        </section>

        {/* plan + drills */}
        <div className="grid gap-6 sm:grid-cols-2">
          <section aria-label="7-day plan">
            <p className="rp-label mb-2.5">7-day plan</p>
            <ol className="grid gap-1.5">
              {plan.map((d) => (
                <li key={d.day} className="flex items-start gap-2.5 text-xs leading-relaxed">
                  <span className="rp-chip rp-num shrink-0">{d.day}</span>
                  <span>{d.text}</span>
                </li>
              ))}
            </ol>
          </section>
          <section aria-label="Drills to practice">
            <p className="rp-label mb-2.5">Drills to practice</p>
            <div className="grid gap-2">
              {drills.map((d) => (
                <div key={d.name} className="rp-cell p-3">
                  <p className="text-xs font-bold">{d.name}</p>
                  <p className="rp-muted mt-1 text-[11px] leading-relaxed">{d.how}</p>
                </div>
              ))}
            </div>
          </section>
        </div>

        <footer className="rp-divider pt-4">
          <p className="rp-muted text-[10px] leading-relaxed">
            Generated by PitchLab 3 — on-device biomechanics. Estimates use a ball proxy and body
            scale; treat every est value as a trend, not a lab measurement.
          </p>
        </footer>
      </article>
    </>
  );
}
