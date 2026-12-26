"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Client-only loader for the Live Coach (camera + MediaPipe must never run
 * on the server). Renders a skeleton shell while the chunk streams in.
 */
const LiveCoachClient = dynamic(
  () => import("./LiveCoachClient").then((m) => m.LiveCoachClient),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <Skeleton className="h-16" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
          <div className="flex flex-col gap-3">
            <Skeleton className="aspect-video rounded-2xl" />
            <Skeleton className="h-12 rounded-xl" />
          </div>
          <div className="flex flex-col gap-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
        </div>
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    ),
  },
);

export function LiveCoachLoader() {
  return <LiveCoachClient />;
}
