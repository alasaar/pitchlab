"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  Bed,
  CalendarCheck,
  Check,
  ChevronDown,
  Dumbbell,
  Flame,
  Loader2,
  RefreshCw,
  Scale,
  Sliders,
  Target,
  Timer,
  Wind,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  addDays,
  ATTRIBUTE_KEYS,
  DRILLS,
  generatePlan,
  todayStr,
  type PlanDay,
} from "@/lib/drills";
import type { AttributeKey, DrillDef, StatsResponse } from "@/lib/types";
import { cn, fmtDate } from "@/lib/utils";

const ATTR_ICONS: Record<AttributeKey, typeof Zap> = {
  PACE: Zap,
  POWER: Flame,
  TECHNIQUE: Target,
  BALANCE: Scale,
  AGILITY: Wind,
};

const ATTR_CLASSES: Record<AttributeKey, string> = {
  PACE: "text-primary",
  POWER: "text-warn",
  TECHNIQUE: "text-secondary",
  BALANCE: "text-emerald-400",
  AGILITY: "text-foreground",
};

const ATTR_CHIP_CLASSES: Record<AttributeKey, string> = {
  PACE: "border-primary/40 bg-primary/10 text-primary",
  POWER: "border-warn/40 bg-warn/10 text-warn",
  TECHNIQUE: "border-secondary/40 bg-secondary/10 text-secondary",
  BALANCE: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
  AGILITY: "border-border bg-white/[0.05] text-foreground",
};

function DifficultyDots({ level }: { level: number }) {
  return (
    <span className="flex items-center gap-1" aria-label={`Difficulty ${level} of 3`}>
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={cn("size-1.5 rounded-full", i <= level ? "bg-warn" : "bg-muted-foreground/25")}
          aria-hidden
        />
      ))}
    </span>
  );
}

/** One drill card: steps collapsible + "mark done today" toggle. */
function DrillCard({
  drill,
  done,
  onToggle,
  index,
}: {
  drill: DrillDef;
  done: boolean;
  onToggle: (drillKey: string, done: boolean) => void;
  index: number;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const Icon = ATTR_ICONS[drill.attribute];

  const toggle = async () => {
    setBusy(true);
    try {
      await onToggle(drill.key, !done);
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index * 0.03, 0.3) }}
    >
      <Card className={cn("h-full", done && "border-primary/30 bg-primary/[0.03]")}>
        <CardContent className="flex h-full flex-col gap-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04]">
                <Icon className={cn("size-4", ATTR_CLASSES[drill.attribute])} />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-tight">{drill.name}</p>
                <span
                  className={cn(
                    "mt-1 inline-flex h-5 items-center rounded-md border px-1.5 text-[9px] font-bold tracking-wider",
                    ATTR_CHIP_CLASSES[drill.attribute],
                  )}
                >
                  {drill.attribute}
                </span>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge variant="outline" className="h-5">
                <Timer className="size-2.5" />
                <span className="tabular">{drill.minutes} min</span>
              </Badge>
              <DifficultyDots level={drill.difficulty} />
            </div>
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">{drill.description}</p>

          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="flex w-fit items-center gap-1 text-[11px] font-medium text-primary/90 hover:text-primary"
            aria-expanded={open}
          >
            {open ? "Hide steps" : `Show ${drill.steps.length} steps`}
            <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} />
          </button>
          {open && (
            <ol className="grid gap-1.5 rounded-xl border border-border bg-white/[0.02] p-3">
              {drill.steps.map((s, i) => (
                <li key={i} className="flex gap-2 text-[11px] leading-relaxed text-muted-foreground">
                  <span className="tabular shrink-0 font-semibold text-primary/70">{i + 1}.</span>
                  {s}
                </li>
              ))}
            </ol>
          )}

          <div className="mt-auto flex items-center justify-between gap-2 pt-1">
            <span className="text-[10px] text-muted-foreground/70">{drill.equipment}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={done ? "subtle" : "outline"}
                  size="sm"
                  onClick={() => void toggle()}
                  disabled={busy}
                  aria-label={done ? `Undo ${drill.name} for today` : `Mark ${drill.name} done today`}
                >
                  {busy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : done ? (
                    <Check className="size-3.5" />
                  ) : (
                    <CalendarCheck className="size-3.5" />
                  )}
                  {done ? "Done today" : "Mark done today"}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {done ? "Tap to un-check for today" : "Logs a DrillLog for today"}
              </TooltipContent>
            </Tooltip>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* main client                                                         */
/* ------------------------------------------------------------------ */

export function DrillsClient() {
  const today = todayStr();
  const [attrFilter, setAttrFilter] = useState<AttributeKey | "all">("all");
  const [diffFilter, setDiffFilter] = useState<0 | 1 | 2 | 3>(0);
  const [doneToday, setDoneToday] = useState<Set<string>>(new Set());
  const [planDone, setPlanDone] = useState<Record<string, boolean>>({});
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [manualAttrs, setManualAttrs] = useState<Record<AttributeKey, number>>({
    PACE: 60,
    POWER: 60,
    TECHNIQUE: 60,
    BALANCE: 60,
    AGILITY: 60,
  });
  const [useManual, setUseManual] = useState(false);
  const [seed, setSeed] = useState(1);

  const loadLogs = useCallback(async () => {
    try {
      const from = today;
      const to = addDays(today, 6);
      const res = await fetch(`/api/drills?from=${from}&to=${to}`);
      const data = (await res.json()) as { logs: { drillKey: string; date: string }[] };
      const map: Record<string, boolean> = {};
      const t = new Set<string>();
      for (const l of data.logs ?? []) {
        map[`${l.drillKey}@${l.date}`] = true;
        if (l.date === today) t.add(l.drillKey);
      }
      setPlanDone(map);
      setDoneToday(t);
    } catch {
      // non-fatal: toggles still work, list just starts empty
    }
  }, [today]);

  useEffect(() => {
    void loadLogs();
    fetch("/api/stats")
      .then((r) => r.json())
      .then((d: StatsResponse) => setStats(d))
      .catch(() => setStats(null));
  }, [loadLogs]);

  const toggleDrill = useCallback(
    async (drillKey: string, done: boolean, date?: string) => {
      const target = date ?? today;
      // optimistic
      if (target === today) {
        setDoneToday((s) => {
          const n = new Set(s);
          if (done) n.add(drillKey);
          else n.delete(drillKey);
          return n;
        });
      }
      setPlanDone((m) => ({ ...m, [`${drillKey}@${target}`]: done }));
      try {
        const res = await fetch("/api/drills", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ drillKey, date: target, done }),
        });
        if (!res.ok) {
          const data = (await res.json()) as { error?: string };
          throw new Error(data.error ?? "Could not save");
        }
        if (target === today) toast.success(done ? "Marked done for today" : "Unchecked");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not save");
        void loadLogs(); // revert optimistic state
      }
    },
    [today, loadLogs],
  );

  const filtered = useMemo(
    () =>
      DRILLS.filter(
        (d) =>
          (attrFilter === "all" || d.attribute === attrFilter) &&
          (diffFilter === 0 || d.difficulty === diffFilter),
      ),
    [attrFilter, diffFilter],
  );

  const latestAttrs = useMemo(() => {
    const series = stats?.series ?? [];
    for (let i = series.length - 1; i >= 0; i--) {
      if (series[i].attrs) return { attrs: series[i].attrs as Record<AttributeKey, number>, date: series[i].date };
    }
    return null;
  }, [stats]);

  const planAttrs = useManual || !latestAttrs ? manualAttrs : latestAttrs.attrs;
  const plan: PlanDay[] = useMemo(() => generatePlan(planAttrs, today, seed), [planAttrs, today, seed]);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <Dumbbell className="size-5" />
            </span>
            Drills
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {DRILLS.length} kick-focused drills across all five attributes - checked-off reps
            persist per day.
          </p>
        </div>
        <Badge variant="secondary" className="h-7">
          <span className="tabular">{doneToday.size}</span> done today
        </Badge>
      </div>

      <Tabs defaultValue="library">
        <TabsList>
          <TabsTrigger value="library">Library</TabsTrigger>
          <TabsTrigger value="plan">7-Day Plan</TabsTrigger>
        </TabsList>

        {/* ------------------------------ library */}
        <TabsContent value="library" className="mt-4">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {(["all", ...ATTRIBUTE_KEYS] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => setAttrFilter(a)}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-colors",
                  attrFilter === a
                    ? a === "all"
                      ? "border-primary/50 bg-primary/10 text-primary"
                      : ATTR_CHIP_CLASSES[a]
                    : "border-border bg-white/[0.02] text-muted-foreground hover:text-foreground",
                )}
                aria-pressed={attrFilter === a}
              >
                {a !== "all" && (() => {
                  const Icon = ATTR_ICONS[a];
                  return <Icon className="size-3" />;
                })()}
                {a === "all" ? "ALL" : a}
              </button>
            ))}
            <span className="mx-1 h-5 w-px bg-border" aria-hidden />
            {([0, 1, 2, 3] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDiffFilter(d)}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-colors",
                  diffFilter === d
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : "border-border bg-white/[0.02] text-muted-foreground hover:text-foreground",
                )}
                aria-pressed={diffFilter === d}
              >
                {d === 0 ? "Any level" : `Level ${d}`}
              </button>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((d, i) => (
              <DrillCard
                key={d.key}
                drill={d}
                index={i}
                done={doneToday.has(d.key)}
                onToggle={(key, done) => toggleDrill(key, done)}
              />
            ))}
          </div>
        </TabsContent>

        {/* ------------------------------ 7-day plan */}
        <TabsContent value="plan" className="mt-4">
          <Card className="mb-4">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="micro">Plan input</p>
                {latestAttrs && !useManual ? (
                  <p className="mt-1 text-sm">
                    Built from your latest session ({fmtDate(latestAttrs.date)}) - weakest
                    attributes get the most reps.
                  </p>
                ) : (
                  <p className="mt-1 text-sm">
                    {stats === null
                      ? "No session attributes found yet - pick your levels manually."
                      : "Manual attribute levels - adjust and the plan re-targets instantly."}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {latestAttrs && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setUseManual((v) => !v)}
                  >
                    <Sliders className="size-3.5" />
                    {useManual ? "Use latest session" : "Pick manually"}
                  </Button>
                )}
                <Button variant="subtle" size="sm" onClick={() => setSeed((s) => s + 1)}>
                  <RefreshCw className="size-3.5" />
                  Regenerate
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* manual pickers */}
          {(useManual || !latestAttrs) && (
            <Card className="mb-4 border-dashed">
              <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-5">
                {ATTRIBUTE_KEYS.map((k) => (
                  <div key={k} className="grid gap-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="flex items-center gap-1.5">
                        {(() => {
                          const Icon = ATTR_ICONS[k];
                          return <Icon className={cn("size-3.5", ATTR_CLASSES[k])} />;
                        })()}
                        {k}
                      </Label>
                      <span className="tabular text-sm font-bold text-foreground">
                        {manualAttrs[k]}
                      </span>
                    </div>
                    <Slider
                      value={[manualAttrs[k]]}
                      min={0}
                      max={100}
                      step={1}
                      onValueChange={(v) =>
                        setManualAttrs((m) => ({ ...m, [k]: v[0] ?? m[k] }))
                      }
                      aria-label={`${k} level`}
                    />
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {stats === null ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-44 animate-pulse rounded-2xl bg-white/[0.03]" />
              ))}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {plan.map((day, i) => (
                <motion.div
                  key={day.day}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: Math.min(i * 0.04, 0.3) }}
                >
                  <Card className={cn("h-full", day.rest && "border-dashed")}>
                    <CardContent className="flex h-full flex-col gap-3 p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-bold">
                            {day.rest ? "Day 7 - Rest" : `Day ${day.day}`}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {fmtDate(`${day.date}T12:00:00`)}
                          </p>
                        </div>
                        {day.rest ? (
                          <Badge variant="secondary">
                            <Bed className="size-3" />
                            Recovery
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="max-w-36">
                            <span className="truncate">{day.focus}</span>
                          </Badge>
                        )}
                      </div>

                      {day.rest ? (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {day.focus} Sleep well, hydrate, and let the reps from this week
                          consolidate. Film a re-test kick when you feel fresh.
                        </p>
                      ) : (
                        <ul className="grid gap-2">
                          {day.drills.map((d) => {
                            const key = `${d.key}@${day.date}`;
                            const done = planDone[key] === true;
                            return (
                              <li
                                key={d.key}
                                className={cn(
                                  "flex items-start gap-2.5 rounded-xl border px-2.5 py-2 transition-colors",
                                  done
                                    ? "border-primary/30 bg-primary/[0.05]"
                                    : "border-border bg-white/[0.02]",
                                )}
                              >
                                <button
                                  type="button"
                                  onClick={() => void toggleDrill(d.key, !done, day.date)}
                                  className={cn(
                                    "mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-md border transition-colors",
                                    done
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-muted-foreground/40 hover:border-primary/60",
                                  )}
                                  aria-label={done ? `Un-check ${d.name}` : `Check off ${d.name}`}
                                >
                                  {done && <Check className="size-3" />}
                                </button>
                                <div className="min-w-0">
                                  <p className={cn("text-xs font-medium leading-snug", done && "text-muted-foreground line-through")}>
                                    {d.name}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground/70">
                                    {d.attribute} · {d.minutes} min · level {d.difficulty}
                                  </p>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                </motion.div>
              ))}
            </div>
          )}

          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground/70">
            Days 1-6 stack two drills from your weakest attribute, one from the second-weakest and
            one maintenance drill; day 7 is rest. Regenerate shuffles the picks.{" "}
            <Link href="/studio" className="text-primary/80 hover:text-primary">
              Film the re-test kicks in the Kick Lab
            </Link>
            .
          </p>
        </TabsContent>
      </Tabs>
    </div>
  );
}
