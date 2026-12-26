"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Gauge, MoreHorizontal, Target, ClipboardList, Video, Columns2 } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { MODULES } from "@/lib/modules";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

const PRIMARY: { href: "/" | "/studio" | "/sessions" | "/live" | "/compare"; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "Home", icon: Gauge },
  { href: "/studio", label: "Kick Lab", icon: Target },
  { href: "/sessions", label: "Sessions", icon: ClipboardList },
  { href: "/live", label: "Live", icon: Video },
  { href: "/compare", label: "Compare", icon: Columns2 },
];

/** Bottom navigation for phones: 5 primary destinations + More sheet. */
export function MobileTabBar() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav
      className="glass fixed inset-x-0 bottom-0 z-40 flex items-stretch justify-around border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      aria-label="Primary"
    >
      {PRIMARY.map((item) => {
        const Icon = item.icon;
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors",
              active ? "text-primary" : "text-muted-foreground",
            )}
          >
            <span className="relative">
              <Icon className="size-5" />
              {active && (
                <span className="absolute -bottom-1.5 left-1/2 h-0.5 w-5 -translate-x-1/2 rounded-full bg-primary shadow-[0_0_8px_rgba(163,230,53,0.8)]" />
              )}
            </span>
            {item.label}
          </Link>
        );
      })}

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            className={cn(
              "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-muted-foreground transition-colors",
              moreOpen && "text-primary",
            )}
            aria-label="More modules"
          >
            <MoreHorizontal className="size-5" />
            More
          </button>
        </SheetTrigger>
        <SheetContent side="bottom" className="rounded-t-3xl pb-8">
          <SheetHeader>
            <SheetTitle>All modules</SheetTitle>
          </SheetHeader>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {MODULES.map((m) => {
              const Icon = m.icon;
              const active = isActive(m.href);
              return (
                <Link
                  key={m.href}
                  href={m.href}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-xl border border-border bg-white/[0.03] px-2 py-3.5 text-[11px] font-medium transition-colors hover:bg-white/[0.07]",
                    active ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  <Icon className="size-5" />
                  <span className="text-center leading-tight">{m.name}</span>
                </Link>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
