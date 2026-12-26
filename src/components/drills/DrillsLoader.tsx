"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Client-only loader for the Drills module: the 7-day plan derives "today"
 * from the local clock, which must never run during the server prerender.
 */
const DrillsClient = dynamic(
  () => import("./DrillsClient").then((m) => m.DrillsClient),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
        <Skeleton className="h-16" />
        <Skeleton className="h-12" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      </div>
    ),
  },
);

export function DrillsLoader() {
  return <DrillsClient />;
}
