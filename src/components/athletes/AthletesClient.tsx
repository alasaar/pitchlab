"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  Check,
  Footprints,
  Loader2,
  MoreVertical,
  Pencil,
  Ruler,
  Trash2,
  UserRound,
  UserRoundPlus,
  Users,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAppStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { AthleteDTO, SessionSummary, Side } from "@/lib/types";
import type { ClipListItem } from "@/components/vault/VaultClient";

/** Stable hue from the athlete's avatar seed + id, so initials never collide. */
function avatarStyle(a: AthleteDTO): React.CSSProperties {
  let h = 0;
  const s = `${a.avatarSeed}:${a.id}`;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return {
    background: `linear-gradient(140deg, hsl(${h}, 42%, 26%), hsl(${(h + 40) % 360}, 45%, 16%))`,
    color: `hsl(${h}, 85%, 78%)`,
  };
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

interface AthleteStats {
  sessions: number;
  clips: number;
  bestScore: number | null;
}

/** Create-or-edit dialog (name, dominant foot, height with calibration hint). */
function AthleteFormDialog({
  open,
  onOpenChange,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: AthleteDTO | null;
  onSaved: (a: AthleteDTO) => void;
}) {
  const [name, setName] = useState("");
  const [foot, setFoot] = useState<Side>("right");
  const [height, setHeight] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? "");
      setFoot(editing?.dominantFoot ?? "right");
      setHeight(editing?.heightCm ? String(Math.round(editing.heightCm)) : "");
    }
  }, [open, editing]);

  const submit = async () => {
    if (!name.trim()) {
      toast.error("Give the athlete a name first.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        dominantFoot: foot,
        heightCm: height ? Number(height) : null,
      };
      const res = await fetch(editing ? `/api/athletes/${editing.id}` : "/api/athletes", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as AthleteDTO | { error: string };
      if (!res.ok || "error" in data) throw new Error("error" in data ? data.error : "Could not save athlete");
      toast.success(editing ? `${data.name} updated` : `${data.name} joined the lab`);
      onSaved(data);
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save athlete");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {editing ? <Pencil className="size-4 text-primary" /> : <UserRoundPlus className="size-4 text-primary" />}
            {editing ? "Edit athlete" : "New athlete"}
          </DialogTitle>
          <DialogDescription>Profiles keep your calibration and split your sessions.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-1">
          <div className="grid gap-2">
            <Label htmlFor="athlete-form-name">Name</Label>
            <Input
              id="athlete-form-name"
              autoFocus
              value={name}
              placeholder="e.g. Salem"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Dominant foot</Label>
              <Select value={foot} onValueChange={(v) => setFoot(v === "left" ? "left" : "right")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="right">Right</SelectItem>
                  <SelectItem value="left">Left</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="athlete-form-height">Height (cm)</Label>
              <Input
                id="athlete-form-height"
                type="number"
                min={100}
                max={230}
                value={height}
                placeholder="175"
                onChange={(e) => setHeight(e.target.value)}
              />
            </div>
          </div>
          <p className="rounded-xl border border-border bg-white/[0.02] p-3 text-[11px] leading-relaxed text-muted-foreground">
            Used to convert pixels to meters for speed and plant-offset estimates - measure
            without shoes.
          </p>
        </div>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || !name.trim()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : editing ? <Check className="size-4" /> : <UserRoundPlus className="size-4" />}
            {editing ? "Save changes" : "Add athlete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Athletes manager: profiles, foot/height calibration, active selection. */
export function AthletesClient() {
  const [athletes, setAthletes] = useState<AthleteDTO[] | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [clips, setClips] = useState<ClipListItem[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AthleteDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AthleteDTO | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const activeAthleteId = useAppStore((s) => s.activeAthleteId);
  const setActiveAthlete = useAppStore((s) => s.setActiveAthlete);

  const load = useCallback(async () => {
    try {
      const [aRes, sRes, cRes] = await Promise.all([
        fetch("/api/athletes"),
        fetch("/api/sessions"),
        fetch("/api/clips"),
      ]);
      const a = (await aRes.json()) as AthleteDTO[] | { error: string };
      const s = (await sRes.json()) as SessionSummary[] | { error: string };
      const c = (await cRes.json()) as ClipListItem[] | { error: string };
      if (!Array.isArray(a)) throw new Error("error" in a ? a.error : "Could not load athletes");
      setAthletes(a);
      setSessions(Array.isArray(s) ? s : []);
      setClips(Array.isArray(c) ? c : []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load athletes");
      setAthletes([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const statsBy = useMemo(() => {
    const m = new Map<string, AthleteStats>();
    const ensure = (id: string): AthleteStats => {
      const cur = m.get(id) ?? { sessions: 0, clips: 0, bestScore: null };
      m.set(id, cur);
      return cur;
    };
    for (const s of sessions) {
      if (!s.athleteId) continue;
      const st = ensure(s.athleteId);
      st.sessions++;
    }
    for (const c of clips) {
      if (!c.athleteId) continue;
      const st = ensure(c.athleteId);
      st.clips++;
      const score = c.analysis?.score ?? null;
      if (score !== null) st.bestScore = Math.max(st.bestScore ?? 0, score);
    }
    return m;
  }, [sessions, clips]);

  const remove = async (athlete: AthleteDTO) => {
    setBusyId(athlete.id);
    try {
      const res = await fetch(`/api/athletes/${athlete.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Delete failed");
      if (activeAthleteId === athlete.id) setActiveAthlete(null);
      toast.success(`${athlete.name} removed - sessions and clips were kept`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <Users className="size-5" />
            </span>
            Athletes
            {athletes !== null && (
              <Badge variant="outline" className="tabular ml-1">
                {athletes.length}
              </Badge>
            )}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Player profiles, dominant foot and the height that calibrates every estimate.
          </p>
        </div>
        <Button
          size="sm"
          className="glow-lime"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <UserRoundPlus className="size-3.5" />
          New athlete
        </Button>
      </div>

      {/* grid */}
      {athletes === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
        </div>
      ) : athletes.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="pitch-grid flex flex-col items-center justify-center gap-3 py-16 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
              <Users className="size-5" />
            </span>
            <div>
              <p className="text-sm font-semibold">Add your first athlete</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                Each profile keeps its own height calibration, sessions, clips and best scores.
              </p>
            </div>
            <Button
              size="sm"
              className="glow-lime"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <UserRoundPlus className="size-3.5" />
              Add your first athlete
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {athletes.map((a, i) => {
            const st = statsBy.get(a.id) ?? { sessions: 0, clips: 0, bestScore: null };
            const active = activeAthleteId === a.id;
            return (
              <motion.div
                key={a.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: Math.min(0.25, i * 0.04) }}
              >
                <Card
                  className={cn(
                    "relative h-full transition-all hover:-translate-y-0.5",
                    active ? "border-primary/40 shadow-[0_0_24px_rgba(163,230,53,0.08)]" : "hover:border-white/15",
                  )}
                >
                  <CardContent className="flex h-full flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <Avatar className="size-11">
                          <AvatarFallback style={avatarStyle(a)} className="text-sm">
                            {initials(a.name) || <UserRound className="size-4" />}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold">{a.name}</p>
                          {active && (
                            <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-primary">
                              <span className="inline-block size-1.5 rounded-full bg-primary shadow-[0_0_6px_rgba(163,230,53,0.9)]" />
                              ACTIVE
                            </span>
                          )}
                        </div>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="Athlete actions"
                            className="-mr-1 -mt-1 rounded-lg p-1 text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
                          >
                            <MoreVertical className="size-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => {
                              setEditing(a);
                              setFormOpen(true);
                            }}
                          >
                            <Pencil className="size-4" />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={active}
                            onClick={() => {
                              setActiveAthlete(a.id);
                              toast.success(`${a.name} is now the active athlete`);
                            }}
                          >
                            <Check className="size-4" />
                            Set active
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-danger focus:bg-danger/10 focus:text-danger [&_svg]:text-danger"
                            onClick={() => setDeleteTarget(a)}
                          >
                            <Trash2 className="size-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="outline">
                        <Footprints />
                        {a.dominantFoot === "left" ? "Left foot" : "Right foot"}
                      </Badge>
                      <Badge variant="outline">
                        <Ruler />
                        {a.heightCm ? `${Math.round(a.heightCm)} cm` : "No height"}
                      </Badge>
                    </div>

                    <div className="mt-auto grid grid-cols-3 gap-2 rounded-xl border border-border bg-white/[0.02] p-2.5 text-center">
                      {[
                        { label: "Sessions", value: st.sessions, empty: false },
                        { label: "Clips", value: st.clips, empty: false },
                        { label: "Best", value: st.bestScore ?? "--", empty: st.bestScore === null },
                      ].map((row) => (
                        <div key={row.label}>
                          <p className="micro text-[9px]">{row.label}</p>
                          <p
                            className={cn(
                              "tabular text-sm font-bold",
                              row.empty ? "text-muted-foreground" : "text-foreground",
                            )}
                          >
                            {row.value}
                          </p>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* form dialog */}
      <AthleteFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        onSaved={() => void load()}
      />

      {/* delete confirm */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-danger">
              <Trash2 className="size-4" />
              Delete {deleteTarget?.name}
            </DialogTitle>
            <DialogDescription>
              This unlinks the profile - every session and clip stays in the vault, but they are
              no longer attached to this athlete and lose the height calibration. This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setDeleteTarget(null)}>
              Keep athlete
            </Button>
            <Button
              variant="outline"
              className="border-danger/40 text-danger hover:bg-danger/10"
              disabled={busyId === deleteTarget?.id}
              onClick={() => {
                if (deleteTarget) void remove(deleteTarget);
              }}
            >
              {busyId === deleteTarget?.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Delete athlete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
