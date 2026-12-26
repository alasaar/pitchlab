import type { Metadata } from "next";
import { Suspense } from "react";
import { SessionDetailClient } from "@/components/sessions/SessionDetailClient";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Session detail",
};

export default function SessionDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
          <Skeleton className="h-16" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-72" />
        </div>
      }
    >
      <SessionDetailClient />
    </Suspense>
  );
}
