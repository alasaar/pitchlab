"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  Boxes,
  ClipboardList,
  Film,
  Flame,
  Footprints,
  LibraryBig,
  Loader2,
  MoreVertical,
  Pencil,
  Play,
  Search,
  Star,
  Tags,
  Trash2,
  Upload,
  Video,
} from "lucide-react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ClipDetailDialog } from "@/components/vault/ClipDetailDialog";
import { cn, fmtDate } from "@/lib/utils";
import type { AthleteDTO, BallEst, Side } from "@/lib/types";

/** Light clip row as returned by GET /api/clips. */
export interface ClipListItem {
  id: string;
  sessionId: string | null;
  athleteId: string | null;
  name: string;
  thumb: string;
  durSec: number;
  fps: number;
  width: number;
  height: number;
  favorite: boolean;
  tags: string;
  source: string;
  createdAt: string;
  session?: { id: string; title: string } | null;
  analysis: { id: string; score: number | null; ball: BallEst; kicker: Side } | null;
}

type SortKey = "newest" | "score" | "ball";

type Filter =
  | { kind: "all" }
  | { kind: "fav" }
  | { kind: "athlete"; id: string; name: string }
  | { kind: "source"; value: string };

const SOURCE_ICONS: Record<string, typeof Upload> = {
  upload: Upload,
  live: Video,
  example: Play,
};

function scoreChipClass(score: number | null): string {
  if (score === null) return "";
  if (score >= 75) return "border-primary/40 bg-primary/20 text-primary";
  if (score >= 45) return "border-warn/40 bg-warn/20 text-warn";
  return "border-danger/40 bg-danger/20 text-danger";
}

/** Clip Vault: searchable, filterable, sortable library of every saved clip. */
export function VaultClient() {
  const router = useRouter();
  const [clips, setClips] = useState<ClipListItem[] | null>(null);
  const [athletes, setAthletes] = useState<AthleteDTO[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [sort, setSort] = useState<SortKey>("newest");

  const [detailId, setDetailId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<ClipListItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [tagsTarget, setTagsTarget] = useState<ClipListItem | null>(null);
  const [tagsValue, setTagsValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ClipListItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // debounce the search box
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    const sp = new URLSearchParams();
    if (debouncedQ) sp.set("q", debouncedQ);
    if (filter.kind === "fav") sp.set("favorite", "true");
    if (filter.kind === "athlete") sp.set("athleteId", filter.id);
    if (filter.kind === "source") sp.set("source", filter.value);
    sp.set("sort", sort);
    try {
      const res = await fetch(`/api/clips?${sp.toString()}`);
      const data = (await res.json()) as ClipListItem[] | { error: string };
      if (!Array.isArray(data)) throw new Error("error" in data ? data.error : "Could not load clips");
      setClips(data);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load clips");
      setClips([]);
    }
  }, [debouncedQ, filter, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    fetch("/api/athletes")
      .then((r) => r.json())
      .then((d: AthleteDTO[]) => setAthletes(Array.isArray(d) ? d : []))
      .catch(() => setAthletes([]));
  }, []);

  const patchClip = async (id: string, patch: Record<string, unknown>, okMsg: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/clips/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Update failed");
      toast.success(okMsg);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const deleteClip = async (clip: ClipListItem) => {
    setBusyId(clip.id);
    try {
      const res = await fetch(`/api/clips/${clip.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Delete failed");
      toast.success(`Deleted "${clip.name}"`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  };

  const athleteName = (id: string | null) => athletes.find((a) => a.id === id)?.name ?? null;
  const filterChips: { key: string; label: string; active: boolean; onClick: () => void }[] = [
    { key: "all", label: "All", active: filter.kind === "all", onClick: () => setFilter({ kind: "all" }) },
    { key: "fav", label: "Favorites", active: filter.kind === "fav", onClick: () => setFilter({ kind: "fav" }) },
    ...athletes.map((a) => ({
      key: `ath-${a.id}`,
      label: a.name,
      active: filter.kind === "athlete" && filter.id === a.id,
      onClick: () => setFilter({ kind: "athlete", id: a.id, name: a.name }),
    })),
    ...( ["upload", "live", "example"] as const).map((src) => ({
      key: `src-${src}`,
      label: src.charAt(0).toUpperCase() + src.slice(1),
      active: filter.kind === "source" && filter.value === src,
      onClick: () => setFilter({ kind: "source", value: src }),
    })),
  ];

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <LibraryBig className="size-5" />
            </span>
            Clip Vault
            {clips !== null && (
              <Badge variant="outline" className="tabular ml-1">
                {clips.length} clip{clips.length === 1 ? "" : "s"}
              </Badge>
            )}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Every saved kick - searchable by name and tag, ready to replay.
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or tag..."
              className="pl-9"
              aria-label="Search clips"
            />
          </div>
          <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
            <SelectTrigger className="w-[150px]" aria-label="Sort clips">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="newest">Newest first</SelectItem>
              <SelectItem value="score">Best score</SelectItem>
              <SelectItem value="ball">Fastest ball est</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* filter chips */}
      <div className="no-scrollbar -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5">
        {filterChips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={chip.onClick}
            aria-pressed={chip.active}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-colors",
              chip.active
                ? "border-primary/40 bg-primary/15 text-primary"
                : "border-border bg-white/[0.02] text-muted-foreground hover:bg-white/[0.06] hover:text-foreground",
            )}
          >
            {chip.key === "fav" && <Star className="size-3" />}
            {chip.key.startsWith("src-") && (() => {
              const Icon = SOURCE_ICONS[chip.key.slice(4)] ?? Upload;
              return <Icon className="size-3" />;
            })()}
            {chip.label}
          </button>
        ))}
      </div>

      {/* grid */}
      {clips === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-64 rounded-2xl" />
          ))}
        </div>
      ) : clips.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="pitch-grid flex flex-col items-center justify-center gap-3 py-16 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
              <LibraryBig className="size-5" />
            </span>
            <div>
              <p className="text-sm font-semibold">No clips yet - analyze your first kick in Kick Lab</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                Saved clips land here with their scores, tags and replays. Adjust the filters if
                you are looking for something specific.
              </p>
            </div>
            <Button asChild size="sm" className="glow-lime">
              <Link href="/studio">
                <Play className="size-3.5" />
                Open Kick Lab
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {clips.map((clip, i) => {
            const a = clip.analysis;
            const tags = clip.tags.split(",").map((t) => t.trim()).filter(Boolean);
            const SrcIcon = SOURCE_ICONS[clip.source] ?? Upload;
            return (
              <motion.div
                key={clip.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: Math.min(0.25, i * 0.03) }}
              >
                <Card
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetailId(clip.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setDetailId(clip.id);
                  }}
                  className="group cursor-pointer overflow-hidden transition-all hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-[0_0_24px_rgba(163,230,53,0.06)]"
                  aria-label={`Open clip ${clip.name}`}
                >
                  {/* thumb */}
                  <div className="relative aspect-video overflow-hidden bg-white/[0.02]">
                    {clip.thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={clip.thumb}
                        alt=""
                        loading="lazy"
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center">
                        <Film className="size-7 text-muted-foreground/60" />
                      </div>
                    )}
                    {a?.score != null && (
                      <span
                        className={cn(
                          "tabular absolute left-2 top-2 rounded-lg border px-1.5 py-0.5 text-[11px] font-bold backdrop-blur-sm",
                          scoreChipClass(a.score),
                        )}
                      >
                        {a.score}
                      </span>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={clip.favorite ? "Remove from favorites" : "Add to favorites"}
                          onClick={(e) => {
                            e.stopPropagation();
                            void patchClip(clip.id, { favorite: !clip.favorite }, clip.favorite ? "Removed from favorites" : "Added to favorites");
                          }}
                          className="absolute right-2 top-2 rounded-lg border border-border bg-black/50 p-1 backdrop-blur-sm transition-colors hover:bg-black/70"
                        >
                          <Star
                            className={cn(
                              "size-3.5 transition-colors",
                              clip.favorite ? "fill-warn text-warn" : "text-muted-foreground",
                            )}
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{clip.favorite ? "Unfavorite" : "Favorite"}</TooltipContent>
                    </Tooltip>
                    <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-lg border border-border bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground backdrop-blur-sm">
                      <SrcIcon className="size-3" />
                      {clip.source}
                    </span>
                  </div>

                  {/* body */}
                  <CardContent className="flex flex-col gap-2 p-3.5">
                    <div className="flex items-start justify-between gap-1.5">
                      <p className="line-clamp-1 min-w-0 text-sm font-semibold" title={clip.name}>
                        {clip.name}
                      </p>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="Clip actions"
                            onClick={(e) => e.stopPropagation()}
                            className="-mr-1 -mt-1 rounded-lg p-1 text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
                          >
                            <MoreVertical className="size-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                          <DropdownMenuItem
                            disabled={!a}
                            onClick={() => {
                              if (a) router.push(`/studio?review=${a.id}`);
                            }}
                          >
                            <Play className="size-4" />
                            Open in Kick Lab review
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              router.push(`/motion3d?clip=${clip.id}`);
                            }}
                          >
                            <Boxes className="size-4" />
                            Open in 3D Lab
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => {
                              setRenameTarget(clip);
                              setRenameValue(clip.name);
                            }}
                          >
                            <Pencil className="size-4" />
                            Rename
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setTagsTarget(clip);
                              setTagsValue(clip.tags);
                            }}
                          >
                            <Tags className="size-4" />
                            Edit tags
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-danger focus:bg-danger/10 focus:text-danger [&_svg]:text-danger"
                            onClick={() => setDeleteTarget(clip)}
                          >
                            <Trash2 className="size-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {a?.ball.speed_kmh != null && (
                        <Badge variant="secondary" className="tabular">
                          <Flame />
                          {a.ball.speed_kmh} km/h
                        </Badge>
                      )}
                      {a && (
                        <Badge variant="outline">
                          <Footprints />
                          {a.kicker === "left" ? "Left" : "Right"}
                        </Badge>
                      )}
                      {clip.session && (
                        <Badge variant="outline" className="max-w-32">
                          <ClipboardList className="shrink-0" />
                          <span className="truncate">{clip.session.title}</span>
                        </Badge>
                      )}
                    </div>

                    {tags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {tags.slice(0, 3).map((t) => (
                          <span
                            key={t}
                            className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] text-muted-foreground"
                          >
                            {t}
                          </span>
                        ))}
                        {tags.length > 3 && (
                          <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] text-muted-foreground">
                            +{tags.length - 3}
                          </span>
                        )}
                      </div>
                    )}

                    <p className="tabular text-[10px] text-muted-foreground/70">
                      {fmtDate(clip.createdAt)} · {clip.durSec.toFixed(1)} s · {Math.round(clip.fps)} fps
                    </p>
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* detail dialog */}
      <ClipDetailDialog
        clipId={detailId}
        athleteName={detailId ? athleteName(clips?.find((c) => c.id === detailId)?.athleteId ?? null) : null}
        onClose={() => setDetailId(null)}
      />

      {/* rename dialog */}
      <Dialog open={renameTarget !== null} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Rename clip</DialogTitle>
            <DialogDescription>Give this kick a name you will recognize later.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="rename-input">Name</Label>
            <Input
              id="rename-input"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && renameTarget && renameValue.trim()) {
                  void patchClip(renameTarget.id, { name: renameValue.trim() }, "Clip renamed");
                  setRenameTarget(null);
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={!renameValue.trim() || busyId === renameTarget?.id}
              onClick={() => {
                if (renameTarget && renameValue.trim()) {
                  void patchClip(renameTarget.id, { name: renameValue.trim() }, "Clip renamed");
                  setRenameTarget(null);
                }
              }}
            >
              {busyId === renameTarget?.id ? <Loader2 className="size-4 animate-spin" /> : <Pencil className="size-4" />}
              Save name
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* tags dialog */}
      <Dialog open={tagsTarget !== null} onOpenChange={(open) => !open && setTagsTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Tags className="size-4 text-primary" />
              Edit tags
            </DialogTitle>
            <DialogDescription>
              Comma-separated tags - they are searchable from the vault search box.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="tags-input">Tags</Label>
            <Input
              id="tags-input"
              autoFocus
              value={tagsValue}
              placeholder="free kick, left foot, power"
              onChange={(e) => setTagsValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && tagsTarget) {
                  void patchClip(tagsTarget.id, { tags: tagsValue }, "Tags updated");
                  setTagsTarget(null);
                }
              }}
            />
            {tagsTarget && tagsTarget.tags && (
              <p className="text-[11px] text-muted-foreground">Current: {tagsTarget.tags}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setTagsTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={busyId === tagsTarget?.id}
              onClick={() => {
                if (tagsTarget) {
                  void patchClip(tagsTarget.id, { tags: tagsValue }, "Tags updated");
                  setTagsTarget(null);
                }
              }}
            >
              {busyId === tagsTarget?.id ? <Loader2 className="size-4 animate-spin" /> : <Tags className="size-4" />}
              Save tags
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* delete confirm */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-danger">
              <Trash2 className="size-4" />
              Delete clip
            </DialogTitle>
            <DialogDescription>
              &quot;{deleteTarget?.name}&quot; and its stored analysis will be removed. This
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setDeleteTarget(null)}>
              Keep clip
            </Button>
            <Button
              variant="outline"
              className="border-danger/40 text-danger hover:bg-danger/10"
              disabled={busyId === deleteTarget?.id}
              onClick={() => {
                if (deleteTarget) void deleteClip(deleteTarget);
              }}
            >
              {busyId === deleteTarget?.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
