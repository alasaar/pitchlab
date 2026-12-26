"use client";

import { Suspense } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/shell/Sidebar";
import { Topbar } from "@/components/shell/Topbar";
import { MobileTabBar } from "@/components/shell/MobileTabBar";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { useAppStore } from "@/lib/store";

/**
 * Sidebar + Topbar + content + mobile tab bar. Wraps every page.
 *
 * The chrome is suspended separately from page content so dynamic routes can
 * prerender an instant shell while pathname-dependent chrome streams in
 * (Next 16 cacheComponents: usePathname/useRouter are runtime URL data).
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const setCommandOpen = useAppStore((s) => s.setCommandOpen);

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex min-h-dvh w-full">
        <Suspense
          fallback={
            <div className="hidden h-dvh w-[240px] shrink-0 border-r border-border md:block" />
          }
        >
          <Sidebar />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">
          <Suspense fallback={<div className="glass sticky top-0 z-40 h-14" />}>
            <Topbar onOpenCommandPalette={() => setCommandOpen(true)} />
          </Suspense>
          <main className="flex-1 px-4 pb-24 pt-5 md:px-8 md:pb-10 md:pt-6">{children}</main>
        </div>
      </div>
      <Suspense fallback={null}>
        <MobileTabBar />
      </Suspense>
      <Suspense fallback={null}>
        <CommandPalette />
      </Suspense>
    </TooltipProvider>
  );
}
