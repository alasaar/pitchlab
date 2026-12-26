"use client";

import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Report page actions: print/save-as-PDF + back to the session. */
export function ReportActions({ sessionId }: { sessionId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Button size="sm" className="glow-lime" onClick={() => window.print()}>
        <Printer className="size-3.5" />
        Print / Save as PDF
      </Button>
      <Button asChild size="sm" variant="outline">
        <Link href={`/sessions/${sessionId}`}>
          <ArrowLeft className="size-3.5" />
          Back to session
        </Link>
      </Button>
    </div>
  );
}
