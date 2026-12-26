"use client";

import { Toaster as Sonner } from "sonner";

/** Dark, bottom-right Toaster wrapper. */
export function Toaster() {
  return (
    <Sonner
      theme="dark"
      position="bottom-right"
      className="toaster group print:hidden"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-card group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-2xl group-[.toaster]:rounded-xl",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-white/[0.08] group-[.toast]:text-muted-foreground",
        },
      }}
    />
  );
}
