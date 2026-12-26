"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import {
  AudioLines,
  Bone,
  ClipboardList,
  Gauge,
  PersonStanding,
  Scan,
  Sparkles,
  Target,
  UserRoundPlus,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { CreateAthleteDialog } from "@/components/shared/CreateAthleteDialog";
import { MODULES } from "@/lib/modules";
import { useAppStore, type OverlayToggles } from "@/lib/store";

/** Global ⌘K / Ctrl+K command palette — navigation + quick actions. */
export function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const open = useAppStore((s) => s.commandOpen);
  const setOpen = useAppStore((s) => s.setCommandOpen);
  const overlay = useAppStore((s) => s.overlay);
  const toggleOverlay = useAppStore((s) => s.toggleOverlay);
  const voiceOn = useAppStore((s) => s.voiceOn);
  const setVoiceOn = useAppStore((s) => s.setVoiceOn);
  const [athleteDialogOpen, setAthleteDialogOpen] = useState(false);

  // Global ⌘K / Ctrl+K listener.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setOpen(!useAppStore.getState().commandOpen);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  // Close the palette when the route changes.
  useEffect(() => {
    setOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const go = (href: string) => {
    router.push(href);
    setOpen(false);
  };

  const toggles: { key: keyof OverlayToggles; label: string; icon: typeof Bone; on: boolean }[] = [
    { key: "skeleton", label: "Skeleton overlay", icon: Bone, on: overlay.skeleton },
    { key: "trail", label: "Kick-foot trail", icon: Scan, on: overlay.trail },
    { key: "angles", label: "Knee-angle arc", icon: Sparkles, on: overlay.angles },
    { key: "phase", label: "Phase chip", icon: Gauge, on: overlay.phase },
    { key: "hud", label: "Score HUD", icon: Target, on: overlay.hud },
  ];

  return (
    <>
      <CommandDialog open={open} onOpenChange={setOpen} title="PitchLab command palette">
        <CommandInput placeholder="Type a command or search modules..." />
        <CommandList>
          <CommandEmpty>Nothing matches - try a module name or an action.</CommandEmpty>

          <CommandGroup heading="Go to">
            <CommandItem value="dashboard home" onSelect={() => go("/")}>
              <Gauge />
              Dashboard
            </CommandItem>
            {MODULES.map((m) => (
              <CommandItem key={m.href} value={`go ${m.name}`} onSelect={() => go(m.href)}>
                <m.icon />
                {m.name}
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandSeparator />

          <CommandGroup heading="Actions">
            <CommandItem value="analyze a kick new analysis" onSelect={() => go("/studio")}>
              <Target />
              Analyze a kick
            </CommandItem>
            <CommandItem
              value="new session start session"
              onSelect={() => go("/sessions?new=1")}
            >
              <ClipboardList className="size-4" />
              New session
            </CommandItem>
            <CommandItem
              value="new athlete create athlete"
              onSelect={() => {
                setOpen(false);
                setAthleteDialogOpen(true);
              }}
            >
              <UserRoundPlus />
              New athlete
            </CommandItem>
            <CommandItem
              value="toggle voice speech"
              onSelect={() => {
                setVoiceOn(!voiceOn);
                toast.success(voiceOn ? "Voice coaching off" : "Voice coaching on");
                setOpen(false);
              }}
            >
              <AudioLines />
              Voice coaching
              <span className={voiceOn ? "text-primary" : "text-muted-foreground"}>
                {voiceOn ? "on" : "off"}
              </span>
            </CommandItem>
          </CommandGroup>

          <CommandSeparator />

          <CommandGroup heading="Overlay">
            {toggles.map((t) => (
              <CommandItem
                key={t.key}
                value={`toggle ${t.label}`}
                onSelect={() => {
                  toggleOverlay(t.key);
                  toast.success(`${t.label} ${t.on ? "off" : "on"}`);
                  setOpen(false);
                }}
              >
                <t.icon />
                Toggle {t.label}
                <span className={t.on ? "text-primary" : "text-muted-foreground"}>
                  {t.on ? "on" : "off"}
                </span>
              </CommandItem>
            ))}
            <CommandItem
              value="toggle skeleton all overlays"
              onSelect={() => {
                const allOn = Object.values(overlay).every(Boolean);
                (Object.keys(overlay) as (keyof OverlayToggles)[]).forEach((k) => {
                  if (overlay[k] === allOn) toggleOverlay(k);
                });
                toast.success(allOn ? "All overlays off" : "All overlays on");
                setOpen(false);
              }}
            >
              <PersonStanding />
              Toggle all overlays
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      <CreateAthleteDialog
        open={athleteDialogOpen}
        onOpenChange={setAthleteDialogOpen}
      />
    </>
  );
}
