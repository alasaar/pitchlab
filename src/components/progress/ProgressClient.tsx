"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  Activity,
  Award,
  ClipboardList,
  Flame,
  Layers,
  Loader2,
  Play,
  Star,
  Target,
  TrendingUp,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ActivityHeatmap } from "@/components/progress/Heatmap";
import { AttrRadarChart, BallSpeedChart, ConsistencyChart, ScoreTrendChart } from "@/components/progress/Charts";
import { BADGE_DEFS, levelTitle } from "@/lib/xp";
import { fmtDate } from "@/lib/utils";
import type { StatsResponse } from "@/lib/types";

const BADGE_ICONS: Record<string, typeof Target> = {
  FIRST_KICK: Target,
  FIRST_SESSION: ClipboardList,
  SPEED_DEMON: Zap,
  CONSISTENT: Activity,
  LEVEL_5: Star,
  VOLUME_50: Layers,
};

/** Progress Hub: XP level, streak, PRs, trends, heatmap and badges. */
export function ProgressClient() {
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/stats")
      .then(async (r) => {
        if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Could not load stats");
        return r.json() as Promise<StatsResponse>;
      })
      .then(setStats)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load stats"));
  }, []);

  if (error) {
    return (
      <div className="mx-auto w-full max-w-3xl">
        <Card className="border-danger/25">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-sm font-semibold">{error}</p>
            <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
              <Loader2 className="size-3.5" />
              Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <Skeleton className="h-16" />
        <div className="grid gap-3 md:grid-cols-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }

  const series = stats.series ?? [];
  const prs = stats.prs;
  const sessions = stats.sessions;
  const xp = stats.xp;

  /* Empty state: no sessions yet. */
  if (sessions === 0) {
    return (
      <div className="mx-auto flex min-h-[calc(100vh-220px)] w-full max-w-6xl flex-col gap-5">
        {/* header (matches sibling module pages) */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
              <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
                <TrendingUp className="size-5" />
              </span>
              Progress
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Trends, PRs, streaks and badges across your sessions.
            </p>
          </div>
        </div>

        {/* empty state, vertically centered in the remaining space */}
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Card className="pitch-grid hero-glow w-full max-w-lg border-border">
            <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
              <span className="flex size-14 items-center justify-center rounded-2xl border border-primary/20 bg-primary/[0.09] text-primary shadow-[0_0_28px_rgba(163,230,53,0.15)]">
                <TrendingUp className="size-7" />
              </span>
              <div>
                <h2 className="text-xl font-bold tracking-tight">Nothing to track yet</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  Run your first session to unlock progress - score trends, attribute evolution,
                  streaks and badges all light up from real reps.
                </p>
              </div>
              <Button asChild className="glow-lime">
                <Link href="/studio">
                  <Play className="size-4" />
                  Start in Kick Lab
                </Link>
              </Button>

              {/* ghosted preview of what unlocks */}
              <div className="mt-1 w-full opacity-35" aria-hidden>
                <div className="rounded-xl border border-border bg-white/[0.02] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="h-2 w-20 rounded-full bg-white/15" />
                    <span className="h-2 w-8 rounded-full bg-white/10" />
                  </div>
                  <svg viewBox="0 0 320 96" className="h-24 w-full" preserveAspectRatio="none">
                    <path
                      d="M0,78 C40,72 60,44 96,50 C132,56 150,26 192,30 C230,34 250,12 320,8 L320,96 L0,96 Z"
                      fill="rgba(163,230,53,0.16)"
                      stroke="rgba(163,230,53,0.55)"
                      strokeWidth="1.5"
                    />
                  </svg>
                </div>
                <div className="mt-3 flex items-center justify-center gap-3">
                  {Object.keys(BADGE_ICONS).map((key) => {
                    const Icon = BADGE_ICONS[key];
                    return (
                      <span
                        key={key}
                        className="flex size-9 items-center justify-center rounded-full border border-border bg-white/[0.04] text-foreground/50"
                      >
                        <Icon className="size-4" />
                      </span>
                    );
                  })}
                </div>
                <p className="micro mt-3 text-[10px]">Unlocks after your first session</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const levelSpan = xp.xpIntoLevel + xp.xpForNext;
  const levelPct = levelSpan > 0 ? Math.round((xp.xpIntoLevel / levelSpan) * 100) : 100;
  const badgesUnlocked = prs?.badges.length ?? 0;
  const unlockedAt = (key: string) => prs?.badges.find((b) => b.key === key)?.unlockedAt;
  const anyBall = series.some((s) => s.ballBest !== null);
  const anyAttrs = series.some((s) => s.attrs !== null);
  const anyConsistency = series.some((s) => s.consistency !== null);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <TrendingUp className="size-5" />
            </span>
            Progress Hub
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Score, power and attribute trends across every session you run.
          </p>
        </div>
        <Badge variant="outline" className="tabular">
          {sessions} session{sessions === 1 ? "" : "s"} · {stats.clips} clip{stats.clips === 1 ? "" : "s"}
        </Badge>
      </div>

      {/* top row: XP / streak / totals */}
      <div className="grid gap-3 md:grid-cols-3">
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
          <Card className="glass h-full">
            <CardContent className="flex items-center gap-4 p-4">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
                <Award className="size-6" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <p className="tabular text-2xl font-bold text-foreground">LVL {xp.level}</p>
                  <p className="text-xs font-medium text-primary">{levelTitle(xp.level)}</p>
                </div>
                <Progress value={levelPct} className="mt-2" />
                <p className="tabular mt-1.5 text-[11px] text-muted-foreground">
                  {xp.xpForNext > 0 ? `${xp.xpForNext} XP to level ${xp.level + 1}` : "Max level reached"} ·{" "}
                  {xp.xp} XP total · {badgesUnlocked} badge{badgesUnlocked === 1 ? "" : "s"}
                </p>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: 0.06 }}>
          <Card className="glass h-full">
            <CardContent className="flex items-center gap-4 p-4">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-warn/25 bg-warn/10 text-warn">
                <Flame className="size-6" />
              </span>
              <div>
                <p className="tabular text-2xl font-bold text-foreground">
                  {prs?.streakDays ?? 0}
                  <span className="ml-1 text-sm font-medium text-muted-foreground">-day streak</span>
                </p>
                <p className="mt-1 text-[11px] leading-tight text-muted-foreground/80">
                  any analyzed clip keeps the flame alive
                </p>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: 0.12 }}>
          <Card className="glass h-full">
            <CardContent className="flex items-center gap-4 p-4">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-secondary/25 bg-secondary/10 text-secondary">
                <Activity className="size-6" />
              </span>
              <div className="flex flex-1 gap-4">
                <div>
                  <p className="micro">Clips analyzed</p>
                  <p className="tabular text-2xl font-bold text-foreground">{stats.analyzed}</p>
                </div>
                <div>
                  <p className="micro">Sessions</p>
                  <p className="tabular text-2xl font-bold text-foreground">{sessions}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>

      {/* PR row */}
      {(prs?.bestScore || prs?.bestBall || prs?.bestConsistency) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: "Best score", pr: prs?.bestScore, unit: "", color: "text-primary" },
            { label: "Best ball est", pr: prs?.bestBall, unit: " km/h", color: "text-secondary" },
            { label: "Best consistency", pr: prs?.bestConsistency, unit: "", color: "text-warn" },
          ]
            .filter((r) => r.pr)
            .map((row) => {
              const pr = row.pr!;
              const inner = (
                <Card className="h-full transition-colors hover:border-white/15">
                  <CardContent className="p-4">
                    <p className="micro">{row.label}</p>
                    <p className={`tabular mt-1 text-2xl font-bold ${row.color}`}>
                      {row.unit === " km/h" ? Math.round(pr.value * 10) / 10 : pr.value}
                      {row.unit}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{fmtDate(pr.date)}</p>
                  </CardContent>
                </Card>
              );
              return (
                <motion.div
                  key={row.label}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35 }}
                >
                  {pr.sessionId ? (
                    <Link href={`/sessions/${pr.sessionId}`} className="block">
                      {inner}
                    </Link>
                  ) : (
                    inner
                  )}
                </motion.div>
              );
            })}
        </div>
      )}

      {/* charts */}
      <div className="grid gap-3 md:grid-cols-2">
        <Card>
          <CardContent className="p-4">
            <p className="micro mb-1">Score trend</p>
            <p className="mb-2 text-[11px] text-muted-foreground/80">
              session overalls over time - amber dashes mark your average
            </p>
            <ScoreTrendChart sessions={series} />
          </CardContent>
        </Card>

        {anyBall && (
          <Card>
            <CardContent className="p-4">
              <p className="micro mb-1">Ball speed (est)</p>
              <p className="mb-2 text-[11px] text-muted-foreground/80">
                best foot-speed proxy per session
              </p>
              <BallSpeedChart sessions={series} />
            </CardContent>
          </Card>
        )}

        {anyAttrs && (
          <Card>
            <CardContent className="p-4">
              <p className="micro mb-1">Attribute evolution</p>
              <p className="mb-2 text-[11px] text-muted-foreground/80">
                last 3 sessions, 0-100 per attribute
              </p>
              <AttrRadarChart sessions={series} />
            </CardContent>
          </Card>
        )}

        {anyConsistency && (
          <Card>
            <CardContent className="p-4">
              <p className="micro mb-1">Consistency</p>
              <p className="mb-2 text-[11px] text-muted-foreground/80">
                100 means near-identical scores kick to kick
              </p>
              <ConsistencyChart sessions={series} />
            </CardContent>
          </Card>
        )}
      </div>

      {/* heatmap */}
      <Card>
        <CardContent className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="micro">Training activity</p>
              <p className="mt-1 text-[11px] text-muted-foreground/80">clips per day, last 12 weeks</p>
            </div>
            <Badge variant="outline" className="tabular">
              <Flame />
              {prs?.streakDays ?? 0}-day streak
            </Badge>
          </div>
          <ActivityHeatmap perDay={stats.perDay ?? []} />
        </CardContent>
      </Card>

      {/* badges */}
      <Card>
        <CardContent className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <p className="micro">Badges</p>
              <p className="mt-1 text-[11px] text-muted-foreground/80">
                {badgesUnlocked} of {BADGE_DEFS.length} unlocked
              </p>
            </div>
            <Award className="size-4 text-muted-foreground" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {BADGE_DEFS.map((def) => {
              const at = unlockedAt(def.key);
              const Icon = BADGE_ICONS[def.key] ?? Award;
              return (
                <Tooltip key={def.key}>
                  <TooltipTrigger asChild>
                    <div
                      className={`flex items-start gap-3 rounded-xl border p-3.5 transition-colors ${
                        at
                          ? "border-primary/25 bg-primary/[0.05]"
                          : "border-dashed border-border opacity-55"
                      }`}
                    >
                      <span
                        className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${
                          at ? "bg-primary/15 text-primary" : "bg-white/[0.04] text-muted-foreground"
                        }`}
                      >
                        <Icon className="size-4.5" />
                      </span>
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-semibold">
                          {def.label}
                          {at && <Star className="size-3 fill-warn text-warn" />}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                          {at ? `Unlocked ${fmtDate(at)}` : def.description}
                        </p>
                      </div>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>{def.description}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
