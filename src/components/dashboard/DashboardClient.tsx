"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  ArrowUpRight,
  ClipboardList,
  Flame,
  Gauge,
  LibraryBig,
  Radar,
  Sparkles,
  Target,
  Wind,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CountUp } from "@/components/shared/CountUp";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { MODULES } from "@/lib/modules";
import { fmtDate } from "@/lib/utils";
import type { StatsResponse } from "@/lib/types";

const fadeUp = {
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
};

function StatCard({
  icon: Icon,
  label,
  value,
  decimals = 0,
  suffix = "",
  hint,
}: {
  icon: typeof Gauge;
  label: string;
  value: number | null;
  decimals?: number;
  suffix?: string;
  hint: string;
}) {
  return (
    <Card className="glass overflow-hidden">
      <CardContent className="p-4">
        <div className="flex items-center gap-2">
          <Icon className="size-3.5 text-primary" />
          <span className="micro">{label}</span>
        </div>
        <div className="mt-2 flex items-baseline gap-1">
          {value === null || !Number.isFinite(value) ? (
            <span className="text-2xl font-bold text-muted-foreground tabular">--</span>
          ) : (
            <CountUp
              to={value}
              decimals={decimals}
              suffix={suffix}
              className="text-2xl font-bold text-foreground tabular"
            />
          )}
        </div>
        <p className="mt-1 text-[11px] leading-tight text-muted-foreground/80">{hint}</p>
      </CardContent>
    </Card>
  );
}

export function DashboardClient() {
  const [stats, setStats] = useState<StatsResponse | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/stats")
      .then((r) => r.json())
      .then((data: StatsResponse) => {
        if (alive) setStats(data);
      })
      .catch(() => {
        if (alive) setStats(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-8">
      {/* ---------------------------------------------------------- hero */}
      <motion.section
        {...fadeUp}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="hero-glow pitch-grid relative overflow-hidden rounded-2xl border border-border px-6 py-10 md:px-12 md:py-14"
      >
        <div className="relative z-10 max-w-2xl">
          <Badge variant="default" className="mb-4">
            <Sparkles />
            Local-first biomechanics - no account, no upload
          </Badge>
          <h1 className="text-3xl font-extrabold leading-tight tracking-tight md:text-5xl">
            Your motion, <span className="text-primary">decoded</span>.
          </h1>
          <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground md:text-base">
            AI biomechanics for every strike. On-device by default, cloud engines optional.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild size="lg" className="glow-lime">
              <Link href="/studio">
                <Target />
                Analyze a kick
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/sessions">
                <ClipboardList />
                Run a session
              </Link>
            </Button>
          </div>
        </div>
        {/* pitch decoration */}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-20 -top-24 hidden size-80 rounded-full border border-primary/10 md:block"
        >
          <div className="absolute inset-8 rounded-full border border-primary/[0.07]" />
          <div className="absolute inset-[72px] rounded-full bg-primary/5 blur-xl" />
        </div>
      </motion.section>

      {/* ----------------------------------------------------- stat strip */}
      <motion.section
        {...fadeUp}
        transition={{ duration: 0.5, delay: 0.08, ease: "easeOut" }}
        aria-label="Your stats"
      >
        {stats === null ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[104px]" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
            <StatCard
              icon={ClipboardList}
              label="Sessions"
              value={stats.sessions}
              hint="Every training block you have run."
            />
            <StatCard
              icon={Radar}
              label="Clips analyzed"
              value={stats.analyzed}
              hint="Strikes measured by the lab."
            />
            <StatCard
              icon={Gauge}
              label="Best score"
              value={stats.bestScore}
              hint="Highest biomechanics score."
            />
            <StatCard
              icon={Wind}
              label="Avg ball est"
              value={stats.avgBallKmh}
              decimals={1}
              suffix=" km/h"
              hint="Ball speed proxy from foot speed."
            />
          </div>
        )}
      </motion.section>

      {/* ---------------------------------------------------- module grid */}
      <section aria-label="Modules">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wide text-foreground">The 12-module lab</h2>
          <span className="micro hidden md:block">Everything runs on your data</span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {MODULES.map((m, i) => {
            const Icon = m.icon;
            return (
              <motion.div
                key={m.href}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.05 + i * 0.035, ease: "easeOut" }}
                whileHover={{ y: -2 }}
              >
                <Link href={m.href} className="group block h-full">
                  <Card className="h-full border-border bg-card transition-all duration-200 group-hover:border-primary/30 group-hover:shadow-[0_0_28px_rgba(163,230,53,0.09)]">
                    <CardContent className="flex h-full flex-col gap-1.5 p-4">
                      <div className="flex items-center justify-between">
                        <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.08] text-primary transition-colors group-hover:bg-primary/15">
                          <Icon className="size-[18px]" />
                        </span>
                        <ArrowUpRight className="size-4 text-muted-foreground/40 transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
                      </div>
                      <p className="mt-1.5 text-sm font-semibold text-foreground">{m.name}</p>
                      <p className="text-xs leading-relaxed text-muted-foreground">{m.desc}</p>
                    </CardContent>
                  </Card>
                </Link>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* ------------------------------------------------ recent sessions */}
      <section aria-label="Recent sessions" className="pb-2">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wide text-foreground">Recent sessions</h2>
          <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
            <Link href="/sessions">
              Session HQ
              <ArrowUpRight className="size-3.5" />
            </Link>
          </Button>
        </div>

        {stats === null ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : stats.recentSessions.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
                <LibraryBig className="size-5" />
              </span>
              <div>
                <p className="text-sm font-medium">No sessions yet</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Analyze a few kicks, save them to a session and watch progress appear here.
                </p>
              </div>
              <Button asChild size="sm" className="glow-lime">
                <Link href="/studio">
                  <Target />
                  Analyze your first kick
                </Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col gap-2">
            {stats.recentSessions.map((s, i) => (
              <motion.div
                key={s.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: i * 0.05 }}
              >
                <Link href={`/sessions/${s.id}`} className="group block">
                  <Card className="transition-all group-hover:border-primary/25 group-hover:bg-white/[0.02]">
                    <CardContent className="flex items-center gap-4 p-3.5">
                      <ScoreRing
                        value={s.overall}
                        size={46}
                        strokeWidth={4}
                        animateNumber={false}
                        className="shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{s.title}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                          <span>{fmtDate(s.createdAt)}</span>
                          <span>
                            {s.clipsCount} kick{s.clipsCount === 1 ? "" : "s"}
                          </span>
                          {s.athlete && <span className="text-primary/80">{s.athlete.name}</span>}
                        </p>
                      </div>
                      <div className="hidden shrink-0 items-center gap-2 sm:flex">
                        {s.ballBestKmh !== null && (
                          <Badge variant="secondary">
                            <Flame />
                            {s.ballBestKmh} km/h est
                          </Badge>
                        )}
                        {s.consistency !== null && (
                          <Badge variant="outline">
                            <Zap />
                            consistency {s.consistency}
                          </Badge>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              </motion.div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
