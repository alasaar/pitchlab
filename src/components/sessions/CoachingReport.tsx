"use client";

import { motion } from "motion/react";
import {
  Activity,
  CalendarDays,
  CheckCircle2,
  Dumbbell,
  Flame,
  ListChecks,
  NotebookPen,
  Target,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type { ClipWithAnalysis, Metric, SessionDetail } from "@/lib/types";

interface Props {
  session: SessionDetail;
}

function worstMetric(metrics: Metric[]): Metric | null {
  return (
    metrics
      .filter((m) => m.value !== null)
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0] ?? null
  );
}

/** Cue-targeted drill library (subset rendered in the report). */
const DRILL_LIBRARY: Record<string, { name: string; how: string }> = {
  plant: {
    name: "Fence drill",
    how: "Plant foot beside the ball, freeze 2 s, strike. Repeat x10.",
  },
  ankle: {
    name: "Towel drill",
    how: "Hit a hanging towel with the laces, ankle locked. Repeat x10.",
  },
  backswing: {
    name: "Load snaps",
    how: "Shadow kicks: heel toward glutes at the top, then strike through. x10 slow, x10 fast.",
  },
  kneevel: {
    name: "Snap accelerators",
    how: "Seated kick-throughs: whip the lower leg through as fast as it will go. 3 x 15.",
  },
  approach: {
    name: "Angled run-up cones",
    how: "Place two cones 30-45 deg off the ball and strike off that angle. x10 each side.",
  },
  follow: {
    name: "Hurdle follow-through",
    how: "Land the kick stepping past a low hurdle toward the target. x10.",
  },
};

/**
 * Rendered coaching report (no markdown): Overview, What you did well,
 * What to fix first, Kick-by-kick notes, 7-day plan, Drills.
 */
export function CoachingReport({ session }: Props) {
  const clips = session.clips.filter((c) => c.analysis);
  const goodCues = Array.from(
    new Set(
      clips.flatMap((c) =>
        (c.analysis?.metrics ?? []).filter((m) => m.verdict === "good").map((m) => m.name),
      ),
    ),
  );
  const badCues = clips
    .flatMap((c) => (c.analysis?.metrics ?? []).filter((m) => m.verdict === "bad"))
    .filter((m, i, arr) => arr.findIndex((x) => x.id === m.id) === i);

  const rankedCues = Array.from(
    new Map(
      clips
        .flatMap((c) => c.analysis?.metrics ?? [])
        .filter((m) => m.value !== null)
        .map((m) => [m.id, m] as const),
    ).values(),
  )
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
    .slice(0, 3);

  // 7-day plan: weakest cues land on the first training days, day 6 rest, day 7 re-test.
  const planDays: { day: string; text: string }[] = [];
  let cueIdx = 0;
  for (let day = 1; day <= 7; day++) {
    if (day === 6) {
      planDays.push({
        day: "Day 6",
        text: "Rest and mobility: hip flexors, hamstrings, ankles.",
      });
      continue;
    }
    if (day === 7) {
      planDays.push({
        day: "Day 7",
        text: "Re-test: film 10 identical kicks, save them to a new session and compare scores here.",
      });
      continue;
    }
    const cue = rankedCues[cueIdx++];
    if (cue) {
      const drill = DRILL_LIBRARY[cue.id];
      planDays.push({
        day: `Day ${day}`,
        text: drill
          ? `${drill.name} - target: ${cue.name}. ${drill.how}`
          : `Technique reps - target: ${cue.name}. ${cue.cue_en}`,
      });
    } else {
      planDays.push({
        day: `Day ${day}`,
        text: "Film 5 strikes, review the slow-motion replay, check the one thing.",
      });
    }
  }

  return (
    <Card id="coaching-report">
      <CardContent className="flex flex-col gap-6 p-5 md:p-6">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
            <NotebookPen className="size-4.5" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight">Coaching report</h2>
            <p className="text-[11px] text-muted-foreground">
              Generated from {clips.length} measured kick{clips.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>

        {/* overview */}
        <section aria-label="Overview">
          <p className="micro mb-1.5">Overview</p>
          <p className="text-sm leading-relaxed text-foreground/90">
            {clips.length === 0
              ? "No analyzed kicks in this session yet - save a few from the Kick Lab to unlock the report."
              : `You measured ${clips.length} kick${clips.length === 1 ? "" : "s"} with an overall score of ${session.overall ?? "--"}.`}
            {session.consistency !== null &&
              ` Consistency landed at ${session.consistency}${session.consistency >= 80 ? " - a repeatable strike" : " - some spread between kicks"}.`}
            {session.ballBestKmh !== null &&
              ` The best ball estimate was ${session.ballBestKmh} km/h.`}
            {" Keep the reps honest: side-on filming, full body in frame."}
          </p>
        </section>

        {/* what you did well */}
        <section aria-label="What you did well">
          <p className="micro mb-2">What you did well</p>
          {goodCues.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No cue reached the good band yet - it gets better fast with two focused sessions.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {goodCues.map((name) => (
                <Badge key={name} variant="success">
                  <CheckCircle2 />
                  {name}
                </Badge>
              ))}
            </div>
          )}
        </section>

        {/* what to fix first */}
        <section aria-label="What to fix first">
          <p className="micro mb-2">What to fix first</p>
          {session.oneThing ? (
            <div className="grid gap-2">
              <p className="flex items-start gap-2 text-sm leading-relaxed text-foreground/90">
                <Zap className="mt-0.5 size-4 shrink-0 text-primary" />
                {session.oneThing}
              </p>
              {badCues.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {badCues.map((m) => (
                    <Badge key={m.id} variant="danger">
                      <TriangleAlert />
                      {m.name} {m.value !== null ? `${m.value}${m.unit === "deg/s" ? " deg/s" : ` ${m.unit}`}` : ""}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing measured yet - nothing to fix yet.</p>
          )}
        </section>

        {/* kick-by-kick notes */}
        <section aria-label="Kick-by-kick notes">
          <p className="micro mb-2">Kick-by-kick notes</p>
          {clips.length === 0 ? (
            <p className="text-sm text-muted-foreground">No kicks recorded.</p>
          ) : (
            <ol className="grid gap-2">
              {clips.map((c) => {
                const a = c.analysis;
                const worst = worstMetric(a?.metrics ?? []);
                return (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-white/[0.02] px-3 py-2.5"
                  >
                    <span className="min-w-32 flex-1 truncate text-sm font-medium">{c.name}</span>
                    <span className="tabular text-xs text-muted-foreground">
                      score {a?.score ?? "--"}
                    </span>
                    {a?.ball.speed_kmh != null && (
                      <Badge variant="secondary">
                        <Flame />
                        {a.ball.speed_kmh} km/h
                      </Badge>
                    )}
                    <Badge variant="outline">{a?.kicker === "left" ? "Left foot" : "Right foot"}</Badge>
                    {worst && (
                      <span className="text-[11px] text-muted-foreground">
                        Focus next: {worst.cue_en}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* 7-day plan */}
        <section aria-label="7-day plan">
          <p className="micro mb-2">7-day plan</p>
          <ol className="grid gap-1.5">
            {planDays.map((d) => (
              <li key={d.day} className="flex items-start gap-2.5 text-sm leading-relaxed">
                <Badge variant="outline" className="shrink-0 tabular">
                  <CalendarDays />
                  {d.day}
                </Badge>
                <span className="text-foreground/85">{d.text}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* drills */}
        <section aria-label="Drills to practice">
          <p className="micro mb-2">Drills to practice</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(() => {
              const cueDrills = rankedCues
                .map((c) => DRILL_LIBRARY[c.id])
                .filter((d): d is { name: string; how: string } => Boolean(d));
              const picks = (cueDrills.length >= 2
                ? cueDrills.slice(0, 2)
                : [DRILL_LIBRARY.plant, DRILL_LIBRARY.ankle]
              ).slice(0, 2);
              const cards = [
                ...picks.map((d) => ({ name: d.name, how: d.how, icon: Dumbbell })),
                {
                  name: "Film-and-check",
                  how: "After every drill block, film 3 strikes and compare the cue in the Kick Lab - one rep of feedback beats ten blind reps.",
                  icon: Activity,
                },
              ];
              return cards.map((d) => (
                <motion.div
                  key={d.name}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3 }}
                >
                  <div className="flex h-full flex-col gap-1.5 rounded-xl border border-border bg-white/[0.02] p-3.5">
                    <p className="flex items-center gap-2 text-sm font-semibold">
                      <d.icon className="size-3.5 text-primary" />
                      {d.name}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">{d.how}</p>
                  </div>
                </motion.div>
              ));
            })()}
          </div>
        </section>

        <p className="flex items-center gap-1.5 border-t border-border pt-4 text-[11px] text-muted-foreground/70">
          <ListChecks className="size-3.5" />
          Estimates use a ball proxy and body scale - treat every est value as a trend, not a
          lab measurement.
        </p>
      </CardContent>
    </Card>
  );
}
