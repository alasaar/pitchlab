import { cn } from "@/lib/utils";

/** Shimmering placeholder block — always pair with real layout, never a text spinner. */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("animate-pulse rounded-xl bg-white/[0.05]", className)}
      {...props}
    />
  );
}

export { Skeleton };
