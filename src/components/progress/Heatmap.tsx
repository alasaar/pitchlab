"use client";

import { useMemo } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * 12-week calendar heatmap of clips per day.
 * 7 rows (Mon..Sun) x 12 columns (weeks), pure CSS grid, no chart lib.
 * Intensity: 0 -> #0B0D14, 1 -> lime .25, 2 -> lime .5, 3+ -> full lime.
 */
export function ActivityHeatmap({ perDay }: { perDay: { date: string; count: number }[] }) {
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of perDay) m.set(d.date, d.count);
    return m;
  }, [perDay]);

  const { weeks, monthLabels } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Monday of the week 11 weeks before the current week = first column.
    const monday = new Date(today);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) - 11 * 7);

    const weeks: { date: Date; key: string; count: number; isToday: boolean; isFuture: boolean }[][] = [];
    const monthLabels: { col: number; label: string }[] = [];
    const cursor = new Date(monday);
    let lastMonth = -1;
    for (let w = 0; w < 12; w++) {
      const col: { date: Date; key: string; count: number; isToday: boolean; isFuture: boolean }[] = [];
      for (let d = 0; d < 7; d++) {
        const key = localKey(cursor);
        col.push({
          date: new Date(cursor),
          key,
          count: counts.get(key) ?? 0,
          isToday: cursor.getTime() === today.getTime(),
          isFuture: cursor.getTime() > today.getTime(),
        });
        cursor.setDate(cursor.getDate() + 1);
      }
      weeks.push(col);
      const m = col[0].date.getMonth();
      if (m !== lastMonth) {
        monthLabels.push({
          col: w,
          label: col[0].date.toLocaleDateString("en-US", { month: "short" }),
        });
        lastMonth = m;
      }
    }
    return { weeks, monthLabels };
  }, [counts]);

  const cellClass = (count: number): string => {
    if (count >= 3) return "bg-primary";
    if (count === 2) return "bg-primary/50";
    if (count === 1) return "bg-primary/25";
    return "bg-[#0B0D14]";
  };

  return (
    <div className="flex flex-col gap-1.5">
      {/* month labels */}
      <div className="grid grid-cols-12 gap-[3px] sm:gap-1">
        {Array.from({ length: 12 }).map((_, i) => {
          const label = monthLabels.find((m) => m.col === i);
          return (
            <span key={i} className="text-[9px] uppercase tracking-wider text-muted-foreground/80">
              {label?.label ?? ""}
            </span>
          );
        })}
      </div>
      {/* grid: rows = weekdays, cols = weeks */}
      <div className="flex gap-1.5" role="img" aria-label="Clips per day for the last 12 weeks">
        <div className="grid grid-rows-7 gap-[3px] text-[8px] text-muted-foreground/70 sm:gap-1 sm:text-[9px]">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
            <span key={i} className="flex h-3 items-center sm:h-3.5">
              {d}
            </span>
          ))}
        </div>
        <div className="grid flex-1 grid-cols-12 gap-[3px] sm:gap-1">
          {weeks.map((week, w) => (
            <div key={w} className="grid grid-rows-7 gap-[3px] sm:gap-1">
              {week.map((day) => (
                <Tooltip key={day.key}>
                  <TooltipTrigger asChild>
                    <div
                      className={cn(
                        "h-3 w-3 rounded-[3px] sm:h-3.5 sm:w-3.5",
                        cellClass(day.count),
                        day.isToday && "ring-2 ring-primary ring-offset-1 ring-offset-[#05060A]",
                        day.isFuture && "opacity-25",
                      )}
                    />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="tabular text-[11px]">
                    {day.count} clip{day.count === 1 ? "" : "s"} ·{" "}
                    {day.date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
          ))}
        </div>
      </div>
      {/* legend */}
      <div className="mt-1 flex items-center justify-end gap-1.5">
        <span className="text-[9px] uppercase tracking-wider text-muted-foreground/70">Less</span>
        {[0, 1, 2, 3].map((n) => (
          <span key={n} className={cn("size-2.5 rounded-[3px]", cellClass(n))} />
        ))}
        <span className="text-[9px] uppercase tracking-wider text-muted-foreground/70">More</span>
      </div>
    </div>
  );
}

function localKey(d: Date): string {
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${day}`;
}
