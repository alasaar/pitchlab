"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Boxes,
  Clock,
  Film,
  Flame,
  Footprints,
  Gauge,
  Loader2,
  Ruler,
  Target,
  UserRound,
  Video,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, fmtDate } from "@/lib/utils";
import type { BallEst, ClipWithAnalysis, Metric } from "@/lib/types";

interface Props {
  clipId: string | null;
  athleteName?: string | null;
  onClose: () => void;
}

function verdictClass(m: Metric): string {
  if (m.value === null) return "bg-white/20";
  if ((m.score ?? 0) >= 75) return "bg-primary";
  if ((m.score ?? 0) >= 45) return "bg-warn";
  return "bg-danger";
}

/** Clip detail dialog: poster, meta table, cue mini-bars, review actions. */
export function ClipDetailDialog({ clipId, athleteName, onClose }: Props) {
  const [clip, setClip] = useState<ClipWithAnalysis | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!clipId) {
      setClip(null);
      return;
    }
    setLoading(true);
    fetch(`/api/clips/${clipId}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? "Could not load the clip");
        return r.json() as Promise<ClipWithAnalysis>;
      })
      .then(setClip)
      .catch((e: unknown) => {
        toast.error(e instanceof Error ? e.message : "Could not load the clip");
        onClose();
      })
      .finally(() => setLoading(false));
  }, [clipId, onClose]);

  const analysis = clip?.analysis ?? null;
  const metrics: Metric[] = analysis?.metrics ?? [];
  const ball: BallEst | null = analysis?.ball ?? null;

  return (
    <Dialog open={clipId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Film className="size-4 text-primary" />
            {clip?.name ?? "Clip"}
          </DialogTitle>
          <DialogDescription>
            {clip ? `Saved ${fmtDate(clip.createdAt)} · source ${clip.source}` : "Loading clip..."}
          </DialogDescription>
        </DialogHeader>

        {loading && !clip && (
          <div className="grid gap-3">
            <Skeleton className="aspect-video w-full rounded-xl" />
            <div className="grid grid-cols-2 gap-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-8" />
              ))}
            </div>
          </div>
        )}

        {clip && (
          <div className="grid gap-4">
            {/* poster + headline numbers */}
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <div className="relative overflow-hidden rounded-xl border border-border">
                {clip.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={clip.thumb} alt={`${clip.name} poster frame`} className="aspect-video w-full object-cover" />
                ) : (
                  <div className="flex aspect-video items-center justify-center bg-white/[0.02]">
                    <Film className="size-8 text-muted-foreground" />
                  </div>
                )}
              </div>
              <div className="flex flex-row gap-3 sm:flex-col">
                <div className="rounded-xl border border-border bg-white/[0.02] px-4 py-2.5 text-center">
                  <p className="micro">Score</p>
                  <p
                    className={cn(
                      "tabular text-2xl font-bold",
                      analysis?.score != null ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    {analysis?.score ?? "--"}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-white/[0.02] px-4 py-2.5 text-center">
                  <p className="micro">Ball est</p>
                  <p
                    className={cn(
                      "tabular text-2xl font-bold",
                      ball?.speed_kmh != null ? "text-secondary" : "text-muted-foreground",
                    )}
                  >
                    {ball?.speed_kmh ?? "--"}
                    {ball?.speed_kmh != null && <span className="ml-1 text-[10px] font-medium text-muted-foreground">km/h</span>}
                  </p>
                </div>
              </div>
            </div>

            {/* meta table */}
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border bg-white/[0.02] p-3.5 text-sm sm:grid-cols-3">
              {[
                { icon: Clock, label: "Duration", value: `${clip.durSec.toFixed(1)} s` },
                { icon: Gauge, label: "FPS", value: `${Math.round(clip.fps)}` },
                { icon: Ruler, label: "Resolution", value: clip.width ? `${clip.width}x${clip.height}` : "--" },
                { icon: Video, label: "Source", value: clip.source },
                { icon: Film, label: "Created", value: fmtDate(clip.createdAt) },
                { icon: UserRound, label: "Athlete", value: athleteName ?? "Unassigned" },
                { icon: Target, label: "Session", value: clip.session?.title ?? "None" },
                { icon: Footprints, label: "Kick foot", value: analysis ? (analysis.kicker === "left" ? "Left" : "Right") : "--" },
                { icon: Flame, label: "Launch est", value: ball?.launch_deg != null ? `${Math.round(ball.launch_deg)} deg` : "--" },
              ].map((row) => (
                <div key={row.label} className="flex items-center gap-2">
                  <row.icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="micro text-[9px]">{row.label}</p>
                    <p
                      className={cn(
                        "tabular truncate text-xs font-medium",
                        row.value === "--" ? "text-muted-foreground" : "text-foreground",
                      )}
                    >
                      {row.value}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* cue mini-bars */}
            <div>
              <p className="micro mb-2">Cue scores</p>
              {metrics.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
                  {analysis ? "No cue metrics stored for this analysis." : "No analysis for this clip yet."}
                </p>
              ) : (
                <div className="grid gap-1.5">
                  {metrics.map((m) => (
                    <div key={m.id} className="flex items-center gap-3">
                      <span className="w-28 shrink-0 truncate text-xs text-muted-foreground">{m.name}</span>
                      <span className="tabular w-20 shrink-0 text-xs text-foreground/90">
                        {m.value !== null ? `${m.value} ${m.unit}` : "n/a"}
                      </span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
                        <span
                          className={`block h-full rounded-full ${verdictClass(m)}`}
                          style={{ width: `${Math.max(4, m.score ?? 0)}%` }}
                        />
                      </span>
                      <span
                        className={cn(
                          "tabular w-8 shrink-0 text-right text-xs font-semibold",
                          m.score === null ? "text-muted-foreground/70" : "text-foreground/80",
                        )}
                      >
                        {m.score ?? "--"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* actions */}
            <div className="flex flex-wrap gap-2">
              {analysis ? (
                <Button asChild size="sm" className="glow-lime">
                  <Link href={`/studio?review=${analysis.id}`}>
                    <Target className="size-3.5" />
                    Open in Kick Lab
                  </Link>
                </Button>
              ) : (
                <Badge variant="outline" className="h-8">
                  No stored analysis
                </Badge>
              )}
              <Button asChild variant="outline" size="sm">
                <Link href={`/motion3d?clip=${clip.id}`}>
                  <Boxes className="size-3.5" />
                  Open in 3D Lab
                </Link>
              </Button>
            </div>
          </div>
        )}

        {loading && clip && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            Refreshing clip data...
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
