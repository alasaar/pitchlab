"use client";

import { motion } from "motion/react";
import { Check, Loader2, Scan, Sparkles, Cpu, Ruler, CircleDot, Layers } from "lucide-react";
import { Progress } from "@/components/ui/progress";

export type AnalyzeStage =
  | "model"
  | "extract"
  | "ball"
  | "matting"
  | "measuring"
  | "scoring"
  | "done";

const STEPS: { key: AnalyzeStage; label: string; icon: typeof Cpu }[] = [
  { key: "model", label: "Loading on-device models", icon: Cpu },
  { key: "extract", label: "Extracting pose frames", icon: Scan },
  { key: "ball", label: "Tracking the ball (D-FINE)", icon: CircleDot },
  { key: "matting", label: "Matting player + ball pixels", icon: Layers },
  { key: "measuring", label: "Measuring biomechanics", icon: Ruler },
  { key: "scoring", label: "Scoring the strike", icon: Sparkles },
];

const ORDER: Record<AnalyzeStage, number> = {
  model: 0,
  extract: 1,
  ball: 2,
  matting: 3,
  measuring: 4,
  scoring: 5,
  done: 6,
};

/** Analysis progress stepper with a shimmering skeleton stage. */
export function AnalyzeStepper({
  stage,
  done,
  total,
  error,
}: {
  stage: AnalyzeStage;
  done: number;
  total: number;
  error?: string | null;
}) {
  const current = ORDER[stage];
  const showPct = (stage === "extract" || stage === "ball" || stage === "matting") && total > 0;
  const pct = showPct ? Math.round((done / total) * 100) : stage === "model" ? 12 : undefined;

  return (
    <div className="pitch-grid flex min-h-[320px] w-full flex-col items-center justify-center gap-6 rounded-2xl border border-border bg-card px-6 py-10">
      <div className="w-full max-w-sm">
        {STEPS.map((step, i) => {
          const state = error ? (i < current ? "done" : "idle") : i < current ? "done" : i === current ? "active" : "idle";
          const isActive = state === "active";
          return (
            <motion.div
              key={step.key}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.08 }}
              className="flex items-center gap-3 py-1.5"
            >
              <span
                className={
                  state === "done"
                    ? "flex size-7 items-center justify-center rounded-full border border-success/30 bg-success/15 text-success"
                    : isActive
                      ? "flex size-7 items-center justify-center rounded-full border border-primary/40 bg-primary/15 text-primary"
                      : "flex size-7 items-center justify-center rounded-full border border-border bg-white/[0.03] text-muted-foreground"
                }
              >
                {state === "done" ? (
                  <Check className="size-3.5" />
                ) : isActive ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <step.icon className="size-3.5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={
                    isActive
                      ? "text-sm font-semibold text-foreground"
                      : state === "done"
                        ? "text-sm text-foreground/75"
                        : "text-sm text-muted-foreground"
                  }
                >
                  {step.label}
                </p>
                {isActive && showPct && (
                  <p className="tabular mt-0.5 text-[11px] text-muted-foreground">
                    frame {Math.min(done + 1, total)} / {total}
                  </p>
                )}
              </div>
            </motion.div>
          );
        })}
      </div>

      <div className="w-full max-w-sm">
        {pct !== undefined && <Progress value={pct} />}
        <div className="mt-4 space-y-2 opacity-60" aria-hidden>
          <div className="h-2 w-3/4 animate-pulse rounded-full bg-white/[0.07]" />
          <div className="h-2 w-1/2 animate-pulse rounded-full bg-white/[0.05]" />
        </div>
      </div>
    </div>
  );
}
