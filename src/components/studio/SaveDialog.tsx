"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, ClipboardList, Loader2, Plus, Sparkles, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { downsampleFrames } from "@/lib/analysis/biomech";
import { XP_PER_CLIP, XP_PER_PR } from "@/lib/xp";
import { fmtDate, cn } from "@/lib/utils";
import type { ClipAnalysis, SessionSummary, StatsResponse } from "@/lib/types";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  analysis: ClipAnalysis;
  clipName: string;
  thumb: string;
  source: string;
  defaultSessionId?: string | null;
  athleteId: string | null;
  onSaved: (clipId: string, sessionId: string) => void;
}

/** "Save to session" dialog: pick an existing session or create one inline. */
export function SaveDialog({
  open,
  onOpenChange,
  analysis,
  clipName,
  thumb,
  source,
  defaultSessionId,
  athleteId,
  onSaved,
}: Props) {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [picked, setPicked] = useState<string | "new">("new");
  const [newTitle, setNewTitle] = useState("");
  const [newFocus, setNewFocus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSessions(null);
    setStats(null);
    setPicked(defaultSessionId ?? "new");
    fetch("/api/sessions")
      .then((r) => r.json())
      .then((d: SessionSummary[]) => setSessions(Array.isArray(d) ? d.slice(0, 8) : []))
      .catch(() => setSessions([]));
    fetch("/api/stats")
      .then((r) => r.json())
      .then((d: StatsResponse) => setStats(d))
      .catch(() => setStats(null));
  }, [open, defaultSessionId]);

  const save = async () => {
    setBusy(true);
    try {
      // 1. resolve the target session
      let sessionId: string | null = null;
      let sessionTitle = "";
      if (picked === "new") {
        if (!newTitle.trim()) {
          toast.error("Name the new session first.");
          setBusy(false);
          return;
        }
        const res = await fetch("/api/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: newTitle.trim(), focus: newFocus.trim(), athleteId }),
        });
        const data = (await res.json()) as SessionSummary | { error: string };
        if (!res.ok || "error" in data) throw new Error("error" in data ? data.error : "Could not create session");
        sessionId = data.id;
        sessionTitle = data.title;
      } else {
        sessionId = picked;
        sessionTitle = sessions?.find((s) => s.id === picked)?.title ?? "session";
      }

      // 2. create the clip
      const clipRes = await fetch("/api/clips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: clipName,
          thumb,
          durSec: analysis.durSec,
          fps: analysis.fps,
          width: analysis.width,
          height: analysis.height,
          source,
          tags: "kick",
          sessionId,
          athleteId,
        }),
      });
      const clip = (await clipRes.json()) as { id: string } | { error: string };
      if (!clipRes.ok || !("id" in clip)) throw new Error("error" in clip ? clip.error : "Could not save clip");

      // 3. upsert the analysis (keypoints down-sampled to <=15fps; remote
      //    analyses also persist the engine vision payload)
      const anaRes = await fetch("/api/analyses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clipId: clip.id,
          engine: analysis.engine,
          kicker: analysis.kicker,
          contactFrame: analysis.contactFrame,
          contactSrc: analysis.contactSrc,
          phaseBounds: analysis.phaseBounds,
          metrics: analysis.metrics,
          biomechScore: analysis.biomechScore,
          score: analysis.score,
          ball: analysis.ball,
          attrs: analysis.attrs,
          keypoints: downsampleFrames(analysis.frames, analysis.fps),
          worldKeypoints: downsampleFrames(analysis.worldFrames, analysis.fps),
          ...(analysis.vision ? { vision: analysis.vision } : {}),
        }),
      });
      if (!anaRes.ok) {
        const err = (await anaRes.json()) as { error?: string };
        throw new Error(err.error ?? "Could not save analysis");
      }

      // 4. XP: +40 per clip, +100 on a new PR
      await fetch("/api/xp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: XP_PER_CLIP, reason: "clip" }),
      }).catch(() => undefined);
      let pr = false;
      if (stats && stats.bestScore !== null && analysis.score > stats.bestScore) {
        pr = true;
        await fetch("/api/xp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ amount: XP_PER_PR, reason: "pr" }),
        }).catch(() => undefined);
      }

      onSaved(clip.id, sessionId!);
      toast.success(`Saved to "${sessionTitle}" - +${XP_PER_CLIP} XP`);
      if (pr) {
        toast.custom(() => (
          <div className="flex items-center gap-3 rounded-xl border border-warn/30 bg-card px-4 py-3">
            <Trophy className="size-5 text-warn" />
            <div>
              <p className="text-sm font-semibold">New personal best: {analysis.score}</p>
              <p className="text-xs text-muted-foreground">+{XP_PER_PR} XP</p>
            </div>
          </div>
        ));
        void import("canvas-confetti").then((mod) => {
          const confetti = mod.default;
          confetti({
            particleCount: 90,
            spread: 72,
            origin: { y: 0.7 },
            colors: ["#A3E635", "#22C55E", "#FBBF24", "#38BDF8"],
          });
        });
      }
      onOpenChange(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardList className="size-4 text-primary" />
            Save to session
          </DialogTitle>
          <DialogDescription>
            Group kicks into a session to unlock aggregation and coaching reports.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <Label>Target session</Label>
          {sessions === null ? (
            <div className="grid gap-2">
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
            </div>
          ) : (
            <div className="grid max-h-56 gap-2 overflow-y-auto pr-1">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setPicked(s.id)}
                  className={cn(
                    "flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                    picked === s.id
                      ? "border-primary/40 bg-primary/[0.07]"
                      : "border-border bg-white/[0.02] hover:bg-white/[0.05]",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-4 items-center justify-center rounded-full border",
                      picked === s.id ? "border-primary bg-primary" : "border-muted-foreground/40",
                    )}
                  >
                    {picked === s.id && <Check className="size-2.5 text-primary-foreground" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{s.title}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {fmtDate(s.createdAt)} · {s.clipsCount} kick{s.clipsCount === 1 ? "" : "s"}
                      {s.overall !== null ? ` · overall ${s.overall}` : ""}
                    </span>
                  </span>
                </button>
              ))}

              <button
                type="button"
                onClick={() => setPicked("new")}
                className={cn(
                  "flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                  picked === "new"
                    ? "border-primary/40 bg-primary/[0.07]"
                    : "border-dashed border-border bg-transparent hover:bg-white/[0.04]",
                )}
              >
                <span
                  className={cn(
                    "flex size-4 items-center justify-center rounded-full border",
                    picked === "new" ? "border-primary bg-primary" : "border-muted-foreground/40",
                  )}
                >
                  {picked === "new" && <Check className="size-2.5 text-primary-foreground" />}
                </span>
                <Plus className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium">New session</span>
              </button>

              {picked === "new" && (
                <div className="mt-1 grid gap-3 rounded-xl border border-border bg-white/[0.02] p-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="new-session-title">Title</Label>
                    <Input
                      id="new-session-title"
                      autoFocus
                      value={newTitle}
                      placeholder="e.g. Tuesday power session"
                      onChange={(e) => setNewTitle(e.target.value)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="new-session-focus">Focus</Label>
                    <Input
                      id="new-session-focus"
                      value={newFocus}
                      placeholder="e.g. plant foot + ankle lock"
                      onChange={(e) => setNewFocus(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy || sessions === null}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles />}
            Save kick
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
