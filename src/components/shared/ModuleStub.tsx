"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowLeft, Boxes, FileText, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { moduleByHref } from "@/lib/modules";

interface Props {
  /** module href — icon/name/desc resolve from the registry */
  href?: string;
  /** overrides (for stubs that are not in the registry, e.g. /report) */
  name?: string;
  desc?: string;
  /** optional chip row shown in the card */
  chips?: string[];
}

/**
 * Minimal-but-polished stub page for modules that ship in later build phases.
 * Later runs replace these pages wholesale. Server pages pass only strings
 * (serializable) — the icon is resolved here on the client.
 */
export function ModuleStub({ href, name, desc, chips }: Props) {
  const m = href ? moduleByHref(href) : undefined;
  const Icon: LucideIcon = m?.icon ?? FileText;
  const theName = name ?? m?.name ?? "Module";
  const theDesc = desc ?? m?.desc ?? "";

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className="w-full max-w-md"
      >
        <Card className="pitch-grid hero-glow overflow-hidden border-border">
          <CardContent className="flex flex-col items-center gap-4 p-8 text-center md:p-10">
            <span className="flex size-14 items-center justify-center rounded-2xl border border-primary/20 bg-primary/[0.09] text-primary shadow-[0_0_28px_rgba(163,230,53,0.15)]">
              <Icon className="size-7" />
            </span>
            <div>
              <h1 className="text-xl font-bold tracking-tight">{theName}</h1>
              <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
                {theDesc}
              </p>
            </div>
            {chips && chips.length > 0 && (
              <div className="flex flex-wrap justify-center gap-1.5">
                {chips.map((c) => (
                  <Badge key={c} variant="outline">
                    {c}
                  </Badge>
                ))}
              </div>
            )}
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-border bg-white/[0.03] px-4 py-3">
              <Boxes className="size-4 shrink-0 text-primary/80" />
              <p className="text-xs text-muted-foreground">
                This module ships in the next build phase of this session.
              </p>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/">
                <ArrowLeft className="size-3.5" />
                Back to dashboard
              </Link>
            </Button>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
