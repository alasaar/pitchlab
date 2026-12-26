import type { Metadata } from "next";
import { Suspense } from "react";
import { SessionsClient } from "@/components/sessions/SessionsClient";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Session HQ",
};

export default function SessionsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto grid w-full max-w-6xl gap-3 md:grid-cols-2">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      }
    >
      <SessionsClient />
    </Suspense>
  );
}
