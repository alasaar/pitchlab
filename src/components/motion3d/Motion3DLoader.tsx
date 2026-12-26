"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Client-only loader for the 3D Motion Lab (three/R3F must never run on the
 * server). Renders a skeleton shell while the chunk streams in.
 */
const Motion3DClient = dynamic(
  () => import("./Motion3DClient").then((m) => m.Motion3DClient),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-5">
        <Skeleton className="h-16" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_370px]">
          <Skeleton className="h-[600px]" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-44" />
            <Skeleton className="h-32" />
            <Skeleton className="h-40" />
          </div>
        </div>
      </div>
    ),
  },
);

export function Motion3DLoader() {
  return <Motion3DClient />;
}
