import Link from "next/link";
import { ArrowLeft, FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** Styled 404 for a missing report (triggered by notFound() in the page). */
export default function ReportNotFound() {
  return (
    <div className="mx-auto flex min-h-[56vh] w-full max-w-md items-center justify-center">
      <Card className="w-full border-border">
        <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
          <span className="flex size-14 items-center justify-center rounded-2xl border border-border bg-white/[0.03] text-muted-foreground">
            <FileQuestion className="size-7" />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Report not found</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              This session does not exist anymore - it may have been deleted. Print a new report
              from any session in Session HQ.
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/sessions">
              <ArrowLeft className="size-3.5" />
              Back to Session HQ
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
