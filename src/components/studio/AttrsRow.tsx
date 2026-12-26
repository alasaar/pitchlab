"use client";

import { motion } from "motion/react";
import type { Attrs } from "@/lib/types";

const KEYS: (keyof Attrs)[] = ["PACE", "POWER", "TECHNIQUE", "BALANCE", "AGILITY"];

/** FIFA-style attribute chips with amber mono numbers. */
export function AttrsRow({ attrs, deltas }: { attrs: Attrs; deltas?: Partial<Record<keyof Attrs, number>> }) {
  return (
    <div className="grid grid-cols-5 gap-2">
      {KEYS.map((k, i) => {
        const delta = deltas?.[k];
        return (
          <motion.div
            key={k}
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3, delay: 0.1 + i * 0.05 }}
            className="rounded-xl border border-border bg-white/[0.03] px-2 py-2.5 text-center"
          >
            <p className="micro text-[9px]">{k}</p>
            <p className="mt-1 text-base font-bold tabular text-warn">{Math.round(attrs[k])}</p>
            {typeof delta === "number" && delta !== 0 && (
              <p
                className={
                  delta > 0
                    ? "text-[10px] font-semibold tabular text-success"
                    : "text-[10px] font-semibold tabular text-danger"
                }
              >
                {delta > 0 ? `+${delta}` : delta}
              </p>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}
