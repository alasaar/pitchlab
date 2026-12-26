import type { Route } from "next";
import {
  Gauge,
  Target,
  ClipboardList,
  Video,
  Columns2,
  Boxes,
  IdCard,
  TrendingUp,
  LibraryBig,
  PenTool,
  Dumbbell,
  Cpu,
  Users,
  type LucideIcon,
} from "lucide-react";

/** One module of the PitchLab platform (nav, dashboard grid, stubs, palette). */
export interface ModuleDef {
  href: Route;
  name: string;
  desc: string;
  icon: LucideIcon;
  group: "lab" | "train" | "library" | "system";
}

export const MODULES: ModuleDef[] = [
  {
    href: "/studio",
    name: "Kick Lab",
    desc: "Upload a strike, get six measured cues, FIFA attrs and a fix.",
    icon: Target,
    group: "lab",
  },
  {
    href: "/sessions",
    name: "Session HQ",
    desc: "Run training sessions, aggregate scores, coaching reports.",
    icon: ClipboardList,
    group: "lab",
  },
  {
    href: "/live",
    name: "Live Coach",
    desc: "Real-time webcam reps with instant biomech feedback.",
    icon: Video,
    group: "train",
  },
  {
    href: "/compare",
    name: "Compare",
    desc: "Side-by-side duels: you vs you, or you vs the pros.",
    icon: Columns2,
    group: "train",
  },
  {
    href: "/motion3d",
    name: "3D Lab",
    desc: "Rebuild the kick in 3D and orbit the strike frame.",
    icon: Boxes,
    group: "train",
  },
  {
    href: "/drills",
    name: "Drills",
    desc: "A drill library targeted at your weakest measured cues.",
    icon: Dumbbell,
    group: "train",
  },
  {
    href: "/tactics",
    name: "Tactics",
    desc: "Draw set pieces and share animated plays.",
    icon: PenTool,
    group: "train",
  },
  {
    href: "/cards",
    name: "Card Studio",
    desc: "FIFA-style player cards generated from your real data.",
    icon: IdCard,
    group: "library",
  },
  {
    href: "/progress",
    name: "Progress",
    desc: "Score, power and attribute trends across every session.",
    icon: TrendingUp,
    group: "library",
  },
  {
    href: "/vault",
    name: "Clip Vault",
    desc: "Every analyzed clip, searchable and favourited.",
    icon: LibraryBig,
    group: "library",
  },
  {
    href: "/athletes",
    name: "Athletes",
    desc: "Manage player profiles, feet and height calibration.",
    icon: Users,
    group: "library",
  },
  {
    href: "/engines",
    name: "Engine Hub",
    desc: "Local MediaPipe plus optional remote vision engines.",
    icon: Cpu,
    group: "system",
  },
];

export const MODULE_GROUPS: { key: ModuleDef["group"]; label: string }[] = [
  { key: "lab", label: "The Lab" },
  { key: "train", label: "Train" },
  { key: "library", label: "Library" },
  { key: "system", label: "System" },
];

export function moduleByHref(href: string): ModuleDef | undefined {
  return MODULES.find((m) => m.href === href);
}

/** Icon for a href, falling back to the dashboard gauge. */
export function iconForHref(href: string): LucideIcon {
  return moduleByHref(href)?.icon ?? Gauge;
}
