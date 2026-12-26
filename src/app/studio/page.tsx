import type { Metadata } from "next";
import { Suspense } from "react";
import { StudioClient } from "@/components/studio/StudioClient";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Kick Lab",
};

export default function StudioPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto grid w-full max-w-[1600px] gap-4 xl:grid-cols-[330px_minmax(0,1fr)_410px]">
          <Skeleton className="h-64" />
          <Skeleton className="h-[420px]" />
          <Skeleton className="h-96" />
        </div>
      }
    >
      <StudioClient />
    </Suspense>
  );
}
