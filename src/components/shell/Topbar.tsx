"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, ChevronDown, Loader2, Search, UserRoundPlus, Users, Zap } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CreateAthleteDialog } from "@/components/shared/CreateAthleteDialog";
import { useAppStore } from "@/lib/store";
import { levelTitle } from "@/lib/xp";
import { cn } from "@/lib/utils";
import type { AthleteDTO, XpState } from "@/lib/types";

interface Props {
  onOpenCommandPalette: () => void;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

/** Top chrome: mobile wordmark, athlete switcher, command trigger, XP chip. */
export function Topbar({ onOpenCommandPalette }: Props) {
  const [athletes, setAthletes] = useState<AthleteDTO[] | null>(null);
  const [xp, setXp] = useState<XpState | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const activeAthleteId = useAppStore((s) => s.activeAthleteId);
  const setActiveAthlete = useAppStore((s) => s.setActiveAthlete);

  const loadAthletes = async () => {
    try {
      const res = await fetch("/api/athletes");
      const data = (await res.json()) as AthleteDTO[] | { error: string };
      if (Array.isArray(data)) setAthletes(data);
    } catch {
      setAthletes([]);
    }
  };

  const loadXp = async () => {
    try {
      const res = await fetch("/api/xp");
      const data = (await res.json()) as XpState;
      if (data && typeof data.xp === "number") setXp(data);
    } catch {
      /* chip stays hidden */
    }
  };

  useEffect(() => {
    void loadAthletes();
    void loadXp();
  }, []);

  const active = athletes?.find((a) => a.id === activeAthleteId) ?? null;

  const selectAthlete = (a: AthleteDTO) => {
    setActiveAthlete(a.id);
    toast.success(`Training ${a.name}`);
  };

  return (
    <header className="glass sticky top-0 z-40 flex h-14 items-center gap-3 border-x-0 border-t-0 px-4 md:px-6 print:hidden">
      {/* mobile wordmark */}
      <Link href="/" className="flex items-center gap-2 md:hidden">
        <span className="text-[16px] font-extrabold tracking-tight">
          Pitch<span className="text-primary">Lab</span>
        </span>
        <span className="rounded-md border border-primary/30 bg-primary/10 px-1 py-0.5 text-[9px] font-bold text-primary">
          v3
        </span>
      </Link>

      <div className="ml-auto flex items-center gap-2 md:gap-3">
        {/* command palette trigger */}
        <Button
          variant="subtle"
          size="sm"
          onClick={onOpenCommandPalette}
          className="gap-2 text-muted-foreground"
          aria-label="Open command palette"
        >
          <Search className="size-3.5" />
          <span className="hidden sm:inline">Search...</span>
          <kbd className="pointer-events-none hidden rounded-md border border-border bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground sm:inline-flex">
            ⌘K
          </kbd>
        </Button>

        {/* XP chip */}
        {xp && (
          <Badge
            variant="outline"
            className="hidden h-7 items-center gap-1.5 border-warn/25 bg-warn/[0.08] px-2.5 sm:inline-flex"
            title={`${xp.xp} XP - ${levelTitle(xp.level)} - ${xp.xpForNext} XP to level ${xp.level + 1}`}
          >
            <Zap className="size-3 text-warn" />
            <span className="tabular text-warn">LV {xp.level}</span>
            <span className="tabular text-muted-foreground">{xp.xp} XP</span>
          </Badge>
        )}

        {/* athlete switcher */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-9 gap-2 px-2">
              <Avatar className="size-7 border border-white/10">
                <AvatarFallback className="text-[10px]">
                  {active ? initials(active.name) : <Users className="size-3.5" />}
                </AvatarFallback>
              </Avatar>
              <span className="hidden max-w-28 truncate text-sm sm:inline">
                {active?.name ?? "No athlete"}
              </span>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Athletes</DropdownMenuLabel>
            {athletes === null ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              </div>
            ) : athletes.length === 0 ? (
              <p className="px-2.5 py-3 text-xs text-muted-foreground">
                No athletes yet - create the first one.
              </p>
            ) : (
              athletes.map((a) => (
                <DropdownMenuItem key={a.id} onClick={() => selectAthlete(a)}>
                  <Avatar className="size-5 border border-white/10">
                    <AvatarFallback className="text-[8px]">{initials(a.name)}</AvatarFallback>
                  </Avatar>
                  <span className={cn("truncate", a.id === activeAthleteId && "text-primary")}>
                    {a.name}
                  </span>
                  {a.id === activeAthleteId && <Check className="ml-auto size-3.5 text-primary" />}
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setCreateOpen(true)}>
              <UserRoundPlus />
              New athlete
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/athletes">
                <Users />
                Manage athletes
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <CreateAthleteDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(a) => {
          setActiveAthlete(a.id);
          setAthletes((prev) => (prev ? [a, ...prev] : [a]));
          void loadXp();
        }}
      />
    </header>
  );
}
