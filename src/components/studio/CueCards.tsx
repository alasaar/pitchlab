"use client";

import { motion } from "motion/react";
import { Check, TriangleAlert, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Metric } from "@/lib/types";

const verdictStyles: Record<Metric["verdict"], { chip: string; icon: typeof Check }> = {
  good: { chip: "border-success/25 bg-success/10 text-success", icon: Check },
  warn: { chip: "border-warn/25 bg-warn/10 text-warn", icon: TriangleAlert },
  bad: { chip: "border-danger/30 bg-danger/10 text-danger", icon: X },
  "n/a": { chip: "border-border bg-white/[0.04] text-muted-foreground", icon: X },
};

const barColor = (verdict: Metric["verdict"]) =>
  verdict === "good" ? "bg-success" : verdict === "warn" ? "bg-warn" : verdict === "bad" ? "bg-danger" : "bg-muted-foreground/30";

/** The six measured cue cards (EN fix + AR fix line). */
export function CueCards({ metrics }: { metrics: Metric[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
      {metrics.map((m, i) => {
        const vs = verdictStyles[m.verdict];
        const Icon = vs.icon;
        return (
          <motion.div
            key={m.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.15 + i * 0.06, ease: "easeOut" }}
          >
            <Card>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="micro">{m.name}</p>
                    <p className="mt-1 flex items-baseline gap-1">
                      <span className="text-xl font-bold tabular text-foreground">
                        {m.value !== null ? m.value : "--"}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{m.unit}</span>
                    </p>
                  </div>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
                      vs.chip,
                    )}
                  >
                    <Icon className="size-3" />
                    {m.verdict === "n/a" ? "n/a" : m.verdict === "good" ? "good" : m.verdict === "warn" ? "warn" : "fix"}
                  </span>
                </div>

                {/* score progress */}
                <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className={cn("h-full rounded-full transition-all duration-700", barColor(m.verdict))}
                    style={{ width: `${m.score ?? 0}%` }}
                  />
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-foreground/90">{m.cue_en}</p>
                <p dir="rtl" lang="ar" className="mt-1 text-[11px] leading-relaxed text-muted-foreground/75">
                  {m.cue_ar}
                </p>
              </CardContent>
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
}
