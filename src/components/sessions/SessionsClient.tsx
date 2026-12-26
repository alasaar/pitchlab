"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  CalendarDays,
  ClipboardList,
  Flame,
  Loader2,
  Plus,
  Target,
  Trash2,
  UserRoundPlus,
  Zap,
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { CreateAthleteDialog } from "@/components/shared/CreateAthleteDialog";
import { useAppStore } from "@/lib/store";
import { fmtDate } from "@/lib/utils";
import type { AthleteDTO, SessionSummary } from "@/lib/types";

/** Session HQ list: session cards, new-session flow, delete with confirm. */
export function SessionsClient() {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [athletes, setAthletes] = useState<AthleteDTO[]>([]);
  const [newOpen, setNewOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [createAthleteOpen, setCreateAthleteOpen] = useState(false);

  // form state
  const [title, setTitle] = useState("");
  const [focus, setFocus] = useState("");
  const [athleteId, setAthleteId] = useState<string>("none");
  const [creating, setCreating] = useState(false);

  const activeAthleteId = useAppStore((s) => s.activeAthleteId);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/sessions");
      const data = (await res.json()) as SessionSummary[] | { error: string };
      setSessions(Array.isArray(data) ? data : []);
    } catch {
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    void load();
    fetch("/api/athletes")
      .then((r) => r.json())
      .then((d: AthleteDTO[]) => setAthletes(Array.isArray(d) ? d : []))
      .catch(() => setAthletes([]));
  }, [load]);

  // auto-open the new-session dialog when arriving via ?new=1
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("new") === "1") setNewOpen(true);
  }, []);

  useEffect(() => {
    if (newOpen) {
      setTitle("");
      setFocus("");
      setAthleteId(activeAthleteId ?? "none");
    }
  }, [newOpen, activeAthleteId]);

  const createSession = async () => {
    if (!title.trim()) {
      toast.error("Give the session a title.");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          focus: focus.trim(),
          athleteId: athleteId === "none" ? null : athleteId,
        }),
      });
      const data = (await res.json()) as SessionSummary | { error: string };
      if (!res.ok || "error" in data) throw new Error("error" in data ? data.error : "Could not create session");
      toast.success(`"${data.title}" created - analyze some kicks into it`);
      setNewOpen(false);
      router.push(`/sessions/${data.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create session");
    } finally {
      setCreating(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/sessions/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not delete the session");
      toast.success(`Deleted "${deleteTarget.title}"`);
      setDeleteTarget(null);
      void load();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <ClipboardList className="size-5" />
            </span>
            Session HQ
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Group kicks into sessions - aggregates, trends and coaching reports.
          </p>
        </div>
        <Button className="glow-lime" onClick={() => setNewOpen(true)}>
          <Plus />
          New session
        </Button>
      </div>

      {sessions === null ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : sessions.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
              <ClipboardList className="size-5" />
            </span>
            <div>
              <p className="text-sm font-medium">No sessions yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                Create a session, then save analyzed kicks into it from the Kick Lab. Finalize to
                unlock the coaching report.
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" className="glow-lime" onClick={() => setNewOpen(true)}>
                <Plus />
                New session
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/studio">
                  <Target className="size-3.5" />
                  Analyze a kick first
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {sessions.map((s, i) => (
            <motion.div
              key={s.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: i * 0.04 }}
            >
              <Card className="group relative transition-all hover:border-primary/25">
                <CardContent className="flex items-center gap-4 p-4">
                  <Link href={`/sessions/${s.id}`} className="shrink-0" aria-label={`Open ${s.title}`}>
                    <ScoreRing value={s.overall} size={56} strokeWidth={5} animateNumber={false} />
                  </Link>
                  <Link href={`/sessions/${s.id}`} className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold group-hover:text-primary">
                      {s.title}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="size-3" />
                        {fmtDate(s.createdAt)}
                      </span>
                      <span>{s.clipsCount} kick{s.clipsCount === 1 ? "" : "s"}</span>
                      {s.athlete && (
                        <span className="inline-flex items-center gap-1 text-primary/80">
                          <Avatar className="size-3.5 border border-white/10">
                            <AvatarFallback className="text-[6px]">
                              {s.athlete.name.slice(0, 1).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          {s.athlete.name}
                        </span>
                      )}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {s.focus && <Badge variant="outline">{s.focus}</Badge>}
                      {s.ballBestKmh !== null && (
                        <Badge variant="secondary">
                          <Flame />
                          {s.ballBestKmh} km/h est
                        </Badge>
                      )}
                      {s.consistency !== null && (
                        <Badge variant="outline">
                          <Zap />
                          consistency {s.consistency}
                        </Badge>
                      )}
                    </div>
                  </Link>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${s.title}`}
                    onClick={() => setDeleteTarget(s)}
                    className="opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    <Trash2 className="size-3.5 text-muted-foreground hover:text-danger" />
                  </Button>
                </CardContent>
              </Card>
            </motion.div>
          ))}
        </div>
      )}

      {/* new session dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardList className="size-4 text-primary" />
              New session
            </DialogTitle>
            <DialogDescription>
              A session collects kicks; finalizing computes aggregates and the coaching report.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-1">
            <div className="grid gap-2">
              <Label htmlFor="session-title">Title</Label>
              <Input
                id="session-title"
                autoFocus
                value={title}
                placeholder="e.g. Tuesday power session"
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void createSession()}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="session-focus">Focus</Label>
              <Input
                id="session-focus"
                value={focus}
                placeholder="e.g. plant foot + ankle lock"
                onChange={(e) => setFocus(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label>Athlete</Label>
              <Select value={athleteId} onValueChange={setAthleteId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No athlete</SelectItem>
                  {athletes.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <button
                type="button"
                className="mt-1 inline-flex w-fit items-center gap-1 text-[11px] text-primary hover:underline"
                onClick={() => {
                  setNewOpen(false);
                  setCreateAthleteOpen(true);
                }}
              >
                <UserRoundPlus className="size-3" />
                Create a new athlete instead
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setNewOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button onClick={() => void createSession()} disabled={creating || !title.trim()}>
              {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              Create session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* delete confirm */}
      <Dialog open={deleteTarget !== null} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete this session?</DialogTitle>
            <DialogDescription>
              &quot;{deleteTarget?.title}&quot; and its aggregates go away. Saved clips survive in
              the Clip Vault, detached from the session.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Keep it
            </Button>
            <Button variant="outline" onClick={() => void confirmDelete()} disabled={deleting}>
              {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Delete session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CreateAthleteDialog
        open={createAthleteOpen}
        onOpenChange={setCreateAthleteOpen}
        onCreated={() => setCreateAthleteOpen(false)}
      />
    </div>
  );
}
