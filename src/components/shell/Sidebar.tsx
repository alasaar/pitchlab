"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gauge } from "lucide-react";
import { MODULES, MODULE_GROUPS } from "@/lib/modules";
import { engineDotColor, useEngineStore } from "@/lib/engines";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Desktop sidebar (240px). Mobile uses MobileTabBar instead. */
export function Sidebar() {
  const pathname = usePathname();
  const engines = useEngineStore((s) => s.engines);
  const dot = engineDotColor(engines);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside className="sticky top-0 hidden h-dvh w-[240px] shrink-0 flex-col border-r border-border bg-card/50 md:flex print:hidden">
      {/* logo */}
      <Link
        href="/"
        className="flex items-center gap-2 px-5 pb-4 pt-5 transition-colors hover:bg-white/[0.02]"
      >
        <span className="text-[19px] font-extrabold tracking-tight text-foreground">
          Pitch<span className="text-primary">Lab</span>
        </span>
        <span className="rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
          v3
        </span>
        <span className="ml-0.5 mt-2.5 inline-block size-1.5 rounded-full bg-primary shadow-[0_0_8px_rgba(163,230,53,0.8)]" />
      </Link>

      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
        <Link
          href="/"
          className={cn(
            "group mb-1 flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
            isActive("/")
              ? "border-l-2 border-primary bg-primary/[0.07] text-primary"
              : "border-l-2 border-transparent text-muted-foreground hover:bg-white/[0.04] hover:text-foreground",
          )}
        >
          <Gauge className="size-4" />
          Dashboard
        </Link>

        {MODULE_GROUPS.map((group) => (
          <div key={group.key} className="mb-1 mt-3">
            <p className="micro px-3 pb-1.5">{group.label}</p>
            {MODULES.filter((m) => m.group === group.key).map((m) => {
              const Icon = m.icon;
              const active = isActive(m.href);
              return (
                <Link
                  key={m.href}
                  href={m.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border-l-2 px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "border-primary bg-primary/[0.07] text-primary"
                      : "border-transparent text-muted-foreground hover:bg-white/[0.04] hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" />
                  {m.name}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* footer: engine status */}
      <div className="border-t border-border px-5 py-3.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <span
                className={cn(
                  "inline-block size-2 rounded-full",
                  dot === "green"
                    ? "bg-success shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                    : "bg-warn shadow-[0_0_8px_rgba(251,191,36,0.8)]",
                )}
              />
              {dot === "green" ? "Local engine ready" : "Remote engine active"}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {dot === "green"
              ? "MediaPipe runs on this device - private and instant."
              : "A remote vision engine is configured in Engine Hub."}
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}
