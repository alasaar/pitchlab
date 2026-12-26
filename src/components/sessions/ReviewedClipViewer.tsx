"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Footprints, Loader2, TriangleAlert, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { OverlayPlayer } from "@/components/studio/OverlayPlayer";
import { AttrsRow } from "@/components/studio/AttrsRow";
import { storedToViewer } from "@/lib/analysis/review";
import { toStoredAnalysis, type ClipWithAnalysis, type StoredAnalysis } from "@/lib/types";
import type { Route } from "next";

type ReviewResponse = StoredAnalysis & { clip: Omit<ClipWithAnalysis, "analysis"> };

/**
 * Read-only replay of a saved analysis (/studio?review=<id>): reuses the studio
 * OverlayPlayer with the stored (down-sampled) keypoints - no video needed.
 */
export function ReviewedClipViewer({ analysisId }: { analysisId: string }) {
  const [data, setData] = useState<ReviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/analyses/${analysisId}`)
      .then((r) => r.json())
      .then((raw: ReviewResponse | { error: string }) => {
        if (!alive) return;
        if ("error" in raw) {
          setError(raw.error);
          return;
        }
        setData(raw);
      })
      .catch(() => alive && setError("Could not load this analysis."));
    return () => {
      alive = false;
    };
  }, [analysisId]);

  if (error) {
    return (
      <Card className="border-danger/25">
        <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <TriangleAlert className="size-6 text-danger" />
          <p className="text-sm font-semibold">Replay unavailable</p>
          <p className="max-w-sm text-xs text-muted-foreground">{error}</p>
          <Button asChild variant="outline" size="sm">
            <Link href="/sessions">
              <ArrowLeft className="size-3.5" />
              Back to sessions
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!data) {
    return (
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="min-h-[420px]" />
        <div className="grid gap-4">
          <Skeleton className="h-40" />
          <Skeleton className="h-56" />
        </div>
      </div>
    );
  }

  const viewer = storedToViewer(data, {
    fps: data.clip.fps,
    width: data.clip.width,
    height: data.clip.height,
    durSec: data.clip.durSec,
  });

  const worst = viewer.metrics
    .filter((m) => m.value !== null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];

  const backHref = (
    data.clip.sessionId ? `/sessions/${data.clip.sessionId}` : "/sessions"
  ) as Route;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="micro">Replay review</p>
          <h1 className="truncate text-lg font-bold tracking-tight md:text-xl">{data.clip.name}</h1>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={backHref}>
            <ArrowLeft className="size-3.5" />
            Back to session
          </Link>
        </Button>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardContent className="p-4">
            <OverlayPlayer analysis={viewer} />
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground/75">
              This replay is drawn from the stored keypoint series (down-sampled for storage) - no
              video file is kept on the server.
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardContent className="flex flex-col items-center gap-3 p-5">
              <Badge variant="outline">stored analysis</Badge>
              <p className="text-4xl font-bold tabular text-foreground">
                {data.score ?? "--"}
                <span className="ml-1 text-sm font-medium text-muted-foreground">/ 100</span>
              </p>
              <div className="flex flex-wrap justify-center gap-1.5">
                <Badge variant={data.kicker === "right" ? "default" : "secondary"}>
                  <Footprints />
                  {data.kicker === "right" ? "Right foot" : "Left foot"}
                </Badge>
                {data.ball.speed_kmh !== null && (
                  <Badge variant="secondary">{data.ball.speed_kmh} km/h est</Badge>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <p className="micro mb-2.5">FIFA attributes</p>
              <AttrsRow attrs={viewer.attrs} />
            </CardContent>
          </Card>

          {worst && (
            <Card className="border-primary/30 bg-primary/[0.04]">
              <CardContent className="flex items-start gap-3 p-4">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <Zap className="size-4" />
                </span>
                <p className="text-sm leading-relaxed">
                  <span className="micro block text-primary/80">One thing to fix</span>
                  {worst.cue_en}
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
