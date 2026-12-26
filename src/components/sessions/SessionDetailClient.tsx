"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  ArrowLeft,
  Check,
  Cpu,
  Download,
  FileJson,
  FileText,
  Flame,
  Footprints,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Target,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CountUp } from "@/components/shared/CountUp";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { AttrsRow } from "@/components/studio/AttrsRow";
import { CoachingReport } from "@/components/sessions/CoachingReport";
import { XP_PER_SESSION } from "@/lib/xp";
import { fmtDate } from "@/lib/utils";
import type { Metric, SessionDetail, SessionSummary } from "@/lib/types";

function worstMetric(metrics: Metric[]): Metric | null {
  return (
    metrics
      .filter((m) => m.value !== null)
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0] ?? null
  );
}

/** Session detail: stats, attr deltas vs previous session, kick table, report. */
export function SessionDetailClient() {
  const { id } = useParams<{ id: string }>();
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [prev, setPrev] = useState<SessionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [finalizing, setFinalizing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/sessions/${id}`);
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "Session not found");
      }
      const detail = (await res.json()) as SessionDetail;
      setSession(detail);

      // previous session for the same athlete (for attr deltas)
      const listRes = await fetch("/api/sessions");
      const list = (await listRes.json()) as SessionSummary[] | { error: string };
      if (Array.isArray(list)) {
        const idx = list.findIndex((s) => s.id === detail.id);
        setPrev(
          list.find(
            (s, i) => i > idx && s.athleteId !== null && s.athleteId === detail.athleteId,
          ) ?? null,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the session");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveTitle = async () => {
    if (!session) return;
    const title = titleDraft.trim();
    setEditingTitle(false);
    if (!title || title === session.title) return;
    try {
      const res = await fetch(`/api/sessions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) throw new Error("Could not rename");
      setSession({ ...session, title });
      toast.success("Session renamed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Rename failed");
    }
  };

  const finalize = async () => {
    setFinalizing(true);
    try {
      const res = await fetch(`/api/sessions/${id}/finalize`, { method: "POST" });
      const data = (await res.json()) as {
        session: SessionSummary | null;
        newBadges: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Finalize failed");
      toast.success(`Finalized - +${XP_PER_SESSION} XP`);
      if (data.newBadges?.length) {
        toast.custom(() => (
          <div className="flex items-center gap-3 rounded-xl border border-warn/30 bg-card px-4 py-3">
            <Sparkles className="size-5 text-warn" />
            <div>
              <p className="text-sm font-semibold">Badge unlocked</p>
              <p className="text-xs text-muted-foreground">{data.newBadges.join(", ")}</p>
            </div>
          </div>
        ));
      }
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Finalize failed");
    } finally {
      setFinalizing(false);
    }
  };

  const exportJson = () => {
    if (!session) return;
    const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pitchlab-session-${session.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Session exported");
  };

  if (error) {
    return (
      <div className="mx-auto w-full max-w-3xl">
        <Card className="border-danger/25">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <TriangleAlert className="size-6 text-danger" />
            <p className="text-sm font-semibold">{error}</p>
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

  if (!session) {
    return (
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
    );
  }

  const clipsWithAnalysis = session.clips.filter((c) => c.analysis);
  const attrDeltas = session.attrs && prev?.attrs
    ? {
        PACE: session.attrs.PACE - prev.attrs.PACE,
        POWER: session.attrs.POWER - prev.attrs.POWER,
        TECHNIQUE: session.attrs.TECHNIQUE - prev.attrs.TECHNIQUE,
        BALANCE: session.attrs.BALANCE - prev.attrs.BALANCE,
        AGILITY: session.attrs.AGILITY - prev.attrs.AGILITY,
      }
    : undefined;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      {/* header */}
      <div className="flex flex-col gap-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit text-muted-foreground">
          <Link href="/sessions">
            <ArrowLeft className="size-3.5" />
            Session HQ
          </Link>
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {editingTitle ? (
              <div className="flex items-center gap-2">
                <Input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void saveTitle();
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                  className="h-9 max-w-sm text-base font-bold"
                />
                <Button size="icon-sm" variant="subtle" onClick={() => void saveTitle()} aria-label="Save title">
                  <Check className="size-3.5" />
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(session.title);
                  setEditingTitle(true);
                }}
                className="group flex items-center gap-2 text-left"
                aria-label="Edit session title"
              >
                <h1 className="truncate text-xl font-bold tracking-tight md:text-2xl">
                  {session.title}
                </h1>
                <Pencil className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">
                <Cpu />
                {session.engine}
              </Badge>
              <Badge variant="outline">{fmtDate(session.createdAt)}</Badge>
              {session.athlete && <Badge variant="default">{session.athlete.name}</Badge>}
              {session.focus && <Badge variant="secondary">{session.focus}</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href={`/report/${session.id}`}>
                <FileText className="size-3.5" />
                Report
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={`/studio?session=${session.id}`}>
                <Plus className="size-3.5" />
                Add clips
              </Link>
            </Button>
            <Button size="sm" variant="subtle" onClick={() => void finalize()} disabled={finalizing || clipsWithAnalysis.length === 0}>
              {finalizing ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              Finalize
            </Button>
            <Button size="sm" variant="ghost" onClick={exportJson} className="text-muted-foreground">
              <FileJson className="size-3.5" />
              Export JSON
            </Button>
          </div>
        </div>
      </div>

      {/* overall stats row */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="grid grid-cols-2 gap-3 md:grid-cols-4"
      >
        <Card className="glass">
          <CardContent className="flex items-center gap-4 p-4">
            <ScoreRing value={session.overall} size={64} strokeWidth={6} animateNumber={false} />
            <div>
              <p className="micro">Overall</p>
              <p className="mt-1 text-[11px] leading-tight text-muted-foreground/80">
                mean of kick scores
              </p>
            </div>
          </CardContent>
        </Card>
        <Card className="glass">
          <CardContent className="p-4">
            <p className="micro">Consistency</p>
            {session.consistency !== null ? (
              <p className="mt-1.5 text-2xl font-bold tabular text-foreground">
                <CountUp to={session.consistency} />
              </p>
            ) : (
              <p className="mt-1.5 text-2xl font-bold tabular text-muted-foreground">--</p>
            )}
            <p className="mt-1 text-[11px] leading-tight text-muted-foreground/80">
              needs 2+ kicks
            </p>
          </CardContent>
        </Card>
        <Card className="glass">
          <CardContent className="p-4">
            <p className="micro">Best ball est</p>
            {session.ballBestKmh !== null ? (
              <p className="mt-1.5 flex items-baseline gap-1 text-2xl font-bold tabular text-foreground">
                <CountUp to={session.ballBestKmh} decimals={1} />
                <span className="text-xs font-medium text-muted-foreground">km/h</span>
              </p>
            ) : (
              <p className="mt-1.5 text-2xl font-bold tabular text-muted-foreground">--</p>
            )}
            <p className="mt-1 text-[11px] leading-tight text-muted-foreground/80">
              foot-speed proxy
            </p>
          </CardContent>
        </Card>
        <Card className="glass">
          <CardContent className="p-4">
            <p className="micro">Clips</p>
            <p className="mt-1.5 text-2xl font-bold tabular text-foreground">
              <CountUp to={session.clipsCount} />
            </p>
            <p className="mt-1 text-[11px] leading-tight text-muted-foreground/80">
              {clipsWithAnalysis.length} analyzed
            </p>
          </CardContent>
        </Card>
      </motion.div>

      {/* attrs + one-thing */}
      <div className="grid gap-3 md:grid-cols-2">
        <Card>
          <CardContent className="p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <p className="micro">Attributes</p>
              {prev && (
                <span className="text-[10px] text-muted-foreground/70">
                  delta vs &quot;{prev.title}&quot;
                </span>
              )}
            </div>
            {session.attrs ? (
              <AttrsRow attrs={session.attrs} deltas={attrDeltas} />
            ) : (
              <p className="py-3 text-xs text-muted-foreground">
                Finalize the session to compute attribute means.
              </p>
            )}
          </CardContent>
        </Card>
        <Card className="border-primary/30 bg-primary/[0.04] shadow-[0_0_24px_rgba(163,230,53,0.07)]">
          <CardContent className="flex items-start gap-3 p-4">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Zap className="size-4" />
            </span>
            <div>
              <p className="micro text-primary/80">One thing to fix</p>
              <p className="mt-1 text-sm leading-relaxed text-foreground">
                {session.oneThing ?? "Finalize to compute the session's weakest measured skill."}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* kick-by-kick table */}
      <section aria-label="Kicks in this session">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wide text-foreground">Kick by kick</h2>
          <span className="micro hidden md:block">Click a row for the stored replay</span>
        </div>
        {session.clips.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <Target className="size-6 text-muted-foreground" />
              <p className="text-sm font-medium">No clips in this session yet</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Head to the Kick Lab - clips you save with this session targeted land here
                automatically.
              </p>
              <Button asChild size="sm" className="glow-lime">
                <Link href={`/studio?session=${session.id}`}>
                  <Plus className="size-3.5" />
                  Add clips via Kick Lab
                </Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Kick</TableHead>
                    <TableHead className="w-16 text-right">Score</TableHead>
                    <TableHead className="w-24 text-right">Ball est</TableHead>
                    <TableHead className="w-24">Foot</TableHead>
                    <TableHead className="hidden md:table-cell">Worst cue</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {session.clips.map((c) => {
                    const a = c.analysis;
                    const worst = a ? worstMetric(a.metrics) : null;
                    return (
                      <TableRow
                        key={c.id}
                        className={a ? "cursor-pointer" : "opacity-50"}
                        onClick={() => {
                          if (a) window.location.href = `/studio?review=${a.id}`;
                        }}
                      >
                        <TableCell>
                          <span className="flex items-center gap-2.5">
                            {c.thumb ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={c.thumb}
                                alt=""
                                className="h-9 w-14 rounded-md border border-border object-cover"
                              />
                            ) : (
                              <span className="flex h-9 w-14 items-center justify-center rounded-md border border-border bg-white/[0.03]">
                                <Footprints className="size-3.5 text-muted-foreground" />
                              </span>
                            )}
                            <span className="max-w-40 truncate text-sm font-medium">{c.name}</span>
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          {a?.score !== null && a?.score !== undefined ? (
                            <span className="tabular text-sm font-bold text-primary">{a.score}</span>
                          ) : (
                            <span className="tabular text-sm text-muted-foreground">--</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {a?.ball.speed_kmh != null ? (
                            <span className="tabular text-sm text-secondary">{a.ball.speed_kmh}</span>
                          ) : (
                            <span className="tabular text-sm text-muted-foreground">--</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{a?.kicker === "left" ? "Left" : "Right"}</Badge>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {worst ? (
                            <span className="text-xs text-muted-foreground">
                              {worst.name}
                              {worst.value !== null && (
                                <span className="tabular"> · {worst.value}{worst.unit}</span>
                              )}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">pending</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </section>

      {/* coaching report */}
      <CoachingReport session={session} />

      <p className="flex items-center gap-1.5 pb-2 text-[11px] text-muted-foreground/70">
        <Download className="size-3.5" />
        Export keeps the full stored analysis: metrics, phase bounds and keypoint series.
      </p>
    </div>
  );
}
